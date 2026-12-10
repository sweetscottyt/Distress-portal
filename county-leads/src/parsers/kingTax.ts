import { parsePaddedCents } from "../shared/money.js";
import { clip } from "../shared/text.js";
import { SOURCE_URLS, type ParseFailure, type ParsedLead } from "../shared/types.js";

export interface ReceivableRow {
  account_number?: unknown;
  bill_year?: unknown;
  receivable_type?: unknown;
  billed_amount?: unknown;
  paid_amount?: unknown;
  tax_status?: unknown;
  account_status?: unknown;
}

export interface ParcelHit {
  parcel_norm: string;
  parcel_number: string;
  address: string | null;
  city: string | null;
  zip: string | null;
}

interface YearBalance {
  billed: bigint;
  paid: bigint;
}

/**
 * Derived delinquency: real-property rows (type R) for years before `priorToYear`
 * where billed cents exceed paid cents. One lead per parcel. This is not an
 * official Treasurer delinquent list.
 */
export function parseKingReceivables(
  rows: unknown,
  priorToYear: number,
): { leads: ParsedLead[]; failures: ParseFailure[]; skipped: number } {
  if (!Array.isArray(rows)) throw new Error("Socrata receivables payload was not a list");
  const failures: ParseFailure[] = [];
  const grouped = new Map<string, { years: Map<string, YearBalance>; accounts: Set<string> }>();
  let skipped = 0;

  for (const row of rows) {
    if (!row || typeof row !== "object") {
      failures.push({ error: "receivable row was not an object", raw: row });
      continue;
    }
    const record = row as ReceivableRow;
    const type = String(record.receivable_type ?? "");
    const year = String(record.bill_year ?? "");
    if (type !== "R" || !/^\d{4}$/.test(year) || Number(year) >= priorToYear) {
      skipped += 1;
      continue;
    }
    const billed = parsePaddedCents(record.billed_amount);
    const paid = parsePaddedCents(record.paid_amount);
    if (billed == null || paid == null) {
      failures.push({ error: "receivable amounts were not zero-padded cents", raw: record });
      continue;
    }
    if (billed <= paid) {
      skipped += 1;
      continue;
    }
    const account = String(record.account_number ?? "").replace(/[^A-Za-z0-9]/g, "");
    const parcel = account.slice(0, 10);
    if (parcel.length < 6) {
      failures.push({ error: "receivable account number did not contain a parcel", raw: record });
      continue;
    }
    const bucket = grouped.get(parcel) ?? { years: new Map<string, YearBalance>(), accounts: new Set<string>() };
    const current = bucket.years.get(year) ?? { billed: 0n, paid: 0n };
    current.billed += billed;
    current.paid += paid;
    bucket.years.set(year, current);
    if (account) bucket.accounts.add(account);
    grouped.set(parcel, bucket);
  }

  const leads: ParsedLead[] = [];
  for (const [parcel, bucket] of grouped) {
    let balance = 0n;
    const yearRows: { year: string; billed_cents: string; paid_cents: string; balance_cents: string }[] = [];
    for (const [year, amounts] of [...bucket.years.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const yearBalance = amounts.billed - amounts.paid;
      if (yearBalance <= 0n) continue;
      balance += yearBalance;
      yearRows.push({
        year,
        billed_cents: amounts.billed.toString(),
        paid_cents: amounts.paid.toString(),
        balance_cents: yearBalance.toString(),
      });
    }
    if (balance <= 0n || yearRows.length === 0) continue;
    const cents = Number(balance);
    if (!Number.isSafeInteger(cents)) {
      failures.push({ error: "unpaid balance is too large", raw: { parcel, balance: balance.toString() } });
      continue;
    }
    const years = yearRows.map((row) => row.year);
    leads.push({
      lead_type: "tax_delinquent",
      owner_name: null,
      property_address: null,
      mailing_address: null,
      parcel_number: parcel,
      case_or_doc_number: years.join(","),
      filing_or_sale_date: null,
      amount_cents: cents,
      source_name: "king_tax_receivables",
      source_url: `${SOURCE_URLS.kingReceivables}?account_number=${parcel}`,
      raw: {
        date_kind: "bill_years",
        derived: true,
        bill_years: yearRows,
        accounts: [...bucket.accounts],
      },
      county: "King",
      city: null,
      zip: null,
      lat: null,
      lon: null,
      derived: true,
      notes: clip(
        `Derived: billed amount is greater than paid amount for prior tax years ${years.join(", ")}. Not the King County Treasurer's official delinquent list.`,
        2000,
      ),
    });
  }
  return { leads, failures, skipped };
}

export function filterToRenton(
  leads: ParsedLead[],
  parcels: Map<string, ParcelHit>,
): ParsedLead[] {
  const kept: ParsedLead[] = [];
  for (const lead of leads) {
    const key = (lead.parcel_number ?? "").toUpperCase();
    const parcel = parcels.get(key);
    if (!parcel || (parcel.city ?? "").toUpperCase() !== "RENTON") continue;
    kept.push({
      ...lead,
      property_address: parcel.address,
      city: "Renton",
      zip: parcel.zip,
      parcel_number: parcel.parcel_number || lead.parcel_number,
    });
  }
  return kept;
}
