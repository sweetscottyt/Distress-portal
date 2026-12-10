import { parseSheriffPage } from "../../parsers/sheriff.js";
import { consolidateLeads } from "../../shared/merge.js";
import { SOURCE_URLS } from "../../shared/types.js";
import type { SourceModule } from "./types.js";

export const grantSheriff: SourceModule = {
  id: "grant_sheriff",
  label: "Grant County sheriff pending sales",
  cadence: "daily",
  county: "Grant",
  leadType: "pre_foreclosure",
  async run(ctx) {
    const html = await ctx.http.getText(SOURCE_URLS.sheriff, { allowProxy: true });
    const parsed = parseSheriffPage(html, SOURCE_URLS.sheriff);
    return {
      kind: "leads",
      leads: consolidateLeads(parsed.leads, "grant_sheriff"),
      failures: parsed.failures,
      snapshot: true,
      rowsFound: parsed.leads.length,
      detail: parsed.leads.length === 0 ? "No pending sheriff sales on the page" : `${parsed.leads.length} pending sales`,
    };
  },
};
