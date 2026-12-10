import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type PortalDb = Database.Database;

export type UploadRecord = {
  id: string;
  filename: string;
  stored_path: string;
  headers_json: string;
  row_count: number;
  row_id_warning: string | null;
  created_at: string;
};

export type UploadRow = {
  id: number;
  upload_id: string;
  row_index: number;
  original_json: string;
};

export type JobRecord = {
  id: string;
  upload_id: string;
  filename: string;
  mapping_json: string;
  status: string;
  pause_reason: string | null;
  total: number;
  done_count: number;
  error_count: number;
  cache_count: number;
  spend_micro: number;
  max_spend_micro: number;
  concurrency: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  geocode_notice: string | null;
};

export type JobRow = {
  id: number;
  job_id: string;
  upload_row_id: number;
  row_index: number;
  distress_row_id: string;
  normalized_address: string;
  display_address: string;
  apn: string;
  status: string;
  attempts: number;
  available_at: string | null;
  score: number | null;
  confidence: string | null;
  reasons_json: string | null;
  roof: string | null;
  yard: string | null;
  exterior: string | null;
  vacant_signs: number | null;
  image_source: string | null;
  streetview_image_id: string | null;
  satellite_image_id: string | null;
  imagery_checked: number;
  has_street_view: number;
  cost_micro: number;
  from_cache: number;
  error: string | null;
  updated_at: string;
  latitude: number | null;
  longitude: number | null;
  cache_key: string;
  property_type: string | null;
  is_single_family: number | null;
  sfr_flag: string | null;
};

export type CacheRecord = {
  cache_key: string;
  normalized_address: string;
  latitude: number | null;
  longitude: number | null;
  property_type: string | null;
  is_single_family: number | null;
  sfr_flag: string | null;
  score: number;
  confidence: string;
  reasons_json: string;
  roof: string;
  yard: string;
  exterior: string;
  vacant_signs: number;
  image_source: string;
  streetview_image_id: string | null;
  satellite_image_id: string | null;
  cost_micro: number;
  created_at: string;
};

export type GeocodeCacheRecord = {
  normalized_address: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
};

