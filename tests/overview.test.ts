import { describe, expect, it, vi } from "vitest";
import worker, { Env } from "../src/index";
import { buildOverview } from "../src/overview";
import { item, MemoryStore } from "./helpers";

class FakeKv {
  data = new Map<string, string>();
  get = async (k: string) => this.data.get(k) ?? null;
  put = async (k: string, v: string) => void this.data.set(k, v);
  list = async ({ prefix }: { prefix?: string }) => ({ keys: [...this.data.keys()].filter((k) => k.startsWith(prefix ?? "")).map((name) => ({ name })), list_complete: true });
}
const env = (): Env => ({ ASSETS: { fetch: async () => new Response("img") } as unknown as Fetcher, STATE: new FakeKv() as unknown as KVNamespace, PUBLIC_BASE_URL: "https://ig.test" });
const envWithSecret = (): Env => ({ ...env(), ADMIN_SECRET: "clave", PANEL_ORIGINS: "https://panel.example" });

describe("buildOverview", () => {
  const now = new Date("2026-10-29T12:00:00Z");

  it("ordena por fecha, cuenta por estado y da las imágenes con su dirección pública", async () => {
    const store = new MemoryStore();
    await store.put("published:a", JSON.stringify({ mediaId: "1", at: "2026-10-29T11:01:00Z" }));
    const items = [
      item({ id: "c", at: "2026-10-30T10:00:00Z", files: ["c-1.jpg", "c-2.jpg"], kind: "carousel" }),
      item({ id: "a", at: "2026-10-29T11:00:00Z" }),
      item({ id: "b", at: "2026-10-29T13:00:00Z", hold: true, note: "espera" }),
    ];
    const o = await buildOverview(items, now, { published: new Set(["a"]), failed: new Set() }, store, { dryRun: false, imageBase: "https://ig.test" });
    expect(o.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(o.counts).toMatchObject({ total: 3, published: 1, hold: 1, early: 1 });
    expect(o.items[0]).toMatchObject({ status: "published", publishedAt: "2026-10-29T11:01:00Z" });
    expect(o.items[2]!.images).toEqual(["https://ig.test/img/c-1.jpg", "https://ig.test/img/c-2.jpg"]);
    expect(o.items[1]).toMatchObject({ hold: true, note: "espera" });
  });

  it("de un fallo enseña el motivo y los intentos", async () => {
    const store = new MemoryStore();
    await store.put("failed:x", JSON.stringify({ at: "2026-10-29T11:30:00Z", error: "token caducado" }));
    await store.put("attempts:x", "3");
    const o = await buildOverview([item({ id: "x", at: "2026-10-29T11:00:00Z" })], now, { published: new Set(), failed: new Set(["x"]) }, store, { dryRun: true, imageBase: "https://ig.test" });
    expect(o.items[0]).toMatchObject({ status: "failed", error: "token caducado", attempts: 3 });
    expect(o.dryRun).toBe(true);
  });

  it("no lee más del KV de lo que permite el límite de la petición", async () => {
    const store = new MemoryStore();
    const get = vi.spyOn(store, "get");
    const items = Array.from({ length: 80 }, (_, i) => item({ id: `p${i}`, at: new Date(now.getTime() - i * 60_000).toISOString() }));
    await buildOverview(items, now, { published: new Set(items.map((i) => i.id)), failed: new Set() }, store, { dryRun: false, imageBase: "https://ig.test" });
    expect(get.mock.calls.length).toBeLessThanOrEqual(35);
  });
});

describe("/api/overview", () => {
  const ask = (headers: Record<string, string> = {}, method = "GET") => worker.fetch(new Request("https://ig.test/api/overview", { method, headers }), envWithSecret());

  it("sin la clave responde 401, sin CORS para otros orígenes", async () => {
    const res = await ask({ authorization: "Bearer otra", origin: "https://malo.example" });
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect((await ask()).status).toBe(401);
  });

  it("sin ADMIN_SECRET configurado nadie entra", async () => {
    const res = await worker.fetch(new Request("https://ig.test/api/overview", { headers: { authorization: "Bearer " } }), env());
    expect(res.status).toBe(401);
  });

  it("con la clave entrega el calendario y permite el origen del panel", async () => {
    const res = await ask({ authorization: "Bearer clave", origin: "https://panel.example" });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://panel.example");
    const body = (await res.json()) as { items: unknown[]; counts: { total: number } };
    expect(body.counts.total).toBe(body.items.length);
  });

  it("contesta al preflight del panel sin pedir clave", async () => {
    const res = await ask({ origin: "https://panel.example" }, "OPTIONS");
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toBe("authorization");
  });
});
