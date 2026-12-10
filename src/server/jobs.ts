import { randomUUID } from "node:crypto";
import { composeAddress } from "../shared/address.js";
import { mappingError, sanitizeMapping } from "../shared/columns.js";
import { imageryCacheKey, parseLatLng } from "../shared/coords.js";
import { estimateUncached, GEOCODE_MICRO, MICRO, REFERENCE_PER_10K_USD } from "../shared/cost.js";
import { resolveRowId } from "../shared/rowId.js";
import type { ColumnMapping, ImageSource, SfrFlag } from "../shared/types.js";
import { imageUrl } from "../shared/output.js";
import {
  getCache,
  getGeocodeCache,
  getJob,
  getUpload,
  insertJob,
  insertJobRows,
  listJobs,
  listUploadRows,
  nowIso,
  type CacheRecord,
  type JobRecord,
  type JobRow,
  type NewJobRow,
  type PortalDb,
} from "./db.js";

export class JobInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobInputError";
  }
}

export type JobDto = {
  id: string;
  uploadId: string;
  filename: string;
  status: string;
  pauseReason: string | null;
  total: number;
  doneCount: number;
  errorCount: number;
  cacheCount: number;
  spendUsd: number;
  maxSpendUsd: number;
  concurrency: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  geocodeNotice: string | null;
};

export function toJobDto(job: JobRecord): JobDto {
  return {
    id: job.id,
    uploadId: job.upload_id,
    filename: job.filename,
    status: job.status,
    pauseReason: job.pause_reason,
    total: job.total,
    doneCount: job.done_count,
    errorCount: job.error_count,
    cacheCount: job.cache_count,
    spendUsd: job.spend_micro / MICRO,
    maxSpendUsd: job.max_spend_micro / MICRO,
    concurrency: job.concurrency,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
    startedAt: job.started_at,
    finishedAt: job.finished_at,
    error: job.error,
    geocodeNotice: job.geocode_notice,
  };
}

export function listJobDtos(db: PortalDb): JobDto[] {
  return listJobs(db).map(toJobDto);
}

function cacheFields(cache: CacheRecord): Pick<
  NewJobRow,
  | "status"
  | "score"
  | "confidence"
  | "reasons_json"
  | "roof"
  | "yard"
  | "exterior"
  | "vacant_signs"
  | "image_source"
  | "streetview_image_id"
  | "satellite_image_id"
  | "imagery_checked"
  | "has_street_view"
  | "from_cache"
  | "error"
  | "latitude"
  | "longitude"
  | "cache_key"
  | "property_type"
  | "is_single_family"
  | "sfr_flag"
> {
  const source = cache.image_source;
  return {
    status: "done",
    score: cache.score,
    confidence: cache.confidence,
    reasons_json: cache.reasons_json,
    roof: cache.roof,
    yard: cache.yard,
    exterior: cache.exterior,
    vacant_signs: cache.vacant_signs,
    image_source: source,
    streetview_image_id: cache.streetview_image_id,
    satellite_image_id: cache.satellite_image_id,
    imagery_checked: 1,
    has_street_view: source === "streetview+satellite" || source === "streetview-only" ? 1 : 0,
    from_cache: 1,
    error: null,
    latitude: cache.latitude,
    longitude: cache.longitude,
    cache_key: cache.cache_key,
    property_type: cache.property_type,
    is_single_family: cache.is_single_family,
    sfr_flag: cache.sfr_flag,
  };
}

function knownHouse(
  db: PortalDb,
  normalized: string,
  original: Record<string, string>,
  mapping: ColumnMapping,
) {
  const fromFile = parseLatLng(
    mapping.latitude ? original[mapping.latitude] : null,
    mapping.longitude ? original[mapping.longitude] : null,
  );
  if (fromFile) return { house: fromFile, geocodeKnown: true };
  const remembered = getGeocodeCache(db, normalized);
  if (!remembered) return { house: null, geocodeKnown: false };
  if (remembered.latitude == null || remembered.longitude == null) return { house: null, geocodeKnown: true };
  return { house: { lat: remembered.latitude, lng: remembered.longitude }, geocodeKnown: true };
}

