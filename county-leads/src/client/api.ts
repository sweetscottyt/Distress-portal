export class AuthError extends Error {}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    credentials: "same-origin",
  });
  const text = await response.text();
  let data = {} as T & { error?: string };
  if (text) {
    try {
      data = JSON.parse(text) as T & { error?: string };
    } catch {
      data = {} as T & { error?: string };
    }
  }
  if (response.status === 401 && !path.startsWith("/api/login")) throw new AuthError("Sign in required.");
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

export interface LeadRow {
  stable_id: string;
  county: string;
  city: string | null;
  zip: string | null;
  lead_type: string;
  owner_name: string | null;
  property_address: string | null;
  mailing_address: string | null;
  parcel_number: string | null;
  case_or_doc_number: string | null;
  filing_or_sale_date: string | null;
  amount_cents: number | null;
  source_names: string;
  origin_source: string;
  source_url: string;
  lat: number | null;
  lon: number | null;
  derived: boolean;
  notes: string | null;
  first_seen_at: string;
  scraped_at: string;
  stacked_score: number;
  hot: boolean;
  new_today: boolean;
}

export interface LeadsResponse {
  rows: LeadRow[];
  total: number;
  hot: number;
  new_today: number;
  truncated: boolean;
  offset: number;
  limit: number;
  facets: { cities: string[]; counties: string[]; lead_types: string[] };
}

export interface RunInfo {
  started_at: string;
  finished_at: string | null;
  status: "success" | "success_zero" | "failed" | null;
  rows_found: number | null;
  rows_new: number | null;
  error: string | null;
  detail: string | null;
}

export interface SourcesResponse {
  running: { running: boolean; started_at: string | null; finished_at: string | null; error: string | null; results: { source: string; label: string; status: string; rows_found: number; rows_new: number; error: string | null; detail: string | null }[] | null };
  sources: {
    id: string;
    label: string;
    cadence: string;
    county: string;
    lead_type: string;
    last_run: RunInfo | null;
    last_success: RunInfo | null;
    last_error: RunInfo | null;
    raw_failures_7d: number;
  }[];
  not_covered: { id: string; label: string; reason: string }[];
}