export type ImageRecord = {
  id: string;
  relpath: string;
  content_type: string;
  created_at: string;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  stored_path TEXT NOT NULL,
  headers_json TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  row_id_warning TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS upload_rows (
  id INTEGER PRIMARY KEY,
  upload_id TEXT NOT NULL,
  row_index INTEGER NOT NULL,
  original_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_upload_rows_upload ON upload_rows(upload_id, row_index);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  upload_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mapping_json TEXT NOT NULL,
  status TEXT NOT NULL,
  pause_reason TEXT,
  total INTEGER NOT NULL,
  done_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  cache_count INTEGER NOT NULL DEFAULT 0,
  spend_micro INTEGER NOT NULL DEFAULT 0,
  max_spend_micro INTEGER NOT NULL,
  concurrency INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  error TEXT,
  geocode_notice TEXT
);

CREATE TABLE IF NOT EXISTS job_rows (
  id INTEGER PRIMARY KEY,
  job_id TEXT NOT NULL,
  upload_row_id INTEGER NOT NULL,
  row_index INTEGER NOT NULL,
  distress_row_id TEXT NOT NULL,
  normalized_address TEXT NOT NULL DEFAULT '',
  display_address TEXT NOT NULL DEFAULT '',
  apn TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TEXT,
  score REAL,
  confidence TEXT,
  reasons_json TEXT,
  roof TEXT,
  yard TEXT,
  exterior TEXT,
  vacant_signs INTEGER,
  image_source TEXT,
  streetview_image_id TEXT,
  satellite_image_id TEXT,
  imagery_checked INTEGER NOT NULL DEFAULT 0,
  has_street_view INTEGER NOT NULL DEFAULT 0,
  cost_micro INTEGER NOT NULL DEFAULT 0,
  from_cache INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  cache_key TEXT NOT NULL DEFAULT '',
  property_type TEXT,
  is_single_family INTEGER,
  sfr_flag TEXT
);
CREATE INDEX IF NOT EXISTS idx_job_rows_status ON job_rows(job_id, status, row_index);
CREATE INDEX IF NOT EXISTS idx_job_rows_score ON job_rows(job_id, score);

CREATE TABLE IF NOT EXISTS address_cache (
  cache_key TEXT PRIMARY KEY,
  normalized_address TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  property_type TEXT,
  is_single_family INTEGER,
  sfr_flag TEXT,
  score REAL NOT NULL,
  confidence TEXT NOT NULL,
  reasons_json TEXT NOT NULL,
  roof TEXT NOT NULL,
  yard TEXT NOT NULL,
  exterior TEXT NOT NULL,
  vacant_signs INTEGER NOT NULL,
  image_source TEXT NOT NULL,
  streetview_image_id TEXT,
  satellite_image_id TEXT,
  cost_micro INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_address_cache_norm ON address_cache(normalized_address);

CREATE TABLE IF NOT EXISTS geocode_cache (
  normalized_address TEXT PRIMARY KEY,
  latitude REAL,
  longitude REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY,
  relpath TEXT NOT NULL,
  content_type TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS address_locks (
  normalized_address TEXT PRIMARY KEY,
  job_row_id INTEGER NOT NULL,
  locked_at TEXT NOT NULL
);
`;

export function nowIso(): string {
  return new Date().toISOString();
}

export function imagesDir(dataDir: string): string {
  return path.join(dataDir, "images");
}

export function uploadsDir(dataDir: string): string {
  return path.join(dataDir, "uploads");
}

export function openDatabase(dataDir: string): PortalDb {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir(dataDir), { recursive: true });
  fs.mkdirSync(imagesDir(dataDir), { recursive: true });
  const db = new Database(path.join(dataDir, "portal.sqlite"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

function tableColumns(db: PortalDb, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((row) => row.name));
}

function ensureColumn(db: PortalDb, table: string, name: string, definition: string): void {
  if (tableColumns(db, table).has(name)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
}

function migrate(db: PortalDb): void {
  const cacheCols = tableColumns(db, "address_cache");
  if (!cacheCols.has("cache_key")) {
    db.exec("ALTER TABLE address_cache RENAME TO address_cache_legacy");
    db.exec(`
      CREATE TABLE address_cache (
        cache_key TEXT PRIMARY KEY,
        normalized_address TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        property_type TEXT,
        is_single_family INTEGER,
        sfr_flag TEXT,
        score REAL NOT NULL,
        confidence TEXT NOT NULL,
        reasons_json TEXT NOT NULL,
        roof TEXT NOT NULL,
        yard TEXT NOT NULL,
        exterior TEXT NOT NULL,
        vacant_signs INTEGER NOT NULL,
        image_source TEXT NOT NULL,
        streetview_image_id TEXT,
        satellite_image_id TEXT,
        cost_micro INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `);
    db.exec(`
      INSERT INTO address_cache (
        cache_key, normalized_address, score, confidence, reasons_json, roof, yard, exterior,
        vacant_signs, image_source, streetview_image_id, satellite_image_id, cost_micro, created_at
      )
      SELECT normalized_address || '|addr', normalized_address, score, confidence, reasons_json, roof, yard, exterior,
        vacant_signs, image_source, streetview_image_id, satellite_image_id, cost_micro, created_at
      FROM address_cache_legacy
    `);
    db.exec("DROP TABLE address_cache_legacy");
    db.exec("CREATE INDEX IF NOT EXISTS idx_address_cache_norm ON address_cache(normalized_address)");
  }
  ensureColumn(db, "job_rows", "latitude", "REAL");
  ensureColumn(db, "job_rows", "longitude", "REAL");
  ensureColumn(db, "job_rows", "cache_key", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "job_rows", "property_type", "TEXT");
  ensureColumn(db, "job_rows", "is_single_family", "INTEGER");
  ensureColumn(db, "job_rows", "sfr_flag", "TEXT");
  ensureColumn(db, "jobs", "geocode_notice", "TEXT");
}

export function insertUpload(
  db: PortalDb,
  upload: Omit<UploadRecord, "row_id_warning"> & { row_id_warning: string | null },
): void {
  db.prepare(
    `INSERT INTO uploads (id, filename, stored_path, headers_json, row_count, row_id_warning, created_at)
     VALUES (@id, @filename, @stored_path, @headers_json, @row_count, @row_id_warning, @created_at)`,
  ).run(upload);
}

export function getUpload(db: PortalDb, id: string): UploadRecord | undefined {
  return db.prepare(`SELECT * FROM uploads WHERE id = ?`).get(id) as UploadRecord | undefined;
}

export function deleteUpload(db: PortalDb, id: string): void {
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM upload_rows WHERE upload_id = ?`).run(id);
    db.prepare(`DELETE FROM uploads WHERE id = ?`).run(id);
  });
  tx();
}

