import { once } from "node:events";
import type { Writable } from "node:stream";
import { stringify } from "csv-stringify";
import ExcelJS from "exceljs";
import { buildExportRecord, exportColumnOrder, imageUrl, type ExportFields } from "../shared/output.js";
import type { AppConfig } from "./config.js";
import { getUpload, iterateExportRows, type ExportJoin, type JobRecord, type PortalDb } from "./db.js";
import { parseReasons } from "./jobs.js";

export function downloadName(filename: string, ext: "csv" | "xlsx"): string {
  const base = filename.replace(/\.(csv|xlsx)$/i, "");
  const safe = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "ranked";
  return `${safe}-ranked.${ext}`;
}

function fieldsOf(row: ExportJoin, publicBaseUrl: string): ExportFields {
  return {
    distressRowId: row.distress_row_id,
    score: row.score,
    confidence: row.confidence,
    reasons: parseReasons(row.reasons_json),
    roof: row.roof,
    yard: row.yard,
    exterior: row.exterior,
    vacantSigns: row.vacant_signs == null ? null : row.vacant_signs === 1,
    imageSource: row.image_source,
    streetviewUrl: imageUrl(publicBaseUrl, row.streetview_image_id),
    satelliteUrl: imageUrl(publicBaseUrl, row.satellite_image_id),
    propertyType: row.property_type,
    isSingleFamily: row.is_single_family == null ? null : row.is_single_family === 1,
    sfrFlag: row.sfr_flag,
  };
}

function headersFor(db: PortalDb, job: JobRecord): string[] {
  const upload = getUpload(db, job.upload_id);
  if (!upload) throw new Error("The upload for this run is missing.");
  const original = JSON.parse(upload.headers_json) as string[];
  return exportColumnOrder(original);
}

export async function writeJobCsv(db: PortalDb, job: JobRecord, config: AppConfig, stream: Writable): Promise<void> {
  const columns = headersFor(db, job);
  const stringifier = stringify({ header: true, columns });
  const finished = once(stream, "finish");
  stringifier.pipe(stream);
  for (const row of iterateExportRows(db, job.id)) {
    const original = JSON.parse(row.original_json) as Record<string, string>;
    const record = buildExportRecord(original, fieldsOf(row, config.publicBaseUrl));
    if (!stringifier.write(record)) await once(stringifier, "drain");
  }
  stringifier.end();
  await finished;
}

export async function writeJobXlsx(db: PortalDb, job: JobRecord, config: AppConfig, stream: Writable): Promise<void> {
  const columns = headersFor(db, job);
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: false });
  const sheet = workbook.addWorksheet("Ranked");
  sheet.addRow(columns).commit();
  for (const row of iterateExportRows(db, job.id)) {
    const original = JSON.parse(row.original_json) as Record<string, string>;
    const record = buildExportRecord(original, fieldsOf(row, config.publicBaseUrl));
    sheet.addRow(columns.map((column) => record[column] ?? null)).commit();
  }
  sheet.commit();
  await workbook.commit();
}
