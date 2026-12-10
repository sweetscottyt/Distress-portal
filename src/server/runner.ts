import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { MAX_ROW_ATTEMPTS, backoffMs } from "../shared/backoff.js";
import { imageryCacheKey, parseLatLng } from "../shared/coords.js";
import { GEOCODE_MICRO } from "../shared/cost.js";
import type { LatLng } from "../shared/heading.js";
import { GEOCODE_NOTICE } from "../shared/propertyType.js";
import { VisionValidationError } from "../shared/vision.js";
import type { AppConfig } from "./config.js";
import {
  addRowCost,
  addSpend,
  claimRow,
  countPending,
  delayRow,
  failJob,
  getCache,
  getGeocodeCache,
  getImage,
  getJob,
  imagesDir,
  insertImage,
  listRunningJobIds,
  markRowDone,
  markRowError,
  markRowRetry,
  maybeFinish,
  nowIso,
  putGeocodeCache,
  refreshCounts,
  releaseRow,
  reserveSpend,
  resetProcessing,
  saveRowTarget,
  setGeocodeNotice,
  tryLockAddress,
  unlockAddress,
  updateRowProgress,
  upsertCache,
  type JobRecord,
  type JobRow,
  type PortalDb,
} from "./db.js";
import { FatalApiError, RetryableError } from "./errors.js";
import { createGoogleImagery } from "./google.js";
import { createVisionClient } from "./openai.js";
import { redactSecrets } from "./redact.js";
import { scoreAddress, StopError, type ImageryClient, type VisionClient } from "./scoring.js";
import { sleep } from "./sleep.js";

export class JobRunner {
  private active = new Set<string>();
  private stopped = false;
  private imagery: ImageryClient | null = null;
  private vision: VisionClient | null = null;

  constructor(
    private db: PortalDb,
    private config: AppConfig,
    deps?: { imagery?: ImageryClient; vision?: VisionClient },
  ) {
    this.imagery = deps?.imagery ?? null;
    this.vision = deps?.vision ?? null;
  }

  recover(): void {
    resetProcessing(this.db);
    if (this.stopped) return;
    for (const id of listRunningJobIds(this.db)) this.start(id);
  }

  shutdown(): void {
    this.stopped = true;
    resetProcessing(this.db);
  }

  start(jobId: string): void {
    if (this.stopped || this.active.has(jobId)) return;
    const job = getJob(this.db, jobId);
    if (!job || job.status !== "running") return;
    this.active.add(jobId);
    void this.loop(jobId).finally(() => this.active.delete(jobId));
  }

  async wait(jobId: string): Promise<JobRecord> {
    for (;;) {
      const job = getJob(this.db, jobId);
      if (!job) throw new Error("Job not found.");
      if (job.status !== "running") return job;
      await sleep(400);
    }
  }

  private clients(): { imagery: ImageryClient; vision: VisionClient } {
    const imagery = this.imagery ?? createGoogleImagery(this.config.googleKey);
    const vision = this.vision ?? createVisionClient(this.config.openaiKey);
    return { imagery, vision };
  }

  private async loop(jobId: string): Promise<void> {
    const job = getJob(this.db, jobId);
    if (!job) return;
    if (!this.config.googleKey || !this.config.openaiKey) {
      const missing = !this.config.googleKey ? "GOOGLE_MAPS_API_KEY" : "OPENAI_API_KEY";
      failJob(this.db, jobId, `${missing} is not set.`);
      return;
    }
    const workers = Array.from({ length: job.concurrency }, () => this.worker(jobId));
    await Promise.all(workers);
    maybeFinish(this.db, jobId);
  }

  private async worker(jobId: string): Promise<void> {
    const { imagery, vision } = this.clients();
    while (!this.stopped) {
      const job = getJob(this.db, jobId);
      if (!job || job.status !== "running") return;
      const row = claimRow(this.db, jobId);
      if (!row) {
        if (countPending(this.db, jobId) > 0) {
          await sleep(400);
          continue;
        }
        return;
      }
      try {
        await this.process(job, row, imagery, vision);
      } catch (err) {
        const message = this.safe(err);
        console.error(`row ${row.row_index} failed`, message);
        markRowError(this.db, row.id, row.attempts + 1, message);
        refreshCounts(this.db, jobId);
      }
    }
  }

  private safe(err: unknown): string {
    const message = err instanceof Error ? err.message : "Unexpected scoring error";
    return redactSecrets(message, [this.config.googleKey, this.config.openaiKey, this.config.password, this.config.sessionSecret]);
  }

