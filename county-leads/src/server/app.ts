import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { centsToDecimal } from "../shared/money.js";
import { toCsv } from "../shared/csv.js";
import { pacificDate } from "../shared/dates.js";
import { filterDashboardLeads } from "../shared/filter.js";
import { NOT_COVERED } from "../shared/types.js";
import { safeError } from "../shared/httpUrl.js";
import { clearCookie, cookieValue, passwordsMatch, readSession, sessionCookie, signSession } from "./auth.js";
import type { AppConfig } from "./config.js";
import type { Database } from "./db.js";
import type { LeadRunner } from "./runner.js";
import { SOURCES } from "./sources/registry.js";

const loginBody = z.object({ password: z.string().min(1).max(200) });
const runBody = z.object({ source: z.string().min(1).max(80).optional() });

function queryOne(value: unknown): string {
  if (Array.isArray(value)) return typeof value[0] === "string" ? value[0] : "";
  return typeof value === "string" ? value : "";
}

export function createApp(options: { config: AppConfig; db: Database; runner: LeadRunner }): express.Express {
  const { config, db, runner } = options;
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  const secure = config.nodeEnv === "production";
  const authed = (req: express.Request): boolean => readSession(config.sessionSecret, cookieValue(req.header("cookie")));

  app.get("/health", async (_req, res) => {
    try {
      await db.listCities();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.post("/api/login", (req, res) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success || !passwordsMatch(parsed.data.password, config.dashboardPassword)) {
      res.status(401).json({ error: "That password is not right." });
      return;
    }
    const token = signSession(config.sessionSecret, Date.now() + 7 * 24 * 60 * 60 * 1000);
    res.setHeader("Set-Cookie", sessionCookie(token, secure));
    res.json({ ok: true });
  });

  app.post("/api/logout", (_req, res) => {
    res.setHeader("Set-Cookie", clearCookie(secure));
    res.json({ ok: true });
  });

  app.use("/api", (req, res, next) => {
    if (req.path === "/login") {
      next();
      return;
    }
    if (!authed(req)) {
      res.status(401).json({ error: "Sign in required." });
      return;
    }
    next();
  });

  app.get("/api/me", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/leads", async (req, res) => {
    try {
      const payload = await leadPayload(db, req.query);
      const offset = Math.max(0, Number(queryOne(req.query.offset)) || 0);
      const limit = Math.min(200, Math.max(1, Number(queryOne(req.query.limit)) || 50));
      res.json({
        rows: payload.rows.slice(offset, offset + limit),
        total: payload.rows.length,
        hot: payload.rows.filter((row) => row.hot).length,
        new_today: payload.rows.filter((row) => row.new_today).length,
        facets: payload.facets,
        truncated: payload.truncated,
        offset,
        limit,
      });
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.get("/api/leads/export", async (req, res) => {
    try {
      const payload = await leadPayload(db, req.query);
      const header = [
        "lead_id", "lead_type", "derived", "hot", "stacked_score", "Address", "City", "State", "ZIP", "APN",
        "mailing_address", "owner_name", "case_or_doc_number", "filing_or_sale_date", "amount", "county",
        "source_name", "source_url", "latitude", "longitude", "first_seen_at", "scraped_at", "notes",
      ];
      const lines = payload.rows.map((row) => [
        row.stable_id,
        row.lead_type,
        row.derived ? "true" : "false",
        row.hot ? "true" : "false",
        row.stacked_score,
        row.property_address ?? "",
        row.city ?? "",
        "WA",
        row.zip ?? "",
        row.parcel_number ?? "",
        row.mailing_address ?? "",
        row.owner_name ?? "",
        row.case_or_doc_number ?? "",
        row.filing_or_sale_date ?? "",
        centsToDecimal(row.amount_cents),
        row.county,
        row.source_names,
        row.source_url,
        row.lat == null ? "" : row.lat.toFixed(6),
        row.lon == null ? "" : row.lon.toFixed(6),
        row.first_seen_at,
        row.scraped_at,
        row.notes ?? "",
      ]);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", "attachment; filename=\"county-leads.csv\"");
      res.send(toCsv([header, ...lines]));
    } catch (err) {
      res.status(400).json({ error: safeError(err) });
    }
  });

  app.get("/api/sources", async (_req, res) => {
    const overview = await db.sourceOverview();
    res.json({
      running: runner.getState(),
      sources: SOURCES.map((source) => {
        const row = overview.runs[source.id];
        return {
          id: source.id,
          label: source.label,
          cadence: source.cadence,
          county: source.county,
          lead_type: source.leadType,
          last_run: row?.last ?? null,
          last_success: row?.lastSuccess ?? null,
          last_error: row?.lastFailure ?? null,
          raw_failures_7d: overview.failureCounts[source.id] ?? 0,
        };
      }),
      not_covered: NOT_COVERED,
    });
  });

  app.post("/api/run", (req, res) => {
    const parsed = runBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid run request." });
      return;
    }
    const source = parsed.data.source || "all";
    if (source !== "all" && !SOURCES.some((item) => item.id === source)) {
      res.status(400).json({ error: "Unknown source." });
      return;
    }
    if (runner.getState().running) {
      res.status(409).json({ error: "A run is already in progress.", run: runner.getState() });
      return;
    }
    void runner.run(source).catch((err) => {
      console.error(`[run] ${safeError(err)}`);
    });
    res.status(202).json(runner.getState());
  });

  const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../client");
  if (fs.existsSync(clientDir)) {
    app.use(express.static(clientDir, { index: false }));
    app.get(/^(?!\/api|\/health).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(clientDir, "index.html"));
    });
  }

  return app;
}

async function leadPayload(db: Database, query: express.Request["query"]) {
  const county = queryOne(query.county);
  const city = queryOne(query.city);
  const leadType = queryOne(query.lead_type);
  const from = queryOne(query.from);
  const to = queryOne(query.to);
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (from && !dateRe.test(from)) throw new Error("from must be YYYY-MM-DD");
  if (to && !dateRe.test(to)) throw new Error("to must be YYYY-MM-DD");
  if (from && to && from > to) throw new Error("date range is reversed");
  const stored = await db.listActiveLeads();
  const today = pacificDate();
  const rows = filterDashboardLeads(stored, {
    county: county || null,
    city: city || null,
    leadType: leadType || null,
    from: from || null,
    to: to || null,
    hot: queryOne(query.hot) === "1" || queryOne(query.hot) === "true",
  }, today);
  const cities = [...new Set(stored.map((row) => row.city).filter((value): value is string => Boolean(value)))].sort();
  return {
    rows,
    facets: { cities, counties: ["Grant", "King"], lead_types: ["code_violation", "tax_delinquent", "pre_foreclosure"] },
    truncated: stored.length >= 20000,
  };
}
