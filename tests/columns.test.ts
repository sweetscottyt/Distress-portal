import { describe, expect, it } from "vitest";
import { detectColumns, mappingError, normalizeHeader, sanitizeMapping } from "../src/shared/columns.js";

describe("column alias detection", () => {
  it("matches header names instead of column position", () => {
    const headers = ["Owner", "Zip Code", "City", "Parcel Number", "State", "Mailing Address", "Situs Address"];
    const reversed = [...headers].reverse();
    const expected = {
      address: "Situs Address",
      city: "City",
      state: "State",
      zip: "Zip Code",
      apn: "Parcel Number",
      mailing: "Mailing Address",
      fullAddress: null,
      rowId: null,
      latitude: null,
      longitude: null,
    };
    expect(detectColumns(headers)).toEqual(expected);
    expect(detectColumns(reversed)).toEqual(expected);
  });

  it("recognizes property, site, and plain address aliases", () => {
    expect(detectColumns(["Notes", "Property Address", "property city", "STATE", "zip"]).address).toBe("Property Address");
    expect(detectColumns(["Site Address", "Site City", "Site State", "Site Zip"]).address).toBe("Site Address");
    expect(detectColumns(["Owner", "Address"]).address).toBe("Address");
  });

  it("prefers the situs column when a generic Address column is also present", () => {
    const mapping = detectColumns(["Address", "Property Address", "City"]);
    expect(mapping.address).toBe("Property Address");
  });

  it("detects a single full-address column and parcel aliases", () => {
    const mapping = detectColumns(["APN", "Full Address", "Owner Mailing Address"]);
    expect(mapping.fullAddress).toBe("Full Address");
    expect(mapping.apn).toBe("APN");
    expect(mapping.mailing).toBe("Owner Mailing Address");
    expect(mapping.address).toBeNull();
  });

  it("detects latitude and longitude aliases without using column position", () => {
    const headers = ["Longitude", "Owner", "Latitude", "Address"];
    const mapping = detectColumns(headers);
    expect(mapping.latitude).toBe("Latitude");
    expect(mapping.longitude).toBe("Longitude");
    expect(mapping.address).toBe("Address");
    expect(detectColumns(["lat", "lon", "City"]).latitude).toBe("lat");
    expect(detectColumns(["lat", "lon", "City"]).longitude).toBe("lon");
    expect(detectColumns(["lng", "Property Address"]).longitude).toBe("lng");
  });

  it("normalizes punctuation and underscores before matching", () => {
    expect(normalizeHeader("Parcel #")).toBe("parcel");
    expect(normalizeHeader("property_address")).toBe("property address");
    expect(detectColumns(["parcel #", "zipcode", "street address"]).apn).toBe("parcel #");
    expect(detectColumns(["parcel #", "zipcode", "street address"]).zip).toBe("zipcode");
  });

  it("ignores a remap that points at a column the file does not have", () => {
    const headers = ["Address", "City", "State", "Zip"];
    const mapping = sanitizeMapping(headers, { address: "Address", city: "Not A Column", zip: "Zip" });
    expect(mapping.city).toBeNull();
    expect(mapping.address).toBe("Address");
    expect(mappingError(mapping)).toBeNull();
    expect(mappingError(sanitizeMapping(headers, {}))).toMatch(/address/i);
  });
});
