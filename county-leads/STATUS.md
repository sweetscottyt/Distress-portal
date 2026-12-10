# County lead sources

Availability for Grant County (Moses Lake) and King County (Renton), from live requests on December 9, 2026, updated December 10, 2026 with what this service actually runs.

Lead types stay separate. Tax foreclosure and tax-title lists are **tax delinquent**. Pre-foreclosure here means a lender deed-of-trust foreclosure (notice of trustee sale or lis pendens) or, when the row says so, a sheriff execution on a money judgment. One record type is never saved as another.

**Available** means usable now, free, and automated with a polite client. **Partial** means usable with a gap. **Not covered** means this service does not scrape it.

## What this service runs

| Source | Verdict | In this app |
| --- | --- | --- |
| Renton ArcGIS layer "Open" (`…/PermitsAndConstruction/MapServer/1`) | Available. Direct. No owner name. Parcel id, opened date, code, description, lat/lon. About 585 open cases on Dec 9. | Daily. Address comes from a cached King County GIS join on `PID`. `lead_type = code_violation`. |
| King County Real Property Tax Receivables (`data.kingcounty.gov` `dkna-i698`) | Available as a **derived** measure. Public domain. Billed vs paid for receivable type R. No owner and no address in the file. Updated Dec 7, 2026 at the time of the original test. | Weekly. Prior tax years only (`bill_year` before the current Pacific year). Kept when the parcel situs city is Renton. The UI badge says Derived. |
| King County GIS parcels (`KingCo_PropertyInfo` layer 2) | Available for address, city, and ZIP. No owner name. `robots.txt` disallows `/arcgis/`. | Low volume only. Renton pins are cached in Postgres and refreshed when the fresh cache drops below 15,000 rows (the Dec 10 count of Renton situs parcels was 26,925). Individual code-case pins are looked up in batches of 40 and cached. |
| Grant Auditor EagleWeb guest search | Available. Direct. Document number, recording date, grantor (trustee), grantee (borrower, sometimes including the lender), legal, parcel. No street address. NOTS and LIS for Nov 10–Dec 10, 2026: 5 notices of trustee sale and 0 lis pendens. | Daily. First success looks back 30 days, then the next run starts one day before the last successful end date. Detail pages are fetched only when the result list truncates the parcel list. |
| Columbia Basin Herald legals | Available for the notices that paper prints, including a "commonly known as" address. The paper's own terms were not fully reviewed. | Daily. Index `…/news/records/legals/`, then each issue in the same window. Used only to fill an address, city, ZIP, or sale date onto an EagleWeb row when the parcel number or instrument number matches. It does not create leads by itself. |
| Grant Sheriff pending sales | Available, tiny. One pending sale on the civic page at test time. These are court executions, not lender foreclosures. | Daily snapshot. `lead_type = pre_foreclosure`, with a note that it is a money-judgment sale. |
| Grant Treasurer tax-title XLSX (`DocumentCenter/View/6290`, "updated 5/11/2026") | Partial. Parcel, short legal, assessed value. No owner, no address. About 28 parcels. | Monthly. `lead_type = tax_delinquent`. The amount is the assessed value, labeled that way, not an unpaid-tax balance. |
| Grant Treasurer foreclosure parcel list | Not a stable file. The "Foreclosure Parcels (Updated 10/13/2026)" link points at the terms PDF, and the Public Surplus sale had no active auction on Dec 9. | Not scraped. The tax-title workbook is the Grant tax source. |

## Not covered

These rows are on the Sources page. They are not scraped, and a gap here is not reported as a zero-row success.

| Lead | Why |
| --- | --- |
| King County pre-foreclosure | The address-bearing source is the Daily Journal of Commerce foreclosure database (paid; packages from $350 a year). The King County recorder forbids high-volume automated access and data mining, and document views use reCAPTCHA. This app does not call it. |
| Probate | Grant newspaper notices to creditors are a name and a cause number, with no property address. King County court records require a login. Names are not turned into property leads. |
| Divorce | Grant Odyssey search is captcha-protected for anonymous users and has no addresses. King County Script requires a login and has no addresses. |
| Moses Lake code violations | No public dataset. Records are a public records request, and the city's form certifies that lists of individuals will not be used commercially. |

