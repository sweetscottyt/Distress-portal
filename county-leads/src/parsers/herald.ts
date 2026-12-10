import { load } from "cheerio";
import { inferSingleCity, titleCity } from "../shared/cities.js";
import { isIsoDate, parseDayOfDate, parseLongDate } from "../shared/dates.js";
import { cleanText } from "../shared/text.js";

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

export interface HeraldArticleLink {
  url: string;
  date: string;
  title: string;
}

export interface HeraldNotice {
  parcels: string[];
  instruments: string[];
  street: string | null;
  city: string | null;
  zip: string | null;
  saleDate: string | null;
  trusteeSaleNumber: string | null;
  trustor: string | null;
  sourceUrl: string;
}

export function parseHeraldIndex(html: string, pageUrl: string): HeraldArticleLink[] {
  const $ = load(html);
  const links: HeraldArticleLink[] = [];
  const seen = new Set<string>();
  $("a[href]").each((_, element) => {
    const href = $(element).attr("href") ?? "";
    if (!/legals-for-/i.test(href)) return;
    const absolute = new URL(href, pageUrl).toString();
    const match = absolute.match(/\/news\/(\d{4})\/([a-z]{3})\/(\d{2})\//i);
    if (!match) return;
    const month = MONTHS[match[2].toLowerCase()];
    if (!month) return;
    const date = `${match[1]}-${month}-${match[3]}`;
    if (!isIsoDate(date) || seen.has(absolute)) return;
    seen.add(absolute);
    links.push({ url: absolute, date, title: cleanText($(element).text()) });
  });
  return links;
}

export function heraldHasNextPage(html: string, page: number): boolean {
  return new RegExp(`page=${page + 1}`, "i").test(html);
}

function unique(values: string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const cleaned = value.replace(/[.,;]+$/g, "").trim();
    if (cleaned && !out.includes(cleaned)) out.push(cleaned);
  }
  return out;
}

function parseStreet(chunk: string): { street: string | null; city: string | null; zip: string | null } {
  const match = chunk.match(/commonly known as\s+(.+?),\s*([A-Za-z .'-]+?),\s*(?:WA|WASHINGTON)\s+(\d{5})/i);
  if (!match) return { street: null, city: null, zip: null };
  const city = titleCity(match[2]);
  return {
    street: cleanText(match[1]),
    city: city || inferSingleCity(match[2]),
    zip: match[3],
  };
}

export function parseHeraldArticle(html: string, sourceUrl: string): HeraldNotice[] {
  const $ = load(html);
  const chunks = $(".fr-view")
    .toArray()
    .map((element) => cleanText($(element).text()))
    .filter(Boolean);
  const text = chunks.join("\n") || cleanText($("article").text());
  if (!text) return [];
  const parts = text.split(/NOTICE OF TRUSTEE.?S SALE/i).slice(1);
  return parts.map((part) => {
    const address = parseStreet(part);
    const saleWindow = part.match(/will (?:be )?sell[\s\S]{0,400}/i)?.[0] ?? part;
    const instruments = unique([
      ...part.matchAll(/instrument(?:\s+number|\s+no\.?|#)?\s*[:#]?\s*(\d{6,})/gi),
    ].map((match) => match[1]));
    const parcels = unique(
      [...part.matchAll(/(?:APN|tax parcel(?: number)?|parcel(?: number)?)\s*[:#]?\s*([A-Z0-9-]{5,})/gi)].map((match) => match[1]),
    );
    const trustor = part.match(/executed by\s+(.+?)\s+as trustor/i);
    const saleNumber = part.match(/(?:TS|trustee.?s sale)\s*(?:no\.?|number|#)\s*[:#]?\s*([A-Z0-9-]{4,})/i);
    return {
      parcels,
      instruments,
      street: address.street,
      city: address.city,
      zip: address.zip,
      saleDate: parseDayOfDate(saleWindow) ?? parseLongDate(saleWindow) ?? parseDayOfDate(part) ?? parseLongDate(part),
      trusteeSaleNumber: saleNumber?.[1] ?? null,
      trustor: trustor ? cleanText(trustor[1]) : null,
      sourceUrl,
    };
  });
}
