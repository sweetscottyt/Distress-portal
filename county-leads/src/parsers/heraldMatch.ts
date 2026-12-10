import { normalizeAddress } from "../shared/address.js";
import { inferSingleCity } from "../shared/cities.js";
import { normalizeDoc, normalizeParcel } from "../shared/identity.js";
import type { HeraldNotice } from "./herald.js";
import type { LeadFields } from "../shared/types.js";

export interface EnrichmentResult {
  fields: LeadFields;
  filledAddress: boolean;
}

function relatedDocs(raw: Record<string, unknown>): string[] {
  if (!Array.isArray(raw.related_documents)) return [];
  return raw.related_documents.filter((value): value is string => typeof value === "string");
}

export function noticeMatchesLead(fields: LeadFields, notice: HeraldNotice): boolean {
  const parcel = normalizeParcel(fields.parcel_number);
  if (parcel && notice.parcels.some((value) => normalizeParcel(value) === parcel)) return true;
  const docs = new Set(
    [fields.case_or_doc_number, ...relatedDocs(fields.raw)].flatMap((value) =>
      (value ?? "").split(";").map((part) => normalizeDoc(part)).filter(Boolean),
    ),
  );
  return notice.instruments.some((value) => docs.has(normalizeDoc(value)));
}

/** Fill a recorder lead from a matching legal notice. Does not replace a street address already present. */
export function enrichLead(fields: LeadFields, notices: HeraldNotice[]): EnrichmentResult | null {
  const matches = notices.filter((notice) => noticeMatchesLead(fields, notice));
  if (matches.length === 0) return null;
  const withAddress = matches.find((notice) => notice.street);
  const chosen = withAddress ?? matches[0];
  const hadAddress = Boolean(fields.property_address);
  const address = fields.property_address || normalizeAddress(chosen.street);
  const city = fields.city || chosen.city || inferSingleCity(chosen.street);
  const next: LeadFields = {
    ...fields,
    property_address: address,
    address_norm: address ? address.toLowerCase() : null,
    city,
    zip: fields.zip || chosen.zip,
    owner_name: fields.owner_name || chosen.trustor,
    filing_or_sale_date: chosen.saleDate || fields.filing_or_sale_date,
    source_names: [...new Set([...fields.source_names, "grant_columbia_basin_herald"])].sort(),
    raw: {
      ...fields.raw,
      date_kind: chosen.saleDate ? "sale" : fields.raw.date_kind,
      herald_url: chosen.sourceUrl,
      herald_sale_number: chosen.trusteeSaleNumber,
      recording_date: fields.raw.date_kind === "recording" ? fields.filing_or_sale_date : fields.raw.recording_date,
    },
  };
  if (chosen.saleDate) next.raw.date_kind = "sale";
  return { fields: next, filledAddress: !hadAddress && Boolean(address) };
}