  private async process(job: JobRecord, row: JobRow, imagery: ImageryClient, vision: VisionClient): Promise<void> {
    if (!row.normalized_address) {
      markRowDone(this.db, row.id, {
        score: null,
        confidence: null,
        reasonsJson: null,
        roof: null,
        yard: null,
        exterior: null,
        vacantSigns: null,
        imageSource: "none",
        fromCache: 0,
        error: "Missing address",
      });
      refreshCounts(this.db, job.id);
      maybeFinish(this.db, job.id);
      return;
    }

    let locked = false;
    try {
      if (!tryLockAddress(this.db, row.normalized_address, row.id)) {
        delayRow(this.db, row.id, 1500);
        return;
      }
      locked = true;

      const budget = {
        reserve: (micro: number) => {
          const ok = reserveSpend(this.db, job.id, micro);
          if (ok) addRowCost(this.db, row.id, micro);
          return ok;
        },
        adjust: (delta: number) => {
          if (delta !== 0) {
            addSpend(this.db, job.id, delta);
            addRowCost(this.db, row.id, delta);
          }
        },
        refund: (micro: number) => {
          addSpend(this.db, job.id, -micro);
          addRowCost(this.db, row.id, -micro);
        },
      };

      let house = this.rowHouse(row);
      if (!row.imagery_checked && !house) {
        house = await this.resolveHouse(job.id, row, imagery, budget);
      }
      const cacheKey = imageryCacheKey(row.normalized_address, house);
      saveRowTarget(this.db, row.id, house, cacheKey);

      if (!row.imagery_checked) {
        const cached = getCache(this.db, cacheKey);
        if (cached) {
          this.applyCache(job.id, row.id, cached);
          return;
        }
      }

      const outcome = await scoreAddress({
        target: { address: row.display_address, house },
        imagery,
        vision,
        budget,
        existing: {
          checked: row.imagery_checked === 1,
          hasStreetView: row.has_street_view === 1,
          streetviewId: row.streetview_image_id,
          satelliteId: row.satellite_image_id,
        },
        onProgress: (progress) => updateRowProgress(this.db, row.id, progress),
        saveImage: (bytes, contentType) => this.saveImage(bytes, contentType),
        readImage: (id) => this.readImage(id),
      });

      if (outcome.type === "stopped") {
        releaseRow(this.db, row.id);
        return;
      }

      if (outcome.type === "none") {
        markRowDone(this.db, row.id, {
          score: null,
          confidence: null,
          reasonsJson: null,
          roof: null,
          yard: null,
          exterior: null,
          vacantSigns: null,
          imageSource: "none",
          fromCache: 0,
          error: "No imagery available",
          streetviewId: outcome.progress.streetviewId,
          satelliteId: outcome.progress.satelliteId,
          latitude: house?.lat ?? null,
          longitude: house?.lng ?? null,
          cacheKey,
        });
        refreshCounts(this.db, job.id);
        maybeFinish(this.db, job.id);
        return;
      }

      const visionResult = outcome.vision;
      markRowDone(this.db, row.id, {
        score: visionResult.score,
        confidence: visionResult.confidence,
        reasonsJson: JSON.stringify(visionResult.reasons),
        roof: visionResult.roof,
        yard: visionResult.yard,
        exterior: visionResult.exterior,
        vacantSigns: visionResult.vacant_signs ? 1 : 0,
        imageSource: outcome.imageSource,
        fromCache: 0,
        error: null,
        streetviewId: outcome.progress.streetviewId,
        satelliteId: outcome.progress.satelliteId,
        propertyType: visionResult.property_type,
        isSingleFamily: visionResult.is_single_family ? 1 : 0,
        sfrFlag: visionResult.sfr_flag,
        latitude: house?.lat ?? null,
        longitude: house?.lng ?? null,
        cacheKey,
      });
      const paid = this.db.prepare(`SELECT cost_micro FROM job_rows WHERE id = ?`).get(row.id) as
        | { cost_micro: number }
        | undefined;
      upsertCache(this.db, {
        cache_key: cacheKey,
        normalized_address: row.normalized_address,
        latitude: house?.lat ?? null,
        longitude: house?.lng ?? null,
        property_type: visionResult.property_type,
        is_single_family: visionResult.is_single_family ? 1 : 0,
        sfr_flag: visionResult.sfr_flag,
        score: visionResult.score,
        confidence: visionResult.confidence,
        reasons_json: JSON.stringify(visionResult.reasons),
        roof: visionResult.roof,
        yard: visionResult.yard,
        exterior: visionResult.exterior,
        vacant_signs: visionResult.vacant_signs ? 1 : 0,
        image_source: outcome.imageSource,
        streetview_image_id: outcome.progress.streetviewId,
        satellite_image_id: outcome.progress.satelliteId,
        cost_micro: paid?.cost_micro ?? 0,
        created_at: nowIso(),
      });
      refreshCounts(this.db, job.id);
      maybeFinish(this.db, job.id);
    } catch (err) {
      if (err instanceof StopError) {
        releaseRow(this.db, row.id);
        return;
      }
      if (err instanceof FatalApiError) {
        failJob(this.db, job.id, this.safe(err));
        releaseRow(this.db, row.id);
        return;
      }
      if (err instanceof VisionValidationError) {
        markRowError(this.db, row.id, row.attempts + 1, this.safe(err));
        refreshCounts(this.db, job.id);
        maybeFinish(this.db, job.id);
        return;
      }
      const attempts = row.attempts + 1;
      const message = this.safe(err);
      if (err instanceof RetryableError && attempts < MAX_ROW_ATTEMPTS) {
        markRowRetry(this.db, row.id, attempts, backoffMs(attempts), message);
        return;
      }
      if (!(err instanceof RetryableError) && attempts < MAX_ROW_ATTEMPTS) {
        markRowRetry(this.db, row.id, attempts, backoffMs(attempts), message);
        return;
      }
      markRowError(this.db, row.id, attempts, message);
      refreshCounts(this.db, job.id);
      maybeFinish(this.db, job.id);
    } finally {
      if (locked) unlockAddress(this.db, row.normalized_address, row.id);
    }
  }

