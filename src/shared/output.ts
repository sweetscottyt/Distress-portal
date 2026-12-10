import { OUTPUT_COLUMNS, type ImageSource } from "./types.js";

const ADDED = new Set<string>(OUTPUT_COLUMNS);

export function exportColumnOrder(originalHeaders: string[]): string[] {
  const original = originalHeaders.filter((header) => header !== "distress_row_id" && !ADDED.has(header));
  return ["distress_row_id", ...original, ...OUTPUT_COLUMNS.filter((column) => column !== "distress_row_id")];
}

export type ExportFields = {
  distressRowId: string;
  score: number | null;
  confidence: string | null;
  reasons: string[];
  roof: string | null;
  yard: string | null;
  exterior: string | null;
  vacantSigns: boolean | null;
  imageSource: ImageSource | string | null;
  streetviewUrl: string | null;
  satelliteUrl: string | null;
  propertyType: string | null;
  isSingleFamily: boolean | null;
  sfrFlag: string | null;
};

export function buildExportRecord(
  original: Record<string, string>,
  fields: ExportFields,
): Record<string, string | number | null> {
  const record: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(original)) {
    if (key === "distress_row_id" || ADDED.has(key)) continue;
    record[key] = value;
  }
  record.distress_row_id = fields.distressRowId;
  record.distress_score = fields.score;
  record.distress_confidence = fields.confidence;
  record.distress_reasons = fields.reasons.join(" | ");
  record.distress_roof = fields.roof;
  record.distress_yard = fields.yard;
  record.distress_exterior = fields.exterior;
  record.distress_vacant_signs =
    fields.vacantSigns == null ? null : fields.vacantSigns ? "true" : "false";
  record.distress_image_source = fields.imageSource;
  record.distress_streetview_url = fields.streetviewUrl;
  record.distress_satellite_url = fields.satelliteUrl;
  record.distress_property_type = fields.propertyType;
  record.distress_is_single_family =
    fields.isSingleFamily == null ? null : fields.isSingleFamily ? "true" : "false";
  record.distress_sfr_flag = fields.sfrFlag;
  return record;
}

export function imageUrl(publicBaseUrl: string, id: string | null | undefined): string | null {
  if (!id) return null;
  const path = `/api/images/${id}`;
  return publicBaseUrl ? `${publicBaseUrl}${path}` : path;
}
