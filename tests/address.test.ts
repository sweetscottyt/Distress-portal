import { describe, expect, it } from "vitest";
import { composeAddress, normalizeAddress } from "../src/shared/address.js";
import { detectColumns } from "../src/shared/columns.js";

describe("address cache keys", () => {
  it("collapses suffixes, punctuation, directionals, and ZIP+4", () => {
    expect(normalizeAddress("100 Garden St., Renton, WA 98058")).toBe(
      normalizeAddress("100 Garden Street, Renton, WA 98058-1234"),
    );
    expect(normalizeAddress("100 N Main St, Moses Lake, WA 98837")).toBe(
      normalizeAddress("100 North Main Street, Moses Lake, WA 98837"),
    );
    expect(normalizeAddress("123 Main Ct, Hartford, CT")).toBe(
      normalizeAddress("123 Main Court, Hartford, CT"),
    );
    expect(normalizeAddress("100 Main St #2, Renton, WA 98058")).toBe(
      normalizeAddress("100 Main St Apt 2, Renton, WA 98058"),
    );
  });

  it("composes a full address from separate columns and does not duplicate city", () => {
    const headers = ["Full Address", "City", "State", "Zip"];
    const mapping = detectColumns(headers);
    const combined = composeAddress(
      { "Full Address": "100 Garden Ave, Renton, WA 98058", City: "Renton", State: "WA", Zip: "98058" },
      mapping,
    );
    expect(combined.display).toBe("100 Garden Ave, Renton, WA 98058");
    const parts = composeAddress(
      { Address: "100 Garden Ave", City: "Renton", State: "WA", Zip: "98058" },
      detectColumns(["Address", "City", "State", "Zip"]),
    );
    expect(parts.normalized).toBe(combined.normalized);
  });
});
