import { enforceSingleFamilyConfidence, sfrFlagFor } from "./propertyType.js";
import { PROPERTY_TYPES, type Confidence, type PropertyType, type VisionScore } from "./types.js";

const CONFIDENCE = new Set<Confidence>(["low", "medium", "high"]);

export class VisionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VisionValidationError";
  }
}

export type ParseResult = { ok: true; value: VisionScore } | { ok: false; error: string };

function fail(error: string): ParseResult {
  return { ok: false, error };
}

export function parseVisionResult(input: unknown): ParseResult {
  if (input == null || typeof input !== "object" || Array.isArray(input)) {
    return fail("Vision JSON must be an object.");
  }
  const record = input as Record<string, unknown>;

  if (typeof record.score !== "number" || !Number.isFinite(record.score)) {
    return fail("score must be a number from 1 to 10.");
  }
  const score = Math.round(record.score * 10) / 10;
  if (score < 1 || score > 10) {
    return fail("score must be a number from 1 to 10.");
  }

  if (typeof record.confidence !== "string" || !CONFIDENCE.has(record.confidence.toLowerCase() as Confidence)) {
    return fail("confidence must be low, medium, or high.");
  }
  const confidence = record.confidence.toLowerCase() as Confidence;

  if (!Array.isArray(record.reasons) || record.reasons.some((item) => typeof item !== "string")) {
    return fail("reasons must be an array of strings.");
  }
  const reasons = record.reasons.slice(0, 4);

  for (const field of ["roof", "yard", "exterior"] as const) {
    if (typeof record[field] !== "string") return fail(`${field} must be a string.`);
  }
  if (typeof record.vacant_signs !== "boolean") {
    return fail("vacant_signs must be a boolean.");
  }
  if (typeof record.property_type !== "string" || !(PROPERTY_TYPES as readonly string[]).includes(record.property_type)) {
    return fail("property_type must be single_family, multi_family, commercial, vacant_land, or not_visible.");
  }
  if (typeof record.is_single_family !== "boolean") {
    return fail("is_single_family must be a boolean.");
  }

  const propertyType = record.property_type as PropertyType;
  const isSingleFamily = record.is_single_family;
  const scored = enforceSingleFamilyConfidence({
    score,
    confidence,
    reasons,
    roof: record.roof as string,
    yard: record.yard as string,
    exterior: record.exterior as string,
    vacant_signs: record.vacant_signs,
    property_type: propertyType,
    is_single_family: isSingleFamily,
  });

  return {
    ok: true,
    value: {
      ...scored,
      sfr_flag: sfrFlagFor(propertyType, isSingleFamily),
    },
  };
}

export function parseVisionText(text: string): ParseResult {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start === -1 || end <= start) return fail("Vision response was not JSON.");
    try {
      parsed = JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      return fail("Vision response was not JSON.");
    }
  }
  return parseVisionResult(parsed);
}

/** Call the model, validate, and retry once when the JSON is invalid. */
export async function withVisionRetry(call: () => Promise<string>): Promise<VisionScore> {
  let lastError = "Vision response was empty.";
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await call();
    const parsed = parseVisionText(text);
    if (parsed.ok) return parsed.value;
    lastError = parsed.error;
  }
  throw new VisionValidationError(lastError);
}
