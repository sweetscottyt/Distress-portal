import { epochMsToPacificDate } from "../shared/dates.js";
import { clip, cleanText } from "../shared/text.js";
import { SOURCE_URLS, type ParseFailure, type ParsedLead } from "../shared/types.js";

interface RentonAttributes {
  CASENUMBER?: string | null;
  OPENEDDATE?: number | string | null;
  CLOSEDDATE?: number | string | null;
  CMCODECASESTATUS?: string | null;
  DESCRIPTION?: string | null;
  CODENUMBER?: string | null;
  CODEDESCRIPTION?: string | null;
  PID?: string | null;
  LAT?: number | null;
  LON?: number | null;
}

export interface RentonPayload {
  error?: { message?: string };
  features?: { attributes?: RentonAttributes }[];
  exceededTransferLimit?: boolean;
}

function asNumber(value: number | string | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function coord(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value === 0) return null;
  return value;
}

export function parseRentonCases(payload: RentonPayload, scrapedAt: string): { leads: ParsedLead[]; failures: ParseFailure[] } {
  if (payload.error) {
    throw new Error(payload.error.message || "Renton code layer returned an error");
  }
  const leads: ParsedLead[] = [];
  const failures: ParseFailure[] = [];
  for (const feature of payload.features ?? []) {
    const attributes = feature.attributes ?? {};
    const caseNumber = cleanText(attributes.CASENUMBER);
    const parcel = cleanText(attributes.PID);
    if (!caseNumber && !parcel) {
      failures.push({ error: "code case has no case number or parcel", raw: attributes });
      continue;
    }
    const opened = asNumber(attributes.OPENEDDATE);
    const description = cleanText(attributes.DESCRIPTION);
    const codeDescription = cleanText(attributes.CODEDESCRIPTION);
    const note = [codeDescription, description].filter(Boolean).join(" — ");
    leads.push({
      lead_type: "code_violation",
      owner_name: null,
      property_address: null,
      mailing_address: null,
      parcel_number: parcel || null,
      case_or_doc_number: caseNumber || null,
      filing_or_sale_date: opened == null ? null : epochMsToPacificDate(opened),
      amount_cents: null,
      source_name: "renton_code_enforcement",
      source_url: caseNumber
        ? `${SOURCE_URLS.rentonLayer}/query?where=${encodeURIComponent(`CASENUMBER='${caseNumber.replace(/'/g, "")}'`)}&outFields=*&f=json`
        : SOURCE_URLS.rentonLayer,
      raw: {
        date_kind: "opened",
        status: cleanText(attributes.CMCODECASESTATUS) || null,
        code_number: cleanText(attributes.CODENUMBER) || null,
        code_description: codeDescription || null,
        description,
        code_cases: caseNumber
          ? [{ number: caseNumber, opened: opened == null ? null : epochMsToPacificDate(opened), description, code: codeDescription }]
          : [],
      },
      county: "King",
      city: "Renton",
      zip: null,
      lat: coord(attributes.LAT),
      lon: coord(attributes.LON),
      derived: false,
      notes: clip(note, 2000),
    });
  }
  void scrapedAt;
  return { leads, failures };
}