export function insertUploadRows(
  db: PortalDb,
  uploadId: string,
  rows: { index: number; json: string }[],
): void {
  const insert = db.prepare(
    `INSERT INTO upload_rows (upload_id, row_index, original_json) VALUES (?, ?, ?)`,
  );
  const tx = db.transaction((batch: { index: number; json: string }[]) => {
    for (const row of batch) insert.run(uploadId, row.index, row.json);
  });
  tx(rows);
}

export function listUploadRows(db: PortalDb, uploadId: string, afterId = 0, limit = 500): UploadRow[] {
  return db
    .prepare(
      `SELECT * FROM upload_rows WHERE upload_id = ? AND id > ? ORDER BY id LIMIT ?`,
    )
    .all(uploadId, afterId, limit) as UploadRow[];
}

export function sampleUploadRows(db: PortalDb, uploadId: string, limit = 8): Record<string, string>[] {
  const rows = db
    .prepare(
      `SELECT original_json FROM upload_rows WHERE upload_id = ? ORDER BY row_index LIMIT ?`,
    )
    .all(uploadId, limit) as { original_json: string }[];
  return rows.map((row) => JSON.parse(row.original_json) as Record<string, string>);
}

export function getJob(db: PortalDb, id: string): JobRecord | undefined {
  return db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id) as JobRecord | undefined;
}

export function listJobs(db: PortalDb): JobRecord[] {
  return db.prepare(`SELECT * FROM jobs ORDER BY created_at DESC`).all() as JobRecord[];
}

export function listRunningJobIds(db: PortalDb): string[] {
  const rows = db.prepare(`SELECT id FROM jobs WHERE status = 'running'`).all() as { id: string }[];
  return rows.map((row) => row.id);
}

export function insertJob(db: PortalDb, job: JobRecord): void {
  db.prepare(
    `INSERT INTO jobs (
      id, upload_id, filename, mapping_json, status, pause_reason, total, done_count, error_count,
      cache_count, spend_micro, max_spend_micro, concurrency, created_at, updated_at, started_at, finished_at, error
    ) VALUES (
      @id, @upload_id, @filename, @mapping_json, @status, @pause_reason, @total, @done_count, @error_count,
      @cache_count, @spend_micro, @max_spend_micro, @concurrency, @created_at, @updated_at, @started_at, @finished_at, @error
    )`,
  ).run(job);
}

export type NewJobRow = {
  job_id: string;
  upload_row_id: number;
  row_index: number;
  distress_row_id: string;
  normalized_address: string;
  display_address: string;
  apn: string;
  status: string;
  score: number | null;
  confidence: string | null;
  reasons_json: string | null;
  roof: string | null;
  yard: string | null;
  exterior: string | null;
  vacant_signs: number | null;
  image_source: string | null;
  streetview_image_id: string | null;
  satellite_image_id: string | null;
  imagery_checked: number;
  has_street_view: number;
  from_cache: number;
  error: string | null;
  updated_at: string;
  latitude: number | null;
  longitude: number | null;
  cache_key: string;
  property_type: string | null;
  is_single_family: number | null;
  sfr_flag: string | null;
};

export function insertJobRows(db: PortalDb, rows: NewJobRow[]): void {
  const insert = db.prepare(
    `INSERT INTO job_rows (
      job_id, upload_row_id, row_index, distress_row_id, normalized_address, display_address, apn,
      status, score, confidence, reasons_json, roof, yard, exterior, vacant_signs, image_source,
      streetview_image_id, satellite_image_id, imagery_checked, has_street_view, from_cache, error, updated_at,
      latitude, longitude, cache_key, property_type, is_single_family, sfr_flag
    ) VALUES (
      @job_id, @upload_row_id, @row_index, @distress_row_id, @normalized_address, @display_address, @apn,
      @status, @score, @confidence, @reasons_json, @roof, @yard, @exterior, @vacant_signs, @image_source,
      @streetview_image_id, @satellite_image_id, @imagery_checked, @has_street_view, @from_cache, @error, @updated_at,
      @latitude, @longitude, @cache_key, @property_type, @is_single_family, @sfr_flag
    )`,
  );
  const tx = db.transaction((batch: NewJobRow[]) => {
    for (const row of batch) insert.run(row);
  });
  tx(rows);
}

