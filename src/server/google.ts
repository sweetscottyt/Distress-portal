import { headingDegrees, STREET_VIEW_FOV, type LatLng } from "../shared/heading.js";
import { FatalApiError, NoImageError, RetryableError } from "./errors.js";
import { redactSecrets } from "./redact.js";
import type { GeocodeResult, ImageryClient, ImageryTarget, ImagePayload, StreetViewMeta } from "./scoring.js";

const STREET_VIEW_METADATA = "https://maps.googleapis.com/maps/api/streetview/metadata";
const STREET_VIEW_IMAGE = "https://maps.googleapis.com/maps/api/streetview";
const STATIC_MAP = "https://maps.googleapis.com/maps/api/staticmap";
const GEOCODE = "https://maps.googleapis.com/maps/api/geocode/json";

async function request(url: URL, fetchImpl: typeof fetch, timeoutMs: number, key: string): Promise<Response> {
  try {
    return await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "request failed";
    throw new RetryableError(redactSecrets(message, [key]));
  }
}

async function downloadImage(url: URL, fetchImpl: typeof fetch, key: string): Promise<ImagePayload> {
  const res = await request(url, fetchImpl, 30_000, key);
  if (res.status === 404) throw new NoImageError("No image for this address.");
  if (res.status === 429 || res.status >= 500) throw new RetryableError(`Image request HTTP ${res.status}`);
  if (res.status === 401 || res.status === 403) {
    const text = await res.text();
    throw new FatalApiError(redactSecrets(`Image request HTTP ${res.status}: ${text.slice(0, 300)}`, [key]));
  }
  if (!res.ok) {
    const text = await res.text();
    throw new RetryableError(redactSecrets(`Image request HTTP ${res.status}: ${text.slice(0, 200)}`, [key]));
  }
  const contentType = (res.headers.get("content-type") || "").split(";")[0]?.trim().toLowerCase() || "";
  if (!contentType.startsWith("image/")) {
    const text = await res.text();
    if (/REQUEST_DENIED|invalid api key|API key/i.test(text)) {
      throw new FatalApiError(redactSecrets(text.slice(0, 300), [key]));
    }
    throw new RetryableError(redactSecrets(`Expected an image, got ${contentType || "unknown"}`, [key]));
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 800) throw new NoImageError("Image response was empty.");
  return { bytes, contentType };
}

function coordinateString(point: LatLng): string {
  return `${point.lat},${point.lng}`;
}

function readPoint(value: unknown): LatLng | null {
  if (!value || typeof value !== "object") return null;
  const point = value as { lat?: unknown; lng?: unknown };
  if (typeof point.lat !== "number" || typeof point.lng !== "number") return null;
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  return { lat: point.lat, lng: point.lng };
}

export function createGoogleImagery(key: string, fetchImpl: typeof fetch = fetch): ImageryClient {
  return {
    async streetViewMetadata(target: ImageryTarget): Promise<StreetViewMeta> {
      const url = new URL(STREET_VIEW_METADATA);
      url.searchParams.set("location", target.house ? coordinateString(target.house) : target.address);
      url.searchParams.set("source", "outdoor");
      url.searchParams.set("key", key);
      const res = await request(url, fetchImpl, 20_000, key);
      if (res.status === 429 || res.status >= 500) {
        throw new RetryableError(`Street View metadata HTTP ${res.status}`);
      }
      const body = (await res.json()) as {
        status?: string;
        error_message?: string;
        location?: { lat?: number; lng?: number };
      };
      const status = body.status || "";
      const detail = body.error_message ? `: ${body.error_message}` : "";
      if (status === "REQUEST_DENIED" || status === "INVALID_REQUEST") {
        throw new FatalApiError(redactSecrets(`Street View metadata ${status}${detail}`, [key]));
      }
      if (status === "OVER_QUERY_LIMIT" || status === "UNKNOWN_ERROR") {
        throw new RetryableError(`Street View metadata ${status}`);
      }
      if (status !== "OK") return { status: "none" };
      const pano = readPoint(body.location);
      const heading = target.house && pano ? headingDegrees(pano, target.house) : null;
      return { status: "ok", pano, heading };
    },

    async fetchStreetView(target: ImageryTarget, meta: StreetViewMeta): Promise<ImagePayload> {
      const url = new URL(STREET_VIEW_IMAGE);
      url.searchParams.set("size", "640x640");
      url.searchParams.set("source", "outdoor");
      url.searchParams.set("return_error_code", "true");
      url.searchParams.set("key", key);
      if (meta.status === "ok" && meta.pano && target.house && meta.heading != null) {
        url.searchParams.set("location", coordinateString(meta.pano));
        url.searchParams.set("heading", meta.heading.toFixed(2));
        url.searchParams.set("fov", String(STREET_VIEW_FOV));
        url.searchParams.set("pitch", "0");
      } else if (target.house) {
        url.searchParams.set("location", coordinateString(target.house));
        url.searchParams.set("fov", String(STREET_VIEW_FOV));
      } else {
        url.searchParams.set("location", target.address);
      }
      return downloadImage(url, fetchImpl, key);
    },

    async fetchSatellite(target: ImageryTarget): Promise<ImagePayload> {
      const url = new URL(STATIC_MAP);
      url.searchParams.set("center", target.house ? coordinateString(target.house) : target.address);
      url.searchParams.set("zoom", "20");
      url.searchParams.set("size", "640x640");
      url.searchParams.set("scale", "1");
      url.searchParams.set("maptype", "satellite");
      url.searchParams.set("key", key);
      return downloadImage(url, fetchImpl, key);
    },

    async geocode(address: string): Promise<GeocodeResult> {
      const url = new URL(GEOCODE);
      url.searchParams.set("address", address);
      url.searchParams.set("key", key);
      const res = await request(url, fetchImpl, 20_000, key);
      if (res.status === 429 || res.status >= 500) {
        throw new RetryableError(`Geocoding HTTP ${res.status}`);
      }
      if (res.status === 403 || res.status === 401) return { denied: true };
      if (!res.ok) {
        const text = await res.text();
        throw new RetryableError(redactSecrets(`Geocoding HTTP ${res.status}: ${text.slice(0, 200)}`, [key]));
      }
      const body = (await res.json()) as {
        status?: string;
        error_message?: string;
        results?: { geometry?: { location?: { lat?: number; lng?: number } } }[];
      };
      const status = body.status || "";
      if (status === "REQUEST_DENIED") return { denied: true };
      if (status === "ZERO_RESULTS" || status === "INVALID_REQUEST") return null;
      if (status === "OVER_QUERY_LIMIT" || status === "UNKNOWN_ERROR") {
        throw new RetryableError(`Geocoding ${status}`);
      }
      if (status !== "OK") {
        throw new RetryableError(redactSecrets(`Geocoding ${status}${body.error_message ? `: ${body.error_message}` : ""}`, [key]));
      }
      const point = readPoint(body.results?.[0]?.geometry?.location);
      return point;
    },
  };
}
