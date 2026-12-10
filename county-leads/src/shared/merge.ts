import { normalizeAddress } from "./address.js";
import { identityKey, stableId } from "./identity.js";
import { clip, preferLonger, unionParts } from "./text.js";
import type { LeadFields, ParsedLead } from "./types.js";

const DATE_RANK: Record<string, number> = {
  sale: 50,
  sheriff: 40,
  recording: 30,
  opened: 20,
  assessed: 10,
  bill_years: 10,
};

function dateKind(raw: Record<string, unknown>): string {
  return typeof raw.date_kind === "string" ? raw.date_kind : "";
}

function preferDate(
  existing: LeadFields | null,
  incoming: LeadFields,
): { date: string | null; kind: string } {
  const existingKind = existing ? dateKind(existing.raw) : "";
  const incomingKind = dateKind(incoming.raw);
  const existingRank = DATE_RANK[existingKind] ?? 0;
  const incomingRank = DATE_RANK[incomingKind] ?? 0;
  if (incoming.filing_or_sale_date && incomingRank > existingRank) {
    return { date: incoming.filing_or_sale_date, kind: incomingKind };
  }
  if (existing?.filing_or_sale_date) return { date: existing.filing_or_sale_date, kind: existingKind };
  return { date: incoming.filing_or_sale_date, kind: incomingKind };
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function mergeRaw(existing: Record<string, unknown> | null, incoming: Record<string, unknown>, kind: string): Record<string, unknown> {
  const contributions = [...asArray(existing?.contributions), ...asArray(incoming.contributions)].slice(-20);
  const related = new Set<string>();
  for (const value of [...asArray(existing?.related_documents), ...asArray(incoming.related_documents)]) {
    if (typeof value === "string" && value.trim()) related.add(value.trim());
  }
  const cases = new Map<string, unknown>();
  for (const value of [...asArray(existing?.code_cases), ...asArray(incoming.code_cases)]) {
    if (value && typeof value === "object" && "number" in value && typeof value.number === "string") {
      cases.set(value.number, value);
    }
  }
  return {
    ...(existing ?? {}),
    ...incoming,
    date_kind: kind,
    contributions,
    related_documents: [...related],
    code_cases: [...cases.values()],
  };
}

export function toLeadFields(lead: ParsedLead, originSource: string): LeadFields {
  const parcelNorm = identityKey(lead.parcel_number, null);
  const key = identityKey(lead.parcel_number, lead.case_or_doc_number);
  if (!key) throw new Error("lead has no parcel or document number");
  const address = normalizeAddress(lead.property_address);
  return {
    stable_id: stableId(lead.county, lead.lead_type, key),
    county: lead.county,
    city: clip(lead.city, 80),
    zip: clip(lead.zip, 10),
    lead_type: lead.lead_type,
    owner_name: clip(lead.owner_name, 500),
    property_address: address,
    address_norm: address ? address.toLowerCase() : null,
    mailing_address: clip(lead.mailing_address, 300),
    parcel_number: clip(lead.parcel_number, 40),
    parcel_norm: parcelNorm || null,
    case_or_doc_number: clip(lead.case_or_doc_number, 400),
    filing_or_sale_date: lead.filing_or_sale_date,
    amount_cents: lead.amount_cents,
    source_names: [lead.source_name],
    origin_source: originSource,
    source_url: lead.source_url,
    raw: lead.raw,
    lat: lead.lat,
    lon: lead.lon,
    derived: lead.derived,
    notes: clip(lead.notes, 2000),
  };
}

export function mergeLead(existing: LeadFields | null, incoming: LeadFields): LeadFields {
  if (existing && existing.stable_id !== incoming.stable_id) {
    throw new Error("cannot merge leads with different ids");
  }
  const chosen = preferDate(existing, incoming);
  const notes = clip(unionParts(existing?.notes ?? null, incoming.notes, "|"), 2000);
  const raw = mergeRaw(existing?.raw ?? null, incoming.raw, chosen.kind);
  const names = new Set([...(existing?.source_names ?? []), ...incoming.source_names]);
  return {
    stable_id: incoming.stable_id,
    county: existing?.county ?? incoming.county,
    city: existing?.city || incoming.city,
    zip: existing?.zip || incoming.zip,
    lead_type: existing?.lead_type ?? incoming.lead_type,
    owner_name: preferLonger(existing?.owner_name ?? null, incoming.owner_name),
    property_address: existing?.property_address || incoming.property_address,
    address_norm: (existing?.property_address || incoming.property_address)?.toLowerCase() ?? null,
    mailing_address: existing?.mailing_address || incoming.mailing_address,
    parcel_number: existing?.parcel_number || incoming.parcel_number,
    parcel_norm: existing?.parcel_norm || incoming.parcel_norm,
    case_or_doc_number: unionParts(existing?.case_or_doc_number ?? null, incoming.case_or_doc_number, ";"),
    filing_or_sale_date: chosen.date,
    amount_cents: incoming.amount_cents != null ? incoming.amount_cents : (existing?.amount_cents ?? null),
    source_names: [...names].sort(),
    origin_source: existing?.origin_source ?? incoming.origin_source,
    source_url: existing?.source_url || incoming.source_url,
    raw,
    lat: existing?.lat ?? incoming.lat,
    lon: existing?.lon ?? incoming.lon,
    derived: Boolean(existing?.derived || incoming.derived),
    notes,
  };
}

export function consolidateLeads(leads: ParsedLead[], originSource: string): LeadFields[] {
  const grouped = new Map<string, LeadFields>();
  for (const lead of leads) {
    const fields = toLeadFields(lead, originSource);
    grouped.set(fields.stable_id, mergeLead(grouped.get(fields.stable_id) ?? null, fields));
  }
  return [...grouped.values()];
}
