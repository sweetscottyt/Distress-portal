import pg from "pg";
import type { ParcelHit } from "../parsers/kingTax.js";
import type { LeadFields } from "../shared/types.js";
import type { ParseFailure, RunStatus } from "../shared/types.js";
import { safeError } from "../shared/httpUrl.js";

const { Pool } = pg;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS leads (
  stable_id TEXT PRIMARY KEY,
  county TEXT NOT NULL CHECK (county IN ('King', 'Grant')),
  city TEXT,
  zip TEXT,
  lead_type TEXT NOT NULL CHECK (lead_type IN ('code_violation', 'tax_delinquent', 'pre_foreclosure')),
  owner_name TEXT,
  property_address TEXT,
  address_norm TEXT,
  mailing_address TEXT,
  parcel_number TEXT,
  parcel_norm TEXT,
  case_or_doc_number TEXT,
  filing_or_sale_date TEXT,
  amount_cents BIGINT,
  source_names TEXT NOT NULL,
  origin_source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  raw_json JSONB NOT NULL,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  derived BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  first_seen_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL,
  scraped_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS leads_origin_idx ON leads (origin_source);
CREATE INDEX IF NOT EXISTS leads_active_idx ON leads (active, first_seen_at DESC);
CREATE TABLE IF NOT EXISTS source_runs (
  id BIGSERIAL PRIMARY KEY,
  source_name TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  status TEXT CHECK (status IS NULL OR status IN ('success', 'success_zero', 'failed')),
  rows_found INTEGER,
  rows_new INTEGER,
  error TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS source_runs_source_idx ON source_runs (source_name, started_at DESC);
CREATE TABLE IF NOT EXISTS raw_failures (
  id BIGSERIAL PRIMARY KEY,
  source_name TEXT NOT NULL,
  source_url TEXT,
  error TEXT NOT NULL,
  raw_payload JSONB,
  scraped_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS raw_failures_source_idx ON raw_failures (source_name, scraped_at DESC);
CREATE TABLE IF NOT EXISTS parcel_cache (
  county TEXT NOT NULL,
  parcel_norm TEXT NOT NULL,
  parcel_number TEXT,
  property_address TEXT,
  city TEXT,
  zip TEXT,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  found BOOLEAN NOT NULL,
  raw_json JSONB,
  fetched_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (county, parcel_norm)
);
CREATE TABLE IF NOT EXISTS source_state (
  source_name TEXT PRIMARY KEY,
  watermark TEXT,
  updated_at TIMESTAMPTZ NOT NULL
);
`;

export interface DashboardRow {
  stable_id: string;
  county: "King" | "Grant";
  city: string | null;
  zip: string | null;
  lead_type: "code_violation" | "tax_delinquent" | "pre_foreclosure";
  owner_name: string | null;
  property_address: string | null;
  mailing_address: string | null;
  parcel_number: string | null;
  parcel_norm: string | null;
  case_or_doc_number: string | null;
  filing_or_sale_date: string | null;
  amount_cents: number | null;
  source_names: string;
  origin_source: string;
  source_url: string;
  lat: number | null;
  lon: number | null;
  derived: boolean;
  notes: string | null;
  first_seen_at: string;
  last_seen_at: string;
  scraped_at: string;
}

interface LeadRecord extends DashboardRow {
  address_norm: string | null;
  raw: Record<string, unknown>;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function num(value: unknown): number | null {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function clipPayload(raw: unknown): unknown {
  try {
    const text = JSON.stringify(raw);
    if (text.length <= 20000) return raw;
    return { truncated: true, preview: text.slice(0, 20000) };
  } catch {
    return { truncated: true, preview: "unserializable" };
  }
}

export class Database {
  constructor(private readonly pool: pg.Pool) {}

  static async connect(databaseUrl: string): Promise<Database> {
    const host = safeHost(databaseUrl);
    const local = !host || host === "localhost" || host === "127.0.0.1" || host.startsWith("/");
    const sslmode = new URL(databaseUrl).searchParams.get("sslmode");
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: sslmode === "disable" || local ? undefined : { rejectUnauthorized: false },
      max: 5,
      connectionTimeoutMillis: 10000,
    });
    const db = new Database(pool);
    await db.migrate();
    return db;
  }

  async migrate(): Promise<void> {
    await this.pool.query(SCHEMA);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async truncateAll(): Promise<void> {
    await this.pool.query("TRUNCATE leads, source_runs, raw_failures, parcel_cache, source_state RESTART IDENTITY");
  }

  async startRun(sourceName: string, startedAt: Date): Promise<number> {
    const result = await this.pool.query<{ id: string }>(
      "INSERT INTO source_runs (source_name, started_at) VALUES ($1, $2) RETURNING id",
      [sourceName, startedAt.toISOString()],
    );
    return Number(result.rows[0]?.id);
  }

  async finishRun(id: number, fields: { status: RunStatus; rowsFound: number; rowsNew: number; error: string | null; detail: string | null }): Promise<void> {
    await this.pool.query(
      `UPDATE source_runs
       SET finished_at = now(), status = $2, rows_found = $3, rows_new = $4, error = $5, detail = $6
       WHERE id = $1`,
      [id, fields.status, fields.rowsFound, fields.rowsNew, fields.error, fields.detail],
    );
  }

  async insertFailures(sourceName: string, failures: ParseFailure[]): Promise<void> {
    if (failures.length === 0) return;
    for (const failure of failures) {
      await this.pool.query(
        `INSERT INTO raw_failures (source_name, source_url, error, raw_payload, scraped_at)
         VALUES ($1, $2, $3, $4::jsonb, now())`,
        [sourceName, failure.source_url ?? null, failure.error, JSON.stringify(clipPayload(failure.raw))],
      );
    }
  }

  async getWatermark(sourceName: string): Promise<string | null> {
    const result = await this.pool.query<{ watermark: string | null }>(
      "SELECT watermark FROM source_state WHERE source_name = $1",
      [sourceName],
    );
    return result.rows[0]?.watermark ?? null;
  }

  async setWatermark(sourceName: string, watermark: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO source_state (source_name, watermark, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (source_name) DO UPDATE SET watermark = EXCLUDED.watermark, updated_at = now()`,
      [sourceName, watermark],
    );
  }

  async lastSuccessAt(sourceName: string): Promise<Date | null> {
    const result = await this.pool.query<{ finished_at: Date }>(
      `SELECT finished_at FROM source_runs
       WHERE source_name = $1 AND status IN ('success', 'success_zero') AND finished_at IS NOT NULL
       ORDER BY finished_at DESC LIMIT 1`,
      [sourceName],
    );
    return result.rows[0]?.finished_at ?? null;
  }

  async upsertLeads(leads: LeadFields[], options: { origin: string; snapshot: boolean }): Promise<{ inserted: number; ids: string[] }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const ids = leads.map((lead) => lead.stable_id);
      const existing = new Map<string, { first_seen_at: Date }>();
      if (ids.length) {
        const found = await client.query<{ stable_id: string; first_seen_at: Date }>(
          "SELECT stable_id, first_seen_at FROM leads WHERE stable_id = ANY($1::text[])",
          [ids],
        );
        for (const row of found.rows) existing.set(row.stable_id, row);
      }
      let inserted = 0;
      const now = new Date().toISOString();
      for (const lead of leads) {
        const prior = existing.get(lead.stable_id);
        if (!prior) {
          inserted += 1;
          await client.query(
            `INSERT INTO leads (
              stable_id, county, city, zip, lead_type, owner_name, property_address, address_norm,
              mailing_address, parcel_number, parcel_norm, case_or_doc_number, filing_or_sale_date,
              amount_cents, source_names, origin_source, source_url, raw_json, lat, lon, derived,
              notes, active, first_seen_at, last_seen_at, scraped_at
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21,$22,true,$23,$23,$23
            )`,
            leadParams(lead, options.origin, now),
          );
        } else {
          await client.query(
            `UPDATE leads SET
              county=$2, city=$3, zip=$4, lead_type=$5, owner_name=$6, property_address=$7, address_norm=$8,
              mailing_address=$9, parcel_number=$10, parcel_norm=$11, case_or_doc_number=$12, filing_or_sale_date=$13,
              amount_cents=$14, source_names=$15, source_url=$16, raw_json=$17::jsonb, lat=$18, lon=$19,
              derived=$20, notes=$21, active=true, last_seen_at=$22, scraped_at=$22
             WHERE stable_id=$1`,
            [
              lead.stable_id,
              lead.county,
              lead.city,
              lead.zip,
              lead.lead_type,
              lead.owner_name,
              lead.property_address,
              lead.address_norm,
              lead.mailing_address,
              lead.parcel_number,
              lead.parcel_norm,
              lead.case_or_doc_number,
              lead.filing_or_sale_date,
              lead.amount_cents,
              lead.source_names.join(", "),
              lead.source_url,
              JSON.stringify(lead.raw),
              lead.lat,
              lead.lon,
              lead.derived,
              lead.notes,
              now,
            ],
          );
        }
      }
      if (options.snapshot) {
        await client.query(
          `UPDATE leads SET active = false, last_seen_at = now()
           WHERE origin_source = $1 AND active = true AND NOT (stable_id = ANY($2::text[]))`,
          [options.origin, ids.length ? ids : ["__none__"]],
        );
      }
      await client.query("COMMIT");
      return { inserted, ids };
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(safeError(err));
    } finally {
      client.release();
    }
  }

  async listActiveLeads(): Promise<DashboardRow[]> {
    const result = await this.pool.query(
      `SELECT stable_id, county, city, zip, lead_type, owner_name, property_address, mailing_address,
              parcel_number, parcel_norm, case_or_doc_number, filing_or_sale_date, amount_cents,
              source_names, origin_source, source_url, lat, lon, derived, notes,
              first_seen_at, last_seen_at, scraped_at
       FROM leads WHERE active = true
       ORDER BY first_seen_at DESC
       LIMIT 20000`,
    );
    return result.rows.map(mapDashboard);
  }

  async listCities(): Promise<string[]> {
    const result = await this.pool.query<{ city: string }>(
      `SELECT DISTINCT city FROM leads WHERE active = true AND city IS NOT NULL AND city <> '' ORDER BY city`,
    );
    return result.rows.map((row) => row.city);
  }

  async listGrantPreforeclosure(): Promise<LeadFields[]> {
    const result = await this.pool.query(
      `SELECT * FROM leads WHERE active = true AND origin_source = 'grant_eagleweb'`,
    );
    return result.rows.map(mapFields);
  }

  async writeLead(fields: LeadFields): Promise<void> {
    await this.pool.query(
      `UPDATE leads SET
        city=$2, zip=$3, owner_name=$4, property_address=$5, address_norm=$6, mailing_address=$7,
        case_or_doc_number=$8, filing_or_sale_date=$9, amount_cents=$10, source_names=$11,
        source_url=$12, raw_json=$13::jsonb, lat=$14, lon=$15, derived=$16, notes=$17,
        active=true, last_seen_at=now(), scraped_at=now()
       WHERE stable_id=$1`,
      [
        fields.stable_id,
        fields.city,
        fields.zip,
        fields.owner_name,
        fields.property_address,
        fields.address_norm,
        fields.mailing_address,
        fields.case_or_doc_number,
        fields.filing_or_sale_date,
        fields.amount_cents,
        fields.source_names.join(", "),
        fields.source_url,
        JSON.stringify(fields.raw),
        fields.lat,
        fields.lon,
        fields.derived,
        fields.notes,
      ],
    );
  }

  async countFreshParcels(county: string, city: string, maxAgeDays: number): Promise<number> {
    const result = await this.pool.query<{ n: string }>(
      `SELECT count(*)::int AS n FROM parcel_cache
       WHERE county = $1 AND found = true AND upper(city) = upper($2)
         AND fetched_at > now() - make_interval(days => $3)`,
      [county, city, maxAgeDays],
    );
    return Number(result.rows[0]?.n ?? 0);
  }

  async loadParcelsByCity(county: string, city: string): Promise<Map<string, ParcelHit>> {
    const result = await this.pool.query(
      `SELECT parcel_norm, parcel_number, property_address, city, zip
       FROM parcel_cache WHERE county = $1 AND found = true AND upper(city) = upper($2)`,
      [county, city],
    );
    const map = new Map<string, ParcelHit>();
    for (const row of result.rows) {
      map.set(row.parcel_norm as string, {
        parcel_norm: row.parcel_norm as string,
        parcel_number: (row.parcel_number as string) ?? (row.parcel_norm as string),
        address: (row.property_address as string | null) ?? null,
        city: (row.city as string | null) ?? null,
        zip: (row.zip as string | null) ?? null,
      });
    }
    return map;
  }

  async cachedParcels(county: string, norms: string[]): Promise<Map<string, { hit: ParcelHit | null; fresh: boolean }>> {
    const map = new Map<string, { hit: ParcelHit | null; fresh: boolean }>();
    if (norms.length === 0) return map;
    const result = await this.pool.query(
      `SELECT parcel_norm, parcel_number, property_address, city, zip, found, fetched_at
       FROM parcel_cache WHERE county = $1 AND parcel_norm = ANY($2::text[])`,
      [county, norms],
    );
    const now = Date.now();
    for (const row of result.rows) {
      const ageMs = now - new Date(row.fetched_at as string).getTime();
      const found = Boolean(row.found);
      const fresh = found ? ageMs < 30 * 86400000 : ageMs < 7 * 86400000;
      map.set(row.parcel_norm as string, {
        fresh,
        hit: found
          ? {
              parcel_norm: row.parcel_norm as string,
              parcel_number: (row.parcel_number as string) ?? (row.parcel_norm as string),
              address: (row.property_address as string | null) ?? null,
              city: (row.city as string | null) ?? null,
              zip: (row.zip as string | null) ?? null,
            }
          : null,
      });
    }
    return map;
  }

  async upsertParcels(county: string, parcels: Array<ParcelHit & { found: boolean }>): Promise<void> {
    const unique = [...new Map(parcels.map((parcel) => [parcel.parcel_norm, parcel])).values()];
    if (unique.length === 0) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (let offset = 0; offset < unique.length; offset += 200) {
        const chunk = unique.slice(offset, offset + 200);
        const params: unknown[] = [];
        const values = chunk.map((parcel, index) => {
          const base = index * 7;
          params.push(county, parcel.parcel_norm, parcel.parcel_number, parcel.address, parcel.city, parcel.zip, parcel.found);
          return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},now())`;
        });
        await client.query(
          `INSERT INTO parcel_cache (county, parcel_norm, parcel_number, property_address, city, zip, found, fetched_at)
           VALUES ${values.join(",")}
           ON CONFLICT (county, parcel_norm) DO UPDATE SET
             parcel_number = EXCLUDED.parcel_number,
             property_address = EXCLUDED.property_address,
             city = EXCLUDED.city,
             zip = EXCLUDED.zip,
             found = EXCLUDED.found,
             fetched_at = now()`,
          params,
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(safeError(err));
    } finally {
      client.release();
    }
  }

  async sourceOverview(): Promise<{
    runs: Record<string, { last: RunRow | null; lastSuccess: RunRow | null; lastFailure: RunRow | null }>;
    failureCounts: Record<string, number>;
  }> {
    const latest = await this.pool.query<RunRow>(
      `SELECT DISTINCT ON (source_name) source_name, started_at, finished_at, status, rows_found, rows_new, error, detail
       FROM source_runs ORDER BY source_name, started_at DESC`,
    );
    const success = await this.pool.query<RunRow>(
      `SELECT DISTINCT ON (source_name) source_name, started_at, finished_at, status, rows_found, rows_new, error, detail
       FROM source_runs WHERE status IN ('success', 'success_zero')
       ORDER BY source_name, finished_at DESC`,
    );
    const failed = await this.pool.query<RunRow>(
      `SELECT DISTINCT ON (source_name) source_name, started_at, finished_at, status, rows_found, rows_new, error, detail
       FROM source_runs WHERE status = 'failed'
       ORDER BY source_name, finished_at DESC`,
    );
    const counts = await this.pool.query<{ source_name: string; n: string }>(
      `SELECT source_name, count(*)::int AS n FROM raw_failures
       WHERE scraped_at > now() - interval '7 days' GROUP BY source_name`,
    );
    const runs: Record<string, { last: RunRow | null; lastSuccess: RunRow | null; lastFailure: RunRow | null }> = {};
    const touch = (name: string) => {
      runs[name] ??= { last: null, lastSuccess: null, lastFailure: null };
      return runs[name];
    };
    for (const row of latest.rows) touch(row.source_name).last = mapRun(row);
    for (const row of success.rows) touch(row.source_name).lastSuccess = mapRun(row);
    for (const row of failed.rows) touch(row.source_name).lastFailure = mapRun(row);
    const failureCounts: Record<string, number> = {};
    for (const row of counts.rows) failureCounts[row.source_name] = Number(row.n);
    return { runs, failureCounts };
  }
}

export interface RunRow {
  source_name: string;
  started_at: string;
  finished_at: string | null;
  status: RunStatus | null;
  rows_found: number | null;
  rows_new: number | null;
  error: string | null;
  detail: string | null;
}

function mapRun(row: RunRow): RunRow {
  return {
    ...row,
    started_at: iso(row.started_at),
    finished_at: row.finished_at ? iso(row.finished_at) : null,
    rows_found: row.rows_found == null ? null : Number(row.rows_found),
    rows_new: row.rows_new == null ? null : Number(row.rows_new),
  };
}

function leadParams(lead: LeadFields, origin: string, now: string): unknown[] {
  return [
    lead.stable_id,
    lead.county,
    lead.city,
    lead.zip,
    lead.lead_type,
    lead.owner_name,
    lead.property_address,
    lead.address_norm,
    lead.mailing_address,
    lead.parcel_number,
    lead.parcel_norm,
    lead.case_or_doc_number,
    lead.filing_or_sale_date,
    lead.amount_cents,
    lead.source_names.join(", "),
    origin,
    lead.source_url,
    JSON.stringify(lead.raw),
    lead.lat,
    lead.lon,
    lead.derived,
    lead.notes,
    now,
  ];
}

function mapDashboard(row: Record<string, unknown>): DashboardRow {
  return {
    stable_id: String(row.stable_id),
    county: row.county as DashboardRow["county"],
    city: (row.city as string | null) ?? null,
    zip: (row.zip as string | null) ?? null,
    lead_type: row.lead_type as DashboardRow["lead_type"],
    owner_name: (row.owner_name as string | null) ?? null,
    property_address: (row.property_address as string | null) ?? null,
    mailing_address: (row.mailing_address as string | null) ?? null,
    parcel_number: (row.parcel_number as string | null) ?? null,
    parcel_norm: (row.parcel_norm as string | null) ?? null,
    case_or_doc_number: (row.case_or_doc_number as string | null) ?? null,
    filing_or_sale_date: (row.filing_or_sale_date as string | null) ?? null,
    amount_cents: num(row.amount_cents),
    source_names: String(row.source_names ?? ""),
    origin_source: String(row.origin_source),
    source_url: String(row.source_url),
    lat: num(row.lat),
    lon: num(row.lon),
    derived: Boolean(row.derived),
    notes: (row.notes as string | null) ?? null,
    first_seen_at: iso(row.first_seen_at as string),
    last_seen_at: iso(row.last_seen_at as string),
    scraped_at: iso(row.scraped_at as string),
  };
}

function mapFields(row: Record<string, unknown>): LeadFields {
  const dashboard = mapDashboard(row);
  return {
    ...dashboard,
    address_norm: (row.address_norm as string | null) ?? null,
    source_names: dashboard.source_names.split(",").map((part) => part.trim()).filter(Boolean),
    raw: (row.raw_json as Record<string, unknown>) ?? {},
  };
}

function safeHost(databaseUrl: string): string {
  try {
    return new URL(databaseUrl).hostname;
  } catch {
    return "";
  }
}
