import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { eagleDocumentsToLeads, parseEagleDetail, parseEagleResults } from "../src/parsers/eagleweb.js";
import { parseHeraldArticle, parseHeraldIndex } from "../src/parsers/herald.js";
import { enrichLead } from "../src/parsers/heraldMatch.js";
import { parseKingParcels } from "../src/parsers/kingParcel.js";
import { filterToRenton, parseKingReceivables } from "../src/parsers/kingTax.js";
import { parseRentonCases } from "../src/parsers/rentonCode.js";
import { parseSheriffPage } from "../src/parsers/sheriff.js";
import { parseTaxTitleWorkbook } from "../src/parsers/taxTitle.js";
import { toLeadFields } from "../src/shared/merge.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => readFileSync(path.join(root, "fixtures", name), "utf8");

describe("Renton code parser", () => {
  const parsed = parseRentonCases(JSON.parse(fixture("renton-code.json")), "2026-12-10T00:00:00.000Z");

  it("reads open cases, parcel, coordinates, and the Pacific opened date", () => {
    expect(parsed.leads).toHaveLength(2);
    expect(parsed.leads[0]).toMatchObject({
      lead_type: "code_violation",
      county: "King",
      city: "Renton",
      parcel_number: "0194300000",
      case_or_doc_number: "CODE26-000100",
      filing_or_sale_date: "2026-12-06",
      lat: 47.47595,
      lon: -122.22596,
      derived: false,
    });
    expect(parsed.leads[0]?.notes).toContain("No Building Permit");
  });

  it("keeps a row that cannot be identified", () => {
    expect(parsed.failures).toHaveLength(1);
    expect(parsed.failures[0]?.error).toMatch(/no case number or parcel/);
  });
});

describe("King County tax parser", () => {
  const parsed = parseKingReceivables(JSON.parse(fixture("king-receivables.json")), 2026);

  it("sums prior-year balances and drops the current year, paid rows, and other receivable types", () => {
    expect(parsed.leads).toHaveLength(1);
    expect(parsed.leads[0]).toMatchObject({
      lead_type: "tax_delinquent",
      county: "King",
      parcel_number: "0194300000",
      case_or_doc_number: "2024,2025",
      amount_cents: 9000,
      derived: true,
      filing_or_sale_date: null,
    });
    expect(parsed.leads[0]?.notes).toMatch(/Derived/);
    expect(parsed.failures).toHaveLength(1);
  });

  it("keeps only Renton parcels and copies the situs address", () => {
    const parcels = parseKingParcels(JSON.parse(fixture("king-parcel.json")));
    expect(parcels.failures).toHaveLength(1);
    const map = new Map(parcels.parcels.map((parcel) => [parcel.parcel_norm, parcel]));
    const renton = filterToRenton(parsed.leads, map);
    expect(renton).toHaveLength(1);
    expect(renton[0]?.property_address).toBe("611 SOUTHWEST 5TH COURT");
    expect(renton[0]?.city).toBe("Renton");
    expect(renton[0]?.zip).toBe("98057");
  });
});

describe("Grant EagleWeb parser", () => {
  const pageUrl = "https://grantcountywa-recorder.tylerhost.net/grantrecorder/eagleweb/docSearchResults.jsp";
  const page = parseEagleResults(fixture("eagle-results.html"), pageUrl);

  it("reads NOTS and lis pendens, borrowers, parcels, and the related instrument", () => {
    expect(page.confirmedFilter).toBe(true);
    expect(page.foundCount).toBe(2);
    expect(page.documents).toHaveLength(2);
    expect(page.documents[0]).toMatchObject({
      docType: "NOTS",
      docNumber: "1533907",
      recordingDate: "2026-11-19",
      ownerName: "LEE, JORDAN, LEE, AVERY",
      parcels: ["14-0980"],
      related: ["1498964"],
      truncated: false,
    });
    expect(page.documents[1]).toMatchObject({
      docType: "LIS",
      docNumber: "1533999",
      parcels: ["05-0911-301", "05-0911-302"],
      truncated: true,
    });
    const leads = eagleDocumentsToLeads(page.documents);
    expect(leads.leads).toHaveLength(3);
    expect(leads.leads.every((lead) => lead.lead_type === "pre_foreclosure")).toBe(true);
    expect(leads.leads[0]?.city).toBeNull();
    expect(leads.leads[1]?.city).toBe("Moses Lake");
  });

  it("treats an explicit empty result as zero documents", () => {
    const empty = parseEagleResults(fixture("eagle-zero.html"), pageUrl);
    expect(empty.foundCount).toBe(0);
    expect(empty.documents).toHaveLength(0);
    expect(empty.confirmedFilter).toBe(true);
  });

  it("reads the full parcel list from the document page", () => {
    const detail = parseEagleDetail(fixture("eagle-detail.html"));
    expect(detail.parcels).toEqual(["05-0911-301", "05-0911-302", "05-0911-399"]);
    expect(detail.ownerName).toBe("RIVERA, ALEX, RIVERA, SAM");
    expect(detail.trustees).toBe("EXAMPLE TRUSTEE CO");
  });
});