export function estimateUpload(db: PortalDb, uploadId: string, rawMapping: Partial<ColumnMapping>) {
  const upload = getUpload(db, uploadId);
  if (!upload) throw new JobInputError("Upload not found.");
  const headers = JSON.parse(upload.headers_json) as string[];
  const mapping = sanitizeMapping(headers, rawMapping);
  const problem = mappingError(mapping);
  if (problem) throw new JobInputError(problem);

  let total = 0;
  let cached = 0;
  let missingAddress = 0;
  let needsGeocode = 0;
  let afterId = 0;
  for (;;) {
    const batch = listUploadRows(db, uploadId, afterId, 500);
    if (batch.length === 0) break;
    for (const row of batch) {
      total += 1;
      const original = JSON.parse(row.original_json) as Record<string, string>;
      const { normalized } = composeAddress(original, mapping);
      if (!normalized) {
        missingAddress += 1;
        continue;
      }
      const located = knownHouse(db, normalized, original, mapping);
      const hit = located.geocodeKnown ? getCache(db, imageryCacheKey(normalized, located.house)) : undefined;
      if (hit) cached += 1;
      else if (!located.geocodeKnown) needsGeocode += 1;
    }
    afterId = batch[batch.length - 1]?.id ?? afterId;
  }
  const billable = total - cached - missingAddress;
  const estimate = estimateUncached(billable);
  const geocodeUsd = (needsGeocode * GEOCODE_MICRO) / MICRO;
  return {
    total,
    cached,
    missingAddress,
    billable,
    needsGeocode,
    estimatedUsd: estimate.usd + geocodeUsd,
    breakdown: {
      metadataUsd: estimate.metadataUsd,
      streetViewUsd: estimate.streetViewUsd,
      satelliteUsd: estimate.satelliteUsd,
      gptUsd: estimate.gptUsd,
      geocodeUsd,
      perPropertyUsd: estimate.perPropertyUsd,
    },
    reference: `About $${REFERENCE_PER_10K_USD} per 10,000 properties with street-level coverage. This estimate assumes every unscored property has street view; satellite-only rows cost less. Coverage checks are free, and cached addresses are not charged again.${
      needsGeocode
        ? " Geocoding is included only for rows without coordinates, and only if that API is enabled."
        : ""
    }`,
    mapping,
  };
}

