import { detectColumns } from "./columns.js";

export const ROW_ID_COLUMN = "distress_row_id";

export const ROW_ID_DROPPED_WARNING =
  "This file does not include a distress_row_id column. New IDs will be assigned. If this was a ranked export, that ID column was dropped and rows cannot be matched back to the earlier run.";

export function assessRowId(headers: string[]): { column: string | null; warning: string | null } {
  const column = detectColumns(headers).rowId;
  if (!column) return { column: null, warning: ROW_ID_DROPPED_WARNING };
  return { column, warning: null };
}

export function resolveRowId(existing: unknown): { id: string; generated: boolean } {
  const value = existing == null ? "" : String(existing).trim();
  if (value) return { id: value, generated: false };
  return { id: globalThis.crypto.randomUUID(), generated: true };
}
