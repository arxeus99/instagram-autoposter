import { classify, DueOptions, ScheduleItem, DEFAULT_DUE } from "./schedule";
import { Store, State } from "./publisher";

/** Una fila del panel: el elemento del calendario con su estado y lo que se sabe de su publicación. */
export interface OverviewItem {
  id: string;
  kind: ScheduleItem["kind"];
  at: string;
  status: ReturnType<typeof classify>;
  /** Direcciones públicas de las imágenes, listas para mostrarlas. */
  images: string[];
  caption: string;
  needsSticker: boolean;
  hold: boolean;
  note: string | null;
  attempts: number;
  /** Cuándo se publicó, si se sabe (solo se consulta en lo reciente: el KV gratuito limita las lecturas por petición). */
  publishedAt: string | null;
  error: string | null;
}

export interface Overview {
  dryRun: boolean;
  now: string;
  counts: Record<string, number>;
  lastRun: unknown;
  lastError: unknown;
  items: OverviewItem[];
}

const DETAIL_BUDGET = 30;
const RECENT_MS = 48 * 3_600_000;
const parse = (raw: string | null): Record<string, unknown> | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
};

export async function buildOverview(
  items: ScheduleItem[],
  now: Date,
  state: State,
  store: Store,
  opts: { dryRun: boolean; imageBase: string; due?: DueOptions },
): Promise<Overview> {
  const due = opts.due ?? DEFAULT_DUE;
  let budget = DETAIL_BUDGET;
  const rows: OverviewItem[] = [];
  for (const item of [...items].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())) {
    const status = classify(item, now, state, due);
    let publishedAt: string | null = null;
    let error: string | null = null;
    let attempts = 0;
    const recent = Math.abs(new Date(item.at).getTime() - now.getTime()) < RECENT_MS;
    if (status === "failed" && budget > 1) {
      budget -= 2;
      error = (parse(await store.get(`failed:${item.id}`))?.error as string | undefined) ?? null;
      attempts = Number((await store.get(`attempts:${item.id}`)) ?? "0");
    } else if (status === "published" && recent && budget > 0) {
      budget -= 1;
      publishedAt = (parse(await store.get(`published:${item.id}`))?.at as string | undefined) ?? null;
    }
    rows.push({
      id: item.id,
      kind: item.kind,
      at: item.at,
      status,
      images: item.files.map((f) => `${opts.imageBase}/img/${f}`),
      caption: item.caption,
      needsSticker: Boolean(item.needsSticker),
      hold: Boolean(item.hold),
      note: item.note ?? null,
      attempts,
      publishedAt,
      error,
    });
  }
  const counts: Record<string, number> = { total: rows.length };
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return {
    dryRun: opts.dryRun,
    now: now.toISOString(),
    counts,
    lastRun: parse(await store.get("last-run")),
    lastError: parse(await store.get("last-error")),
    items: rows,
  };
}
