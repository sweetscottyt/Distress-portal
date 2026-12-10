import { SCRAPER_API_ORIGIN } from "./types.js";

const SECRET_PARAMS = ["api_key", "apikey", "key", "token", "password"];

export function safeUrl(value: string): string {
  try {
    const url = new URL(value);
    for (const name of SECRET_PARAMS) {
      if (url.searchParams.has(name)) url.searchParams.set(name, "redacted");
    }
    return url.toString();
  } catch {
    return value.replace(/((?:api_key|apikey|key|token|password)=)[^&\s]+/gi, "$1redacted");
  }
}

export function safeError(err: unknown): string {
  const message = err instanceof Error ? err.message : "unknown error";
  return safeUrl(message).replace(/postgres(?:ql)?:\/\/\S+/gi, "postgres://redacted");
}

export function buildScraperApiUrl(apiKey: string, targetUrl: string): string {
  const target = new URL(targetUrl);
  if (target.protocol !== "https:" && target.protocol !== "http:") {
    throw new Error("Refusing to proxy a non-http URL");
  }
  const endpoint = new URL(SCRAPER_API_ORIGIN);
  if (endpoint.protocol !== "https:" || endpoint.host !== "api.scraperapi.com") {
    throw new Error("ScraperAPI origin is not the expected https host");
  }
  endpoint.searchParams.set("api_key", apiKey);
  endpoint.searchParams.set("url", target.toString());
  return endpoint.toString();
}

export function nextDelayMs(min: number, max: number, random: () => number = Math.random): number {
  return min + random() * (max - min);
}
