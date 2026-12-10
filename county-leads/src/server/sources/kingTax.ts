import { filterToRenton, parseKingReceivables } from "../../parsers/kingTax.js";
import { consolidateLeads } from "../../shared/merge.js";
import { pacificDate } from "../../shared/dates.js";
import { SOURCE_URLS } from "../../shared/types.js";
import { ensureRentonParcels } from "./kingParcels.js";
import type { SourceModule } from "./types.js";

export const kingTax: SourceModule = {
  id: "king_tax",
  label: "King County tax delinquent (derived, Renton)",
  cadence: "weekly",
  county: "King",
  leadType: "tax_delinquent",
  async run(ctx) {
    const year = Number(pacificDate(ctx.now).slice(0, 4));
    const rows: unknown[] = [];
    let offset = 0;
    for (;;) {
      const url = new URL(SOURCE_URLS.kingReceivables);
      url.searchParams.set("$select", "account_number,bill_year,receivable_type,billed_amount,paid_amount,tax_status,account_status");
      url.searchParams.set("$where", `receivable_type='R' AND bill_year<'${year}' AND billed_amount > paid_amount`);
      url.searchParams.set("$order", "account_number");
      url.searchParams.set("$limit", "50000");
      url.searchParams.set("$offset", String(offset));
      const page = await ctx.http.getJson<unknown>(url.toString(), { allowProxy: false, timeoutMs: 180000 });
      if (!Array.isArray(page)) throw new Error("Socrata receivables payload was not a list");
      rows.push(...page);
      if (page.length < 50000) break;
      offset += page.length;
      if (offset > 200000) throw new Error("Socrata pagination exceeded 200000 rows");
    }
    if (rows.length < 500) {
      throw new Error(`Socrata returned ${rows.length} prior-year rows; refusing to replace the Renton tax list`);
    }
    const parsed = parseKingReceivables(rows, year);
    const parcels = await ensureRentonParcels(ctx.db, ctx.http);
    const renton = filterToRenton(parsed.leads, parcels);
    return {
      kind: "leads",
      leads: consolidateLeads(renton, "king_tax"),
      failures: parsed.failures,
      snapshot: true,
      rowsFound: renton.length,
      detail: `Statewide prior-year rows ${rows.length}; Renton parcels ${renton.length}. Derived from billed versus paid, not an official delinquent roll.`,
    };
  },
};
