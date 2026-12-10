import { safeError } from "../shared/httpUrl.js";
import type { RunStatus } from "../shared/types.js";
import type { Database } from "./db.js";
import type { PoliteHttp } from "./http.js";
import { SOURCES, sourceById } from "./sources/registry.js";
import type { SourceModule, SourceOutput } from "./sources/types.js";

export interface SourceRunSummary {
  source: string;
  label: string;
  status: RunStatus;
  rows_found: number;
  rows_new: number;
  error: string | null;
  detail: string | null;
}

export interface RunState {
  running: boolean;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  results: SourceRunSummary[] | null;
}

const WEEK_MS = 6 * 24 * 60 * 60 * 1000;
const MONTH_MS = 27 * 24 * 60 * 60 * 1000;

export class LeadRunner {
  private running = false;
  private state: RunState = { running: false, started_at: null, finished_at: null, error: null, results: null };

  constructor(
    private readonly db: Database,
    private readonly http: PoliteHttp,
  ) {}

  getState(): RunState {
    return this.state;
  }

  async run(which: "all" | "due" | string): Promise<RunState> {
    if (this.running) return this.state;
    this.running = true;
    const startedAt = new Date().toISOString();
    this.state = { running: true, started_at: startedAt, finished_at: null, error: null, results: null };
    try {
      const selected = await this.select(which);
      const results: SourceRunSummary[] = [];
      for (const source of selected) {
        results.push(await this.runOne(source));
      }
      this.state = { running: false, started_at: startedAt, finished_at: new Date().toISOString(), error: null, results };
    } catch (err) {
      this.state = {
        running: false,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        error: safeError(err),
        results: this.state.results,
      };
    } finally {
      this.running = false;
    }
    return this.state;
  }

  private async select(which: "all" | "due" | string): Promise<SourceModule[]> {
    if (which === "all") return SOURCES;
    if (which !== "due") {
      const source = sourceById(which);
      if (!source) throw new Error("Unknown source");
      return [source];
    }
    const due: SourceModule[] = [];
    for (const source of SOURCES) {
      if (source.cadence === "daily") {
        due.push(source);
        continue;
      }
      const last = await this.db.lastSuccessAt(source.id);
      const maxAge = source.cadence === "weekly" ? WEEK_MS : MONTH_MS;
      if (!last || Date.now() - last.getTime() >= maxAge) due.push(source);
    }
    return due;
  }

  private async runOne(source: SourceModule): Promise<SourceRunSummary> {
    const started = new Date();
    const runId = await this.db.startRun(source.id, started);
    console.error(`[run] ${source.id} started`);
    try {
      const output = await source.run({ http: this.http, db: this.db, now: started });
      await this.db.insertFailures(source.id, output.failures);
      let rowsFound: number;
      let rowsNew: number;
      if (output.kind === "leads") {
        const saved = await this.db.upsertLeads(output.leads, { origin: source.id, snapshot: output.snapshot });
        rowsFound = output.rowsFound;
        rowsNew = saved.inserted;
      } else {
        rowsFound = output.rowsFound;
        rowsNew = output.rowsNew;
      }
      const status = statusFor(output, rowsFound);
      const error = status === "failed" ? `${output.failures.length} record(s) could not be parsed` : null;
      if (status !== "failed" && output.watermark) await this.db.setWatermark(source.id, output.watermark);
      await this.db.finishRun(runId, { status, rowsFound, rowsNew, error, detail: output.detail ?? null });
      console.error(`[run] ${source.id} ${status} found=${rowsFound} new=${rowsNew}`);
      return { source: source.id, label: source.label, status, rows_found: rowsFound, rows_new: rowsNew, error, detail: output.detail ?? null };
    } catch (err) {
      const error = safeError(err);
      await this.db.finishRun(runId, { status: "failed", rowsFound: 0, rowsNew: 0, error, detail: null });
      console.error(`[run] ${source.id} failed: ${error}`);
      return { source: source.id, label: source.label, status: "failed", rows_found: 0, rows_new: 0, error, detail: null };
    }
  }
}

function statusFor(output: SourceOutput, rowsFound: number): RunStatus {
  if (rowsFound === 0 && output.failures.length > 0) return "failed";
  if (rowsFound === 0) return "success_zero";
  return "success";
}
