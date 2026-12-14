import { GraphClient, GraphError } from "./graph";
import { classify, DEFAULT_DUE, DueOptions, dueItems, ScheduleItem } from "./schedule";

/** Almacén clave-valor mínimo (KV de Cloudflare en producción). */
export interface Store {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export interface PublishDeps {
  graph: GraphClient;
  store: Store;
  /** URL pública de una imagen (Instagram la descarga desde ahí). */
  imageUrl: (file: string) => string;
  dryRun: boolean;
  log?: (msg: string) => void;
}

export const MAX_ATTEMPTS = 3;
// Los Workers gratuitos permiten 50 peticiones por ejecución: se deja margen.
const REQUEST_BUDGET = 38;

export interface State {
  published: Set<string>;
  failed: Set<string>;
}

export async function loadState(store: Store): Promise<State> {
  const [published, failed] = await Promise.all([store.list("published:"), store.list("failed:")]);
  return { published: new Set(published.map((k) => k.slice("published:".length))), failed: new Set(failed.map((k) => k.slice("failed:".length))) };
}

/** Publica un elemento en Instagram y devuelve el id del medio publicado. */
export async function publishItem(item: ScheduleItem, deps: Pick<PublishDeps, "graph" | "imageUrl">): Promise<string> {
  const { graph, imageUrl } = deps;
  if (item.kind === "carousel") {
    const children: string[] = [];
    for (const file of item.files) children.push(await graph.createImage({ imageUrl: imageUrl(file), carouselItem: true }));
    for (const child of children) await graph.waitUntilReady(child);
    const container = await graph.createCarousel(children, item.caption);
    await graph.waitUntilReady(container);
    return graph.publish(container);
  }
  if (item.kind === "reel") {
    const container = await graph.createReel({ videoUrl: imageUrl(item.files[0]!), caption: item.caption });
    await graph.waitUntilReady(container, 20, 5000);
    return graph.publish(container);
  }
  const container = await graph.createImage({ imageUrl: imageUrl(item.files[0]!), caption: item.kind === "post" ? item.caption : undefined, story: item.kind === "story" });
  await graph.waitUntilReady(container);
  return graph.publish(container);
}

export interface RunResult {
  published: string[];
  failed: Array<{ id: string; error: string }>;
  wouldPublish: string[];
  stoppedBy?: "auth" | "budget";
}

/** Una pasada del cron: publica lo que toque, dejando constancia para no repetirlo nunca. */
export async function runDue(items: ScheduleItem[], now: Date, deps: PublishDeps, opts: DueOptions = DEFAULT_DUE): Promise<RunResult> {
  const log = deps.log ?? (() => undefined);
  const state = await loadState(deps.store);
  const result: RunResult = { published: [], failed: [], wouldPublish: [] };

  for (const item of dueItems(items, now, state, opts)) {
    if (deps.dryRun) {
      log(`[simulacro] publicaría ${item.id} (${item.kind})`);
      result.wouldPublish.push(item.id);
      continue;
    }
    if (deps.graph.requests >= REQUEST_BUDGET) {
      result.stoppedBy = "budget"; // el resto, en la siguiente pasada
      break;
    }
    const attempts = Number((await deps.store.get(`attempts:${item.id}`)) ?? "0") + 1;
    await deps.store.put(`attempts:${item.id}`, String(attempts));
    try {
      const mediaId = await publishItem(item, deps);
      // Se anota antes que nada: si algo falla después, nunca se publica dos veces.
      await deps.store.put(`published:${item.id}`, JSON.stringify({ mediaId, at: now.toISOString() }));
      result.published.push(item.id);
      log(`publicado ${item.id} → ${mediaId}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result.failed.push({ id: item.id, error: message });
      log(`error en ${item.id}: ${message}`);
      if (err instanceof GraphError && err.isAuthError) {
        result.stoppedBy = "auth"; // con el token roto no tiene sentido seguir
        await deps.store.put("last-error", JSON.stringify({ at: now.toISOString(), id: item.id, error: message }));
        break;
      }
      if (attempts >= MAX_ATTEMPTS) await deps.store.put(`failed:${item.id}`, JSON.stringify({ at: now.toISOString(), error: message }));
    }
  }
  await deps.store.put("last-run", JSON.stringify({ at: now.toISOString(), ...result }));
  return result;
}

export interface StatusRow {
  id: string;
  kind: string;
  at: string;
  status: "due" | "published" | "failed" | "hold" | "sticker" | "early" | "late";
}

export function statusOf(items: ScheduleItem[], now: Date, state: State, opts: DueOptions = DEFAULT_DUE): StatusRow[] {
  return items.map((i) => ({ id: i.id, kind: i.kind, at: i.at, status: classify(i, now, state, opts) }));
}
