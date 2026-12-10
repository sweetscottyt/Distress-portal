import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { imageryCacheKey } from "../src/shared/coords.js";
import { headingDegrees } from "../src/shared/heading.js";
import { buildExportRecord } from "../src/shared/output.js";
import { enforceSingleFamilyConfidence } from "../src/shared/propertyType.js";
import { getCache, openDatabase } from "../src/server/db.js";
import { createGoogleImagery } from "../src/server/google.js";

describe("house framing", () => {
  it("computes a compass heading from the panorama to the house", () => {
    const origin = { lat: 47.5, lng: -122.2 };
    expect(headingDegrees(origin, { lat: 47.51, lng: -122.2 })).toBeCloseTo(0, 0);
    expect(headingDegrees(origin, { lat: 47.5, lng: -122.19 })).toBeCloseTo(90, 0);
    expect(headingDegrees(origin, { lat: 47.49, lng: -122.2 })).toBeCloseTo(180, 0);
    expect(headingDegrees(origin, { lat: 47.5, lng: -122.21 })).toBeCloseTo(270, 0);
    expect(headingDegrees(origin, origin)).toBeGreaterThanOrEqual(0);
    expect(headingDegrees(origin, origin)).toBeLessThan(360);
  });

  it("keeps address-text imagery and coordinate imagery in different cache keys", () => {
    const address = "100 garden street renton wa 98058";
    const house = { lat: 47.48291, lng: -122.21754 };
    expect(imageryCacheKey(address, null)).toBe(`${address}|addr`);
    expect(imageryCacheKey(address, house)).toBe(`${address}|47.48291,-122.21754`);
    expect(imageryCacheKey(address, house)).not.toBe(imageryCacheKey(address, null));
  });

  it("aims street view with the computed heading and centers the satellite on the house", async () => {
    const house = { lat: 47.4829, lng: -122.2175 };
    const pano = { lat: 47.4826, lng: -122.2175 };
    const urls: string[] = [];
    const fetchImpl = async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/streetview/metadata")) {
        return new Response(JSON.stringify({ status: "OK", location: pano }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/geocode/")) {
        return new Response(JSON.stringify({ status: "REQUEST_DENIED", error_message: "Geocoding API has not been used" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const bytes = Buffer.alloc(1000, 3);
      return new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg" } });
    };
    const client = createGoogleImagery("test-key", fetchImpl as typeof fetch);
    const target = { address: "100 Garden Ave, Renton, WA", house };
    const meta = await client.streetViewMetadata(target);
    expect(meta.status).toBe("ok");
    if (meta.status !== "ok" || meta.heading == null) throw new Error("expected a heading");
    expect(meta.heading).toBeCloseTo(headingDegrees(pano, house), 5);
    await client.fetchStreetView(target, meta);
    await client.fetchSatellite(target);
    const street = urls.find((url) => url.includes("/streetview?") && !url.includes("metadata"));
    const satellite = urls.find((url) => url.includes("/staticmap"));
    expect(street).toContain(`heading=${meta.heading.toFixed(2)}`);
    expect(street).toContain("fov=75");
    expect(street).toContain(`location=${encodeURIComponent(`${pano.lat},${pano.lng}`)}`);
    expect(satellite).toContain(`center=${encodeURIComponent(`${house.lat},${house.lng}`)}`);
    const denied = await client.geocode("100 Garden Ave, Renton, WA");
    expect(denied).toEqual({ denied: true });
  });

  it("reads an older address-only cache under the address key", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "distress-migrate-"));
    const file = path.join(dir, "portal.sqlite");
    const legacy = new Database(file);
    legacy.exec(`
      CREATE TABLE address_cache (
        normalized_address TEXT PRIMARY KEY,
        score REAL NOT NULL,
        confidence TEXT NOT NULL,
        reasons_json TEXT NOT NULL,
        roof TEXT NOT NULL,
        yard TEXT NOT NULL,
        exterior TEXT NOT NULL,
        vacant_signs INTEGER NOT NULL,
        image_source TEXT NOT NULL,
        streetview_image_id TEXT,
        satellite_image_id TEXT,
        cost_micro INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `);
    legacy.prepare(
      `INSERT INTO address_cache (
        normalized_address, score, confidence, reasons_json, roof, yard, exterior, vacant_signs, image_source, created_at
      ) VALUES (?, 9, 'high', '[]', 'tarp', 'junk', 'peeling', 0, 'satellite-only', '2026-01-01')`,
    ).run("100 garden street renton wa 98058");
    legacy.close();

    const db = openDatabase(dir);
    const hit = getCache(db, "100 garden street renton wa 98058|addr");
    expect(hit?.score).toBe(9);
    expect(getCache(db, "100 garden street renton wa 98058|47.48000,-122.21000")).toBeUndefined();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes the property-type flag columns and downgrades confidence", () => {
    const scored = enforceSingleFamilyConfidence({
      confidence: "high" as const,
      property_type: "commercial" as const,
      is_single_family: false,
    });
    expect(scored.confidence).toBe("low");
    const record = buildExportRecord(
      { Address: "1 Market St" },
      {
        distressRowId: "row-9",
        score: 8,
        confidence: scored.confidence,
        reasons: ["boarded windows"],
        roof: "flat",
        yard: "paved",
        exterior: "boarded",
        vacantSigns: true,
        imageSource: "streetview+satellite",
        streetviewUrl: "/api/images/sv",
        satelliteUrl: "/api/images/sat",
        propertyType: "commercial",
        isSingleFamily: false,
        sfrFlag: "not_single_family",
      },
    );
    expect(record.distress_property_type).toBe("commercial");
    expect(record.distress_is_single_family).toBe("false");
    expect(record.distress_sfr_flag).toBe("not_single_family");
    expect(record.distress_confidence).toBe("low");
    expect(record.Address).toBe("1 Market St");
  });
});
