export type Kind = "post" | "carousel" | "story" | "reel";

export interface ScheduleItem {
  id: string;
  kind: Kind;
  /** Instante de publicación (UTC, ISO). */
  at: string;
  /** Rutas de los archivos dentro de /img: JPEG para posts (1), carruseles (2 a 10) e historias (1); un MP4 (H.264 + AAC, vertical, de 3 a 90 s) para un reel. */
  files: string[];
  caption: string;
  /** La historia necesita una pegatina (encuesta, preguntas…) que la API de Instagram no permite añadir. */
  needsSticker?: boolean;
  /** No se publica hasta quitar esta marca (p. ej. un post que depende de algo aún sin hacer). */
  hold?: boolean;
  note?: string | null;
}

export interface DueOptions {
  /** Hasta cuánto después de su hora todavía se publica un post o carrusel (si el servicio estuvo parado). */
  maxLatePostMs: number;
  /** Las historias caducan a las 24 h: una historia muy tardía ya no tiene sentido. */
  maxLateStoryMs: number;
  /** Publicar también las historias con pegatina (saldrían sin la pegatina: normalmente no interesa). */
  includeStickerStories: boolean;
}

export const DEFAULT_DUE: DueOptions = {
  maxLatePostMs: 18 * 3_600_000,
  maxLateStoryMs: 6 * 3_600_000,
  includeStickerStories: false,
};

export type SkipReason = "published" | "failed" | "hold" | "sticker" | "early" | "late";

export function classify(item: ScheduleItem, now: Date, state: { published: Set<string>; failed: Set<string> }, opts: DueOptions = DEFAULT_DUE): "due" | SkipReason {
  if (state.published.has(item.id)) return "published";
  if (state.failed.has(item.id)) return "failed";
  if (item.hold) return "hold";
  if (item.needsSticker && !opts.includeStickerStories) return "sticker";
  const at = new Date(item.at).getTime();
  if (at > now.getTime()) return "early";
  const limit = item.kind === "story" ? opts.maxLateStoryMs : opts.maxLatePostMs;
  return now.getTime() - at > limit ? "late" : "due";
}

/** Elementos que toca publicar ahora, el más antiguo primero. */
export function dueItems(items: ScheduleItem[], now: Date, state: { published: Set<string>; failed: Set<string> }, opts: DueOptions = DEFAULT_DUE): ScheduleItem[] {
  return items
    .filter((i) => classify(i, now, state, opts) === "due")
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

/** Comprueba que el calendario es publicable (imágenes, tamaños de carrusel, ids únicos…) para no descubrirlo a la hora de publicar. */
export function validateSchedule(items: ScheduleItem[]): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const i of items) {
    if (ids.has(i.id)) problems.push(`${i.id}: id repetido`);
    ids.add(i.id);
    if (Number.isNaN(new Date(i.at).getTime())) problems.push(`${i.id}: fecha no válida`);
    if (i.files.length === 0) problems.push(`${i.id}: sin imágenes`);
    if (i.kind === "carousel" && (i.files.length < 2 || i.files.length > 10)) problems.push(`${i.id}: un carrusel lleva de 2 a 10 imágenes`);
    if ((i.kind === "post" || i.kind === "story" || i.kind === "reel") && i.files.length !== 1) problems.push(`${i.id}: ${i.kind} con ${i.files.length} archivos`);
    if (i.kind !== "story" && i.caption.length > 2200) problems.push(`${i.id}: el texto supera los 2200 caracteres`);
    if (i.kind !== "story" && (i.caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > 30) problems.push(`${i.id}: más de 30 hashtags`);
    if (i.kind === "reel" ? i.files.some((f) => !/\.mp4$/i.test(f)) : i.files.some((f) => !/\.jpe?g$/i.test(f))) problems.push(`${i.id}: ${i.kind === "reel" ? "un reel necesita un MP4" : "Instagram solo admite JPEG"}`);
  }
  return problems;
}
