import fs from "node:fs";
import { parse } from "csv-parse";
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { detectColumns, dedupeHeaders } from "../shared/columns.js";
import { assessRowId } from "../shared/rowId.js";
import type { ColumnMapping } from "../shared/types.js";
import {
  deleteUpload,
  insertUpload,
  insertUploadRows,
  nowIso,
  sampleUploadRows,
  type PortalDb,
} from "./db.js";

export type IngestSummary = {
  id: string;
  filename: string;
  headers: string[];
  sample: Record<string, string>[];
  rowCount: number;
  mapping: ColumnMapping;
  rowIdWarning: string | null;
};

export function cellToString(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") {
    const record = value as { text?: unknown; result?: unknown; richText?: { text?: string }[] };
    if (typeof record.text === "string") return record.text.trim();
    if (Array.isArray(record.richText)) {
      return record.richText.map((part) => part.text ?? "").join("").trim();
    }
    if ("result" in record) return cellToString(record.result);
    return "";
  }
  return String(value).trim();
}

function sniffDelimiter(filePath: string): string {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString("utf8");
    const commas = (text.match(/,/g) || []).length;
    const semis = (text.match(/;/g) || []).length;
    return semis > commas ? ";" : ",";
  } finally {
    fs.closeSync(fd);
  }
}

function flushRows(
  db: PortalDb,
  uploadId: string,
  batch: { index: number; json: string }[],
): void {
  if (batch.length === 0) return;
  insertUploadRows(db, uploadId, batch);
}

async function ingestCsv(
  db: PortalDb,
  uploadId: string,
  filePath: string,
  maxRows: number | undefined,
): Promise<{ headers: string[]; rowCount: number }> {
  const delimiter = sniffDelimiter(filePath);
  const parser = fs.createReadStream(filePath).pipe(
    parse({
      bom: true,
      delimiter,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
    }),
  );
  let headers: string[] | null = null;
  let rowCount = 0;
  let batch: { index: number; json: string }[] = [];

  try {
    for await (const record of parser) {
      const cells = (record as unknown[]).map((value) => cellToString(value));
      if (!headers) {
        if (cells.every((cell) => !cell)) continue;
        headers = dedupeHeaders(cells);
        continue;
      }
      if (cells.every((cell) => !cell)) continue;
      const obj: Record<string, string> = {};
      headers.forEach((header, index) => {
        obj[header] = cells[index] ?? "";
      });
      batch.push({ index: rowCount, json: JSON.stringify(obj) });
      rowCount += 1;
      if (batch.length >= 500) {
        flushRows(db, uploadId, batch);
        batch = [];
      }
      if (maxRows && rowCount >= maxRows) {
        parser.destroy();
        break;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    const code = (err as { code?: string }).code;
    const destroyed = code === "ERR_STREAM_PREMATURE_CLOSE" || /destroyed|abort/i.test(message);
    if (!destroyed) throw err;
  }
  flushRows(db, uploadId, batch);
  if (!headers) throw new Error("The file has no header row.");
  return { headers, rowCount };
}

async function ingestXlsx(
  db: PortalDb,
  uploadId: string,
  filePath: string,
  maxRows: number | undefined,
): Promise<{ headers: string[]; rowCount: number }> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(filePath, {
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    worksheets: "emit",
  });
  let headers: string[] | null = null;
  let rowCount = 0;
  let batch: { index: number; json: string }[] = [];
  let storedSheets = 0;

  for await (const worksheet of reader) {
    storedSheets += 1;
    const keep = storedSheets === 1;
    for await (const row of worksheet) {
      if (!keep) continue;
      const raw = Array.isArray(row.values) ? row.values.slice(1) : [];
      const cells = raw.map((value) => cellToString(value));
      if (!headers) {
        if (cells.every((cell) => !cell)) continue;
        headers = dedupeHeaders(cells);
        continue;
      }
      if (cells.every((cell) => !cell)) continue;
      if (maxRows && rowCount >= maxRows) continue;
      const obj: Record<string, string> = {};
      headers.forEach((header, index) => {
        obj[header] = cells[index] ?? "";
      });
      batch.push({ index: rowCount, json: JSON.stringify(obj) });
      rowCount += 1;
      if (batch.length >= 500) {
        flushRows(db, uploadId, batch);
        batch = [];
      }
    }
  }
  flushRows(db, uploadId, batch);
  if (!headers) throw new Error("The spreadsheet has no header row.");
  return { headers, rowCount };
}

export async function ingestFile(
  db: PortalDb,
  opts: { filePath: string; filename: string; maxRows?: number },
): Promise<IngestSummary> {
  const ext = opts.filename.toLowerCase();
  const uploadId = randomUUID();
  try {
    const parsed = ext.endsWith(".xlsx")
      ? await ingestXlsx(db, uploadId, opts.filePath, opts.maxRows)
      : await ingestCsv(db, uploadId, opts.filePath, opts.maxRows);
    if (parsed.rowCount === 0) throw new Error("The file has no data rows.");
    const warning = assessRowId(parsed.headers).warning;
    insertUpload(db, {
      id: uploadId,
      filename: opts.filename,
      stored_path: opts.filePath,
      headers_json: JSON.stringify(parsed.headers),
      row_count: parsed.rowCount,
      row_id_warning: warning,
      created_at: nowIso(),
    });
    return {
      id: uploadId,
      filename: opts.filename,
      headers: parsed.headers,
      sample: sampleUploadRows(db, uploadId, 8),
      rowCount: parsed.rowCount,
      mapping: detectColumns(parsed.headers),
      rowIdWarning: warning,
    };
  } catch (err) {
    deleteUpload(db, uploadId);
    throw err;
  }
}
