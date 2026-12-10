import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { clampConcurrency } from "../shared/backoff.js";
import { usdToMicro } from "../shared/cost.js";
import { ACCURACY_NOTE } from "../shared/types.js";
import {
  clearLoginFailures,
  clearSessionCookie,
  isAuthed,
  issueSession,
  loginLimited,
  passwordsMatch,
  recordLoginFailure,
  sessionCookie,
} from "./auth.js";
import type { AppConfig } from "./config.js";
import {
  cancelJob,
  getImage,
  getJob,
  imagesDir,
  pauseJob,
  queryJobRows,
  resumeJob,
  uploadsDir,
  type PortalDb,
  type RowQuery,
} from "./db.js";
import { downloadName, writeJobCsv, writeJobXlsx } from "./exportFile.js";
import { ingestFile } from "./ingest.js";
import { createJob, estimateUpload, JobInputError, listJobDtos, toJobDto, toRowDto } from "./jobs.js";
import { redactSecrets } from "./redact.js";
import type { JobRunner } from "./runner.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function clientDir(): string {
  const beside = path.resolve(here, "../client");
  if (fs.existsSync(path.join(beside, "index.html"))) return beside;
  return path.resolve(here, "../../dist/client");
}

function parseSpend(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return usdToMicro(parsed);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function createApp(deps: { config: AppConfig; db: PortalDb; runner: JobRunner }): express.Express {
  const { config, db, runner } = deps;
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  const secureCookie = config.nodeEnv === "production";

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use(express.json({ limit: "1mb" }));

  app.use((req, res, next) => {
    if (!req.path.startsWith("/api/")) return next();
    if (req.path === "/api/login" && req.method === "POST") return next();
    if (!isAuthed(req, config.sessionSecret)) {
      res.status(401).json({ error: "Sign in required." });
      return;
    }
    next();
  });

  app.post("/api/login", (req, res) => {
    const ip = req.ip || "local";
    if (loginLimited(ip)) {
      res.status(429).json({ error: "Too many attempts. Try again later." });
      return;
    }
    const password = asRecord(req.body).password;
    if (typeof password !== "string" || !passwordsMatch(password, config.password)) {
      recordLoginFailure(ip);
      res.status(401).json({ error: "Wrong password." });
      return;
    }
    clearLoginFailures(ip);
    const token = issueSession(config.sessionSecret);
    res.setHeader("Set-Cookie", sessionCookie(token, secureCookie));
    res.json({ ok: true });
  });

  app.post("/api/logout", (_req, res) => {
    res.setHeader("Set-Cookie", clearSessionCookie(secureCookie));
    res.json({ ok: true });
  });

  app.get("/api/me", (_req, res) => {
    res.json({ ok: true, accuracyNote: ACCURACY_NOTE });
  });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadsDir(config.dataDir)),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${ext}`);
      },
    }),
    limits: { fileSize: 250 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const name = file.originalname.toLowerCase();
      if (name.endsWith(".xls") && !name.endsWith(".xlsx")) {
        cb(new Error("Excel .xls is not supported. Save the export as .xlsx or .csv."));
        return;
      }
      if (!name.endsWith(".csv") && !name.endsWith(".xlsx")) {
        cb(new Error("Upload a .csv or .xlsx file."));
        return;
      }
      cb(null, true);
    },
  });

  app.post("/api/uploads", upload.single("file"), async (req, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Choose a CSV or XLSX file." });
        return;
      }
      const summary = await ingestFile(db, {
        filePath: req.file.path,
        filename: req.file.originalname,
      });
      res.json(summary);
    } catch (err) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      const message = err instanceof Error ? err.message : "Could not read that file.";
      res.status(400).json({ error: message });
    }
  });

  app.post("/api/uploads/:id/estimate", (req, res) => {
    try {
      const body = asRecord(req.body);
      const result = estimateUpload(db, req.params.id, asRecord(body.mapping));
      res.json(result);
    } catch (err) {
      if (err instanceof JobInputError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  app.get("/api/jobs", (_req, res) => {
    res.json({ jobs: listJobDtos(db) });
  });

  app.post("/api/jobs", (req, res) => {
    try {
      const body = asRecord(req.body);
      const maxSpend = parseSpend(body.maxSpendUsd);
      if (maxSpend == null) {
        res.status(400).json({ error: "Enter a max spend of zero or more." });
        return;
      }
      const uploadId = typeof body.uploadId === "string" ? body.uploadId : "";
      const job = createJob(db, {
        uploadId,
        mapping: asRecord(body.mapping),
        maxSpendMicro: maxSpend,
        concurrency: clampConcurrency(body.concurrency),
      });
      if (job.status === "running") runner.start(job.id);
      res.status(201).json({ job: toJobDto(job) });
    } catch (err) {
      if (err instanceof JobInputError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  app.get("/api/jobs/:id", (req, res) => {
    const job = getJob(db, req.params.id);
    if (!job) {
      res.status(404).json({ error: "Run not found." });
      return;
    }
    res.json({ job: toJobDto(job), accuracyNote: ACCURACY_NOTE });
  });

  app.get("/api/jobs/:id/rows", (req, res) => {
    const job = getJob(db, req.params.id);
    if (!job) {
      res.status(404).json({ error: "Run not found." });
      return;
    }
    const query = readRowQuery(req);
    const result = queryJobRows(db, job.id, query);
    res.json({
      page: query.page,
      pageSize: query.pageSize,
      total: result.total,
      rows: result.rows.map((row) => toRowDto(row, config.publicBaseUrl)),
    });
  });

  app.post("/api/jobs/:id/pause", (req, res) => {
    const job = getJob(db, req.params.id);
    if (!job) {
      res.status(404).json({ error: "Run not found." });
      return;
    }
    pauseJob(db, job.id);
    const updated = getJob(db, job.id);
    res.json({ job: updated ? toJobDto(updated) : null });
  });

  app.post("/api/jobs/:id/resume", (req, res) => {
    const job = getJob(db, req.params.id);
    if (!job) {
      res.status(404).json({ error: "Run not found." });
      return;
    }
    const body = asRecord(req.body);
    const spend = body.maxSpendUsd == null ? undefined : parseSpend(body.maxSpendUsd);
    if (body.maxSpendUsd != null && spend == null) {
      res.status(400).json({ error: "Enter a max spend of zero or more." });
      return;
    }
    const concurrency = body.concurrency == null ? undefined : clampConcurrency(body.concurrency);
    const updated = resumeJob(db, job.id, {
      maxSpendMicro: spend == null ? undefined : spend,
      concurrency,
    });
    if (updated?.status === "running") runner.start(updated.id);
    res.json({ job: updated ? toJobDto(updated) : null });
  });

  app.post("/api/jobs/:id/cancel", (req, res) => {
    const job = getJob(db, req.params.id);
    if (!job) {
      res.status(404).json({ error: "Run not found." });
      return;
    }
    cancelJob(db, job.id);
    const updated = getJob(db, job.id);
    res.json({ job: updated ? toJobDto(updated) : null });
  });

  app.get("/api/jobs/:id/export.csv", async (req, res, next) => {
    try {
      const job = getJob(db, req.params.id);
      if (!job) {
        res.status(404).json({ error: "Run not found." });
        return;
      }
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${downloadName(job.filename, "csv")}"`);
      await writeJobCsv(db, job, config, res);
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/jobs/:id/export.xlsx", async (req, res, next) => {
    try {
      const job = getJob(db, req.params.id);
      if (!job) {
        res.status(404).json({ error: "Run not found." });
        return;
      }
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${downloadName(job.filename, "xlsx")}"`);
      await writeJobXlsx(db, job, config, res);
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/images/:id", (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
      res.status(404).end();
      return;
    }
    const image = getImage(db, req.params.id);
    if (!image) {
      res.status(404).end();
      return;
    }
    const root = path.resolve(imagesDir(config.dataDir));
    const full = path.resolve(root, image.relpath);
    if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", image.content_type);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.sendFile(full);
  });

  const ui = clientDir();
  const indexFile = path.join(ui, "index.html");
  if (fs.existsSync(indexFile)) {
    app.use(express.static(ui, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      if (req.path.startsWith("/api/") || req.path === "/health") return next();
      res.sendFile(indexFile);
    });
  }

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const multerError = err as { code?: string; message?: string };
    if (multerError?.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: "File is too large (max 250 MB)." });
      return;
    }
    const message = err instanceof Error ? err.message : "Unexpected error";
    if (/upload a \.csv|not supported|choose a csv/i.test(message)) {
      res.status(400).json({ error: message });
      return;
    }
    const safe = redactSecrets(message, [config.googleKey, config.openaiKey, config.password, config.sessionSecret]);
    console.error("request error", req.method, req.path, safe);
    if (res.headersSent) return;
    res.status(500).json({ error: config.nodeEnv === "production" ? "Unexpected error" : safe });
  });

  return app;
}

