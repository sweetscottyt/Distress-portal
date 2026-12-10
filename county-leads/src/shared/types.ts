import { z } from "zod";

export const LEAD_TYPES = ["code_violation", "tax_delinquent", "pre_foreclosure"] as const;
export type LeadType = (typeof LEAD_TYPES)[number];

export const COUNTIES = ["King", "Grant"] as const;
export type County = (typeof COUNTIES)[number];

export const RUN_STATUSES = ["success", "success_zero", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export interface ParsedLead {
  lead_type: LeadType;
  owner_name: string | null;
  property_address: string | null;
  mailing_address: string | null;
  parcel_number: string | null;
  case_or_doc_number: string | null;
  filing_or_sale_date: string | null;
  amount_cents: number | null;
  source_name: string;
  source_url: string;
  raw: Record<string, unknown>;
  county: County;
  city: string | null;
  zip: string | null;
  lat: number | null;
  lon: number | null;
  derived: boolean;
  notes: string | null;
}

export interface ParseFailure {
  error: string;
  raw: unknown;
  source_url?: string;
}

export interface LeadFields {
  stable_id: string;
  county: County;
  city: string | null;
  zip: string | null;
  lead_type: LeadType;
  owner_name: string | null;
  property_address: string | null;
  address_norm: string | null;
  mailing_address: string | null;
  parcel_number: string | null;
  parcel_norm: string | null;
  case_or_doc_number: string | null;
  filing_or_sale_date: string | null;
  amount_cents: number | null;
  source_names: string[];
  origin_source: string;
  source_url: string;
  raw: Record<string, unknown>;
  lat: number | null;
  lon: number | null;
  derived: boolean;
  notes: string | null;
}

export const USER_AGENT =
  "CountyLeadsBot/1.0 (private county public-record dashboard; one daily pull; 2-5s between requests)";

export const MIN_DELAY_MS = 2000;
export const MAX_DELAY_MS = 5000;

export const SCRAPER_API_ORIGIN = "https://api.scraperapi.com/";

export const SOURCE_URLS = {
  rentonLayer:
    "https://webmaps.rentonwa.gov/as03/rest/services/Operational/PermitsAndConstruction/MapServer/1",
  kingParcels:
    "https://gismaps.kingcounty.gov/arcgis/rest/services/Property/KingCo_PropertyInfo/MapServer/2",
  kingReceivables: "https://data.kingcounty.gov/resource/dkna-i698.json",
  eagleBase: "https://grantcountywa-recorder.tylerhost.net/grantrecorder",
  heraldIndex: "https://columbiabasinherald.com/news/records/legals/",
  sheriff: "https://www.grantcountywa.gov/370/Pending-Sheriff-Sales",
  taxTitle: "https://www.grantcountywa.gov/DocumentCenter/View/6290",
} as const;

export const NOT_COVERED = [
  {
    id: "king_preforeclosure",
    label: "King County pre-foreclosure",
    reason:
      "Not covered. The address-bearing source is the Daily Journal of Commerce foreclosure database, which requires a paid subscription. The county recorder's terms prohibit automated access.",
  },
  {
    id: "probate",
    label: "Probate",
    reason:
      "Not covered. Published notices are names and cause numbers only, and King County court records require a login. Names are not relabeled as property leads.",
  },
  {
    id: "divorce",
    label: "Divorce filings",
    reason:
      "Not covered. Grant County's court portal is captcha-protected and has no addresses. King County court search requires a login and has no addresses.",
  },
  {
    id: "moses_lake_code",
    label: "Moses Lake code violations",
    reason:
      "Not covered. The city has no public code-enforcement dataset. Records are available only through a public records request.",
  },
] as const;

export const LeadInput = z.object({
  lead_type: z.enum(LEAD_TYPES),
  owner_name: z.string().nullable(),
  property_address: z.string().nullable(),
  mailing_address: z.string().nullable(),
  parcel_number: z.string().nullable(),
  case_or_doc_number: z.string().nullable(),
  filing_or_sale_date: z.string().nullable(),
  amount_cents: z.number().int().nullable(),
  source_name: z.string().min(1),
  source_url: z.string().url(),
  county: z.enum(COUNTIES),
  city: z.string().nullable(),
  zip: z.string().nullable(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  derived: z.boolean(),
  notes: z.string().nullable(),
});
