import { loadConfig } from "./config.js";
import { Database } from "./db.js";
import { loadEnvFile } from "./envFile.js";
import { PoliteHttp } from "./http.js";
import { LeadRunner } from "./runner.js";
import { safeError } from "../shared/httpUrl.js";

loadEnvFile();

const config = loadConfig(process.env);
const db = await Database.connect(config.databaseUrl);
const runner = new LeadRunner(db, new PoliteHttp(config.scraperApiKey));

try {
  const which = process.argv[2] || "all";
  const state = await runner.run(which);
  const leads = await db.listActiveLeads();
  const byType: Record<string, number> = {};
  const byCity: Record<string, number> = {};
  let withAddress = 0;
  let hot = 0;
  const seen = new Set<string>();
  for (const lead of leads) {
    byType[lead.lead_type] = (byType[lead.lead_type] ?? 0) + 1;
    const city = lead.city || "(blank)";
    byCity[city] = (byCity[city] ?? 0) + 1;
    if (lead.property_address) withAddress += 1;
    const key = `${lead.county}|${lead.parcel_norm ?? ""}`;
    if (lead.parcel_norm && !seen.has(key)) seen.add(key);
  }
  const { annotateStacked } = await import("../shared/score.js");
  hot = annotateStacked(leads).filter((row) => row.hot).length;
  const summary = {
    results: state.results,
    error: state.error,
    active_leads: leads.length,
    with_address: withAddress,
    hot,
    by_type: byType,
    by_city: byCity,
  };
  console.log(JSON.stringify(summary, null, 2));
  const failed = state.results?.some((result) => result.status === "failed");
  await db.close();
  process.exit(failed || state.error ? 1 : 0);
} catch (err) {
  console.error(safeError(err));
  await db.close();
  process.exit(1);
}
