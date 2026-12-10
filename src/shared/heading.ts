export type LatLng = { lat: number; lng: number };

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Compass heading in degrees, 0–360, from `from` toward `to`.
 * 0 is north, 90 is east. This is the camera heading Street View needs
 * so a panorama looks at the house instead of down the street.
 */
export function headingDegrees(from: LatLng, to: LatLng): number {
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const deltaLng = toRadians(to.lng - from.lng);
  const y = Math.sin(deltaLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
  const degrees = (Math.atan2(y, x) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

/** Street View field of view when the camera is aimed at a known house. */
export const STREET_VIEW_FOV = 75;
