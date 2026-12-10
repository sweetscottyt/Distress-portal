import type { ColumnMapping } from "./types.js";

/**
 * Header aliases are matched after normalization, never by column position.
 * More specific aliases are listed first so "Property Address" wins over "Address".
 */
const ADDRESS_ALIASES = [
  "property address",
  "situs address",
  "site address",
  "street address",
  "address",
];

const CITY_ALIASES = ["property city", "situs city", "site city", "city"];

const STATE_ALIASES = ["property state", "situs state", "site state", "state"];

const ZIP_ALIASES = [
  "zip code",
  "zipcode",
  "postal code",
  "postalcode",
  "property zip",
  "situs zip",
  "site zip",
  "zip",
];

const APN_ALIASES = [
  "apn",
  "parcel number",
  "parcel no",
  "parcel num",
  "parcel id",
  "parcel",
  "assessor parcel number",
  "assessor parcel",
];

const MAILING_ALIASES = [
  "mailing address",
  "mail address",
  "owner mailing address",
  "owner address",
  "mailingaddress",
];

const FULL_ADDRESS_ALIASES = [
  "full address",
  "property full address",
  "complete address",
  "fulladdress",
  "address full",
];

const ROW_ID_ALIASES = ["distress row id", "distressrowid"];

const LATITUDE_ALIASES = [
  "property latitude",
  "situs latitude",
  "latitude",
  "lat",
];

const LONGITUDE_ALIASES = [
  "property longitude",
  "situs longitude",
  "longitude",
  "lng",
  "lon",
  "long",
];

export function normalizeHeader(header: string): string {
  return header
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/[.#:]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function dedupeHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((header, index) => {
    const name = header.replace(/^\uFEFF/, "").trim() || `column_${index + 1}`;
    const key = name.toLowerCase();
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count === 0 ? name : `${name}__${count + 1}`;
  });
}

type HeaderSlot = { raw: string; norm: string; used: boolean };

function take(slots: HeaderSlot[], aliases: string[]): string | null {
  for (const alias of aliases) {
    const found = slots.find((slot) => !slot.used && slot.norm === alias);
    if (found) {
      found.used = true;
      return found.raw;
    }
  }
  return null;
}

export function detectColumns(headers: string[]): ColumnMapping {
  const slots: HeaderSlot[] = headers.map((raw) => ({
    raw,
    norm: normalizeHeader(raw),
    used: false,
  }));
  return {
    rowId: take(slots, ROW_ID_ALIASES),
    fullAddress: take(slots, FULL_ADDRESS_ALIASES),
    address: take(slots, ADDRESS_ALIASES),
    city: take(slots, CITY_ALIASES),
    state: take(slots, STATE_ALIASES),
    zip: take(slots, ZIP_ALIASES),
    latitude: take(slots, LATITUDE_ALIASES),
    longitude: take(slots, LONGITUDE_ALIASES),
    apn: take(slots, APN_ALIASES),
    mailing: take(slots, MAILING_ALIASES),
  };
}

export function mappingError(mapping: ColumnMapping): string | null {
  if (!mapping.address && !mapping.fullAddress) {
    return "Map a property address column or a single full-address column before ranking.";
  }
  return null;
}

export function sanitizeMapping(
  headers: string[],
  input: Partial<ColumnMapping> | null | undefined,
): ColumnMapping {
  const allowed = new Set(headers);
  const pick = (value: unknown): string | null =>
    typeof value === "string" && allowed.has(value) ? value : null;
  return {
    address: pick(input?.address),
    city: pick(input?.city),
    state: pick(input?.state),
    zip: pick(input?.zip),
    latitude: pick(input?.latitude),
    longitude: pick(input?.longitude),
    apn: pick(input?.apn),
    mailing: pick(input?.mailing),
    fullAddress: pick(input?.fullAddress),
    rowId: pick(input?.rowId),
  };
}

export function emptyMapping(): ColumnMapping {
  return {
    address: null,
    city: null,
    state: null,
    zip: null,
    latitude: null,
    longitude: null,
    apn: null,
    mailing: null,
    fullAddress: null,
    rowId: null,
  };
}
