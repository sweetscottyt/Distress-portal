import { parseRentonCases, type RentonPayload } from "../../parsers/rentonCode.js";
import { normalizeParcel } from "../../shared/identity.js";
import { consolidateLeads } from "../../shared/merge.js";
import { SOURCE_URLS, type ParseFailure } from "../../shared/types.js";
import { lookupKingParcels } from "./kingParcels.js";
import type { SourceModule } from "./types.js";

const QUERY = `${SOURCE_URLS.rentonLayer}/query`;

export const rentonCode: SourceModule = {
  id: "renton_code",
  label: "Renton open code violations",
  cadence: "daily",
  county: "King",
  leadType: "code_violation",
  async run(ctx) {
    const failures: ParseFailure[] = [];
    const features: RentonPayload["features"] = [];
    let offset = 0;
    for (;;) {
      const url = new URL(QUERY);
      url.searchParams.set("where", "1=1");
      url.searchParams.set("outFields", "CASENUMBER,OPENEDDATE,CLOSEDDATE,CMCODECASESTATUS,DESCRIPTION,CODENUMBER,CODEDESCRIPTION,PID,LAT,LON");
      url.searchParams.set("orderByFields", "OBJECTID");
      url.searchParams.set("returnGeometry", "false");
      url.searchParams.set("resultRecordCount", "1000");
      url.searchParams.set("resultOffset", String(offset));
      url.searchParams.set("f", "json");
      const payload = await ctx.http.getJson<RentonPayload>(url.toString(), { allowProxy: false });
      if (payload.error) throw new Error(payload.error.message || "Renton code layer returned an error");
      features.push(...(payload.features ?? []));
      if ((payload.features?.length ?? 0) < 1000) break;
      offset += payload.features?.length ?? 0;
      if (offset > 20000) throw new Error("Renton code pagination exceeded 20000 rows");
    }
    if (features.length < 50) {
      throw new Error(`Renton open-case layer returned ${features.length} features; refusing to treat that as a full snapshot`);
    }
    const parsed = parseRentonCases({ features }, ctx.now.toISOString());
    failures.push(...parsed.failures);
    const pins = parsed.leads.map((lead) => lead.parcel_number ?? "").filter(Boolean);
    const parcels = await lookupKingParcels(ctx.db, ctx.http, pins);
    const joined = parsed.leads.map((lead) => {
      const hit = parcels.get(normalizeParcel(lead.parcel_number));
      if (!hit) return lead;
      return { ...lead, property_address: hit.address, zip: hit.zip ?? lead.zip };
    });
    return {
      kind: "leads",
      leads: consolidateLeads(joined, "renton_code"),
      failures,
      snapshot: true,
      rowsFound: parsed.leads.length,
      detail: `${features.length} open cases`,
    };
  },
};
