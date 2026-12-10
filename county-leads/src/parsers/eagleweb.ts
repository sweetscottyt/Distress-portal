import { load } from "cheerio";
import { parseUsDate } from "../shared/dates.js";
import { inferSingleCity } from "../shared/cities.js";
import { cleanText, clip } from "../shared/text.js";
import type { ParseFailure, ParsedLead } from "../shared/types.js";

export interface EagleDocument {
  docType: "NOTS" | "LIS";
  docNumber: string;
  recordingDate: string | null;
  ownerName: string | null;
  trustees: string | null;
  parcels: string[];
  related: string[];
  legal: string;
  truncated: boolean;
  sourceUrl: string;
}

export interface EaglePage {
  documents: EagleDocument[];
  failures: ParseFailure[];
  skipped: number;
  foundCount: number | null;
  nextHref: string | null;
  confirmedFilter: boolean;
}

function classify(label: string): "NOTS" | "LIS" | null {
  if (/lis pendens/i.test(label)) return "LIS";
  if (/not\/trustee|notice of trustee/i.test(label)) return "NOTS";
  return null;
}

function namesFrom(value: string): string | null {
  const cleaned = cleanText(value).replace(/NOTICE TO THE PUBLIC/gi, "").replace(/\s+,/g, ",").replace(/^[,\s]+|[,\s]+$/g, "");
  return cleaned || null;
}

function parcelsFrom(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/Parcel:\s*([A-Z0-9-]+)/gi)) {
    const parcel = match[1].replace(/[.,]+$/g, "");
    if (parcel && !found.includes(parcel)) found.push(parcel);
  }
  return found;
}

export function parseEagleResults(html: string, pageUrl: string): EaglePage {
  const $ = load(html);
  const bodyId = $("body").attr("id") ?? "";
  if (bodyId === "PAGE_LOGIN" || /Public Login/i.test(html)) {
    throw new Error("EagleWeb returned the login page");
  }
  const banner = cleanText($(".pagebanner").first().text());
  const foundMatch = banner.match(/(\d+)\s+items found/i) ?? html.match(/(\d+)\s+items found/i);
  const foundCount = foundMatch ? Number(foundMatch[1]) : null;
  const confirmedFilter = /Doc Type=/i.test(html);
  const next = $(".pagelinks a")
    .toArray()
    .map((anchor) => ({ href: $(anchor).attr("href") ?? "", text: cleanText($(anchor).text()) }))
    .find((link) => /next|›|»/i.test(link.text) && link.href);
  const documents: EagleDocument[] = [];
  const failures: ParseFailure[] = [];
  let skipped = 0;

  $("#searchResultsTable tbody tr").each((_, row) => {
    const link = $(row).find("td").first().find("a").first();
    const htmlParts = (link.html() ?? "").split(/<br\s*\/?>/i).map((part) => cleanText(load(part).text()));
    const label = htmlParts[0] ?? "";
    const docNumber = htmlParts[1] ?? "";
    const kind = classify(label);
    if (!kind) {
      skipped += 1;
      return;
    }
    if (!/^\d+$/.test(docNumber)) {
      failures.push({ error: "EagleWeb row has no document number", raw: cleanText($(row).text()).slice(0, 500) });
      return;
    }
    const summary = cleanText($(row).find("td").eq(1).text());
    const href = link.attr("href") ?? "";
    const sourceUrl = href ? new URL(href, pageUrl).toString() : pageUrl;
    const grantor = summary.match(/Grantor:\s*(.*?)\s*Grantee:/i);
    const grantee = summary.match(/Grantee:\s*(.*?)(?:Subdivision|Parcel:|Remarks:|$)/i);
    const related = [...summary.matchAll(/Related:\s*(\d+)/gi)].map((match) => match[1]);
    documents.push({
      docType: kind,
      docNumber,
      recordingDate: parseUsDate(summary),
      ownerName: namesFrom(grantee?.[1] ?? ""),
      trustees: namesFrom(grantor?.[1] ?? ""),
      parcels: parcelsFrom(summary),
      related,
      legal: summary,
      truncated: summary.includes("..."),
      sourceUrl,
    });
  });

  return {
    documents,
    failures,
    skipped,
    foundCount,
    nextHref: next?.href ? new URL(next.href, pageUrl).toString() : null,
    confirmedFilter,
  };
}

export function parseEagleDetail(html: string): {
  parcels: string[];
  ownerName: string | null;
  trustees: string | null;
  legal: string;
} {
  const $ = load(html);
  const legalParts: string[] = [];
  const parcels: string[] = [];
  $("#SelectedGroupLegal span.text").each((_, element) => {
    const text = cleanText($(element).text());
    if (!text) return;
    legalParts.push(text);
    const match = text.match(/^Parcel:\s*([A-Z0-9-]+)/i);
    if (match && !parcels.includes(match[1])) parcels.push(match[1]);
  });
  let ownerName: string | null = null;
  let trustees: string | null = null;
  $("table.sortableDataTable").each((_, table) => {
    const header = cleanText($(table).find("th").first().text());
    const values = $(table)
      .find("span.text")
      .toArray()
      .map((element) => cleanText($(element).text()))
      .filter(Boolean);
    if (/grantor public/i.test(header)) ownerName = namesFrom(values.join(", "));
    if (/^trustee$/i.test(header)) trustees = namesFrom(values.join(", "));
  });
  return { parcels, ownerName, trustees, legal: legalParts.join("; ") };
}

export function eagleDocumentsToLeads(documents: EagleDocument[]): { leads: ParsedLead[]; failures: ParseFailure[] } {
  const leads: ParsedLead[] = [];
  const failures: ParseFailure[] = [];
  for (const document of documents) {
    const city = inferSingleCity(document.legal);
    const note =
      document.docType === "LIS"
        ? "Lis Pendens recorded with the Grant County Auditor. A street address is added only when a Columbia Basin Herald legal matches this parcel or instrument."
        : "Notice of Trustee Sale recorded with the Grant County Auditor. A street address is added only when a Columbia Basin Herald legal matches this parcel or instrument.";
    const base: Omit<ParsedLead, "parcel_number"> = {
      lead_type: "pre_foreclosure",
      owner_name: document.ownerName,
      property_address: null,
      mailing_address: null,
      case_or_doc_number: document.docNumber,
      filing_or_sale_date: document.recordingDate,
      amount_cents: null,
      source_name: "grant_eagleweb",
      source_url: document.sourceUrl,
      raw: {
        date_kind: "recording",
        doc_type: document.docType,
        related_documents: document.related,
        trustees: document.trustees,
        legal: clip(document.legal, 2000),
        truncated: document.truncated,
      },
      county: "Grant",
      city,
      zip: null,
      lat: null,
      lon: null,
      derived: false,
      notes: note,
    };
    if (document.parcels.length === 0) {
      leads.push({ ...base, parcel_number: null });
      continue;
    }
    for (const parcel of document.parcels) {
      leads.push({ ...base, parcel_number: parcel });
    }
  }
  return { leads, failures };
}
