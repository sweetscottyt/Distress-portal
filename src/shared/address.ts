import type { ColumnMapping } from "./types.js";

const SUFFIXES = new Set([
  "st", "street", "ave", "avenue", "blvd", "boulevard", "rd", "road",
  "dr", "drive", "ln", "lane", "ct", "court", "pl", "place", "pkwy",
  "parkway", "cir", "circle", "hwy", "highway", "ter", "terrace", "trl", "trail",
]);

const DIRECTIONALS = new Set(["n", "s", "e", "w", "ne", "nw", "se", "sw"]);

const UNIT_WORDS = new Set(["apt", "apartment", "unit", "ste", "suite"]);

const STATES = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "fl", "ga",
  "hi", "id", "il", "in", "ia", "ks", "ky", "la", "me", "md",
  "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj",
  "nm", "ny", "nc", "nd", "oh", "ok", "or", "pa", "ri", "sc",
  "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy", "dc",
]);

const TOKEN_MAP: Record<string, string> = {
  st: "street",
  street: "street",
  ave: "avenue",
  avenue: "avenue",
  blvd: "boulevard",
  boulevard: "boulevard",
  rd: "road",
  road: "road",
  dr: "drive",
  drive: "drive",
  ln: "lane",
  lane: "lane",
  ct: "court",
  court: "court",
  pl: "place",
  place: "place",
  pkwy: "parkway",
  parkway: "parkway",
  cir: "circle",
  circle: "circle",
  hwy: "highway",
  highway: "highway",
  ter: "terrace",
  terrace: "terrace",
  trl: "trail",
  trail: "trail",
  n: "north",
  north: "north",
  s: "south",
  south: "south",
  e: "east",
  east: "east",
  w: "west",
  west: "west",
  ne: "northeast",
  northeast: "northeast",
  nw: "northwest",
  northwest: "northwest",
  se: "southeast",
  southeast: "southeast",
  sw: "southwest",
  southwest: "southwest",
};

function tokenize(input: string): string[] {
  const rough = input
    .toLowerCase()
    .replace(/#/g, " unit ")
    .replace(/[.,'"]/g, " ")
    .replace(/-/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const tokens: string[] = [];
  for (let i = 0; i < rough.length; i++) {
    let token = rough[i] ?? "";
    if (/^\d{9}$/.test(token)) token = token.slice(0, 5);
    const next = rough[i + 1] ?? "";
    if (/^\d{5}$/.test(token) && /^\d{4}$/.test(next)) {
      tokens.push(token);
      i += 1;
      continue;
    }
    if (token !== "usa") tokens.push(token);
  }
  return tokens;
}

function findStateIndex(tokens: string[]): number {
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i] ?? "";
    const next = tokens[i + 1] ?? "";
    if (STATES.has(token) && (next === "" || /^\d{5}$/.test(next))) return i;
  }
  return -1;
}

/**
 * Stable cache key. Punctuation, ZIP+4, and common street suffixes collapse
 * so the same house is not billed twice across PropStream exports.
 * "St" in the middle of a name (Saint) is left alone; the street suffix is expanded.
 */
export function normalizeAddress(input: string): string {
  const tokens = tokenize(input);
  if (tokens.length === 0) return "";

  const stateAt = findStateIndex(tokens);
  if (stateAt === -1) {
    const last = tokens[tokens.length - 1] ?? "";
    if (tokens.length > 1 && SUFFIXES.has(last)) {
      tokens[tokens.length - 1] = TOKEN_MAP[last] ?? last;
    }
  } else {
    for (let i = stateAt - 1; i >= 1; i--) {
      const token = tokens[i] ?? "";
      if (SUFFIXES.has(token)) {
        tokens[i] = TOKEN_MAP[token] ?? token;
        break;
      }
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    if (UNIT_WORDS.has(token)) {
      tokens[i] = "unit";
      continue;
    }
    if (!DIRECTIONALS.has(token)) continue;
    if (i === stateAt) continue;
    const prev = tokens[i - 1] ?? "";
    if (i === 0 || /^\d/.test(prev)) {
      tokens[i] = TOKEN_MAP[token] ?? token;
    }
  }

  return tokens.join(" ").trim();
}

function cell(row: Record<string, string>, column: string | null): string {
  if (!column) return "";
  const value = row[column];
  return value == null ? "" : String(value).trim();
}

function alreadyIncluded(full: string, part: string): boolean {
  const needle = normalizeAddress(part);
  if (!needle) return true;
  return ` ${normalizeAddress(full)} `.includes(` ${needle} `);
}

export function composeAddress(
  row: Record<string, string>,
  mapping: ColumnMapping,
): { display: string; normalized: string } {
  const street = cell(row, mapping.address);
  const city = cell(row, mapping.city);
  const state = cell(row, mapping.state);
  const zip = cell(row, mapping.zip);
  const full = cell(row, mapping.fullAddress);

  let display = "";
  if (full) {
    const parts = [full];
    for (const extra of [city, state, zip]) {
      if (extra && !alreadyIncluded(full, extra)) parts.push(extra);
    }
    display = parts.join(", ");
  } else {
    display = [street, city, state, zip].filter(Boolean).join(", ");
  }
  return { display, normalized: normalizeAddress(display) };
}
