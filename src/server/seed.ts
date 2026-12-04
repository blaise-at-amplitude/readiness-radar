import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Database } from "./db";
import { runImport, type ImportReport } from "./importers";

const SEED_FILES = [
  ["hris", "hris.csv"],
  ["assignments", "assignments.csv"],
  ["zoom", "zoom_attendance.csv"],
] as const;

export async function seedSampleData(database: Database): Promise<ImportReport[]> {
  const reports: ImportReport[] = [];
  for (const [kind, filename] of SEED_FILES) {
    const content = await readFile(path.join("sample_data", filename));
    reports.push(await runImport(database, kind, content));
  }
  return reports;
}
