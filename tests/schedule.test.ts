import { describe, expect, it } from "vitest";
import { madridToUtc } from "../src/time";
import { classify, dueItems, validateSchedule } from "../src/schedule";
import { item } from "./helpers";

const empty = () => ({ published: new Set<string>(), failed: new Set<string>() });

describe("madridToUtc", () => {
  it("usa UTC+1 en invierno y UTC+2 en verano", () => {
    expect(madridToUtc("2026-11-10", "20:00").toISOString()).toBe("2026-11-10T19:00:00.000Z");
    expect(madridToUtc("2026-07-10", "20:00").toISOString()).toBe("2026-07-10T18:00:00.000Z");
  });

  it("respeta el cambio de hora (el 25 de octubre de 2026 se retrasa el reloj)", () => {
    expect(madridToUtc("2026-10-24", "20:00").toISOString()).toBe("2026-10-24T18:00:00.000Z");
    expect(madridToUtc("2026-10-25", "20:00").toISOString()).toBe("2026-10-25T19:00:00.000Z");
  });
});

describe("classify / dueItems", () => {
  const now = new Date("2026-10-28T19:05:00Z");

  it("publica lo que ya toca y espera lo que no", () => {
    expect(classify(item(), now, empty())).toBe("due");
    expect(classify(item({ at: "2026-10-28T20:00:00Z" }), now, empty())).toBe("early");
  });

  it("no repite lo ya publicado ni reintenta lo que se rindió", () => {
    expect(classify(item(), now, { published: new Set(["d01-post"]), failed: new Set() })).toBe("published");
    expect(classify(item(), now, { published: new Set(), failed: new Set(["d01-post"]) })).toBe("failed");
  });

  it("respeta la marca de espera y no publica historias con pegatina (saldrían sin ella)", () => {
    expect(classify(item({ hold: true }), now, empty())).toBe("hold");
    const poll = item({ id: "d01-story-2", kind: "story", needsSticker: true });
    expect(classify(poll, now, empty())).toBe("sticker");
    expect(classify(poll, now, empty(), { maxLatePostMs: 1e9, maxLateStoryMs: 1e9, includeStickerStories: true })).toBe("due");
  });

  it("si el servicio estuvo parado, un post aún se publica horas después pero una historia no", () => {
    const later = new Date("2026-10-29T02:30:00Z"); // 7 h tarde
    expect(classify(item(), later, empty())).toBe("due");
    expect(classify(item({ kind: "story" }), later, empty())).toBe("late");
    expect(classify(item({ kind: "story" }), new Date("2026-10-28T23:00:00Z"), empty())).toBe("due"); // 4 h tarde: aún sirve
    expect(classify(item(), new Date("2026-10-30T12:00:00Z"), empty())).toBe("late");
  });

  it("ordena por hora, lo más antiguo primero", () => {
    const list = [item({ id: "b", at: "2026-10-28T18:30:00Z" }), item({ id: "a", at: "2026-10-28T18:00:00Z" })];
    expect(dueItems(list, now, empty()).map((i) => i.id)).toEqual(["a", "b"]);
  });
});

describe("validateSchedule", () => {
  it("acepta un calendario correcto", () => {
    expect(validateSchedule([item(), item({ id: "c", kind: "carousel", files: ["a.jpg", "b.jpg"] })])).toEqual([]);
  });

  it("detecta lo que haría fallar la publicación", () => {
    const p = validateSchedule([
      item(),
      item(), // id repetido
      item({ id: "x1", files: [] }),
      item({ id: "x2", kind: "carousel", files: ["a.jpg"] }),
      item({ id: "x3", files: ["a.png"] }),
      item({ id: "x4", caption: "x".repeat(2300) }),
      item({ id: "x5", caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ") }),
      item({ id: "x6", at: "ayer" }),
    ]);
    expect(p.join("\n")).toMatch(/d01-post: id repetido/);
    expect(p.join("\n")).toMatch(/x1: sin imágenes/);
    expect(p.join("\n")).toMatch(/x2: un carrusel lleva de 2 a 10/);
    expect(p.join("\n")).toMatch(/x3: Instagram solo admite JPEG/);
    expect(p.join("\n")).toMatch(/x4: el texto supera/);
    expect(p.join("\n")).toMatch(/x5: más de 30 hashtags/);
    expect(p.join("\n")).toMatch(/x6: fecha no válida/);
  });
});

describe("reels en el calendario", () => {
  const base = { id: "r1", kind: "reel" as const, at: "2026-12-03T09:30:00Z", files: ["sorteo.mp4"], caption: "Hola #magic" };
  it("un reel con un MP4 es válido", () => {
    expect(validateSchedule([base])).toEqual([]);
  });
  it("un reel necesita un único MP4", () => {
    expect(validateSchedule([{ ...base, files: ["a.jpg"] }])[0]).toContain("MP4");
    expect(validateSchedule([{ ...base, files: ["a.mp4", "b.mp4"] }])[0]).toContain("2 archivos");
  });
  it("un MP4 no vale en un post", () => {
    expect(validateSchedule([{ ...base, kind: "post" as const }])[0]).toContain("JPEG");
  });
});
