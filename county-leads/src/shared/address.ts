const SUFFIXES: Record<string, string> = {
  ST: "STREET",
  AVE: "AVENUE",
  AV: "AVENUE",
  BLVD: "BOULEVARD",
  RD: "ROAD",
  DR: "DRIVE",
  LN: "LANE",
  CT: "COURT",
  PL: "PLACE",
  PKWY: "PARKWAY",
  CIR: "CIRCLE",
  HWY: "HIGHWAY",
  TER: "TERRACE",
  TRL: "TRAIL",
  WAY: "WAY",
};

const DIRECTIONS: Record<string, string> = {
  N: "NORTH",
  S: "SOUTH",
  E: "EAST",
  W: "WEST",
  NE: "NORTHEAST",
  NW: "NORTHWEST",
  SE: "SOUTHEAST",
  SW: "SOUTHWEST",
};

/** Uppercase a street line and expand common suffixes and directionals. */
export function normalizeAddress(input: string | null | undefined): string | null {
  if (!input) return null;
  let text = input
    .toUpperCase()
    .replace(/\u00a0/g, " ")
    .replace(/[.]/g, "")
    .replace(/#/g, " UNIT ")
    .replace(/[,]/g, " ")
    .replace(/[^A-Z0-9/&\- ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  const tokens = text.split(" ").map((token, index, all) => {
    if (index > 0 && SUFFIXES[token]) return SUFFIXES[token];
    if (DIRECTIONS[token] && all.length > 1) return DIRECTIONS[token];
    return token;
  });
  text = tokens.join(" ").replace(/\s+/g, " ").trim();
  return text || null;
}
