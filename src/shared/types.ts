export type ColumnMapping = {
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  latitude: string | null;
  longitude: string | null;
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

export const PROPERTY_TYPES = [
  "single_family",
  "multi_family",
  "commercial",
  "vacant_land",
  "not_visible",
] as const;

export type PropertyType = (typeof PROPERTY_TYPES)[number];

/** single_family stays in the default list. The other two are filtered out unless requested. */
export type SfrFlag = "single_family" | "not_single_family" | "not_visible";

export type VisionScore = {
  score: number;
  confidence: Confidence;
  reasons: string[];
  roof: string;
  yard: string;
  exterior: string;
  vacant_signs: boolean;
  property_type: PropertyType;
  is_single_family: boolean;
  sfr_flag: SfrFlag;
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
  "distress_property_type",
  "distress_is_single_family",
  "distress_sfr_flag",
] as const;

export type OutputColumn = (typeof OUTPUT_COLUMNS)[number];

export const ACCURACY_NOTE =
  "Scores are about 80% accurate and are for prioritizing outreach, not a final verdict.";
