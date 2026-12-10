import type { Confidence, PropertyType, SfrFlag, VisionScore } from "./types.js";

export function sfrFlagFor(propertyType: PropertyType, isSingleFamily: boolean): SfrFlag {
  if (propertyType === "not_visible") return "not_visible";
  if (propertyType === "single_family" && isSingleFamily) return "single_family";
  return "not_single_family";
}

/**
 * Commercial buildings, apartments, vacant land, and shots where the house
 * is not visible are not outreach targets. Keep the model's score, but do
 * not present a high-confidence distress number for them.
 */
export function enforceSingleFamilyConfidence<T extends Pick<VisionScore, "confidence" | "property_type" | "is_single_family">>(
  score: T,
): T & { confidence: Confidence } {
  if (sfrFlagFor(score.property_type, score.is_single_family) === "single_family") return score;
  if (score.confidence === "low") return score;
  return { ...score, confidence: "low" };
}

export const GEOCODE_HINT =
  "Latitude and longitude aim Street View at the house. If those columns are missing, the app tries the Google Geocoding API. Enable that API on your key to improve image accuracy. If it is not enabled, photos fall back to the address text and may show the street instead of the house.";

export const GEOCODE_NOTICE =
  "The Geocoding API is not enabled on this Google key, so Street View was aimed with the address text and may show the street instead of the house. Enable the Geocoding API, or include Latitude and Longitude columns, to improve image accuracy.";