export function claimRow(db: PortalDb, jobId: string): JobRow | null {
  const now = nowIso();
  const tx = db.transaction((): JobRow | null => {
    const row = db
      .prepare(
        `SELECT * FROM job_rows
         WHERE job_id = ? AND status = 'pending' AND (available_at IS NULL OR available_at <= ?)
         ORDER BY row_index
         LIMIT 1`,
      )
      .get(jobId, now) as JobRow | undefined;
    if (!row) return null;
    db.prepare(`UPDATE job_rows SET status = 'processing', updated_at = ? WHERE id = ?`).run(now, row.id);
    return { ...row, status: "processing", updated_at: now };
  });
  return tx();
}

export function countPending(db: PortalDb, jobId: string): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM job_rows WHERE job_id = ? AND status = 'pending'`)
    .get(jobId) as { n: number };
  return row.n;
}

export function countOpen(db: PortalDb, jobId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM job_rows WHERE job_id = ? AND status IN ('pending', 'processing')`,
    )
    .get(jobId) as { n: number };
  return row.n;
}

export function releaseRow(db: PortalDb, rowId: number): void {
  db.prepare(
    `UPDATE job_rows SET status = 'pending', available_at = NULL, updated_at = ? WHERE id = ? AND status = 'processing'`,
  ).run(nowIso(), rowId);
}

export function delayRow(db: PortalDb, rowId: number, delayMs: number): void {
  const available = new Date(Date.now() + delayMs).toISOString();
  db.prepare(
    `UPDATE job_rows SET status = 'pending', available_at = ?, updated_at = ? WHERE id = ? AND status = 'processing'`,
  ).run(available, nowIso(), rowId);
}

export function resetProcessing(db: PortalDb): void {
  db.prepare(`UPDATE job_rows SET status = 'pending', updated_at = ? WHERE status = 'processing'`).run(nowIso());
  db.prepare(`DELETE FROM address_locks`).run();
}

export function tryLockAddress(db: PortalDb, address: string, rowId: number): boolean {
  try {
    db.prepare(
      `INSERT INTO address_locks (normalized_address, job_row_id, locked_at) VALUES (?, ?, ?)`,
    ).run(address, rowId, nowIso());
    return true;
  } catch {
    return false;
  }
}

export function unlockAddress(db: PortalDb, address: string, rowId: number): void {
  db.prepare(`DELETE FROM address_locks WHERE normalized_address = ? AND job_row_id = ?`).run(address, rowId);
}

export function reserveSpend(db: PortalDb, jobId: string, micro: number): boolean {
  const tx = db.transaction((): boolean => {
    const job = getJob(db, jobId);
    if (!job || job.status !== "running") return false;
    if (job.spend_micro + micro > job.max_spend_micro) {
      db.prepare(
        `UPDATE jobs SET status = 'paused', pause_reason = 'cap', updated_at = ? WHERE id = ? AND status = 'running'`,
      ).run(nowIso(), jobId);
      return false;
    }
    db.prepare(`UPDATE jobs SET spend_micro = spend_micro + ?, updated_at = ? WHERE id = ?`).run(
      micro,
      nowIso(),
      jobId,
    );
    return true;
  });
  return tx();
}

export function addSpend(db: PortalDb, jobId: string, deltaMicro: number): void {
  db.prepare(`UPDATE jobs SET spend_micro = spend_micro + ?, updated_at = ? WHERE id = ?`).run(
    deltaMicro,
    nowIso(),
    jobId,
  );
}

export function addRowCost(db: PortalDb, rowId: number, deltaMicro: number): void {
  db.prepare(`UPDATE job_rows SET cost_micro = cost_micro + ?, updated_at = ? WHERE id = ?`).run(
    deltaMicro,
    nowIso(),
    rowId,
  );
}

