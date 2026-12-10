import { createHash } from "node:crypto";
import type { County, LeadType } from "./types.js";

export function normalizeParcel(value: string | null | undefined): string {
  if (!value) return "";
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function normalizeDoc(value: string | null | undefined): string {
  if (!value) return "";
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Stable id is the first 24 hex chars of sha256(county|lead_type|parcel_or_doc). */
export function stableId(county: County, leadType: LeadType, parcelOrDoc: string): string {
  return createHash("sha256").update(`${county}|${leadType}|${parcelOrDoc}`).digest("hex").slice(0, 24);
}

export function identityKey(parcel: string | null | undefined, doc: string | null | undefined): string {
  return normalizeParcel(parcel) || normalizeDoc(doc);
}
