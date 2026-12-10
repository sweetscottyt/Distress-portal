import { FatalApiError, NoImageError, RetryableError } from "./errors.js";
import { redactSecrets } from "./redact.js";
import type { ImageryClient, ImagePayload } from "./scoring.js";

const STREET_VIEW_METADATA = "https://maps.googleapis.com/maps/api/streetview/metadata";
const STREET_VIEW_IMAGE = "https://maps.googleapis.com/maps/api/streetview";
const STATIC_MAP = "https://maps.googleapis.com/maps/api/staticmap";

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

export function createGoogleImagery(key: string, fetchImpl: typeof fetch = fetch): ImageryClient {
  return {
    async streetViewMetadata(address: string): Promise<"ok" | "none"> {
      const url = new URL(STREET_VIEW_METADATA);
      url.searchParams.set("location", address);
      url.searchParams.set("source", "outdoor");
      url.searchParams.set("key", key);
      const res = await request(url, fetchImpl, 20_000, key);
      if (res.status === 429 || res.status >= 500) {
        throw new RetryableError(`Street View metadata HTTP ${res.status}`);
      }
      const body = (await res.json()) as { status?: string; error_message?: string };
      const status = body.status || "";
      const detail = body.error_message ? `: ${body.error_message}` : "";
      if (status === "REQUEST_DENIED" || status === "INVALID_REQUEST") {
        throw new FatalApiError(redactSecrets(`Street View metadata ${status}${detail}`, [key]));
      }
      if (status === "OVER_QUERY_LIMIT" || status === "UNKNOWN_ERROR") {
        throw new RetryableError(`Street View metadata ${status}`);
      }
      return status === "OK" ? "ok" : "none";
    },

    async fetchStreetView(address: string): Promise<ImagePayload> {
      const url = new URL(STREET_VIEW_IMAGE);
      url.searchParams.set("size", "640x640");
      url.searchParams.set("location", address);
      url.searchParams.set("source", "outdoor");
      url.searchParams.set("return_error_code", "true");
      url.searchParams.set("key", key);
      return downloadImage(url, fetchImpl, key);
    },

    async fetchSatellite(address: string): Promise<ImagePayload> {
      const url = new URL(STATIC_MAP);
      url.searchParams.set("center", address);
      url.searchParams.set("zoom", "20");
      url.searchParams.set("size", "640x640");
      url.searchParams.set("scale", "1");
      url.searchParams.set("maptype", "satellite");
      url.searchParams.set("key", key);
      return downloadImage(url, fetchImpl, key);
    },
  };
}
