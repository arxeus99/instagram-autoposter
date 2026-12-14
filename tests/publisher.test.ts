import { describe, expect, it } from "vitest";
import { GraphClient } from "../src/graph";
import { runDue, publishItem, MAX_ATTEMPTS } from "../src/publisher";
import { fakeInstagram, item, MemoryStore } from "./helpers";

const NOW = new Date("2026-10-28T19:05:00Z");
const imageUrl = (f: string) => `https://ig.test/img/${f}`;
const setup = (opts: Parameters<typeof fakeInstagram>[0] = {}, dryRun = false) => {
  const ig = fakeInstagram(opts);
  const store = new MemoryStore();
  const graph = new GraphClient({ userId: "1789", token: "tok", fetch: ig.fetchImpl, sleep: async () => undefined });
  return { ig, store, deps: { graph, store, imageUrl, dryRun } };
};

describe("publishItem", () => {
  it("publica un post: crea el contenedor con su texto, espera y publica", async () => {
    const { ig, deps } = setup();
    await publishItem(item(), deps);
    const [create, status, publish] = ig.calls;
    expect(create!.url).toContain("/1789/media");
    expect(create!.body).toContain("image_url=https%3A%2F%2Fig.test%2Fimg%2Fd01-post-1.jpg");
    expect(create!.body).toContain("caption=Hola");
    expect(status!.url).toContain("status_code");
    expect(publish!.url).toContain("/1789/media_publish");
    expect(publish!.body).toContain("creation_id=container-1");
  });

  it("publica una historia como STORIES y sin texto", async () => {
    const { ig, deps } = setup();
    await publishItem(item({ kind: "story", caption: "" }), deps);
    expect(ig.calls[0]!.body).toContain("media_type=STORIES");
    expect(ig.calls[0]!.body).not.toContain("caption");
  });

  it("publica un carrusel: un elemento por imagen, luego el carrusel con sus hijos en orden", async () => {
    const { ig, deps } = setup();
    await publishItem(item({ kind: "carousel", files: ["a.jpg", "b.jpg", "c.jpg"] }), deps);
    const creates = ig.calls.filter((c) => c.method === "POST" && c.url.endsWith("/media"));
    expect(creates).toHaveLength(4);
    expect(creates.slice(0, 3).every((c) => c.body.includes("is_carousel_item=true"))).toBe(true);
    expect(creates[3]!.body).toContain("media_type=CAROUSEL");
    expect(decodeURIComponent(creates[3]!.body)).toContain("children=container-1,container-2,container-3");
    expect(ig.calls.at(-1)!.url).toContain("media_publish");
  });

  it("espera a que Instagram termine de procesar", async () => {
    const { ig, deps } = setup({ statuses: ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"] });
    await publishItem(item(), deps);
    expect(ig.calls.filter((c) => c.url.includes("status_code"))).toHaveLength(3);
  });

  it("falla si Instagram no puede procesar la imagen", async () => {
    const { deps } = setup({ statuses: ["ERROR"] });
    await expect(publishItem(item(), deps)).rejects.toThrow(/no pudo procesar/);
  });
});

describe("runDue", () => {
  it("publica lo que toca, lo anota y no lo vuelve a publicar en la siguiente pasada", async () => {
    const { ig, store, deps } = setup();
    const first = await runDue([item()], NOW, deps);
    expect(first.published).toEqual(["d01-post"]);
    expect(store.data.get("published:d01-post")).toContain("media-");
    const calls = ig.calls.length;
    const second = await runDue([item()], new Date(NOW.getTime() + 600_000), deps);
    expect(second.published).toEqual([]);
    expect(ig.calls.length).toBe(calls);
  });

  it("en simulacro no llama a Instagram ni anota nada", async () => {
    const { ig, store, deps } = setup({}, true);
    const r = await runDue([item()], NOW, deps);
    expect(r.wouldPublish).toEqual(["d01-post"]);
    expect(ig.calls).toHaveLength(0);
    expect([...store.data.keys()].some((k) => k.startsWith("published:"))).toBe(false);
  });

  it("reintenta un fallo y se rinde tras varios intentos sin tocar el resto", async () => {
    const { store, deps } = setup({ failOn: (url) => (url.endsWith("/media") ? Response.json({ error: { message: "Imagen no accesible", code: 9004 } }, { status: 400 }) : null) });
    const list = [item(), item({ id: "d01-story-1", kind: "story", at: "2026-10-28T19:01:00Z" })];
    for (let i = 0; i < MAX_ATTEMPTS; i++) await runDue(list, new Date(NOW.getTime() + i * 600_000), deps);
    expect(store.data.has("failed:d01-post")).toBe(true);
    expect(store.data.has("failed:d01-story-1")).toBe(true);
    const after = await runDue(list, new Date(NOW.getTime() + 9 * 600_000), deps);
    expect(after.failed).toEqual([]); // ya no se reintenta
  });

  it("con el token caducado se para sin marcar nada como fallido para siempre", async () => {
    const { store, deps } = setup({ failOn: () => Response.json({ error: { message: "Session has expired", code: 190 } }, { status: 401 }) });
    const r = await runDue([item(), item({ id: "otro", at: "2026-10-28T19:02:00Z" })], NOW, deps);
    expect(r.stoppedBy).toBe("auth");
    expect(r.failed).toHaveLength(1); // no insiste con el siguiente
    expect(store.data.has("failed:d01-post")).toBe(false);
    expect(store.data.get("last-error")).toContain("Session has expired");
  });

  it("se detiene al agotar el presupuesto de peticiones y sigue en la siguiente pasada", async () => {
    const { deps } = setup();
    const big = Array.from({ length: 6 }, (_, i) => item({ id: `c${i}`, kind: "carousel", files: ["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg"], at: `2026-10-28T19:0${i}:00Z` }));
    const r = await runDue(big, new Date("2026-10-28T19:30:00Z"), deps);
    expect(r.stoppedBy).toBe("budget");
    expect(r.published.length).toBeGreaterThan(0);
    expect(r.published.length).toBeLessThan(6);
  });
});

describe("reels", () => {
  it("publica un reel: contenedor REELS con la dirección del vídeo y su texto, espera y publica", async () => {
    const { ig, deps } = setup();
    await publishItem(item({ kind: "reel", files: ["sorteo.mp4"], caption: "Sorteo" }), deps);
    const [create, status, publish] = ig.calls;
    expect(create!.body).toContain("media_type=REELS");
    expect(create!.body).toContain("video_url=https%3A%2F%2Fig.test%2Fimg%2Fsorteo.mp4");
    expect(create!.body).toContain("caption=Sorteo");
    expect(create!.body).toContain("share_to_feed=true");
    expect(create!.body).not.toContain("image_url");
    expect(status!.url).toContain("status_code");
    expect(publish!.url).toContain("media_publish");
  });

  it("espera a que Instagram procese el vídeo antes de publicar", async () => {
    const { ig, deps } = setup({ statuses: ["IN_PROGRESS", "IN_PROGRESS", "FINISHED"] });
    await publishItem(item({ kind: "reel", files: ["sorteo.mp4"] }), deps);
    expect(ig.calls.filter((c) => c.url.includes("status_code"))).toHaveLength(3);
    expect(ig.calls.at(-1)!.url).toContain("media_publish");
  });
});
