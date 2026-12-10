export type ColumnMapping = {
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  apn: string | null;
  mailing: string | null;
  fullAddress: string | null;
  rowId: string | null;
};

export type Confidence = "low" | "medium" | "high";

export type ImageSource =
  | "streetview+satellite"
  | "satellite-only"
  | "streetview-only"
  | "none";

export type VisionScore = {
  score: number;
  confidence: Confidence;
  reasons: string[];
  roof: string;
  yard: string;
  exterior: string;
  vacant_signs: boolean;
};

export const OUTPUT_COLUMNS = [
  "distress_row_id",
  "distress_score",
  "distress_confidence",
  "distress_reasons",
  "distress_roof",
  "distress_yard",
  "distress_exterior",
  "distress_vacant_signs",
  "distress_image_source",
  "distress_streetview_url",
  "distress_satellite_url",
] as const;

export type OutputColumn = (typeof OUTPUT_COLUMNS)[number];

export const ACCURACY_NOTE =
  "Scores are about 80% accurate and are for prioritizing outreach, not a final verdict.";
