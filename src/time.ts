const TIME_ZONE = "Europe/Madrid";

/** Diferencia (ms) entre la hora de pared de Madrid y UTC en un instante dado. */
function offsetMs(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** "2026-10-28" + "20:00" en hora de Madrid → instante UTC (respeta el cambio de hora). */
export function madridToUtc(date: string, time: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wallAsUtc = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  let guess = wallAsUtc - offsetMs(new Date(wallAsUtc));
  guess = wallAsUtc - offsetMs(new Date(guess));
  return new Date(guess);
}
