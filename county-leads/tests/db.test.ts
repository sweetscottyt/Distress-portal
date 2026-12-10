import { afterAll, describe, expect, it } from "vitest";
import { consolidateLeads } from "../src/shared/merge.js";
import { annotateStacked } from "../src/shared/score.js";
import type { ParsedLead } from "../src/shared/types.js";
import { createApp } from "../src/server/app.js";
import type { AppConfig } from "../src/server/config.js";
import { Database } from "../src/server/db.js";
import { PoliteHttp } from "../src/server/http.js";
import { LeadRunner } from "../src/server/runner.js";

const databaseUrl = process.env.COUNTY_LEADS_TEST_DATABASE_URL ?? "";
const enabled = databaseUrl.includes("county_leads_test");

function sample(overrides: Partial<ParsedLead> & Pick<ParsedLead, "lead_type" | "parcel_number">): ParsedLead {
  return {
    owner_name: null,
    property_address: "10 MAIN ST",
    mailing_address: null,
    case_or_doc_number: "1",
    filing_or_sale_date: "2026-12-01",
    amount_cents: null,
    source_name: "test",
    source_url: "https://example.test/source",
    raw: { date_kind: "opened" },
    county: "King",
    city: "Renton",
    zip: "98057",
    lat: null,
    lon: null,
    derived: false,
    notes: null,
    ...overrides,
  };
}

describe.skipIf(!enabled)("postgres lead store", () => {
  let db: Database;

  afterAll(async () => {
    if (db) await db.close();
  });

  it("upserts, stacks, deactivates a missing snapshot row, and distinguishes a zero run", async () => {
    db = await Database.connect(databaseUrl);
    await db.truncateAll();
    const leads = consolidateLeads([
      sample({ lead_type: "code_violation", parcel_number: "0194300000", case_or_doc_number: "CODE1", source_name: "renton_code_enforcement" }),
      sample({ lead_type: "tax_delinquent", parcel_number: "0194300000", case_or_doc_number: "2025", source_name: "king_tax_receivables", derived: true, amount_cents: 8500 }),
    ], "renton_code");
    const tax = leads.filter((lead) => lead.lead_type === "tax_delinquent").map((lead) => ({ ...lead, origin_source: "king_tax" }));
    const code = leads.filter((lead) => lead.lead_type === "code_violation");
    const first = await db.upsertLeads(code, { origin: "renton_code", snapshot: true });
    const second = await db.upsertLeads(code, { origin: "renton_code", snapshot: true });
    await db.upsertLeads(tax, { origin: "king_tax", snapshot: true });
    expect(first.inserted).toBe(1);
    expect(second.inserted).toBe(0);
    const active = await db.listActiveLeads();
    const hot = annotateStacked(active).filter((row) => row.hot);
    expect(hot).toHaveLength(2);
    await db.upsertLeads([], { origin: "renton_code", snapshot: true });
    const after = await db.listActiveLeads();
    expect(after.map((row) => row.lead_type)).toEqual(["tax_delinquent"]);

    const zeroId = await db.startRun("grant_sheriff", new Date());
    await db.finishRun(zeroId, { status: "success_zero", rowsFound: 0, rowsNew: 0, error: null, detail: "none" });
    const failedId = await db.startRun("grant_sheriff", new Date());
    await db.finishRun(failedId, { status: "failed", rowsFound: 0, rowsNew: 0, error: "timeout", detail: null });
    await db.insertFailures("grant_sheriff", [{ error: "bad row", raw: { keep: true } }]);
    const overview = await db.sourceOverview();
    expect(overview.runs.grant_sheriff?.last?.status).toBe("failed");
    expect(overview.runs.grant_sheriff?.lastSuccess?.status).toBe("success_zero");
    expect(overview.failureCounts.grant_sheriff).toBe(1);

    const config: AppConfig = {
      databaseUrl,
      dashboardPassword: "test-password-value",
      sessionSecret: "test-session-secret-value",
      scraperApiKey: null,
      brightDataApiKey: null,
      port: 9,
      nodeEnv: "test",
    };
    const app = createApp({ config, db, runner: new LeadRunner(db, new PoliteHttp(null)) });
    const server = app.listen(0);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    try {
      const health = await fetch(`http://127.0.0.1:${address.port}/health`);
      expect(health.status).toBe(200);
      const denied = await fetch(`http://127.0.0.1:${address.port}/api/leads`);
      expect(denied.status).toBe(401);
      const login = await fetch(`http://127.0.0.1:${address.port}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "test-password-value" }),
      });
      expect(login.status).toBe(200);
      const cookie = login.headers.get("set-cookie") ?? "";
      const leads = await fetch(`http://127.0.0.1:${address.port}/api/leads`, { headers: { cookie: cookie.split(";")[0] } });
      expect(leads.status).toBe(200);
      const body = await leads.json() as { total: number };
      expect(body.total).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });
});
