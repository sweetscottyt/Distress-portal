import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.js";
import type { AppConfig } from "../src/server/config.js";
import { openDatabase } from "../src/server/db.js";
import { JobRunner } from "../src/server/runner.js";
import ExcelJS from "exceljs";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function start() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "distress-"));
  dirs.push(dataDir);
  const config: AppConfig = {
    nodeEnv: "test",
    port: 0,
    dataDir,
    googleKey: "",
    openaiKey: "",
    password: "portal-test-password",
    sessionSecret: "test-session-secret",
    sessionSecretWasGenerated: false,
    publicBaseUrl: "",
  };
  const db = openDatabase(dataDir);
  const runner = new JobRunner(db, config);
  const app = createApp({ config, db, runner });
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          db.close();
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

describe("http auth and upload", () => {
  it("keeps routes behind the password and accepts a CSV with aliased columns", async () => {
    const ctx = await start();
    try {
      const health = await fetch(`${ctx.base}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });

      const denied = await fetch(`${ctx.base}/api/jobs`);
      expect(denied.status).toBe(401);

      const image = await fetch(`${ctx.base}/api/images/00000000-0000-0000-0000-000000000000`);
      expect(image.status).toBe(401);

      const wrong = await fetch(`${ctx.base}/api/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "nope" }),
      });
      expect(wrong.status).toBe(401);

      const login = await fetch(`${ctx.base}/api/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "portal-test-password" }),
      });
      expect(login.status).toBe(200);
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      expect(cookie).toMatch(/distress_session=/);

      const jobs = await fetch(`${ctx.base}/api/jobs`, { headers: { cookie } });
      expect(jobs.status).toBe(200);
      expect(await jobs.json()).toEqual({ jobs: [] });

      const csv = "Owner,Zip Code,Parcel Number,Mailing Address,Situs Address,City,State\nAda,98058,123-45,9 Mail,100 Garden Ave,Renton,WA\n";
      const form = new FormData();
      form.append("file", new Blob([csv], { type: "text/csv" }), "propstream.csv");
      const uploaded = await fetch(`${ctx.base}/api/uploads`, { method: "POST", body: form, headers: { cookie } });
      expect(uploaded.status).toBe(200);
      const summary = await uploaded.json() as { mapping: { address: string; zip: string; apn: string; mailing: string }; rowIdWarning: string; rowCount: number };
      expect(summary.mapping.address).toBe("Situs Address");
      expect(summary.mapping.zip).toBe("Zip Code");
      expect(summary.mapping.apn).toBe("Parcel Number");
      expect(summary.mapping.mailing).toBe("Mailing Address");
      expect(summary.rowIdWarning).toMatch(/distress_row_id/);
      expect(summary.rowCount).toBe(1);
    } finally {
      await ctx.close();
    }
  });

  it("reads an xlsx export by header name", async () => {
    const ctx = await start();
    const file = path.join(os.tmpdir(), `sheet-${Date.now()}.xlsx`);
    try {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Export");
      sheet.addRow(["City", "Site Address", "State", "Zip"]);
      sheet.addRow(["Moses Lake", "200 Main St", "WA", "98837"]);
      await workbook.xlsx.writeFile(file);
      const login = await fetch(`${ctx.base}/api/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "portal-test-password" }),
      });
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      const bytes = fs.readFileSync(file);
      const form = new FormData();
      form.append("file", new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "list.xlsx");
      const uploaded = await fetch(`${ctx.base}/api/uploads`, { method: "POST", body: form, headers: { cookie } });
      expect(uploaded.status).toBe(200);
      const summary = await uploaded.json() as { mapping: { address: string; city: string }; sample: Record<string, string>[] };
      expect(summary.mapping.address).toBe("Site Address");
      expect(summary.mapping.city).toBe("City");
      expect(summary.sample[0]?.["Site Address"]).toBe("200 Main St");
    } finally {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      await ctx.close();
    }
  });

  it("estimates cost, finishes a no-address file without calling APIs, and exports every original column", async () => {
    const ctx = await start();
    try {
      const login = await fetch(`${ctx.base}/api/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "portal-test-password" }),
      });
      const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
      const csv = "Owner,Address,City,State,Zip\nAda,,,,\nBea,100 Garden Ave,Renton,WA,98058\n";
      const form = new FormData();
      form.append("file", new Blob([csv], { type: "text/csv" }), "list.csv");
      const uploaded = await fetch(`${ctx.base}/api/uploads`, { method: "POST", body: form, headers: { cookie } });
      const summary = await uploaded.json() as { id: string; mapping: Record<string, string | null> };
      const estimate = await fetch(`${ctx.base}/api/uploads/${summary.id}/estimate`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ mapping: summary.mapping }),
      });
      expect(estimate.status).toBe(200);
      const priced = await estimate.json() as { total: number; billable: number; missingAddress: number; estimatedUsd: number };
      expect(priced.total).toBe(2);
      expect(priced.missingAddress).toBe(1);
      expect(priced.billable).toBe(1);
      expect(priced.estimatedUsd).toBeGreaterThan(0);

      const created = await fetch(`${ctx.base}/api/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ uploadId: summary.id, mapping: summary.mapping, maxSpendUsd: 1, concurrency: 1 }),
      });
      expect(created.status).toBe(201);
      const { job } = await created.json() as { job: { id: string; status: string } };
      let status = job.status;
      for (let i = 0; i < 20 && status === "running"; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const polled = await fetch(`${ctx.base}/api/jobs/${job.id}`, { headers: { cookie } });
        status = ((await polled.json()) as { job: { status: string; error: string | null } }).job.status;
      }
      expect(status).toBe("failed");

      const exported = await fetch(`${ctx.base}/api/jobs/${job.id}/export.csv`, { headers: { cookie } });
      expect(exported.status).toBe(200);
      const text = await exported.text();
      const [header, ...lines] = text.trim().split("\n");
      expect(header?.startsWith("distress_row_id,Owner,Address,City,State,Zip,distress_score")).toBe(true);
      expect(header).toContain("distress_image_source");
      expect(header).toContain("distress_streetview_url");
      expect(lines.join("\n")).toContain("Ada");
      expect(lines.join("\n")).toContain("Bea");
      expect(lines.join("\n")).toContain("100 Garden Ave");
    } finally {
      await ctx.close();
    }
  });
});
