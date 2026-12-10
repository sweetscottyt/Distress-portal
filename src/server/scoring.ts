import { gptEstimateMicro, MAPS_STATIC_MICRO, STREET_VIEW_MICRO, tokensToMicro } from "../shared/cost.js";
import type { LatLng } from "../shared/heading.js";
import type { ImageSource, VisionScore } from "../shared/types.js";
import { withVisionRetry } from "../shared/vision.js";
import { NoImageError } from "./errors.js";

export type ImagePayload = { bytes: Buffer; contentType: string };

export type ImageryTarget = {
  address: string;
  house: LatLng | null;
};

export type StreetViewMeta =
  | { status: "none" }
  | { status: "ok"; pano: LatLng | null; heading: number | null };

/** Coordinates, a confirmed miss, or a key that is not allowed to geocode. */
export type GeocodeResult = LatLng | { denied: true } | null;

export interface ImageryClient {
  streetViewMetadata(target: ImageryTarget): Promise<StreetViewMeta>;
  fetchStreetView(target: ImageryTarget, meta: StreetViewMeta): Promise<ImagePayload>;
  fetchSatellite(target: ImageryTarget): Promise<ImagePayload>;
  geocode(address: string): Promise<GeocodeResult>;
}

export interface VisionClient {
  inspect(input: {
    address: string;
    images: { label: string; bytes: Buffer; contentType: string }[];
    satelliteMissing: boolean;
    streetViewMissing: boolean;
  }): Promise<{ content: string; inputTokens: number; outputTokens: number }>;
}

export type Budget = {
  reserve(micro: number): boolean;
  adjust(deltaMicro: number): void;
  refund(micro: number): void;
};

export type Progress = {
  checked: boolean;
  hasStreetView: boolean;
  streetviewId: string | null;
  satelliteId: string | null;
};

export type ScoreOutcome =
  | { type: "stopped"; progress: Progress }
  | { type: "none"; progress: Progress }
  | { type: "scored"; progress: Progress; vision: VisionScore; imageSource: ImageSource };

export class StopError extends Error {
  constructor() {
    super("Stopped before the next charge.");
    this.name = "StopError";
  }
}

export function imageSourceOf(progress: Progress): ImageSource {
  if (progress.streetviewId && progress.satelliteId) return "streetview+satellite";
  if (progress.satelliteId) return "satellite-only";
  if (progress.streetviewId) return "streetview-only";
  return "none";
}

export async function scoreAddress(args: {
  target: ImageryTarget;
  imagery: ImageryClient;
  vision: VisionClient;
  budget: Budget;
  saveImage: (bytes: Buffer, contentType: string) => string;
  readImage: (id: string) => ImagePayload;
  onProgress?: (progress: Progress) => void;
  existing?: Progress;
}): Promise<ScoreOutcome> {
  const progress: Progress = {
    checked: args.existing?.checked ?? false,
    hasStreetView: args.existing?.hasStreetView ?? false,
    streetviewId: args.existing?.streetviewId ?? null,
    satelliteId: args.existing?.satelliteId ?? null,
  };

  const report = () => args.onProgress?.(progress);

  async function buyImage(
    price: number,
    fetchImage: () => Promise<ImagePayload>,
    assign: (id: string) => void,
  ): Promise<"ok" | "stopped" | "missing"> {
    if (!args.budget.reserve(price)) return "stopped";
    try {
      const image = await fetchImage();
      assign(args.saveImage(image.bytes, image.contentType));
      report();
      return "ok";
    } catch (err) {
      args.budget.refund(price);
      if (err instanceof NoImageError) return "missing";
      throw err;
    }
  }

  const needsMetadata = !progress.checked || (progress.hasStreetView && !progress.streetviewId);
  let meta: StreetViewMeta = { status: "none" };
  if (needsMetadata) {
    meta = await args.imagery.streetViewMetadata(args.target);
    progress.checked = true;
    progress.hasStreetView = meta.status === "ok";
    report();
  }

  if (progress.hasStreetView && !progress.streetviewId) {
    const framing = meta;
    const bought = await buyImage(STREET_VIEW_MICRO, () => args.imagery.fetchStreetView(args.target, framing), (id) => {
      progress.streetviewId = id;
    });
    if (bought === "stopped") return { type: "stopped", progress };
    if (bought === "missing") {
      progress.hasStreetView = false;
      report();
    }
  }

  if (!progress.satelliteId) {
    const bought = await buyImage(MAPS_STATIC_MICRO, () => args.imagery.fetchSatellite(args.target), (id) => {
      progress.satelliteId = id;
    });
    if (bought === "stopped") return { type: "stopped", progress };
  }

  const imageSource = imageSourceOf(progress);
  if (imageSource === "none") return { type: "none", progress };

  const imageCount: 1 | 2 = progress.streetviewId && progress.satelliteId ? 2 : 1;

  try {
    const vision = await withVisionRetry(async () => {
      const estimate = gptEstimateMicro(imageCount);
      if (!args.budget.reserve(estimate)) throw new StopError();
      try {
        const images: { label: string; bytes: Buffer; contentType: string }[] = [];
        if (progress.streetviewId) images.push({ label: "street view", ...args.readImage(progress.streetviewId) });
        if (progress.satelliteId) images.push({ label: "satellite", ...args.readImage(progress.satelliteId) });
        const result = await args.vision.inspect({
          address: args.target.address,
          images,
          satelliteMissing: !progress.satelliteId,
          streetViewMissing: !progress.streetviewId,
        });
        const actual =
          result.inputTokens > 0 || result.outputTokens > 0
            ? tokensToMicro(result.inputTokens, result.outputTokens)
            : estimate;
        args.budget.adjust(actual - estimate);
        return result.content;
      } catch (err) {
        if (err instanceof StopError) throw err;
        args.budget.refund(estimate);
        throw err;
      }
    });
    return { type: "scored", progress, vision, imageSource };
  } catch (err) {
    if (err instanceof StopError) return { type: "stopped", progress };
    throw err;
  }
}
