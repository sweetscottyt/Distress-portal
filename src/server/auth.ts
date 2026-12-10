import crypto from "node:crypto";
import type { Request } from "express";

const COOKIE = "distress_session";
const MAX_AGE = 7 * 24 * 60 * 60;

const failures = new Map<string, { count: number; reset: number }>();

export function passwordsMatch(provided: string, expected: string): boolean {
  if (!expected || typeof provided !== "string") return false;
  const a = crypto.createHash("sha256").update(provided, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

export function loginLimited(ip: string): boolean {
  const entry = failures.get(ip);
  if (!entry || entry.reset < Date.now()) return false;
  return entry.count >= 10;
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const entry = failures.get(ip);
  if (!entry || entry.reset < now) {
    failures.set(ip, { count: 1, reset: now + 15 * 60 * 1000 });
    return;
  }
  entry.count += 1;
}

export function clearLoginFailures(ip: string): void {
  failures.delete(ip);
}

export function resetLoginLimits(): void {
  failures.clear();
}

export function issueSession(secret: string): string {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + MAX_AGE * 1000 })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function sessionValid(token: string, secret: string): boolean {
  const split = token.lastIndexOf(".");
  if (split <= 0) return false;
  const body = token.slice(0, split);
  const sig = token.slice(split + 1);
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  if (!crypto.timingSafeEqual(a, b)) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp === "number" && payload.exp > Date.now();
  } catch {
    return false;
  }
}

export function readCookie(header: string | undefined, name = COOKIE): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export function isAuthed(req: Request, secret: string): boolean {
  const token = readCookie(req.headers.cookie);
  if (!token) return false;
  return sessionValid(token, secret);
}

export function sessionCookie(token: string, secure: boolean): string {
  const parts = [`${COOKIE}=${token}`, "HttpOnly", "SameSite=Lax", "Path=/", `Max-Age=${MAX_AGE}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  const parts = [`${COOKIE}=`, "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=0"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}
