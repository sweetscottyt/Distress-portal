import { addDays, pacificDate } from "../../shared/dates.js";
import type { Database } from "../db.js";

export async function searchWindow(db: Database, sourceName: string, now: Date, firstDays = 30): Promise<{ start: string; end: string }> {
  const end = pacificDate(now);
  const watermark = await db.getWatermark(sourceName);
  let start = watermark ? addDays(watermark, -1) : addDays(end, -firstDays);
  if (start > end) start = addDays(end, -1);
  return { start, end };
}