Also out of scope, on purpose:

- wapublicnotices.com. The terms forbid scraping and collecting personal information, and the detail page is behind a challenge.
- Captcha solving, for any site.
- Bright Data. `BRIGHTDATA_API_KEY` is accepted and unused. The Dec 9 test did not need it; the sources that failed were terms or an outage, not a simple block. ScraperAPI (`https://api.scraperapi.com` only) is a fallback when a direct GET returns 403, 429, or 503. EagleWeb and the King County GIS layer stay on direct requests.

## Guards

- One request every 2–5 seconds, user agent `CountyLeadsBot/1.0`, one scheduled run per day at 6:00 AM Pacific, plus a manual run.
- King County GIS parcel rows are cached. A short Renton cache (under 15,000 parcels) aborts the tax job instead of wiping stored Renton tax leads.
- A Renton open-case response under 50 rows, or a county-wide receivables response under 500 rows, aborts that job for the same reason. Sheriff and tax-title can be a real zero.
- Parse failures go to `raw_failures`. Run status is `success`, `success_zero`, or `failed`.

## Terms the operator still has to accept

1. Do not automate WA Public Notices or the King County recorder.
2. King County GIS `robots.txt` disallows `/arcgis/`. This app uses a few dozen cached queries a week, not a crawl. That is a policy choice, not a permission from the county.
3. RCW 42.56.070(9) restricts commercial use of lists of individuals obtained through public-records requests and assessor downloads. This app does not download the assessor name extract and does not file records requests. Get an attorney's view before mailing people from owner names.
4. Columbia Basin Herald, EagleWeb, and Renton's site disclaimers were not read in full on Dec 9. Confirm them before production.
5. The King County tax figure is derived from billed versus paid. It can include partial payments, abatements, and accounts that are not taxable parcels. It is not the Treasurer's official delinquent roll.
6. Washington does not record a notice of default. The first public recorder signals used here are the notice of trustee sale and lis pendens.

## Live run (December 10, 2026)

One polite pass, then a retry of the two sources that failed the first time. Counts are rows stored, not people's names.

| Source | Result | What came back |
| --- | --- | --- |
| Renton code violations | `success` | 585 open cases, 313 parcel leads after merging cases on the same parcel. 293 have a street address from the King County parcel layer. 20 do not (no GIS hit, or the parcel has no situs). |
| King County tax, derived, Renton only | `success` on retry | 10,745 statewide prior-year rows where billed exceeded paid. 211 of those parcels have a Renton situs. 150 of the 211 have a street address. The first attempt failed: a 50,000-row download dropped the connection (`fetch failed`), and a later attempt aborted because one GIS page listed the same parcel twice (`ON CONFLICT`). The job now pages 5,000 rows at a time and dedupes parcel cache writes. |
| Grant EagleWeb NOTS and LIS | `success` | Window November 9–December 9, 2026 (Pacific). 5 recorded documents, 7 leads after splitting multi-parcel notices. 0 lis pendens. 0 street addresses. One legal description named Ephrata; the other six have no city. |
| Columbia Basin Herald | `success`, 0 addresses added | 22 issues in the window, 16 trustee-sale notices parsed. None matched an EagleWeb parcel or instrument number, so those recorder rows stayed without a street. The paper's APN format (for example a 9-digit account) does not line up with the auditor's dashed parcel number, and the instrument numbers in this window did not overlap. |
| Grant sheriff pending sales | `success` | 1 pending sale. The page gives a road address and a postponement date, and it does not name a city or a parcel. |
| Grant tax-title workbook | `success` on retry | 25 parcels. No owner and no street address, which is what the file contains. A few cities are inferred when the legal names one place (Grand Coulee, Ephrata). The first attempt stored 0 rows (`success_zero`) because merged header cells made the parser read the empty copy of each column. It now keeps the first column. |

After that load the dashboard had 557 active leads, 24 hot (a Renton parcel with both an open code case and a derived tax balance). Grant County accounts for 33 of the rows: 25 tax-title, 7 pre-foreclosure recorder rows, and 1 sheriff sale.
