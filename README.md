# Distress Rank

A private portal for ranking PropStream exports by physical distress. Upload a CSV or XLSX, and the app scores every property from Google Street View and satellite imagery with GPT-4o, then gives you a ranked file so the most beat-up houses can be marketed first.

Built for lists in Renton (King County) and Moses Lake (Grant County). Scores are about 80% accurate and are for prioritizing outreach, not a final verdict.

## How a run works

1. Sign in with `PORTAL_PASSWORD`.
2. Upload a PropStream CSV or XLSX. Columns are matched by header name (Address, Property Address, Situs Address, Site Address, City, State, ZIP, APN / parcel number, mailing address, or a single full-address column). You can remap them if detection is wrong. Every original column is kept.
3. The app adds `distress_row_id`. Re-importing a ranked file keeps those IDs. If that column was dropped, the upload screen says so.
4. Before spending anything, you see an estimated cost and set a max spend. The reference point is about **$150 per 10,000 properties** that have street-level photos. Coverage checks are free. Addresses already scored with the same coordinates are cached and are not billed again.
5. For each new address the job uses Latitude/Longitude columns when the export has them. If those columns are missing it tries the Google Geocoding API, and if that API is not enabled it falls back to the address text and says so once. With coordinates, Street View metadata (`source=outdoor`) supplies the panorama location, the camera heading is aimed from that panorama at the house (field of view 75), and the satellite image is centered on the house. Without coordinates the photos are requested by address text. Images are 640×640. If Street View is missing, the score uses satellite only and is flagged. Images go to `gpt-4o` at temperature 0 with a strict JSON response. Invalid JSON is retried once. Anything that is not a single-family house, or is not visible, is forced to low confidence and flagged so it can be filtered out of the working list.
6. Download the full list as CSV or XLSX, worst score first. Past runs stay in the list and can be downloaded again. Thumbnails on the results page are served by the app and require the login cookie.

The job runs in the web process, survives restarts (rows left in progress are picked back up), retries failed calls with exponential backoff, and pauses when the spend cap is reached. Raise the cap and resume to continue. Concurrency is 1–8.

Run a single Railway replica. The queue and SQLite database live in this process.

## Environment variables

Secrets come only from the environment. Nothing in this repo is a credential, and keys are never sent to the browser.

| Variable | Required | Purpose |
| --- | --- | --- |
| `GOOGLE_MAPS_API_KEY` | To score | Maps Platform key with **Street View Static** and **Maps Static** enabled. Metadata checks use the Street View Static API and are not billed. |
| `OPENAI_API_KEY` | To score | Used server-side for `gpt-4o` vision. |
| `PORTAL_PASSWORD` | Always | Login password for the portal. |
| `SESSION_SECRET` | Production | Signs the session cookie. Required when `NODE_ENV=production`. Generate one with `openssl rand -base64 32`. |
| `PORT` | Railway sets this | The process always listens on `PORT`. Railway often uses 8080. If `PORT` is unset, the app uses 3000 for local runs. |
| `DATA_DIR` | Recommended | Where SQLite, uploads, and images are stored. Defaults to `./data`. Point this at the Railway volume. |
| `PUBLIC_BASE_URL` | Optional | Public origin with no trailing slash, used in image links inside downloaded files. Example: `https://your-app.up.railway.app`. |
| `SAMPLE_MAX_SPEND` | Optional | Dollar cap for `npm run sample`. Defaults to that file's estimate. |
| `SAMPLE_CONCURRENCY` | Optional | Concurrency for the sample script. Defaults to 2. |

Copy `.env.example` to `.env` for local runs. `.env` and `data/` are gitignored.

## Local run

```bash
npm install
cp .env.example .env
# fill in the four required values and SESSION_SECRET
npm run dev
```

The API listens on `PORT` (3000 only when that variable is unset) and Vite on http://localhost:5173. Vite proxies `/api` and `/health` to the same port.

Production mode, after a build:

```bash
npm run build
NODE_ENV=production npm start
```

`GET /health` returns `{ "ok": true }` without authentication so a platform health check can reach it. Every `/api` route except login, and every image, requires the session cookie.

## Tests and a real smoke run

```bash
npm test
npm run build
```

Tests cover column aliases, row IDs, vision JSON validation, and the cost estimator. External APIs are mocked.

To run a real CSV through Google and OpenAI after the keys are set:

```bash
npm run sample -- ./path.csv
npm run sample -- ./path.csv --limit 5
npm run sample -- ./path.csv --dry-run
```

This writes `path.ranked.csv` next to the input and reuses `DATA_DIR`, so a second run of the same addresses does not call the paid APIs again. It spends money up to `SAMPLE_MAX_SPEND` or the estimate, whichever you set. Exit code 2 means the cap paused the run.

## Railway

The repo includes a `Dockerfile` and `railway.toml`. Railway should build with the Dockerfile. Do not set `PORT` in the image: Railway injects it (often 8080) and the server binds to that value. The health check path is `/health`.

1. Create a Railway service from this GitHub repo. Leave the builder on Dockerfile.
2. Add a persistent volume and mount it at `/data`.
3. Set `DATA_DIR=/data`.
4. Set `GOOGLE_MAPS_API_KEY`, `OPENAI_API_KEY`, `PORTAL_PASSWORD`, `SESSION_SECRET`, and `PUBLIC_BASE_URL` (the public Railway URL, no trailing slash).
5. Deploy one replica. SQLite and the in-process queue are not safe across multiple instances.
6. Size the volume for images. A scored property stores up to two 640×640 JPEGs, roughly a few hundred kilobytes each, plus the SQLite file.

Uploads, fetched images, score cache, and job state all live under `DATA_DIR`. Deleting the volume deletes that history, and the next upload of the same address will call the APIs again.

## Cost model

The estimate uses public list prices and assumes every unscored property has street view (the expensive case):

- Street View Static: $7 / 1,000 images
- Maps Static satellite, zoom 20, 640×640: $2 / 1,000 images
- Street View metadata: $0
- gpt-4o: $2.50 / 1M input tokens and $10 / 1M output tokens
- Each 640×640 image at detail `high` is budgeted at 765 tokens. Prompt text is budgeted at 260 tokens with both images, output at 150 tokens.

That is $0.014975 per property, or **$149.75 per 10,000**, in line with the $150 reference. Satellite-only rows are cheaper. The job records actual token usage from OpenAI after each call and pauses before a charge that would pass the cap. A few cents of overage can remain when a response uses more tokens than the reservation.

Cached rows are keyed by a normalized address (case, punctuation, ZIP+4, and common street suffixes collapsed), so re-uploading the same house does not call Google or OpenAI again.

## Output columns

Original columns stay, in their original order, with these added:

`distress_row_id`, `distress_score`, `distress_confidence`, `distress_reasons`, `distress_roof`, `distress_yard`, `distress_exterior`, `distress_vacant_signs`, `distress_image_source`, `distress_streetview_url`, `distress_satellite_url`, `distress_property_type`, `distress_is_single_family`, `distress_sfr_flag`

`distress_sfr_flag` is `single_family`, `not_single_family`, or `not_visible`. The results table hides the last two until you change the property filter. The download still contains every row.

`distress_image_source` is `streetview+satellite`, `satellite-only`, `streetview-only` (satellite could not be fetched), or `none`. Image URLs point at this app and only load for a signed-in browser.
