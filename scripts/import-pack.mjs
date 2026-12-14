// Importa el paquete de contenido (una carpeta con las imágenes y un manifest.json, ver README) y deja listo
// el Worker: convierte las imágenes a JPEG (Instagram no admite PNG) y escribe src/schedule.json.
//
//   npm run import -- /ruta/al/paquete [/otro/paquete…] [--hold=d04-post,d29-post]
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("--"));
const packDirs = args.filter((a) => !a.startsWith("--"));
if (packDirs.length === 0) {
  console.error("Uso: npm run import -- /ruta/al/paquete [--hold=id1,id2]");
  process.exit(1);
}
const hold = new Set((flags.find((f) => f.startsWith("--hold="))?.slice(7) ?? "").split(",").filter(Boolean));
const manifest = packDirs.flatMap((dir) => JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")).map((item) => ({ ...item, dir })));

// Offset de Madrid para una fecha y hora de pared (respeta el cambio de hora).
function madridToUtc(date, time) {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const offset = (at) => {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at);
    const g = (t) => Number(p.find((x) => x.type === t).value);
    return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - Math.floor(at.getTime() / 1000) * 1000;
  };
  let guess = wall - offset(new Date(wall));
  guess = wall - offset(new Date(guess));
  return new Date(guess);
}

const imgDir = path.join(root, "assets", "img");
rmSync(imgDir, { recursive: true, force: true });
mkdirSync(imgDir, { recursive: true });

const schedule = manifest.map((item) => {
  const files = item.files.map((file, i) => {
    const name = `${item.id}-${i + 1}.${item.kind === "reel" ? "mp4" : "jpg"}`;
    const src = path.join(item.dir, file);
    if (!existsSync(src)) throw new Error(`Falta el archivo ${src}`);
    if (item.kind === "reel" && !/\.mp4$/i.test(src)) throw new Error(`${item.id}: un reel necesita un MP4`);
    // sips viene con macOS; los JPEG y los vídeos MP4 se copian tal cual.
    if (/\.(jpe?g|mp4)$/i.test(src)) copyFileSync(src, path.join(imgDir, name));
    else execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "92", src, "--out", path.join(imgDir, name)], { stdio: "ignore" });
    return name;
  });
  return {
    id: item.id,
    kind: item.kind,
    at: madridToUtc(item.date, item.time).toISOString(),
    files,
    caption: item.caption ?? "",
    ...(item.needsSticker ? { needsSticker: true } : {}),
    ...(hold.has(item.id) || item.hold ? { hold: true } : {}),
    ...(item.note ? { note: item.note } : {}),
  };
});
schedule.sort((a, b) => a.at.localeCompare(b.at));
writeFileSync(path.join(root, "src", "schedule.json"), JSON.stringify(schedule, null, 1));
console.log(`${schedule.length} elementos (${schedule.filter((s) => s.kind === "story").length} historias) → src/schedule.json, imágenes en assets/img`);
