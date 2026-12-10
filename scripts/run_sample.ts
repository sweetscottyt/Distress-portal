import fs from "node:fs";
import path from "node:path";
import { clampConcurrency } from "../src/shared/backoff.js";
import { formatUsd, usdToMicro } from "../src/shared/cost.js";
import type { AppConfig } from "../src/server/config.js";
import { queryJobRows } from "../src/server/db.js";
import { loadEnvFile } from "../src/server/envFile.js";
import { writeJobCsv } from "../src/server/exportFile.js";
import { ingestFile } from "../src/server/ingest.js";
import { createJob, estimateUpload, toRowDto } from "../src/server/jobs.js";
import { openDatabase } from "../src/server/db.js";
import { JobRunner } from "../src/server/runner.js";

loadEnvFile();

type Flags = { file: string; limit?: number; dryRun: boolean };

function parseArgs(argv: string[]): Flags | null {
  let file = "";
  let limit: number | undefined;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--limit") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 1) return null;
      limit = Math.floor(value);
    } else if (!arg.startsWith("--") && !file) {
      file = arg;
    }
  }
  if (!file) return null;
  return { file, limit, dryRun };
}

const flags = parseArgs(process.argv.slice(2));
if (!flags) {
  console.error("Usage: npm run sample -- path.csv [--limit N] [--dry-run]");
  process.exit(1);
}

const googleKey = process.env.GOOGLE_MAPS_API_KEY || "";
const openaiKey = process.env.OPENAI_API_KEY || "";
if (!googleKey || !openaiKey) {
  console.error("Set GOOGLE_MAPS_API_KEY and OPENAI_API_KEY in the environment or a .env file.");
  process.exit(1);
}

const filePath = path.resolve(flags.file);
if (!fs.existsSync(filePath)) {
  console.error(`File not found: ${filePath}`);
  process.exit(1);
}

const config: AppConfig = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: Number(process.env.PORT || 3000),
  dataDir: path.resolve(process.env.DATA_DIR || "./data"),
  googleKey,
  openaiKey,
  password: process.env.PORTAL_PASSWORD || "unused-by-sample-script",
  sessionSecret: process.env.SESSION_SECRET || "sample-script-not-a-server-secret",
  sessionSecretWasGenerated: !process.env.SESSION_SECRET,
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || "").replace(/\/$/, ""),
};

const db = openDatabase(config.dataDir);
const filename = path.basename(filePath);
const summary = await ingestFile(db, { filePath, filename, maxRows: flags.limit });
if (!summary.mapping.address && !summary.mapping.fullAddress) {
  console.error("Could not find an address column. Expected headers such as Address, Property Address, Situs Address, or Full Address.");
  db.close();
  process.exit(1);
}
if (summary.rowIdWarning) console.warn(summary.rowIdWarning);

const estimate = await estimateUpload(db, summary.id, summary.mapping);
console.log(`${summary.rowCount} rows · ${estimate.billable} to score · ${estimate.cached} cached · estimate ${formatUsd(estimate.estimatedUsd)}`);
console.log(estimate.reference);

if (flags.dryRun) {
  db.close();
  process.exit(0);
}

const capRaw = process.env.SAMPLE_MAX_SPEND;
const capUsd = capRaw == null || capRaw === "" ? estimate.estimatedUsd : Number(capRaw);
if (!Number.isFinite(capUsd) || capUsd < 0) {
  console.error("SAMPLE_MAX_SPEND must be a number of dollars, zero or more.");
  db.close();
  process.exit(1);
}

const job = createJob(db, {
  uploadId: summary.id,
  mapping: summary.mapping,
  maxSpendMicro: usdToMicro(capUsd),
  concurrency: clampConcurrency(process.env.SAMPLE_CONCURRENCY || 2),
});

const runner = new JobRunner(db, config);
if (job.status === "running") runner.start(job.id);
const finished = await runner.wait(job.id);

const outPath = filePath.replace(/\.(csv|xlsx)$/i, "") + ".ranked.csv";
await writeJobCsv(db, finished, config, fs.createWriteStream(outPath));

const top = queryJobRows(db, finished.id, {
  page: 1,
  pageSize: 10,
  sort: "score",
  dir: "desc",
  minScore: null,
  maxScore: null,
  confidence: null,
  imageSource: null,
  q: null,
  sfr: "all",
});
for (const row of top.rows) {
  const dto = toRowDto(row, config.publicBaseUrl);
  console.log(
    `${dto.score == null ? "  -" : dto.score.toFixed(1)}  ${dto.confidence ?? "-"}  ${dto.imageSource ?? "-"}  ${dto.displayAddress}`,
  );
}
console.log(`status ${finished.status} · spent ${formatUsd(finished.spend_micro / 1_000_000)} · wrote ${outPath}`);
db.close();

if (finished.status === "failed") process.exit(1);
if (finished.status === "paused") process.exit(2);
process.exit(0);
