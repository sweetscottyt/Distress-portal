import { describe, expect, it } from "vitest";
import { gptEstimateMicro, MAPS_STATIC_MICRO, STREET_VIEW_MICRO } from "../src/shared/cost.js";
import { NoImageError } from "../src/server/errors.js";
import { scoreAddress, type Budget, type ImageryClient, type VisionClient } from "../src/server/scoring.js";

const valid = JSON.stringify({
  score: 7,
  confidence: "medium",
  reasons: ["worn roof"],
  roof: "worn",
  yard: "thin",
  exterior: "intact",
  vacant_signs: false,
  property_type: "single_family",
  is_single_family: true,
});

function budget(log: number[] = []): Budget {
  return {
    reserve(micro) {
      log.push(micro);
      return true;
    },
    adjust(delta) {
      if (delta) log.push(delta);
    },
    refund(micro) {
      log.push(-micro);
    },
  };
}

function images() {
  const saved = new Map<string, { bytes: Buffer; contentType: string }>();
  return {
    saved,
    saveImage(bytes: Buffer, contentType: string) {
      const id = `img-${saved.size}`;
      saved.set(id, { bytes, contentType });
      return id;
    },
    readImage(id: string) {
      const image = saved.get(id);
      if (!image) throw new Error("missing");
      return image;
    },
  };
}

describe("scoring with mocked imagery", () => {
  it("skips the street view image when metadata has no coverage and flags satellite-only", async () => {
    const calls: string[] = [];
    const store = images();
    const imagery: ImageryClient = {
      async streetViewMetadata() {
        calls.push("meta");
        return { status: "none" as const };
      },
      async fetchStreetView() {
        calls.push("street");
        throw new Error("street view should not be fetched");
      },
      async fetchSatellite() {
        calls.push("sat");
        return { bytes: Buffer.alloc(1000, 1), contentType: "image/jpeg" };
      },
    };
    const vision: VisionClient = {
      async inspect(input) {
        expect(input.images.map((image) => image.label)).toEqual(["satellite"]);
        expect(input.streetViewMissing).toBe(true);
        return { content: valid, inputTokens: 10, outputTokens: 5 };
      },
    };
    const charges: number[] = [];
    const outcome = await scoreAddress({
      target: { address: "100 Garden Ave, Renton, WA 98058", house: null },
      imagery,
      vision,
      budget: budget(charges),
      saveImage: store.saveImage,
      readImage: store.readImage,
    });
    expect(calls).toEqual(["meta", "sat"]);
    expect(outcome.type).toBe("scored");
    if (outcome.type === "scored") expect(outcome.imageSource).toBe("satellite-only");
    expect(charges[0]).toBe(MAPS_STATIC_MICRO);
    expect(charges).not.toContain(STREET_VIEW_MICRO);
  });

  it("fetches both images when street view exists and retries invalid vision JSON once", async () => {
    const store = images();
    let visionCalls = 0;
    const imagery: ImageryClient = {
      async streetViewMetadata() {
        return { status: "ok" as const, pano: null, heading: null };
      },
      async fetchStreetView() {
        return { bytes: Buffer.alloc(1200, 2), contentType: "image/jpeg" };
      },
      async fetchSatellite() {
        return { bytes: Buffer.alloc(1200, 3), contentType: "image/jpeg" };
      },
    };
    const vision: VisionClient = {
      async inspect(input) {
        visionCalls += 1;
        expect(input.images).toHaveLength(2);
        return {
          content: visionCalls === 1 ? "not-json" : valid,
          inputTokens: 100,
          outputTokens: 20,
        };
      },
    };
    const charges: number[] = [];
    const outcome = await scoreAddress({
      target: { address: "200 Main St, Moses Lake, WA 98837", house: null },
      imagery,
      vision,
      budget: budget(charges),
      saveImage: store.saveImage,
      readImage: store.readImage,
    });
    expect(visionCalls).toBe(2);
    expect(outcome.type).toBe("scored");
    if (outcome.type === "scored") {
      expect(outcome.imageSource).toBe("streetview+satellite");
      expect(outcome.vision.score).toBe(7);
    }
    expect(charges).toContain(STREET_VIEW_MICRO);
    expect(charges.filter((charge) => charge === gptEstimateMicro(2))).toHaveLength(2);
  });

  it("stops before a paid call when the budget reserve is refused", async () => {
    let satellite = 0;
    const outcome = await scoreAddress({
      target: { address: "1 Main, Renton, WA", house: null },
      imagery: {
        async streetViewMetadata() {
          return { status: "none" as const };
        },
        async fetchStreetView() {
          throw new Error("no");
        },
        async fetchSatellite() {
          satellite += 1;
          return { bytes: Buffer.alloc(1000), contentType: "image/jpeg" };
        },
      },
      vision: { async inspect() { throw new Error("should not score"); } },
      budget: { reserve: () => false, adjust() {}, refund() {} },
      saveImage: () => "x",
      readImage: () => ({ bytes: Buffer.alloc(0), contentType: "image/jpeg" }),
    });
    expect(outcome.type).toBe("stopped");
    expect(satellite).toBe(0);
  });

  it("refunds a street view charge when the image is missing and continues on satellite", async () => {
    const charges: number[] = [];
    const store = images();
    const outcome = await scoreAddress({
      target: { address: "1 Main, Renton, WA", house: null },
      imagery: {
        async streetViewMetadata() {
          return { status: "ok" as const, pano: null, heading: null };
        },
        async fetchStreetView() {
          throw new NoImageError("none");
        },
        async fetchSatellite() {
          return { bytes: Buffer.alloc(900, 4), contentType: "image/jpeg" };
        },
      },
      vision: { async inspect() { return { content: valid, inputTokens: 0, outputTokens: 0 }; } },
      budget: budget(charges),
      saveImage: store.saveImage,
      readImage: store.readImage,
    });
    expect(charges).toContain(STREET_VIEW_MICRO);
    expect(charges).toContain(-STREET_VIEW_MICRO);
    expect(outcome.type).toBe("scored");
    if (outcome.type === "scored") expect(outcome.imageSource).toBe("satellite-only");
  });
});