export function updateRowProgress(
  db: PortalDb,
  rowId: number,
  progress: {
    checked: boolean;
    hasStreetView: boolean;
    streetviewId: string | null;
    satelliteId: string | null;
  },
): void {
  db.prepare(
    `UPDATE job_rows
     SET imagery_checked = ?, has_street_view = ?, streetview_image_id = ?, satellite_image_id = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    progress.checked ? 1 : 0,
    progress.hasStreetView ? 1 : 0,
    progress.streetviewId,
    progress.satelliteId,
    nowIso(),
    rowId,
  );
}

export function markRowDone(
  db: PortalDb,
  rowId: number,
  fields: {
    score: number | null;
    confidence: string | null;
    reasonsJson: string | null;
    roof: string | null;
    yard: string | null;
    exterior: string | null;
    vacantSigns: number | null;
    imageSource: string | null;
    fromCache: number;
    error: string | null;
    streetviewId?: string | null;
    satelliteId?: string | null;
    propertyType?: string | null;
    isSingleFamily?: number | null;
    sfrFlag?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    cacheKey?: string | null;
  },
): void {
  db.prepare(
    `UPDATE job_rows SET
      status = 'done',
      score = ?,
      confidence = ?,
      reasons_json = ?,
      roof = ?,
      yard = ?,
      exterior = ?,
      vacant_signs = ?,
      image_source = ?,
      from_cache = ?,
      error = ?,
      streetview_image_id = COALESCE(?, streetview_image_id),
      satellite_image_id = COALESCE(?, satellite_image_id),
      property_type = COALESCE(?, property_type),
      is_single_family = COALESCE(?, is_single_family),
      sfr_flag = COALESCE(?, sfr_flag),
      latitude = COALESCE(?, latitude),
      longitude = COALESCE(?, longitude),
      cache_key = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE cache_key END,
      imagery_checked = 1,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    fields.score,
    fields.confidence,
    fields.reasonsJson,
    fields.roof,
    fields.yard,
    fields.exterior,
    fields.vacantSigns,
    fields.imageSource,
    fields.fromCache,
    fields.error,
    fields.streetviewId ?? null,
    fields.satelliteId ?? null,
    fields.propertyType ?? null,
    fields.isSingleFamily ?? null,
    fields.sfrFlag ?? null,
    fields.latitude ?? null,
    fields.longitude ?? null,
    fields.cacheKey ?? null,
    fields.cacheKey ?? null,
    fields.cacheKey ?? null,
    nowIso(),
    rowId,
  );
}

export function markRowRetry(db: PortalDb, rowId: number, attempts: number, delayMs: number, error: string): void {
  const available = new Date(Date.now() + delayMs).toISOString();
  db.prepare(
    `UPDATE job_rows
     SET status = 'pending', attempts = ?, available_at = ?, error = ?, updated_at = ?
     WHERE id = ?`,
  ).run(attempts, available, error, nowIso(), rowId);
}

export function markRowError(db: PortalDb, rowId: number, attempts: number, error: string): void {
  db.prepare(
    `UPDATE job_rows SET status = 'error', attempts = ?, error = ?, updated_at = ? WHERE id = ?`,
  ).run(attempts, error, nowIso(), rowId);
}

