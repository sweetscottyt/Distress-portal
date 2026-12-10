import { normalizeAddress } from "../shared/address.js";
import { normalizeParcel } from "../shared/identity.js";
import { cleanText } from "../shared/text.js";
import type { ParseFailure } from "../shared/types.js";
import type { ParcelHit } from "./kingTax.js";

interface ParcelAttributes {
  PIN?: string | null;
  ADDR_FULL?: string | null;
  CTYNAME?: string | null;
  ZIP5?: string | null;
}

export interface ParcelQueryPayload {
  error?: { message?: string };
  features?: { attributes?: ParcelAttributes }[];
  exceededTransferLimit?: boolean;
}

export function parseKingParcels(payload: ParcelQueryPayload): { parcels: ParcelHit[]; failures: ParseFailure[] } {
  if (payload.error) throw new Error(payload.error.message || "King County parcel layer returned an error");
  const parcels: ParcelHit[] = [];
  const failures: ParseFailure[] = [];
  for (const feature of payload.features ?? []) {
    const attributes = feature.attributes ?? {};
    const pin = normalizeParcel(attributes.PIN);
    if (!pin) {
      failures.push({ error: "parcel feature has no PIN", raw: attributes });
      continue;
    }
    const city = cleanText(attributes.CTYNAME);
    parcels.push({
      parcel_norm: pin,
      parcel_number: cleanText(attributes.PIN) || pin,
      address: normalizeAddress(attributes.ADDR_FULL),
      city: city ? city.replace(/\s+/g, " ") : null,
      zip: cleanText(attributes.ZIP5).slice(0, 5) || null,
    });
  }
  return { parcels, failures };
}
