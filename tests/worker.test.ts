import { describe, expect, it, vi } from "vitest";
import worker, { Env, maybeRefreshToken } from "../src/index";
import { MemoryStore } from "./helpers";

class FakeKv {
  data = new Map<string, string>();
  get = async (k: string) => this.data.get(k) ?? null;
  put = async (k: string, v: string) => void this.data.set(k, v);
  delete = async (k: string) => void this.data.delete(k);
  list = async ({ prefix }: { prefix?: string }) => ({ keys: [...this.data.keys()].filter((k) => k.startsWith(prefix ?? "")).map((name) => ({ name })), list_complete: true });
}

const env = (over: Partial<Env> = {}): Env => ({ ASSETS: { fetch: async () => new Response("img") } as unknown as Fetcher, STATE: new FakeKv() as unknown as KVNamespace, PUBLIC_BASE_URL: "https://ig.test", ...over });

describe("endpoints de control", () => {
  it("no existen sin ADMIN_SECRET ni con la clave equivocada", async () => {
    expect((await worker.fetch(new Request("https://ig.test/status"), env())).status).toBe(404);
    expect((await worker.fetch(new Request("https://ig.test/status", { headers: { authorization: "Bearer mala" } }), env({ ADMIN_SECRET: "buena" }))).status).toBe(404);
  });

  it("/status informa del estado, del simulacro y de los problemas del calendario", async () => {
    const res = await worker.fetch(new Request("https://ig.test/status", { headers: { authorization: "Bearer buena" } }), env({ ADMIN_SECRET: "buena" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { dryRun: boolean; counts: { total: number }; problems: string[] };
    expect(body.dryRun).toBe(true); // por defecto es simulacro
    expect(body.problems).toEqual([]);
    expect(body.counts.total).toBeGreaterThanOrEqual(0);
  });

  it("DRY_RUN solo se desactiva con el valor exacto «false»", async () => {
    const ask = async (dry?: string) => ((await (await worker.fetch(new Request("https://ig.test/status", { headers: { authorization: "Bearer k" } }), env({ ADMIN_SECRET: "k", DRY_RUN: dry }))).json()) as { dryRun: boolean }).dryRun;
    expect(await ask(undefined)).toBe(true);
    expect(await ask("true")).toBe(true);
    expect(await ask("no")).toBe(true);
    expect(await ask("false")).toBe(false);
  });

  it("publicar de verdad sin token da error claro en vez de intentarlo", async () => {
    const res = await worker.fetch(new Request("https://ig.test/run", { method: "POST", headers: { authorization: "Bearer k" } }), env({ ADMIN_SECRET: "k", DRY_RUN: "false" }));
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("IG_ACCESS_TOKEN") });
  });
});

describe("renovación del token", () => {
  const NOW = new Date("2026-11-30T10:00:00Z");

  it("no hace nada sin token", async () => {
    expect(await maybeRefreshToken(env(), new MemoryStore(), NOW)).toBe("no-token");
  });

  it("la primera vez da el token por recién generado y no lo renueva todavía", async () => {
    const store = new MemoryStore();
    expect(await maybeRefreshToken(env({ IG_ACCESS_TOKEN: "t1" }), store, NOW)).toBe("fresh");
    expect(store.data.get("token-refreshed-at")).toBe(NOW.toISOString());
  });

  it("pasados 30 días lo renueva y guarda el nuevo", async () => {
    const store = new MemoryStore();
    store.data.set("token-refreshed-at", "2026-10-20T10:00:00.000Z");
    const fetchImpl = vi.fn(async () => Response.json({ access_token: "t2", expires_in: 5_184_000 })) as unknown as typeof fetch;
    expect(await maybeRefreshToken(env({ IG_ACCESS_TOKEN: "t1" }), store, NOW, fetchImpl)).toBe("renewed");
    expect(store.data.get("ig-token")).toBe("t2");
    expect(String((fetchImpl as unknown as { mock: { calls: string[][] } }).mock.calls[0]![0])).toContain("refresh_access_token");
  });
});