export function createJob(
  db: PortalDb,
  input: {
    uploadId: string;
    mapping: Partial<ColumnMapping>;
    maxSpendMicro: number;
    concurrency: number;
  },
): JobRecord {
  const upload = getUpload(db, input.uploadId);
  if (!upload) throw new JobInputError("Upload not found.");
  const headers = JSON.parse(upload.headers_json) as string[];
  const mapping = sanitizeMapping(headers, input.mapping);
  const problem = mappingError(mapping);
  if (problem) throw new JobInputError(problem);
  if (!Number.isFinite(input.maxSpendMicro) || input.maxSpendMicro < 0) {
    throw new JobInputError("Max spend must be zero or more.");
  }

  const now = nowIso();
  const jobId = randomUUID();
  let total = 0;
  let done = 0;
  let cached = 0;
  let pending = 0;
  let afterId = 0;
  const batch: NewJobRow[] = [];

  const flush = () => {
    if (batch.length === 0) return;
    insertJobRows(db, batch.splice(0, batch.length));
  };

  const tx = db.transaction(() => {
    while (true) {
      const rows = listUploadRows(db, input.uploadId, afterId, 400);
      if (rows.length === 0) break;
      for (const row of rows) {
        const original = JSON.parse(row.original_json) as Record<string, string>;
        const { display, normalized } = composeAddress(original, mapping);
        const existing = mapping.rowId ? original[mapping.rowId] : "";
        const { id: distressRowId } = resolveRowId(existing);
        const apn = mapping.apn ? String(original[mapping.apn] ?? "").trim() : "";
        const located = normalized ? knownHouse(db, normalized, original, mapping) : { house: null, geocodeKnown: true };
        const cacheKey = normalized ? imageryCacheKey(normalized, located.house) : "";
        let fields: Omit<NewJobRow, "job_id" | "upload_row_id" | "row_index" | "distress_row_id" | "normalized_address" | "display_address" | "apn" | "updated_at" | "latitude" | "longitude" | "cache_key">;
        if (!normalized) {
          fields = {
            status: "done",
            score: null,
            confidence: null,
            reasons_json: null,
            roof: null,
            yard: null,
            exterior: null,
            vacant_signs: null,
            image_source: "none",
            streetview_image_id: null,
            satellite_image_id: null,
            imagery_checked: 1,
            has_street_view: 0,
            from_cache: 0,
            error: "Missing address",
            property_type: null,
            is_single_family: null,
            sfr_flag: null,
          };
          done += 1;
        } else {
          const hit = located.geocodeKnown ? getCache(db, cacheKey) : undefined;
          if (hit) {
            fields = cacheFields(hit);
            done += 1;
            cached += 1;
          } else {
            fields = {
              status: "pending",
              score: null,
              confidence: null,
              reasons_json: null,
              roof: null,
              yard: null,
              exterior: null,
              vacant_signs: null,
              image_source: null,
              streetview_image_id: null,
              satellite_image_id: null,
              imagery_checked: 0,
              has_street_view: 0,
              from_cache: 0,
              error: null,
              property_type: null,
              is_single_family: null,
              sfr_flag: null,
            };
            pending += 1;
          }
        }
        batch.push({
          job_id: jobId,
          upload_row_id: row.id,
          row_index: row.row_index,
          distress_row_id: distressRowId,
          normalized_address: normalized,
          display_address: display,
          apn,
          updated_at: now,
          latitude: located.house?.lat ?? null,
          longitude: located.house?.lng ?? null,
          cache_key: cacheKey,
          ...fields,
        });
        total += 1;
        if (batch.length >= 400) flush();
      }
      afterId = rows[rows.length - 1]?.id ?? afterId;
    }
    flush();
    if (total === 0) throw new JobInputError("The file has no data rows.");
    const status = pending === 0 ? "completed" : "running";
    insertJob(db, {
      id: jobId,
      upload_id: upload.id,
      filename: upload.filename,
      mapping_json: JSON.stringify(mapping),
      status,
      pause_reason: null,
      total,
      done_count: done,
      error_count: 0,
      cache_count: cached,
      spend_micro: 0,
      max_spend_micro: input.maxSpendMicro,
      concurrency: input.concurrency,
      created_at: now,
      updated_at: now,
      started_at: now,
      finished_at: status === "completed" ? now : null,
      error: null,
      geocode_notice: null,
    });
  });
  tx();
  const job = getJob(db, jobId);
  if (!job) throw new Error("Job was not saved.");
  return job;
}

export function parseReasons(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

export function toRowDto(row: JobRow, publicBaseUrl: string) {
  return {
    id: row.id,
    rowIndex: row.row_index,
    distressRowId: row.distress_row_id,
    displayAddress: row.display_address,
    apn: row.apn,
    status: row.status,
    score: row.score,
    confidence: row.confidence,
    reasons: parseReasons(row.reasons_json),
    roof: row.roof,
    yard: row.yard,
    exterior: row.exterior,
    vacantSigns: row.vacant_signs == null ? null : row.vacant_signs === 1,
    imageSource: (row.image_source as ImageSource | null) ?? null,
    propertyType: row.property_type,
    isSingleFamily: row.is_single_family == null ? null : row.is_single_family === 1,
    sfrFlag: (row.sfr_flag as SfrFlag | null) ?? null,
    fromCache: row.from_cache === 1,
    error: row.error,
    attempts: row.attempts,
    streetviewUrl: imageUrl(publicBaseUrl, row.streetview_image_id),
    satelliteUrl: imageUrl(publicBaseUrl, row.satellite_image_id),
  };
}
