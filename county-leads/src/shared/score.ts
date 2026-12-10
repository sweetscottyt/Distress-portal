export interface Stackable {
  county: string;
  parcel_norm: string | null;
  lead_type: string;
}

export interface Stacked<T> {
  stacked_score: number;
  hot: boolean;
  row: T;
}

/**
 * Stacked score is the number of distinct lead types on a parcel in one county.
 * Two or more is hot. A row with no parcel scores 1 and is not hot.
 */
export function annotateStacked<T extends Stackable>(rows: T[]): Array<T & { stacked_score: number; hot: boolean }> {
  const types = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.parcel_norm) continue;
    const key = `${row.county}|${row.parcel_norm}`;
    const set = types.get(key) ?? new Set<string>();
    set.add(row.lead_type);
    types.set(key, set);
  }
  return rows.map((row) => {
    const score = row.parcel_norm ? (types.get(`${row.county}|${row.parcel_norm}`)?.size ?? 1) : 1;
    return { ...row, stacked_score: score, hot: score >= 2 };
  });
}

export function compareByNewToday<T extends { first_seen_at: string; stable_id: string; new_today?: boolean }>(
  left: T,
  right: T,
): number {
  const leftNew = left.new_today ? 1 : 0;
  const rightNew = right.new_today ? 1 : 0;
  if (leftNew !== rightNew) return rightNew - leftNew;
  const leftTime = Date.parse(left.first_seen_at);
  const rightTime = Date.parse(right.first_seen_at);
  if (leftTime !== rightTime) return rightTime - leftTime;
  return left.stable_id < right.stable_id ? -1 : left.stable_id > right.stable_id ? 1 : 0;
}
