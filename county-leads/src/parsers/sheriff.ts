import { createHash } from "node:crypto";
import { load } from "cheerio";
import { inferSingleCity } from "../shared/cities.js";
import { parseLongDate } from "../shared/dates.js";
import { cleanText, clip } from "../shared/text.js";
import type { ParseFailure, ParsedLead } from "../shared/types.js";

export function parseSheriffPage(html: string, pageUrl: string): { leads: ParsedLead[]; failures: ParseFailure[] } {
  if (!/Pending Sheriff Sales/i.test(html)) {
    throw new Error("Sheriff page did not contain the pending-sales title");
  }
  const $ = load(html);
  const widgets = $("section.widgetRelatedDocuments");
  if (widgets.length === 0) {
    throw new Error("Sheriff page has no sales widget; refusing to treat that as an empty list");
  }
  const leads: ParsedLead[] = [];
  const failures: ParseFailure[] = [];
  widgets.each((_, section) => {
    const title = cleanText($(section).find("h3.widgetTitle").first().text());
    if (!title || !/\d/.test(title)) return;
    const documentId = $(section).find("[data-documentid]").first().attr("data-documentid")?.trim() ?? "";
    const href = $(section).find("a[href]").first().attr("href") ?? "";
    const sourceUrl = href ? new URL(href, pageUrl).toString() : pageUrl;
    if (!documentId && !title) {
      failures.push({ error: "sheriff sale has no title or document id", raw: cleanText($(section).text()).slice(0, 300) });
      return;
    }
    const addressPart = title.includes(":") ? title.slice(0, title.indexOf(":")).trim() : title;
    const city = inferSingleCity(title);
    const street = city
      ? addressPart.replace(new RegExp(`,?\\s*${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"), "").trim()
      : addressPart;
    const docNumber = documentId || createHash("sha256").update(title.toUpperCase()).digest("hex").slice(0, 16);
    leads.push({
      lead_type: "pre_foreclosure",
      owner_name: null,
      property_address: street || null,
      mailing_address: null,
      parcel_number: null,
      case_or_doc_number: docNumber,
      filing_or_sale_date: parseLongDate(title),
      amount_cents: null,
      source_name: "grant_sheriff_sale",
      source_url: sourceUrl,
      raw: {
        date_kind: "sheriff",
        title,
        judicial_sale: true,
      },
      county: "Grant",
      city,
      zip: null,
      lat: null,
      lon: null,
      derived: false,
      notes: clip(
        "Pending Grant County Sheriff sale. This is a court execution on a money judgment, not a lender trustee sale.",
        500,
      ),
    });
  });
  return { leads, failures };
}
