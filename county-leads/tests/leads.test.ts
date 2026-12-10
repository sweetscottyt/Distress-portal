import { describe, expect, it } from "vitest";
import { normalizeAddress } from "../src/shared/address.js";
import { inferSingleCity } from "../src/shared/cities.js";
import { toCsv } from "../src/shared/csv.js";
import { addDays, pacificDate } from "../src/shared/dates.js";
import { filterDashboardLeads } from "../src/shared/filter.js";
import { identityKey, normalizeParcel, stableId } from "../src/shared/identity.js";
import { consolidateLeads, mergeLead, toLeadFields } from "../src/shared/merge.js";
import { annotateStacked } from "../src/shared/score.js";
import { buildScraperApiUrl, nextDelayMs, safeError } from "../src/shared/httpUrl.js";
import { MAX_DELAY_MS, MIN_DELAY_MS, SCRAPER_API_ORIGIN, SOURCE_URLS, type ParsedLead } from "../src/shared/types.js";
import { loadConfig } from "../src/server/config.js";

function lead(overrides: Partial<ParsedLead> & Pick<ParsedLead, "lead_type" | "county" | "parcel_number" | "case_or_doc_number">): ParsedLead {
  return {
    owner_name: null,
    property_address: null,
    mailing_address: null,
    filing_or_sale_date: null,
    amount_cents: null,
    source_name: "test",
    source_url: "https://example.test/source",
    raw: {},
    city: null,
    zip: null,
    lat: null,
    lon: null,
    derived: false,
    notes: null,
    ...overrides,
  };
}

describe("stable id and merge", () => {
  it("hashes county, lead type, and the normalized parcel or document number", () => {
    expect(stableId("King", "code_violation", "0194300000")).toBe("71622265090c8ed184670c82");
    expect(stableId("King", "code_violation", normalizeParcel("01943-00000"))).toBe("71622265090c8ed184670c82");
    expect(stableId("King", "tax_delinquent", "0194300000")).not.toBe("71622265090c8ed184670c82");
    expect(stableId("Grant", "code_violation", "0194300000")).not.toBe("71622265090c8ed184670c82");
    expect(identityKey("01-0530", "1533907")).toBe("010530");
    expect(identityKey(null, "DOC-15")).toBe("DOC15");
  });

  it("merges the same parcel across case numbers and keeps a filled address", () => {
    const [merged] = consolidateLeads([
      lead({
        county: "King",
        lead_type: "code_violation",
        parcel_number: "0194300000",
        case_or_doc_number: "CODE26-000101",
        notes: "Vehicles",
        source_name: "renton_code_enforcement",
      }),
      lead({
        county: "King",
        lead_type: "code_violation",
        parcel_number: "01943-00000",
        case_or_doc_number: "CODE26-000100",
        property_address: "611 SW 5th Ct",
        notes: "No permit",
        source_name: "renton_code_enforcement",
      }),
    ], "renton_code");
    expect(merged?.stable_id).toBe("71622265090c8ed184670c82");
    expect(merged?.case_or_doc_number).toBe("CODE26-000100; CODE26-000101");
    expect(merged?.property_address).toBe("611 SOUTHWEST 5TH COURT");
    expect(merged?.notes).toContain("No permit");
    expect(merged?.notes).toContain("Vehicles");
    const again = mergeLead(merged!, toLeadFields(lead({
      county: "King",
      lead_type: "code_violation",
      parcel_number: "0194300000",
      case_or_doc_number: "CODE26-000100",
      property_address: null,
      source_name: "renton_code_enforcement",
    }), "renton_code"));
    expect(again.property_address).toBe("611 SOUTHWEST 5TH COURT");
  });
});

