import { describe, expect, it } from "vitest";
import {
  estimateRun,
  estimateUncached,
  PROPERTY_BOTH_MICRO,
  REFERENCE_PER_10K_USD,
  shouldPauseForSpend,
  STREET_VIEW_METADATA_USD,
} from "../src/shared/cost.js";

describe("cost estimator", () => {
  it("prices about $150 per 10,000 properties that have street view", () => {
    const estimate = estimateUncached(10_000);
    expect(estimate.micro).toBe(PROPERTY_BOTH_MICRO * 10_000);
    expect(estimate.usd).toBeCloseTo(149.75, 2);
    expect(estimate.usd).toBeGreaterThan(REFERENCE_PER_10K_USD - 5);
    expect(estimate.usd).toBeLessThan(REFERENCE_PER_10K_USD + 5);
    expect(estimate.metadataUsd).toBe(STREET_VIEW_METADATA_USD);
    expect(estimate.propertyCount).toBe(10_000);
  });

  it("does not charge cached properties and charges satellite-only rows less", () => {
    expect(estimateUncached(0).usd).toBe(0);
    const both = estimateRun({ billableWithStreetView: 100, billableSatelliteOnly: 0 });
    const satellite = estimateRun({ billableWithStreetView: 0, billableSatelliteOnly: 100 });
    expect(satellite.usd).toBeGreaterThan(0);
    expect(satellite.usd).toBeLessThan(both.usd);
    expect(satellite.streetViewUsd).toBe(0);
    expect(both.streetViewUsd).toBeGreaterThan(0);
  });

  it("pauses when the next charge would pass the cap and allows landing exactly on it", () => {
    expect(shouldPauseForSpend(100, 50, 140)).toBe(true);
    expect(shouldPauseForSpend(100, 40, 140)).toBe(false);
    expect(shouldPauseForSpend(140, 0, 140)).toBe(false);
    expect(shouldPauseForSpend(0, 1, 0)).toBe(true);
  });
});