function readRowQuery(req: Request): RowQuery {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const pageSize = clampInt(req.query.pageSize, 25, 1, 100);
  const sortRaw = String(req.query.sort || "score");
  const sort = sortRaw === "confidence" || sortRaw === "address" || sortRaw === "row" ? sortRaw : "score";
  const dir = String(req.query.dir || "desc").toLowerCase() === "asc" ? "asc" : "desc";
  const confidenceRaw = String(req.query.confidence || "");
  const confidence = confidenceRaw === "low" || confidenceRaw === "medium" || confidenceRaw === "high" ? confidenceRaw : null;
  const sourceRaw = String(req.query.imageSource || "");
  const imageSource =
    sourceRaw === "streetview+satellite" ||
    sourceRaw === "satellite-only" ||
    sourceRaw === "streetview-only" ||
    sourceRaw === "none"
      ? sourceRaw
      : null;
  const minScore = parseScore(req.query.minScore);
  const maxScore = parseScore(req.query.maxScore);
  const qRaw = String(req.query.q || "").trim();
  return {
    page,
    pageSize,
    sort,
    dir,
    minScore,
    maxScore,
    confidence,
    imageSource,
    q: qRaw ? qRaw.slice(0, 120) : null,
    sfr: readSfr(req.query.sfr),
  };
}

function readSfr(value: unknown): RowQuery["sfr"] {
  const raw = String(value || "");
  if (raw === "all" || raw === "not_single_family" || raw === "not_visible" || raw === "single_family") return raw;
  return "single_family";
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function parseScore(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}
