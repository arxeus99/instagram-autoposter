// Cambia SOLO las imágenes de lo que aún no se ha publicado (mismos ids, horas y textos). Lee el manifest de una carpeta
// con imágenes nuevas (mismo formato que en import-pack) y deja en assets/img las nuevas, en JPEG.
//
//   npm run refresh-images -- /ruta/a/lo/renderizado [--margin=60]
//
// Se salta todo lo que se publica en los próximos `margin` minutos (por defecto 60) o ya pasó, y lo que está en el
// calendario con `hold`: así nunca se toca algo ya publicado ni a punto de salir.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const margin = Number(args.find((a) => a.startsWith("--margin="))?.slice(9) ?? 60);
if (!dir) {
  console.error("Uso: npm run refresh-images -- /ruta/renderizada [--margin=60]");
  process.exit(1);
}
const manifestFile = [path.join(dir, "manifest.partial.json"), path.join(dir, "manifest.json")].find(existsSync);
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
const schedule = JSON.parse(readFileSync(path.join(root, "src", "schedule.json"), "utf8"));
const byId = new Map(schedule.map((s) => [s.id, s]));
const limit = Date.now() + margin * 60_000;

let done = 0;
const skipped = [];
for (const item of manifest) {
  const current = byId.get(item.id);
  if (!current) continue; // no está en el calendario (p. ej. la publicación ya hecha a mano)
  if (new Date(current.at).getTime() < limit) {
    skipped.push(item.id);
    continue;
  }
  if (current.files.length !== item.files.length) throw new Error(`${item.id}: cambia el número de imágenes (${current.files.length} → ${item.files.length})`);
  item.files.forEach((file, i) => {
    const src = path.join(dir, file);
    if (!existsSync(src)) throw new Error(`Falta ${src}`);
    const out = path.join(root, "assets", "img", current.files[i]);
    if (/\.(jpe?g|mp4)$/i.test(src)) copyFileSync(src, out);
    else execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "90", src, "--out", out], { stdio: "ignore" });
  });
  done++;
}
console.log(`${done} elementos actualizados; sin tocar (ya publicados o a punto de salir): ${skipped.join(", ") || "ninguno"}`);
