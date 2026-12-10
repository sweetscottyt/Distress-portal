import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/server/config.js";
import { getJob, insertJob, nowIso, openDatabase, reserveSpend, type PortalDb } from "../src/server/db.js";

const dirs: string[] = [];

function tempDb(): PortalDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "distress-"));
  dirs.push(dir);
  return openDatabase(dir);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("spend cap", () => {
  it("pauses the job when the next charge would exceed the cap", () => {
    const db = tempDb();
    const now = nowIso();
    insertJob(db, {
      id: "job-1",
      upload_id: "up",
      filename: "list.csv",
      mapping_json: "{}",
      status: "running",
      pause_reason: null,
      total: 2,
      done_count: 0,
      error_count: 0,
      cache_count: 0,
      spend_micro: 800,
      max_spend_micro: 1000,
      concurrency: 2,
      created_at: now,
      updated_at: now,
      started_at: now,
      finished_at: null,
      error: null,
      geocode_notice: null,
    });
    expect(reserveSpend(db, "job-1", 100)).toBe(true);
    expect(getJob(db, "job-1")?.spend_micro).toBe(900);
    expect(reserveSpend(db, "job-1", 200)).toBe(false);
    const paused = getJob(db, "job-1");
    expect(paused?.status).toBe("paused");
    expect(paused?.pause_reason).toBe("cap");
    expect(paused?.spend_micro).toBe(900);
    expect(reserveSpend(db, "job-1", 1)).toBe(false);
  });

  it("requires SESSION_SECRET in production and never echoes it", () => {
    expect(() => loadConfig({ NODE_ENV: "production", PORTAL_PASSWORD: "pw" })).toThrow(/SESSION_SECRET is required/);
    const config = loadConfig({ NODE_ENV: "development", PORTAL_PASSWORD: "pw", SESSION_SECRET: "s3cret-value" });
    expect(config.sessionSecret).toBe("s3cret-value");
    expect(config.sessionSecretWasGenerated).toBe(false);
    expect(() => loadConfig({ NODE_ENV: "development" })).toThrow(/PORTAL_PASSWORD is required/);
    expect(loadConfig({ NODE_ENV: "development", PORTAL_PASSWORD: "pw", PORT: "8080" }).port).toBe(8080);
  });
});
