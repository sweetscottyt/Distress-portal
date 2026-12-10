import { pacificDate } from "./dates.js";
import { annotateStacked, compareByNewToday, type Stackable } from "./score.js";

export interface LeadFilter {
  county?: string | null;
  city?: string | null;
  leadType?: string | null;
  from?: string | null;
  to?: string | null;
  hot?: boolean;
}

export interface DatedLead extends Stackable {
  city: string | null;
  filing_or_sale_date: string | null;
  first_seen_at: string;
  stable_id: string;
}

export function filterDashboardLeads<T extends DatedLead>(rows: T[], filters: LeadFilter, today: string) {
  const annotated = annotateStacked(rows).map((row) => ({
    ...row,
    new_today: pacificDate(new Date(row.first_seen_at)) === today,
  }));
  const matched = annotated.filter((row) => {
    if (filters.county && row.county !== filters.county) return false;
    if (filters.leadType && row.lead_type !== filters.leadType) return false;
    if (filters.city === "__blank__") {
      if (row.city) return false;
    } else if (filters.city && (row.city ?? "").toLowerCase() !== filters.city.toLowerCase()) return false;
    if (filters.from && (!row.filing_or_sale_date || row.filing_or_sale_date < filters.from)) return false;
    if (filters.to && (!row.filing_or_sale_date || row.filing_or_sale_date > filters.to)) return false;
    if (filters.hot && !row.hot) return false;
    return true;
  });
  matched.sort(compareByNewToday);
  return matched;
}
