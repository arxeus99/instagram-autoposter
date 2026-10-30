import { Store } from "../src/publisher";
import { ScheduleItem } from "../src/schedule";

export class MemoryStore implements Store {
  data = new Map<string, string>();
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async put(key: string, value: string) {
    this.data.set(key, value);
  }
  async list(prefix: string) {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}

export const item = (over: Partial<ScheduleItem> = {}): ScheduleItem => ({
  id: "d01-post",
  kind: "post",
  at: "2026-10-28T19:00:00.000Z",
  files: ["d01-post-1.jpg"],
  caption: "Hola #ejemplo",
  ...over,
});

/** Instagram simulado: guarda las llamadas y responde como la API real. */
export function fakeInstagram(opts: { failOn?: (url: string, body: string) => Response | null; statuses?: string[] } = {}) {
  const calls: Array<{ method: string; url: string; body: string }> = [];
  let n = 0;
  const statuses = [...(opts.statuses ?? [])];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? String(init.body) : "";
    calls.push({ method: init?.method ?? "GET", url, body });
    const failure = opts.failOn?.(url, body);
    if (failure) return failure;
    if (url.includes("status_code")) return Response.json({ status_code: statuses.shift() ?? "FINISHED", id: "x" });
    if (url.endsWith("/media_publish")) return Response.json({ id: `media-${++n}` });
    return Response.json({ id: `container-${++n}` });
  }) as typeof fetch;
  return { calls, fetchImpl };
}