export function refreshCounts(db: PortalDb, jobId: string): void {
  const counts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_count,
         SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error_count,
         SUM(CASE WHEN from_cache = 1 THEN 1 ELSE 0 END) AS cache_count
       FROM job_rows WHERE job_id = ?`,
    )
    .get(jobId) as { done_count: number | null; error_count: number | null; cache_count: number | null };
  db.prepare(
    `UPDATE jobs SET done_count = ?, error_count = ?, cache_count = ?, updated_at = ? WHERE id = ?`,
  ).run(counts.done_count ?? 0, counts.error_count ?? 0, counts.cache_count ?? 0, nowIso(), jobId);
}

export function maybeFinish(db: PortalDb, jobId: string): void {
  const job = getJob(db, jobId);
  if (!job || job.status !== "running") return;
  if (countOpen(db, jobId) > 0) return;
  db.prepare(
    `UPDATE jobs SET status = 'completed', finished_at = ?, updated_at = ? WHERE id = ? AND status = 'running'`,
  ).run(nowIso(), nowIso(), jobId);
}

export function pauseJob(db: PortalDb, jobId: string): void {
  db.prepare(
    `UPDATE jobs SET status = 'paused', pause_reason = 'user', updated_at = ? WHERE id = ? AND status = 'running'`,
  ).run(nowIso(), jobId);
}

export function failJob(db: PortalDb, jobId: string, message: string): void {
  const now = nowIso();
  db.prepare(
    `UPDATE jobs SET status = 'failed', pause_reason = 'error', error = ?, finished_at = ?, updated_at = ?
     WHERE id = ? AND status = 'running'`,
  ).run(message, now, now, jobId);
}

export function resumeJob(
  db: PortalDb,
  jobId: string,
  patch: { maxSpendMicro?: number; concurrency?: number },
): JobRecord | undefined {
  const job = getJob(db, jobId);
  if (!job) return undefined;
  if (job.status !== "paused" && job.status !== "failed") return job;
  const now = nowIso();
  db.prepare(
    `UPDATE jobs
     SET status = 'running',
         pause_reason = NULL,
         error = NULL,
         finished_at = NULL,
         max_spend_micro = COALESCE(?, max_spend_micro),
         concurrency = COALESCE(?, concurrency),
         started_at = COALESCE(started_at, ?),
         updated_at = ?
     WHERE id = ?`,
  ).run(patch.maxSpendMicro ?? null, patch.concurrency ?? null, now, now, jobId);
  return getJob(db, jobId);
}

export function cancelJob(db: PortalDb, jobId: string): void {
  const now = nowIso();
  db.prepare(
    `UPDATE jobs SET status = 'cancelled', finished_at = ?, updated_at = ?
     WHERE id = ? AND status IN ('running', 'paused', 'failed')`,
  ).run(now, now, jobId);
}

export function getCache(db: PortalDb, cacheKey: string): CacheRecord | undefined {
  return db.prepare(`SELECT * FROM address_cache WHERE cache_key = ?`).get(cacheKey) as CacheRecord | undefined;
}

export function upsertCache(db: PortalDb, record: CacheRecord): void {
  db.prepare(
    `INSERT INTO address_cache (
      cache_key, normalized_address, latitude, longitude, property_type, is_single_family, sfr_flag,
      score, confidence, reasons_json, roof, yard, exterior, vacant_signs,
      image_source, streetview_image_id, satellite_image_id, cost_micro, created_at
    ) VALUES (
      @cache_key, @normalized_address, @latitude, @longitude, @property_type, @is_single_family, @sfr_flag,
      @score, @confidence, @reasons_json, @roof, @yard, @exterior, @vacant_signs,
      @image_source, @streetview_image_id, @satellite_image_id, @cost_micro, @created_at
    )
    ON CONFLICT(cache_key) DO UPDATE SET
      normalized_address = excluded.normalized_address,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      property_type = excluded.property_type,
      is_single_family = excluded.is_single_family,
      sfr_flag = excluded.sfr_flag,
      score = excluded.score,
      confidence = excluded.confidence,
      reasons_json = excluded.reasons_json,
      roof = excluded.roof,
      yard = excluded.yard,
      exterior = excluded.exterior,
      vacant_signs = excluded.vacant_signs,
      image_source = excluded.image_source,
      streetview_image_id = excluded.streetview_image_id,
      satellite_image_id = excluded.satellite_image_id,
      cost_micro = excluded.cost_micro,
      created_at = excluded.created_at`,
  ).run(record);
}

export function getGeocodeCache(db: PortalDb, normalized: string): GeocodeCacheRecord | undefined {
  return db.prepare(`SELECT * FROM geocode_cache WHERE normalized_address = ?`).get(normalized) as
    | GeocodeCacheRecord
    | undefined;
}

export function putGeocodeCache(
  db: PortalDb,
  normalized: string,
  point: { lat: number; lng: number } | null,
): void {
  db.prepare(
    `INSERT INTO geocode_cache (normalized_address, latitude, longitude, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(normalized_address) DO UPDATE SET
       latitude = excluded.latitude,
       longitude = excluded.longitude,
       created_at = excluded.created_at`,
  ).run(normalized, point?.lat ?? null, point?.lng ?? null, nowIso());
}

export function setGeocodeNotice(db: PortalDb, jobId: string, notice: string): void {
  db.prepare(
    `UPDATE jobs SET geocode_notice = COALESCE(geocode_notice, ?), updated_at = ? WHERE id = ?`,
  ).run(notice, nowIso(), jobId);
}

export function saveRowTarget(
  db: PortalDb,
  rowId: number,
  house: { lat: number; lng: number } | null,
  cacheKey: string,
): void {
  db.prepare(
    `UPDATE job_rows SET latitude = ?, longitude = ?, cache_key = ?, updated_at = ? WHERE id = ?`,
  ).run(house?.lat ?? null, house?.lng ?? null, cacheKey, nowIso(), rowId);
}

export function insertImage(db: PortalDb, image: ImageRecord): void {
  db.prepare(`INSERT INTO images (id, relpath, content_type, created_at) VALUES (?, ?, ?, ?)`).run(
    image.id,
    image.relpath,
    image.content_type,
    image.created_at,
  );
}

export function getImage(db: PortalDb, id: string): ImageRecord | undefined {
  return db.prepare(`SELECT * FROM images WHERE id = ?`).get(id) as ImageRecord | undefined;
}

export type RowQuery = {
  page: number;
  pageSize: number;
  sort: "score" | "confidence" | "address" | "row";
  dir: "asc" | "desc";
  minScore: number | null;
  maxScore: number | null;
  confidence: string | null;
  imageSource: string | null;
  q: string | null;
  sfr: "single_family" | "not_single_family" | "not_visible" | "all";
};

function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export function queryJobRows(db: PortalDb, jobId: string, query: RowQuery): { total: number; rows: JobRow[] } {
  const where = [`job_id = ?`];
  const params: unknown[] = [jobId];
  if (query.minScore != null) {
    where.push(`score IS NOT NULL AND score >= ?`);
    params.push(query.minScore);
  }
  if (query.maxScore != null) {
    where.push(`score IS NOT NULL AND score <= ?`);
    params.push(query.maxScore);
  }
  if (query.confidence) {
    where.push(`confidence = ?`);
    params.push(query.confidence);
  }
  if (query.imageSource) {
    where.push(`image_source = ?`);
    params.push(query.imageSource);
  }
  if (query.sfr === "single_family") {
    where.push(`(sfr_flag IS NULL OR sfr_flag = 'single_family')`);
  } else if (query.sfr === "not_single_family" || query.sfr === "not_visible") {
    where.push(`sfr_flag = ?`);
    params.push(query.sfr);
  }
  if (query.q) {
    const pattern = likePattern(query.q);
    where.push(
      `(display_address LIKE ? ESCAPE '\\' OR distress_row_id LIKE ? ESCAPE '\\' OR apn LIKE ? ESCAPE '\\')`,
    );
    params.push(pattern, pattern, pattern);
  }
  const whereSql = where.join(" AND ");
  const dir = query.dir === "asc" ? "ASC" : "DESC";
  let order = `CASE WHEN score IS NULL THEN 1 ELSE 0 END ASC, score ${dir}, row_index ASC`;
  if (query.sort === "confidence") {
    order = `CASE confidence WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END ${dir}, row_index ASC`;
  } else if (query.sort === "address") {
    order = `display_address COLLATE NOCASE ${dir}, row_index ASC`;
  } else if (query.sort === "row") {
    order = `row_index ${dir}`;
  }
  const total = (
    db.prepare(`SELECT COUNT(*) AS n FROM job_rows WHERE ${whereSql}`).get(...params) as { n: number }
  ).n;
  const offset = (query.page - 1) * query.pageSize;
  const rows = db
    .prepare(`SELECT * FROM job_rows WHERE ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, query.pageSize, offset) as JobRow[];
  return { total, rows };
}

export type ExportJoin = JobRow & { original_json: string };

export function iterateExportRows(db: PortalDb, jobId: string): IterableIterator<ExportJoin> {
  return db
    .prepare(
      `SELECT jr.*, ur.original_json
       FROM job_rows jr
       JOIN upload_rows ur ON ur.id = jr.upload_row_id
       WHERE jr.job_id = ?
       ORDER BY CASE WHEN jr.score IS NULL THEN 1 ELSE 0 END, jr.score DESC, jr.row_index ASC`,
    )
    .iterate(jobId) as IterableIterator<ExportJoin>;
}
