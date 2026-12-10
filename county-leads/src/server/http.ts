import { MAX_DELAY_MS, MIN_DELAY_MS, USER_AGENT } from "../shared/types.js";
import { buildScraperApiUrl, nextDelayMs, safeError, safeUrl } from "../shared/httpUrl.js";

const MAX_BYTES = 40_000_000;
const BLOCKED = new Set([403, 429, 503]);

export class CookieJar {
  private readonly cookies = new Map<string, string>();

  absorb(headers: Headers): void {
    const list = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const line of list) {
      const part = line.split(";")[0] ?? "";
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      this.cookies.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }

  header(): string {
    return [...this.cookies].map(([key, value]) => `${key}=${value}`).join("; ");
  }
}

export interface RequestOptions {
  method?: "GET" | "POST";
  body?: string;
  headers?: Record<string, string>;
  jar?: CookieJar;
  allowProxy?: boolean;
  timeoutMs?: number;
}

export class PoliteHttp {
  private chain: Promise<void> = Promise.resolve();
  private lastAt = 0;

  constructor(private readonly scraperApiKey: string | null) {}

  async getText(url: string, options: Omit<RequestOptions, "method" | "body"> = {}): Promise<string> {
    const response = await this.request(url, { ...options, method: "GET" });
    return response.body.toString("utf8");
  }

  async getBuffer(url: string, options: Omit<RequestOptions, "method" | "body"> = {}): Promise<Buffer> {
    const response = await this.request(url, { ...options, method: "GET" });
    return response.body;
  }

  async getJson<T>(url: string, options: Omit<RequestOptions, "method" | "body"> = {}): Promise<T> {
    const text = await this.getText(url, options);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Expected JSON from ${safeUrl(url)}`);
    }
  }

  async postForm(url: string, form: URLSearchParams, options: Omit<RequestOptions, "method" | "body"> = {}): Promise<{ status: number; url: string; text: string }> {
    const response = await this.request(url, {
      ...options,
      method: "POST",
      body: form.toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...options.headers },
      allowProxy: false,
    });
    return { status: response.status, url: response.url, text: response.body.toString("utf8") };
  }

  private pace(): Promise<void> {
    const run = this.chain.then(async () => {
      const wait = nextDelayMs(MIN_DELAY_MS, MAX_DELAY_MS);
      const elapsed = Date.now() - this.lastAt;
      if (this.lastAt && elapsed < wait) await new Promise((resolve) => setTimeout(resolve, wait - elapsed));
      this.lastAt = Date.now();
    });
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async request(url: string, options: RequestOptions): Promise<{ status: number; url: string; body: Buffer }> {
    await this.pace();
    const direct = await this.send(url, options);
    const method = options.method ?? "GET";
    if (options.allowProxy && method === "GET" && BLOCKED.has(direct.status) && this.scraperApiKey) {
      console.error(`[http] direct request blocked (${direct.status}); retrying via scraperapi`);
      await this.pace();
      const proxied = buildScraperApiUrl(this.scraperApiKey, url);
      const retry = await this.send(proxied, { ...options, jar: undefined, allowProxy: false });
      if (retry.status >= 400) throw new Error(`ScraperAPI request failed (${retry.status}) for ${safeUrl(url)}`);
      return retry;
    }
    if (direct.status >= 400) throw new Error(`HTTP ${direct.status} for ${safeUrl(url)}`);
    return direct;
  }

  private async send(url: string, options: RequestOptions): Promise<{ status: number; url: string; body: Buffer }> {
    let current = url;
    let method = options.method ?? "GET";
    let body = options.body;
    const timeoutMs = options.timeoutMs ?? 60_000;
    for (let hop = 0; hop < 6; hop += 1) {
      const headers = new Headers(options.headers);
      headers.set("User-Agent", USER_AGENT);
      headers.set("Accept", "text/html,application/json,application/xhtml+xml;q=0.9,*/*;q=0.8");
      const cookie = options.jar?.header();
      if (cookie) headers.set("Cookie", cookie);
      let response: Response;
      try {
        response = await fetch(current, {
          method,
          headers,
          body: method === "GET" ? undefined : body,
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new Error(safeError(err));
      }
      options.jar?.absorb(response.headers);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location) throw new Error(`Redirect from ${safeUrl(current)} had no location`);
        current = new URL(location, current).toString();
        if (response.status === 303 || (response.status === 302 && method === "POST")) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_BYTES) throw new Error(`Response from ${safeUrl(current)} exceeded ${MAX_BYTES} bytes`);
      const logged = new URL(current);
      console.error(`[http] ${method} ${logged.host}${logged.pathname} ${response.status}`);
      return { status: response.status, url: current, body: buffer };
    }
    throw new Error(`Too many redirects for ${safeUrl(url)}`);
  }
}