describe("stacked score", () => {
  const rows = [
    { county: "King", parcel_norm: "0194300000", lead_type: "code_violation", stable_id: "a", first_seen_at: "2026-12-10T18:00:00.000Z", city: "Renton", filing_or_sale_date: "2026-12-06" },
    { county: "King", parcel_norm: "0194300000", lead_type: "tax_delinquent", stable_id: "b", first_seen_at: "2026-12-09T18:00:00.000Z", city: "Renton", filing_or_sale_date: null },
    { county: "King", parcel_norm: "1111111111", lead_type: "tax_delinquent", stable_id: "c", first_seen_at: "2026-12-01T18:00:00.000Z", city: "Renton", filing_or_sale_date: null },
    { county: "Grant", parcel_norm: "0194300000", lead_type: "pre_foreclosure", stable_id: "d", first_seen_at: "2026-12-10T18:00:00.000Z", city: null, filing_or_sale_date: "2026-11-19" },
    { county: "Grant", parcel_norm: null, lead_type: "pre_foreclosure", stable_id: "e", first_seen_at: "2026-12-10T18:00:00.000Z", city: "Moses Lake", filing_or_sale_date: "2026-12-04" },
  ];

  it("marks a parcel hot only when it has two lead types in the same county", () => {
    const scored = annotateStacked(rows);
    const byId = new Map(scored.map((row) => [row.stable_id, row]));
    expect(byId.get("a")).toMatchObject({ stacked_score: 2, hot: true });
    expect(byId.get("b")).toMatchObject({ stacked_score: 2, hot: true });
    expect(byId.get("c")).toMatchObject({ stacked_score: 1, hot: false });
    expect(byId.get("d")).toMatchObject({ stacked_score: 1, hot: false });
    expect(byId.get("e")).toMatchObject({ stacked_score: 1, hot: false });
  });

  it("sorts new-today rows first and can filter to hot rows", () => {
    const filtered = filterDashboardLeads(rows, { hot: true }, "2026-12-10");
    expect(filtered.map((row) => row.stable_id)).toEqual(["a", "b"]);
    const ordered = filterDashboardLeads(rows, {}, "2026-12-10");
    expect(ordered[0]?.stable_id).toBe("a");
    expect(ordered[0]?.new_today).toBe(true);
    expect(ordered.at(-1)?.stable_id).toBe("c");
  });
});

describe("addresses, dates, and csv", () => {
  it("normalizes street suffixes and a single Grant city", () => {
    expect(normalizeAddress("611 SW 5TH CT")).toBe("611 SOUTHWEST 5TH COURT");
    expect(inferSingleCity("Lot 37 Grand Coulee Original")).toBe("Grand Coulee");
    expect(inferSingleCity("Ephrata and Moses Lake")).toBeNull();
  });

  it("does calendar math and formats Pacific dates", () => {
    expect(addDays("2026-12-10", -30)).toBe("2026-11-10");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(pacificDate(new Date("2026-12-10T07:30:00.000Z"))).toBe("2026-12-09");
    expect(pacificDate(new Date("2026-12-10T08:30:00.000Z"))).toBe("2026-12-10");
  });

  it("quotes csv cells and keeps the stable id column", () => {
    const csv = toCsv([
      ["lead_id", "notes"],
      ["71622265090c8ed184670c82", 'said "hello", then left'],
    ]);
    expect(csv).toContain("71622265090c8ed184670c82");
    expect(csv).toContain('"said ""hello"", then left"');
  });
});

describe("config and outbound URLs", () => {
  it("requires secrets without echoing them", () => {
    expect(() => loadConfig({
      DATABASE_URL: "postgres://user:super-secret-value@localhost/db",
      PORT: "3000",
      SESSION_SECRET: "x".repeat(16),
    })).toThrow(/DASHBOARD_PASSWORD is required/);
    try {
      loadConfig({
        DATABASE_URL: "not-a-url secret-token",
        DASHBOARD_PASSWORD: "pw",
        SESSION_SECRET: "x".repeat(16),
        PORT: "3000",
      });
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain("secret-token");
    }
  });

  it("waits 2 to 5 seconds and proxies only through https://api.scraperapi.com", () => {
    expect(nextDelayMs(MIN_DELAY_MS, MAX_DELAY_MS, () => 0)).toBe(2000);
    expect(nextDelayMs(MIN_DELAY_MS, MAX_DELAY_MS, () => 1)).toBe(5000);
    expect(SCRAPER_API_ORIGIN).toBe("https://api.scraperapi.com/");
    const proxied = new URL(buildScraperApiUrl("test-key", "https://example.test/path"));
    expect(proxied.protocol).toBe("https:");
    expect(proxied.host).toBe("api.scraperapi.com");
    expect(proxied.searchParams.get("url")).toBe("https://example.test/path");
    expect(safeError(new Error("failed postgres://user:secret@localhost/db"))).not.toContain("secret");
    const failed = new Error("fetch failed");
    failed.cause = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    expect(safeError(failed)).toContain("ECONNRESET");
    for (const url of Object.values(SOURCE_URLS)) {
      expect(url).not.toMatch(/wapublicnotices|recordsearch\.kingcounty/);
    }
  });
});
