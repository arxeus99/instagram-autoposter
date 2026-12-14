# Instagram autoposter

> 🤖 **Built with AI-assisted development (Claude Code).** I decide what it should do and test the result; the code itself is AI-generated.

A Cloudflare Worker that publishes the posts, carousels, stories and reels in your calendar to your own Instagram account, on time. It uses the
**official Instagram API** (Instagram Login, `graph.instagram.com`). Free to run: Worker + KV + Cloudflare static assets.

```
every 10 min (cron) → anything due? → Instagram downloads the file from https://your-domain/img/… → publish → record it in KV
```

> The code comments, log and error messages and the example calendar are written in Spanish.

## Getting started

- **It starts in DRY RUN mode** (`DRY_RUN=true`): it reads the calendar and reports what it would publish, without calling Instagram. To publish
  for real, set `DRY_RUN` to `"false"` in `wrangler.jsonc` and deploy.
- The calendar is `src/schedule.json`. It ships with 3 example items (dated 2030) and their images in `assets/img`: replace them with yours.
- Before deploying, edit `wrangler.jsonc`: set `PUBLIC_BASE_URL` and the route to your domain (the Worker must be public, because Instagram
  downloads the files from it) and the `id` of your KV namespace (`npx wrangler kv namespace create STATE`).

## What Meta requires (once, about 20 minutes, done by you)

Meta changes its interface often; if a name does not match, look for the equivalent.

1. Your Instagram account must be **professional** (Business or Creator): Settings → Account → Switch to professional account.
2. Go to <https://developers.facebook.com>, **My Apps → Create App** (type *Business*). Add the **Instagram** product →
   *API setup with Instagram login*.
3. Add your account as a **tester**: *App roles → Roles → Instagram Testers → Add*, then accept the invitation in Instagram
   (Settings → Apps and websites → Tester invites).
4. Under *Generate access tokens*, click **Generate token** next to your account, with the `instagram_business_basic` and
   `instagram_business_content_publish` permissions. Copy the **token** (valid for 60 days; the Worker renews it every 30) and the
   **Instagram account ID**.
5. Store both as Worker secrets (they never go in the code):

```bash
npx wrangler secret put IG_ACCESS_TOKEN     # paste the token
npx wrangler secret put IG_USER_ID          # your numeric account ID
```

6. Test **before relying on it**: with `DRY_RUN` set to `"false"`, publish a single test story by hand:
   `curl -X POST -H "Authorization: Bearer $ADMIN_SECRET" "https://your-domain/publish?id=ejemplo-historia"`.
   If it shows up on your account, you can leave it running.

## Control endpoints

Every request needs `Authorization: Bearer <ADMIN_SECRET>` (create it with `npx wrangler secret put ADMIN_SECRET`).

| Request | What it does |
|---|---|
| `GET /status` | Published / pending / failed counts, next 8 items, calendar problems, last error |
| `POST /run` | Runs the cron pass now |
| `POST /publish?id=…` | Publishes that item now (in dry run it only says it would) |
| `POST /retry?id=…` | Retries an item that gave up after 3 failures |
| `GET /api/overview` | The whole calendar with status, files and errors, for your own dashboard. `PANEL_ORIGINS` (comma-separated origins) allows reading it from a browser (CORS) |

## Reels

Use `"kind": "reel"` with exactly one video in `files`:

```json
{ "id": "launch-reel", "kind": "reel", "at": "2030-01-04T10:00:00.000Z", "files": ["launch.mp4"], "caption": "Text…" }
```

- MP4 with H.264 video and AAC audio, vertical (9:16), ideally 3 to 90 seconds.
- The reel also appears in your profile grid (`share_to_feed`).
- Video takes longer to process than images: the Worker waits up to about 100 seconds for Instagram before counting a failed attempt.
- Cloudflare static assets are limited to 25 MiB per file, so compress larger videos.

## What cannot be automated (Instagram API limits)

- **Story stickers** (polls, question boxes, mentions, links): the API cannot add them. Stories that need one (`needsSticker: true` in the
  calendar) are **skipped**; they stay in the calendar so you can upload them by hand. `INCLUDE_STICKER_STORIES=true` publishes them without
  the sticker (usually not what you want).
- Images must be **JPEG** (the importer converts PNGs), and the API allows at most 100 publications per day.
- If the service was down, a post or reel is still published up to 18 h late and a story up to 6 h late; after that it is dropped.

## Safety and errors

- Every publication is recorded in KV **before** anything else, so the same item is never published twice.
- After 3 failures in a row an item is marked as failed and left alone (use `/retry` to try again). With an expired token everything stops and
  the reason appears in `lastError` in `/status`.
- If the token expires (60 days without renewal), generate a new one as in step 4.

## Editing the calendar

The simplest way is editing `src/schedule.json` by hand: a unique `id`, `kind` (`post` | `carousel` | `story` | `reel`), `at` in UTC, `files`
inside `assets/img`, and `caption`.

To import many items at once, prepare a folder with the files and a `manifest.json` like this (the time is Madrid wall-clock time; change
`madridToUtc` in `scripts/import-pack.mjs` if you need another time zone):

```json
[{ "id": "monday-post", "kind": "post", "date": "2026-11-02", "time": "20:00", "files": ["monday.png"], "caption": "Text…", "hold": false }]
```

```bash
npm run import -- /path/to/folder [--hold=id1,id2]   # converts images to JPEG (uses `sips`, macOS only), copies MP4s and rewrites src/schedule.json
npm test && npm run deploy
```

The import **replaces** the whole calendar and the contents of `assets/img`.

`hold` keeps an item unpublished until you remove the flag. `scripts/connect-instagram.sh` exchanges Meta's authorization code for a long-lived
token and stores it as a secret (it needs `IG_APP_ID` and `IG_REDIRECT`).

To swap only the files of items that have not been published yet, keeping ids, times and captions: `npm run refresh-images -- /path/to/folder`.

## Development

`npm test` (tests against a fake Instagram) · `npm run typecheck`. Secrets are not versioned; they live as Cloudflare secrets.

MIT License.
