import { parseTaxTitleWorkbook } from "../../parsers/taxTitle.js";
import { consolidateLeads } from "../../shared/merge.js";
import { SOURCE_URLS } from "../../shared/types.js";
import type { SourceModule } from "./types.js";

export const grantTaxTitle: SourceModule = {
  id: "grant_tax_title",
  label: "Grant County tax-title list",
  cadence: "monthly",
  county: "Grant",
  leadType: "tax_delinquent",
  async run(ctx) {
    const buffer = await ctx.http.getBuffer(SOURCE_URLS.taxTitle, { allowProxy: true, timeoutMs: 90000 });
    const parsed = await parseTaxTitleWorkbook(buffer);
    return {
      kind: "leads",
      leads: consolidateLeads(parsed.leads, "grant_tax_title"),
      failures: parsed.failures,
      snapshot: true,
      rowsFound: parsed.leads.length,
      detail: "Treasurer tax-title workbook. Amount is assessed value, not the unpaid tax.",
    };
  },
};