describe("Columbia Basin Herald parser", () => {
  it("lists dated legal issues and ignores the section link", () => {
    const links = parseHeraldIndex(fixture("herald-index.html"), "https://columbiabasinherald.com/news/records/legals/");
    expect(links.map((link) => link.date)).toEqual(["2026-12-09", "2026-11-10"]);
  });

  it("reads the street, city, parcel, instrument, and sale date", () => {
    const notices = parseHeraldArticle(fixture("herald-legals.html"), "https://columbiabasinherald.com/news/2026/dec/09/example/");
    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatchObject({
      parcels: ["140980"],
      instruments: ["1498964"],
      street: "10 MAIN ST",
      city: "Moses Lake",
      zip: "98837",
      saleDate: "2027-01-15",
      trustor: "JORDAN LEE, A SINGLE PERSON",
    });
    expect(notices[1]?.city).toBe("Ephrata");
  });

  it("fills a blank recorder address when the parcel or instrument matches", () => {
    const base = toLeadFields({
      lead_type: "pre_foreclosure",
      owner_name: "LEE, JORDAN",
      property_address: null,
      mailing_address: null,
      parcel_number: "14-0980",
      case_or_doc_number: "1533907",
      filing_or_sale_date: "2026-11-19",
      amount_cents: null,
      source_name: "grant_eagleweb",
      source_url: "https://example.test/doc",
      raw: { date_kind: "recording", related_documents: ["1498964"] },
      county: "Grant",
      city: null,
      zip: null,
      lat: null,
      lon: null,
      derived: false,
      notes: "recorded",
    }, "grant_eagleweb");
    const notices = parseHeraldArticle(fixture("herald-legals.html"), "https://columbiabasinherald.com/news/example/");
    const enriched = enrichLead(base, notices);
    expect(enriched?.filledAddress).toBe(true);
    expect(enriched?.fields.property_address).toBe("10 MAIN STREET");
    expect(enriched?.fields.city).toBe("Moses Lake");
    expect(enriched?.fields.filing_or_sale_date).toBe("2027-01-15");
    expect(enriched?.fields.raw.date_kind).toBe("sale");
    expect(enriched?.fields.source_names).toContain("grant_columbia_basin_herald");

    const other = { ...base, parcel_number: "99-9999", parcel_norm: "999999", raw: { date_kind: "recording", related_documents: [] } };
    expect(enrichLead(other, notices)).toBeNull();
  });
});

describe("Grant sheriff parser", () => {
  it("reads a pending sale address, city, and sale date", () => {
    const parsed = parseSheriffPage(fixture("sheriff.html"), "https://www.grantcountywa.gov/370/Pending-Sheriff-Sales");
    expect(parsed.failures).toHaveLength(0);
    expect(parsed.leads).toHaveLength(1);
    expect(parsed.leads[0]).toMatchObject({
      lead_type: "pre_foreclosure",
      county: "Grant",
      city: "Moses Lake",
      property_address: "410 S Division St",
      case_or_doc_number: "17170",
      filing_or_sale_date: "2026-12-04",
    });
    expect(parsed.leads[0]?.notes).toMatch(/money judgment/);
  });

  it("returns no leads when the widget is present and empty", () => {
    const parsed = parseSheriffPage(fixture("sheriff-empty.html"), "https://www.grantcountywa.gov/370/Pending-Sheriff-Sales");
    expect(parsed.leads).toHaveLength(0);
  });

  it("refuses a page that is missing the sales widget", () => {
    expect(() => parseSheriffPage("<html><title>Pending Sheriff Sales</title></html>", "https://www.grantcountywa.gov/370/Pending-Sheriff-Sales")).toThrow(/sales widget/);
  });
});

describe("Grant tax-title parser", () => {
  it("reads wrapped legal lines and rejects a parcel that does not match the list format", async () => {
    const parsed = await parseTaxTitleWorkbook(readFileSync(path.join(root, "fixtures", "grant-tax-title.xlsx")));
    expect(parsed.leads.map((lead) => lead.parcel_number)).toEqual(["12-0211-000", "01-0762-000"]);
    expect(parsed.leads[0]).toMatchObject({
      lead_type: "tax_delinquent",
      county: "Grant",
      amount_cents: 1_500_000,
      property_address: null,
      owner_name: null,
      derived: false,
    });
    expect(parsed.leads[1]?.city).toBe("Grand Coulee");
    expect(parsed.leads[1]?.amount_cents).toBe(600_000);
    expect(parsed.leads[1]?.notes).toMatch(/assessed value/);
    expect(parsed.failures.map((failure) => failure.error)).toContain("unrecognized parcel number");
  });
});
