# Instagram autoposter

Worker de Cloudflare que publica solo en tu cuenta de Instagram los posts, carruseles e historias del calendario, a su hora. Usa la
**API oficial de Instagram** (inicio de sesión de Instagram, `graph.instagram.com`). Gratis: Worker + KV + assets de Cloudflare.

```
cada 10 min (cron) → ¿toca publicar algo? → Instagram descarga la imagen de https://tu-dominio/img/… → publica → lo anota en KV
```

## Estado

- **Arranca en SIMULACRO** (`DRY_RUN=true`): mira el calendario y dice qué publicaría, pero no llama a Instagram. Para publicar de verdad
  hay que poner `DRY_RUN` a `"false"` en `wrangler.jsonc` y desplegar.
- El calendario es `src/schedule.json`. Trae 3 elementos de ejemplo (fechas en 2030) con sus imágenes en `assets/img`: sustitúyelos por los tuyos.
- Antes de desplegar, edita `wrangler.jsonc`: `PUBLIC_BASE_URL` y la ruta con tu dominio (el Worker tiene que ser público: Instagram descarga
  de ahí las imágenes) y el `id` de tu KV (`npx wrangler kv namespace create STATE`).

## Lo que hace falta de Meta (una sola vez, ~20 min, lo haces tú)

La interfaz de Meta cambia a menudo; si algún nombre no coincide, busca el equivalente.

1. Tu cuenta de Instagram tiene que ser **profesional** (Empresa o Creador): Ajustes → Cuenta → Cambiar a cuenta profesional.
2. Entra en <https://developers.facebook.com>, **Mis apps → Crear app** (tipo *Empresa*). Añade el producto **Instagram** →
   **API con inicio de sesión de Instagram** (*API setup with Instagram login*).
3. Añade tu cuenta como **probador**: *Roles de la app → Roles → Probadores de Instagram → Añadir*, y acepta la invitación en
   Instagram (Ajustes → Apps y sitios web → Invitaciones de probador).
4. En *Generar tokens de acceso* pulsa **Generar token** junto a tu cuenta, con los permisos `instagram_business_basic` e
   `instagram_business_content_publish`. Copia el **token** (dura 60 días; el Worker lo renueva solo cada 30) y el **ID de la cuenta de Instagram**.
5. Guárdalos como secretos del Worker (no van en el código):

```bash
npx wrangler secret put IG_ACCESS_TOKEN     # pega el token
npx wrangler secret put IG_USER_ID          # el ID numérico de tu cuenta
```

6. Prueba **antes de activar nada**: con `DRY_RUN` en `"false"`, publica una sola historia de prueba a mano:
   `curl -X POST -H "Authorization: Bearer $ADMIN_SECRET" "https://tu-dominio/publish?id=ejemplo-historia"`.
   Si sale en tu cuenta, ya puedes dejarlo funcionando.

## Control

Todo lleva `Authorization: Bearer <ADMIN_SECRET>` (créala con `npx wrangler secret put ADMIN_SECRET`).

| Petición | Qué hace |
|---|---|
| `GET /status` | Estado: cuántos publicados / pendientes / fallidos, próximos 8, problemas del calendario, último error |
| `POST /run` | Hace ya la pasada del cron |
| `POST /publish?id=…` | Publica ese elemento ahora (en simulacro, solo dice que lo haría) |
| `POST /retry?id=…` | Vuelve a intentar uno que se rindió tras 3 fallos |
| `GET /api/overview` | Calendario completo con estado, imágenes y errores, para un panel propio. Con `PANEL_ORIGINS` (orígenes separados por comas) se permite leerlo desde el navegador (CORS) |

## Lo que NO se puede automatizar (límites de la API de Instagram)

- **Pegatinas de historias** (encuestas, caja de preguntas, menciones, enlaces): la API no deja ponerlas. Las historias que las
  necesiten (`needsSticker: true` en el calendario) se **saltan** (`needsSticker`); están en el calendario con su pegatina indicada para subirlas a mano si quieres.
  `INCLUDE_STICKER_STORIES=true` las publicaría sin pegatina (normalmente no interesa).
- **Reels / vídeo**: aquí solo hay imágenes.
- Instagram admite **JPEG** (el importador convierte los PNG) y un máximo de 100 publicaciones al día por la API.
- Si el servicio estuvo parado, un post todavía se publica hasta 18 h tarde y una historia hasta 6 h; más tarde se descarta.

## Seguridad y errores

- Cada publicación se anota en KV **antes** de nada más: nunca se publica dos veces lo mismo.
- 3 fallos seguidos de un elemento → se marca como fallido y no se insiste (`/retry` para repetirlo). Con el token caducado
  se para todo y queda en `lastError` de `/status`.
- Si el token caduca (60 días sin renovarse), hay que generar uno nuevo en el paso 4.

## Cambiar el calendario

Lo más simple es editar `src/schedule.json` a mano (`id` único, `kind`: `post` | `carousel` | `story`, `at` en UTC, `files` dentro de
`assets/img`, `caption`). Las imágenes tienen que ser JPEG.

Para importar muchas de golpe, prepara una carpeta con las imágenes y un `manifest.json` así (la hora es de pared en Madrid, ver `src/time.ts`
si necesitas otra zona):

```json
[{ "id": "lunes-post", "kind": "post", "date": "2026-11-02", "time": "20:00", "files": ["lunes.png"], "caption": "Texto…", "hold": false }]
```

```bash
npm run import -- /ruta/a/la/carpeta [--hold=id1,id2]   # convierte a JPEG (usa `sips`, solo macOS) y reescribe src/schedule.json
npm test && npm run deploy
```

`hold` deja un elemento sin publicar hasta que se quite la marca. `scripts/connect-instagram.sh` canjea el código de autorización de Meta por
un token de larga duración y lo guarda como secreto (necesita `IG_APP_ID` e `IG_REDIRECT`).

## Desarrollo

`npm test` (tests con Instagram simulado) · `npm run typecheck`. Los secretos no se versionan (van como secretos de Cloudflare).

Licencia MIT.
