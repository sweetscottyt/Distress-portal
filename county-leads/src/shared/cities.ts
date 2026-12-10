const GRANT_CITIES: [string, string][] = [
  ["MOSES LAKE", "Moses Lake"],
  ["SOAP LAKE", "Soap Lake"],
  ["GRAND COULEE", "Grand Coulee"],
  ["ELECTRIC CITY", "Electric City"],
  ["COULEE CITY", "Coulee City"],
  ["ROYAL CITY", "Royal City"],
  ["WILSON CREEK", "Wilson Creek"],
  ["EPHRATA", "Ephrata"],
  ["QUINCY", "Quincy"],
  ["WARDEN", "Warden"],
  ["MATTAWA", "Mattawa"],
  ["GEORGE", "George"],
  ["HARTLINE", "Hartline"],
  ["MARLIN", "Marlin"],
  ["KRUPP", "Krupp"],
];

export function inferGrantCities(text: string | null | undefined): string[] {
  if (!text) return [];
  let hay = ` ${text.toUpperCase().replace(/[^A-Z0-9]+/g, " ")} `;
  const found: string[] = [];
  for (const [needle, label] of GRANT_CITIES) {
    const token = ` ${needle} `;
    if (hay.includes(token)) {
      found.push(label);
      hay = hay.split(token).join(" ");
    }
  }
  return found;
}

/** A city is set only when the text names exactly one Grant County place. */
export function inferSingleCity(text: string | null | undefined): string | null {
  const found = inferGrantCities(text);
  return found.length === 1 ? found[0] : null;
}

export function titleCity(value: string): string {
  const known = inferGrantCities(value);
  if (known.length === 1 && known[0].toUpperCase() === value.trim().toUpperCase()) return known[0];
  return value
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
