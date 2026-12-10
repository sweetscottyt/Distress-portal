import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { exportColumnOrder, buildExportRecord } from "../src/shared/output.js";
import { assessRowId, resolveRowId, ROW_ID_DROPPED_WARNING } from "../src/shared/rowId.js";
import { openDatabase, type PortalDb } from "../src/server/db.js";
import { ingestFile } from "../src/server/ingest.js";
import { createJob } from "../src/server/jobs.js";

const dirs: string[] = [];

function tempDb(): PortalDb {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "distress-"));
  dirs.push(dir);
  return openDatabase(dir);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("row id handling", () => {
  it("warns when a re-upload has dropped distress_row_id", () => {
    const assessed = assessRowId(["Address", "City", "State", "Zip"]);
    expect(assessed.column).toBeNull();
    expect(assessed.warning).toBe(ROW_ID_DROPPED_WARNING);
    expect(assessed.warning).toMatch(/distress_row_id/);
    expect(assessed.warning).toMatch(/dropped/);
  });

  it("does not warn when the column is present, wherever it sits", () => {
    const assessed = assessRowId(["Zip", "distress_row_id", "Address"]);
    expect(assessed.column).toBe("distress_row_id");
    expect(assessed.warning).toBeNull();
  });

  it("keeps an existing id and generates one when the cell is blank", () => {
    expect(resolveRowId("row-1")).toEqual({ id: "row-1", generated: false });
    expect(resolveRowId("  ")).toMatchObject({ generated: true });
    const generated = resolveRowId(null);
    expect(generated.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(resolveRowId("").id).not.toBe(resolveRowId("").id);
  });

  it("preserves ids from a ranked file and assigns ids when the column was dropped", async () => {
    const db = tempDb();
    const kept = path.join(os.tmpdir(), `kept-${Date.now()}.csv`);
    const dropped = path.join(os.tmpdir(), `dropped-${Date.now()}.csv`);
    fs.writeFileSync(kept, "Zip,distress_row_id,Address,City,State\n98058,row-1,100 Garden Ave,Renton,WA\n98837,,200 Main St,Moses Lake,WA\n");
    fs.writeFileSync(dropped, "Address,City,State,Zip\n100 Garden Ave,Renton,WA,98058\n");
    const withIds = await ingestFile(db, { filePath: kept, filename: "kept.csv" });
    expect(withIds.rowIdWarning).toBeNull();
    const keptJob = createJob(db, { uploadId: withIds.id, mapping: withIds.mapping, maxSpendMicro: 0, concurrency: 1 });
    const rows = db.prepare(`SELECT distress_row_id, row_index FROM job_rows WHERE job_id = ? ORDER BY row_index`).all(keptJob.id) as { distress_row_id: string; row_index: number }[];
    expect(rows[0]?.distress_row_id).toBe("row-1");
    expect(rows[1]?.distress_row_id).toMatch(/^[0-9a-f-]{36}$/i);

    const missing = await ingestFile(db, { filePath: dropped, filename: "dropped.csv" });
    expect(missing.rowIdWarning).toMatch(/dropped/);
    fs.unlinkSync(kept);
    fs.unlinkSync(dropped);
  });

  it("puts the stable id first and keeps every original column in the export", () => {
    const order = exportColumnOrder(["Owner", "Address", "distress_score", "distress_row_id"]);
    expect(order[0]).toBe("distress_row_id");
    expect(order).toContain("Owner");
    expect(order).toContain("Address");
    expect(order.filter((column) => column === "distress_row_id")).toHaveLength(1);
    expect(order.filter((column) => column === "distress_score")).toHaveLength(1);
    const record = buildExportRecord(
      { Owner: "Ada", Address: "1 Main", distress_row_id: "old", distress_score: "1" },
      {
        distressRowId: "old",
        score: 9,
        confidence: "high",
        reasons: ["tarped roof", "boarded windows"],
        roof: "tarp",
        yard: "junk",
        exterior: "rot",
        vacantSigns: true,
        imageSource: "streetview+satellite",
        streetviewUrl: "/api/images/sv",
        satelliteUrl: "/api/images/sat",
      },
    );
    expect(record.Owner).toBe("Ada");
    expect(record.Address).toBe("1 Main");
    expect(record.distress_row_id).toBe("old");
    expect(record.distress_score).toBe(9);
    expect(record.distress_reasons).toBe("tarped roof | boarded windows");
    expect(record.distress_streetview_url).toBe("/api/images/sv");
    expect(record.distress_image_source).toBe("streetview+satellite");
  });
});
