import { parseKingParcels, type ParcelQueryPayload } from "../../parsers/kingParcel.js";
import type { ParcelHit } from "../../parsers/kingTax.js";
import { normalizeParcel } from "../../shared/identity.js";
import { SOURCE_URLS } from "../../shared/types.js";
import type { Database } from "../db.js";
import type { PoliteHttp } from "../http.js";

const QUERY = `${SOURCE_URLS.kingParcels}/query`;

function queryUrl(params: Record<string, string>): string {
  const url = new URL(QUERY);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("f", "json");
  url.searchParams.set("returnGeometry", "false");
  return url.toString();
}

export async function ensureRentonParcels(db: Database, http: PoliteHttp): Promise<Map<string, ParcelHit>> {
  const fresh = await db.countFreshParcels("King", "RENTON", 30);
  if (fresh >= 15000) return db.loadParcelsByCity("King", "RENTON");

  let offset = 0;
  let total = 0;
  for (;;) {
    const payload = await http.getJson<ParcelQueryPayload>(
      queryUrl({
        where: "CTYNAME='RENTON'",
        outFields: "PIN,ADDR_FULL,CTYNAME,ZIP5",
        orderByFields: "PIN",
        resultRecordCount: "1000",
        resultOffset: String(offset),
      }),
      { allowProxy: false, timeoutMs: 90000 },
    );
    const parsed = parseKingParcels(payload);
    await db.upsertParcels(
      "King",
      parsed.parcels.map((parcel) => ({ ...parcel, found: true })),
    );
    total += parsed.parcels.length;
    if (parsed.parcels.length < 1000) break;
    offset += parsed.parcels.length;
    if (offset > 80000) throw new Error("King County parcel pagination exceeded 80000 rows");
  }
  if (total < 15000) {
    throw new Error(`King County Renton parcel cache is short (${total}); refusing to filter tax leads`);
  }
  console.error(`[parcels] cached ${total} Renton parcels`);
  return db.loadParcelsByCity("King", "RENTON");
}

export async function lookupKingParcels(db: Database, http: PoliteHttp, pins: string[]): Promise<Map<string, ParcelHit | null>> {
  const norms = [...new Set(pins.map((pin) => normalizeParcel(pin)).filter((pin) => /^[A-Z0-9]+$/.test(pin)))];
  const cached = await db.cachedParcels("King", norms);
  const result = new Map<string, ParcelHit | null>();
  const missing: string[] = [];
  for (const pin of norms) {
    const row = cached.get(pin);
    if (row?.fresh) result.set(pin, row.hit);
    else missing.push(pin);
  }
  for (let offset = 0; offset < missing.length; offset += 40) {
    const batch = missing.slice(offset, offset + 40);
    const list = batch.map((pin) => `'${pin}'`).join(",");
    const payload = await http.getJson<ParcelQueryPayload>(
      queryUrl({
        where: `PIN IN (${list})`,
        outFields: "PIN,ADDR_FULL,CTYNAME,ZIP5",
        resultRecordCount: "50",
      }),
      { allowProxy: false },
    );
    const parsed = parseKingParcels(payload);
    const found = new Set(parsed.parcels.map((parcel) => parcel.parcel_norm));
    const rows = [
      ...parsed.parcels.map((parcel) => ({ ...parcel, found: true })),
      ...batch.filter((pin) => !found.has(pin)).map((pin) => ({
        parcel_norm: pin,
        parcel_number: pin,
        address: null,
        city: null,
        zip: null,
        found: false,
      })),
    ];
    await db.upsertParcels("King", rows);
    for (const parcel of parsed.parcels) result.set(parcel.parcel_norm, parcel);
    for (const pin of batch) if (!found.has(pin)) result.set(pin, null);
  }
  return result;
}