  private rowHouse(row: JobRow): LatLng | null {
  return parseLatLng(row.latitude, row.longitude);
}

private async resolveHouse(
  jobId: string,
  row: JobRow,
  imagery: ImageryClient,
  budget: { reserve: (micro: number) => boolean; refund: (micro: number) => void },
): Promise<LatLng | null> {
  const remembered = getGeocodeCache(this.db, row.normalized_address);
  if (remembered) {
    return parseLatLng(remembered.latitude, remembered.longitude);
  }
  if (getJob(this.db, jobId)?.geocode_notice) return null;
  if (!budget.reserve(GEOCODE_MICRO)) throw new StopError();
  try {
    const geo = await imagery.geocode(row.display_address);
    if (geo && "denied" in geo) {
      budget.refund(GEOCODE_MICRO);
      setGeocodeNotice(this.db, jobId, GEOCODE_NOTICE);
      return null;
    }
    putGeocodeCache(this.db, row.normalized_address, geo);
    return geo;
  } catch (err) {
    budget.refund(GEOCODE_MICRO);
    throw err;
  }
}

private applyCache(jobId: string, rowId: number, cache: ReturnType<typeof getCache> & object): void {
    if (!cache) return;
    markRowDone(this.db, rowId, {
      score: cache.score,
      confidence: cache.confidence,
      reasonsJson: cache.reasons_json,
      roof: cache.roof,
      yard: cache.yard,
      exterior: cache.exterior,
      vacantSigns: cache.vacant_signs,
      imageSource: cache.image_source,
      fromCache: 1,
      error: null,
      streetviewId: cache.streetview_image_id,
      satelliteId: cache.satellite_image_id,
      propertyType: cache.property_type,
      isSingleFamily: cache.is_single_family,
      sfrFlag: cache.sfr_flag,
      latitude: cache.latitude,
      longitude: cache.longitude,
      cacheKey: cache.cache_key,
    });
    refreshCounts(this.db, jobId);
    maybeFinish(this.db, jobId);
  }

  private saveImage(bytes: Buffer, contentType: string): string {
    const id = randomUUID();
    const type = contentType.startsWith("image/") ? contentType : "image/jpeg";
    const ext = type.includes("png") ? "png" : "jpg";
    const relpath = `${id}.${ext}`;
    fs.writeFileSync(path.join(imagesDir(this.config.dataDir), relpath), bytes);
    insertImage(this.db, { id, relpath, content_type: type, created_at: nowIso() });
    return id;
  }

  private readImage(id: string): { bytes: Buffer; contentType: string } {
    const image = getImage(this.db, id);
    if (!image) throw new RetryableError("Saved image is missing.");
    const root = path.resolve(imagesDir(this.config.dataDir));
    const full = path.resolve(root, image.relpath);
    if (!full.startsWith(root + path.sep)) throw new RetryableError("Saved image path was rejected.");
    return { bytes: fs.readFileSync(full), contentType: image.content_type };
  }
}
