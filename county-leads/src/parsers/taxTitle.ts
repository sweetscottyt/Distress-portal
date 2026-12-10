import ExcelJS from "exceljs";
import { inferSingleCity } from "../shared/cities.js";
import { dollarsToCents } from "../shared/money.js";
import { cleanText, clip } from "../shared/text.js";
import { SOURCE_URLS, type ParseFailure, type ParsedLead } from "../shared/types.js";

const PARCEL_RE = /^\d{2}-\d{4}-\d{3}$/;

export function cellToString(value: ExcelJS.CellValue): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value).trim();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("").trim();
    }
    if ("result" in value) return cellToString(value.result as ExcelJS.CellValue);
    if ("text" in value && typeof value.text === "string") return value.text.trim();
  }
  return "";
}

interface OpenRecord {
  parcel: string;
  legal: string[];
  amount: number | null;
}

function pushLead(record: OpenRecord, leads: ParsedLead[]): void {
  const legal = cleanText(record.legal.join(" "));
  const cents = record.amount == null ? null : dollarsToCents(record.amount);
  leads.push({
    lead_type: "tax_delinquent",
    owner_name: null,
    property_address: null,
    mailing_address: null,
    parcel_number: record.parcel,
    case_or_doc_number: null,
    filing_or_sale_date: null,
    amount_cents: cents,
    source_name: "grant_tax_title",
    source_url: SOURCE_URLS.taxTitle,
    raw: {
      date_kind: "assessed",
      legal,
      amount_kind: "assessed_value",
    },
    county: "Grant",
    city: inferSingleCity(legal),
    zip: null,
    lat: null,
    lon: null,
    derived: false,
    notes: clip(
      "Grant County Treasurer tax-title list. The amount is the assessed value on that list, not the unpaid tax. The file has no owner and no situs address.",
      500,
    ),
  });
}

export async function parseTaxTitleWorkbook(data: Uint8Array): Promise<{ leads: ParsedLead[]; failures: ParseFailure[] }> {
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) {
    throw new Error("Tax-title download was not an XLSX file");
  }
  const workbook = new ExcelJS.Workbook();
  // exceljs 4's published types still describe the older Node Buffer class.
  await workbook.xlsx.load(data as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("Tax-title workbook has no sheet");

  let headerRow = 0;
  let parcelCol = 0;
  let legalCol = 0;
  let valueCol = 0;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (headerRow) return;
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const text = cellToString(cell.value).toLowerCase();
      // Merged header cells repeat the label. Keep the first column, which holds the values.
      if (text === "parcel number" && !parcelCol) parcelCol = col;
      if (text.includes("legal") && !legalCol) legalCol = col;
      if (text.includes("assessed") && !valueCol) valueCol = col;
    });
    if (parcelCol && legalCol) headerRow = rowNumber;
  });
  if (!headerRow) throw new Error("Tax-title sheet has no parcel header row");

  const leads: ParsedLead[] = [];
  const failures: ParseFailure[] = [];
  let current: OpenRecord | null = null;

  const finish = () => {
    if (!current) return;
    pushLead(current, leads);
    current = null;
  };

  for (let rowNumber = headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const parcelText = cellToString(row.getCell(parcelCol).value);
    const legalText = legalCol ? cellToString(row.getCell(legalCol).value) : "";
    const valueText = valueCol ? cellToString(row.getCell(valueCol).value) : "";
    if (/^updated\b/i.test(parcelText) || /^updated\b/i.test(legalText)) continue;
    if (!parcelText && !legalText && !valueText) continue;
    if (parcelText && !PARCEL_RE.test(parcelText)) {
      failures.push({
        error: "unrecognized parcel number",
        raw: { parcel: parcelText, legal: legalText, value: valueText },
      });
      finish();
      continue;
    }
    if (parcelText) {
      finish();
      current = { parcel: parcelText, legal: legalText ? [legalText] : [], amount: null };
    } else if (current && legalText) {
      current.legal.push(legalText);
    }
    if (current && valueText) {
      const amount = Number(valueText.replace(/[$,]/g, ""));
      if (Number.isFinite(amount)) current.amount = amount;
    }
  }
  finish();
  return { leads, failures };
}
