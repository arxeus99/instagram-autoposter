import { GraphClient } from "./graph";
import { KvStore } from "./kv";
import { loadState, publishItem, runDue, statusOf, Store } from "./publisher";
import { buildOverview } from "./overview";
import { DEFAULT_DUE, DueOptions, ScheduleItem, validateSchedule } from "./schedule";
import scheduleJson from "./schedule.json";

export interface Env {
  ASSETS: Fetcher;
  STATE: KVNamespace;
  /** Dirección pública de este Worker, de donde Instagram descarga las imágenes (sin barra final). */
  PUBLIC_BASE_URL: string;
  /** «false» para publicar de verdad. Cualquier otro valor (o ninguno) = simulacro: no se publica nada. */
  DRY_RUN?: string;
  IG_USER_ID?: string;
  IG_ACCESS_TOKEN?: string;
  /** Clave para usar los endpoints de control (/status, /run…). Sin ella no existen. */
  ADMIN_SECRET?: string;
  INCLUDE_STICKER_STORIES?: string;
  /** Orígenes (separados por comas) de un panel web propio que puede leer /api/overview desde el navegador (CORS). */
  PANEL_ORIGINS?: string;
}

const items = scheduleJson as ScheduleItem[];
const REFRESH_EVERY_MS = 30 * 24 * 3_600_000;

const dueOptions = (env: Env): DueOptions => ({ ...DEFAULT_DUE, includeStickerStories: env.INCLUDE_STICKER_STORIES === "true" });
const isDryRun = (env: Env): boolean => env.DRY_RUN !== "false";

async function currentToken(env: Env, store: Store): Promise<string | null> {
  return (await store.get("ig-token")) ?? env.IG_ACCESS_TOKEN ?? null;
}

/** Los tokens duran 60 días: se renuevan cada 30 para que nunca caduquen. */
export async function maybeRefreshToken(env: Env, store: Store, now: Date, fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Promise<"renewed" | "fresh" | "no-token"> {
  const token = await currentToken(env, store);
  if (!token) return "no-token";
  const last = await store.get("token-refreshed-at");
  if (!last) {
    await store.put("token-refreshed-at", now.toISOString()); // se asume recién generado
    return "fresh";
  }
  if (now.getTime() - new Date(last).getTime() < REFRESH_EVERY_MS) return "fresh";
  const renewed = await GraphClient.refreshToken(token, fetchImpl);
  await store.put("ig-token", renewed.token);
  await store.put("token-refreshed-at", now.toISOString());
  return "renewed";
}

async function run(env: Env, now: Date, only?: { id: string }): Promise<unknown> {
  const store = new KvStore(env.STATE);
  const token = await currentToken(env, store);
  const dry = isDryRun(env);
  if (!dry && !token) return { error: "Falta IG_ACCESS_TOKEN (o ejecuta con DRY_RUN distinto de false para simular)" };
  const graph = new GraphClient({ userId: env.IG_USER_ID ?? "me", token: token ?? "simulacro" });
  const deps = { graph, store, dryRun: dry, imageUrl: (file: string) => `${env.PUBLIC_BASE_URL}/img/${file}`, log: (m: string) => console.log(m) };
  if (only) {
    const item = items.find((i) => i.id === only.id);
    if (!item) return { error: `No existe ${only.id}` };
    if (dry) return { wouldPublish: [item.id] };
    try {
      const mediaId = await publishItem(item, deps);
      await store.put(`published:${item.id}`, JSON.stringify({ mediaId, at: now.toISOString(), forced: true }));
      return { published: [item.id], mediaId };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return runDue(items, now, deps, dueOptions(env));
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json" } });

/** Datos para un panel propio (solo lectura). Pide la misma clave que el resto de rutas de control: `Authorization: Bearer <ADMIN_SECRET>`. */
async function handlePanelApi(request: Request, env: Env, url: URL): Promise<Response> {
  const origin = request.headers.get("origin");
  const allowedOrigins = (env.PANEL_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  const allowed = origin !== null && allowedOrigins.includes(origin);
  const cors: Record<string, string> = allowed
    ? { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization", "access-control-allow-methods": "GET, OPTIONS", vary: "origin" }
    : {};
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...cors } });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (!env.ADMIN_SECRET || request.headers.get("authorization") !== `Bearer ${env.ADMIN_SECRET}`) return reply({ error: "No autorizado" }, 401);
  if (url.pathname === "/api/overview" && request.method === "GET") {
    const store = new KvStore(env.STATE);
    const now = new Date();
    const state = await loadState(store);
    return reply(await buildOverview(items, now, state, store, { dryRun: isDryRun(env), imageBase: env.PUBLIC_BASE_URL, due: dueOptions(env) }));
  }
  return reply({ error: "No existe" }, 404);
}

export default {
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    const now = new Date();
    const store = new KvStore(env.STATE);
    try {
      await maybeRefreshToken(env, store, now);
    } catch (err) {
      console.error("No se pudo renovar el token de Instagram", err);
      await store.put("last-error", JSON.stringify({ at: now.toISOString(), error: `Renovación del token: ${err instanceof Error ? err.message : String(err)}` }));
    }
    await run(env, now);
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return handlePanelApi(request, env, url);
    // Destino de la autorización de Instagram (inicio de sesión empresarial): solo enseña un aviso. El código que viaja en la
    // dirección NO se lee aquí: se canjea a mano con scripts/connect-instagram.sh y solo sirve una vez.
    if (url.pathname === "/oauth") {
      return new Response("<!doctype html><meta charset=utf-8><title>Instagram</title><body style=\"font:18px system-ui;padding:40px\"><h1>Autorización recibida</h1><p>Ya puedes cerrar esta pestaña.</p></body>", { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    // Solo se llega aquí para las rutas de control (el resto son las imágenes, que sirven los assets).
    if (!env.ADMIN_SECRET || request.headers.get("authorization") !== `Bearer ${env.ADMIN_SECRET}`) return new Response("Not found", { status: 404 });
    const store = new KvStore(env.STATE);
    const now = new Date();

    if (url.pathname === "/status" && request.method === "GET") {
      const state = await loadState(store);
      const rows = statusOf(items, now, state, dueOptions(env));
      const count = (s: string) => rows.filter((r) => r.status === s).length;
      return json({
        dryRun: isDryRun(env),
        now: now.toISOString(),
        problems: validateSchedule(items),
        counts: { total: rows.length, published: count("published"), due: count("due"), early: count("early"), failed: count("failed"), late: count("late"), sticker: count("sticker"), hold: count("hold") },
        next: rows.filter((r) => r.status === "early").slice(0, 8),
        failed: rows.filter((r) => r.status === "failed"),
        lastRun: JSON.parse((await store.get("last-run")) ?? "null"),
        lastError: JSON.parse((await store.get("last-error")) ?? "null"),
      });
    }
    if (url.pathname === "/run" && request.method === "POST") return json(await run(env, now));
    if (url.pathname === "/publish" && request.method === "POST") return json(await run(env, now, { id: url.searchParams.get("id") ?? "" }));
    if (url.pathname === "/retry" && request.method === "POST") {
      const id = url.searchParams.get("id") ?? "";
      await env.STATE.delete(`failed:${id}`);
      await env.STATE.delete(`attempts:${id}`);
      return json({ ok: true });
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
