/**
 * Pre-run cost estimate.
 *
 * Google Maps Platform list prices (metadata is free):
 *   Street View Static  $7 / 1,000
 *   Maps Static         $2 / 1,000
 *
 * gpt-4o list prices:
 *   input  $2.50 / 1M tokens
 *   output $10.00 / 1M tokens
 *
 * A 640×640 image at detail "high" is 765 tokens (85 base + 4 tiles × 170)
 * after the short side is scaled to 768px.
 * Prompt text is budgeted at 260 tokens with both images and 220 with satellite only.
 * Output is budgeted at 150 tokens.
 *
 * One property with street view + satellite is $0.014975.
 * 10,000 such properties are $149.75, in line with the ~$150 / 10,000 reference.
 * The estimate assumes every unscored property has street view coverage.
 * Satellite-only rows cost less. Cached rows cost nothing.
 */

export const MICRO = 1_000_000;

export const STREET_VIEW_STATIC_USD = 7 / 1000;
export const MAPS_STATIC_USD = 2 / 1000;
export const STREET_VIEW_METADATA_USD = 0;

export const GPT4O_INPUT_USD_PER_TOKEN = 2.5 / MICRO;
export const GPT4O_OUTPUT_USD_PER_TOKEN = 10 / MICRO;

export const IMAGE_TOKENS_640_HIGH = 85 + 4 * 170;
export const PROMPT_TEXT_TOKENS_BOTH = 260;
export const PROMPT_TEXT_TOKENS_SATELLITE = 220;
export const OUTPUT_TOKENS_ESTIMATE = 150;

export const STREET_VIEW_MICRO = Math.round(STREET_VIEW_STATIC_USD * MICRO);
export const MAPS_STATIC_MICRO = Math.round(MAPS_STATIC_USD * MICRO);
/** Geocoding API list price, $5 / 1,000. Charged only when coordinates are not in the file and the API accepts the call. */
export const GEOCODE_USD = 5 / 1000;
export const GEOCODE_MICRO = Math.round(GEOCODE_USD * MICRO);

export const REFERENCE_PER_10K_USD = 150;

export function tokensToMicro(inputTokens: number, outputTokens: number): number {
  return Math.round(inputTokens * 2.5 + outputTokens * 10);
}

export function gptEstimateMicro(imageCount: 1 | 2): number {
  const text = imageCount === 2 ? PROMPT_TEXT_TOKENS_BOTH : PROMPT_TEXT_TOKENS_SATELLITE;
  const input = imageCount * IMAGE_TOKENS_640_HIGH + text;
  return tokensToMicro(input, OUTPUT_TOKENS_ESTIMATE);
}

export const PROPERTY_BOTH_MICRO = STREET_VIEW_MICRO + MAPS_STATIC_MICRO + gptEstimateMicro(2);
export const PROPERTY_SATELLITE_MICRO = MAPS_STATIC_MICRO + gptEstimateMicro(1);

export type CostEstimate = {
  micro: number;
  usd: number;
  propertyCount: number;
  streetViewUsd: number;
  satelliteUsd: number;
  gptUsd: number;
  metadataUsd: number;
  perPropertyUsd: number;
};

function microToUsd(micro: number): number {
  return Math.round(micro) / MICRO;
}

export function estimateRun(input: {
  billableWithStreetView: number;
  billableSatelliteOnly?: number;
}): CostEstimate {
  const withStreetView = Math.max(0, Math.round(input.billableWithStreetView));
  const satelliteOnly = Math.max(0, Math.round(input.billableSatelliteOnly ?? 0));
  const streetViewMicro = withStreetView * STREET_VIEW_MICRO;
  const satelliteMicro = (withStreetView + satelliteOnly) * MAPS_STATIC_MICRO;
  const gptMicro = withStreetView * gptEstimateMicro(2) + satelliteOnly * gptEstimateMicro(1);
  const micro = streetViewMicro + satelliteMicro + gptMicro;
  const propertyCount = withStreetView + satelliteOnly;
  return {
    micro,
    usd: microToUsd(micro),
    propertyCount,
    streetViewUsd: microToUsd(streetViewMicro),
    satelliteUsd: microToUsd(satelliteMicro),
    gptUsd: microToUsd(gptMicro),
    metadataUsd: 0,
    perPropertyUsd: propertyCount === 0 ? 0 : microToUsd(Math.round(micro / propertyCount)),
  };
}

/** Conservative estimate: every uncached property is assumed to have street view. */
export function estimateUncached(uncached: number, streetViewFraction = 1): CostEstimate {
  const count = Math.max(0, Math.round(uncached));
  const fraction = Math.min(1, Math.max(0, streetViewFraction));
  const withStreetView = Math.round(count * fraction);
  return estimateRun({
    billableWithStreetView: withStreetView,
    billableSatelliteOnly: count - withStreetView,
  });
}

export function shouldPauseForSpend(spentMicro: number, nextMicro: number, capMicro: number): boolean {
  return spentMicro + nextMicro > capMicro;
}

export function usdToMicro(usd: number): number {
  return Math.round(usd * MICRO);
}

export function formatUsd(usd: number): string {
  const abs = Math.abs(usd);
  const digits = abs > 0 && abs < 0.01 ? 4 : 2;
  return usd.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}
