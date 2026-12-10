import type { ParseFailure } from "../../shared/types.js";
import type { LeadFields } from "../../shared/types.js";
import type { Database } from "../db.js";
import type { PoliteHttp } from "../http.js";

export interface SourceContext {
  http: PoliteHttp;
  db: Database;
  now: Date;
}

export type SourceOutput =
  | { kind: "leads"; leads: LeadFields[]; failures: ParseFailure[]; snapshot: boolean; rowsFound: number; detail?: string; watermark?: string }
  | { kind: "stats"; rowsFound: number; rowsNew: number; failures: ParseFailure[]; detail?: string; watermark?: string };

export interface SourceModule {
  id: string;
  label: string;
  cadence: "daily" | "weekly" | "monthly";
  county: string;
  leadType: string;
  run(ctx: SourceContext): Promise<SourceOutput>;
}
