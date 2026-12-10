# County leads

A private daily scraper and dashboard for motivated-seller leads in Renton (King County) and Grant County (Moses Lake and the rest of the county). It is a separate app from the Distress Portal at the repo root. Deploy it as its own Railway service with the root directory set to `county-leads`.

The process listens only on `PORT`. Secrets come from the environment. Nothing in this folder is a credential, and keys are never written to the log.

## What it collects

| Source | Cadence | Lead type |
| --- | --- | --- |
| Renton ArcGIS open code-enforcement layer, joined to King County GIS parcels for the street address | Daily | `code_violation` |
| King County open-data Real Property Tax Receivables, prior years where billed is greater than paid, kept only when the parcel situs city is Renton | Weekly | `tax_delinquent`, marked **derived** |
| Grant County Auditor EagleWeb guest search for Notice of Trustee Sale (`NOTS`) and Lis Pendens (`LIS`). First run looks back 30 days, then each run continues from the previous success | Daily | `pre_foreclosure` |
| Columbia Basin Herald legals, used only to fill a street address onto a matching EagleWeb row | Daily | enrichment, not a separate lead type |
| Grant County Sheriff pending sales | Daily | `pre_foreclosure` (a court execution, noted as such) |
| Grant County Treasurer tax-title workbook | Monthly | `tax_delinquent` (the amount is the assessed value on that list) |

King County pre-foreclosure, probate, divorce, and Moses Lake code violations are listed on the Sources page as **not covered**, with the reason. A record from one source is never saved as a different lead type.

Records that fail to parse are inserted into `raw_failures`. A finished run is `success`, `success_zero`, or `failed`. A real zero is not shown as a failure.

The stable id is the first 24 hex characters of SHA-256 over `county|lead_type|parcel or document number`. The parcel number is used when it is present, so the same parcel and lead type from two sources collapse into one row. The stacked score is the number of distinct lead types on that parcel in that county. Two or more is **hot**.

## Score in Distress Portal

Export the CSV from the leads page and upload it to the Distress Portal (the other service in this repo). That portal matches `Address`, `City`, `State`, `ZIP`, and `APN`, keeps every original column including `lead_id`, and adds a distress score. Rows with no street address can still be uploaded. They cannot be scored until an address is filled in.

## Environment

Copy `.env.example` to `.env` for a local run. See that file for the full list.

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres connection string. Railway's Postgres plugin sets this. |
| `DASHBOARD_PASSWORD` | Yes | Password for the dashboard. |
| `SESSION_SECRET` | Yes | Signs the session cookie. At least 16 characters. |
| `PORT` | Yes | The process binds only to this port. Railway sets it. Local `npm run dev` uses 3000 when it is unset. |
| `SCRAPERAPI_KEY` | No | Used only after a direct request returns 403, 429, or 503. Calls go to `https://api.scraperapi.com` and nowhere else. |
| `BRIGHTDATA_API_KEY` | No | Accepted so it can be set on Railway. No current source calls Bright Data. |

## Local run

```bash
cd county-leads
npm install
cp .env.example .env
# fill in DATABASE_URL, DASHBOARD_PASSWORD, and SESSION_SECRET
npm run dev
```

The API listens on `PORT` and Vite on http://localhost:5173. Vite proxies `/api` and `/health`.

```bash
npm test
npm run build
PORT=3000 npm start
```

`GET /health` checks Postgres and does not require the session cookie. Every other `/api` route except login does.

`npm run scrape` runs every source once and prints a count summary. It does not print names, street addresses, or secrets.

Requests wait 2–5 seconds between calls, send `CountyLeadsBot/1.0` as the user agent, and cache King County parcel lookups in Postgres. Run one Railway replica so the in-process schedule does not fire twice.

The schedule is 6:00 AM `America/Los_Angeles`. Renton code cases, Grant recorder search, Herald matching, and the sheriff page run every day. King County tax runs when the last success is at least six days old. The Grant tax-title file runs when the last success is at least 27 days old. **Run now** on the Sources page ignores that wait and can target one source.

## Railway

1. Create a new Railway service from this repo. Set the root directory to `county-leads`. Leave the builder on Dockerfile (`railway.toml` points at it). Do not set `PORT`; Railway injects it.
2. Add the Postgres plugin and confirm `DATABASE_URL` is on the service.
3. Set `DASHBOARD_PASSWORD` and `SESSION_SECRET` (`openssl rand -base64 32`).
4. Optionally set `SCRAPERAPI_KEY` and `BRIGHTDATA_API_KEY`.
5. Deploy one replica. The health check path is `/health`.

The image builds the Vite client and serves it from the same Express process.
