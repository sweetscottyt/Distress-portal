import type { LatLng } from "./heading.js";

export function parseCoordinate(value: unknown, kind: "lat" | "lng"): number | null {
  if (value == null) return null;
  const text = String(value).trim().replace(/,/g, "");
  if (!text) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return null;
  if (kind === "lat" && (parsed < -90 || parsed > 90)) return null;
  if (kind === "lng" && (parsed < -180 || parsed > 180)) return null;
  return parsed;
}

/** A usable house coordinate. 0,0 is treated as missing, which is how empty PropStream cells sometimes export. */
export function parseLatLng(latitude: unknown, longitude: unknown): LatLng | null {
  const lat = parseCoordinate(latitude, "lat");
  const lng = parseCoordinate(longitude, "lng");
  if (lat == null || lng == null) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

/** Cache identity for imagery. Address-text fetches and coordinate fetches do not share a row. */
export function imageryCacheKey(normalizedAddress: string, house: LatLng | null): string {
  if (!house) return `${normalizedAddress}|addr`;
  return `${normalizedAddress}|${house.lat.toFixed(5)},${house.lng.toFixed(5)}`;
}
