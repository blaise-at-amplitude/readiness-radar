import { parse } from "csv-parse/sync";

import type { Db, Database } from "./db";
import { normalizeEmail, parseTimestamp } from "./util";

export const ASSIGNMENT_SOURCES = ["yoodli", "spekit"] as const;
export const IMPORT_KINDS = ["hris", "assignments", "zoom"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_REPORTED_ERRORS = 50;

const REQUIRED_COLUMNS: Record<ImportKind, string[]> = {
  hris: ["email", "name"],
  assignments: ["source", "external_id", "email", "assigned_at"],
  zoom: ["meeting_id", "email"],
};

export class ImportFormatError extends Error {}

export interface RowError {
  line: number;
  message: string;
}

export interface ImportReport {
  kind: string;
  rows: number;
  imported: number;
  skipped: number;
  errors: RowError[];
  warnings: RowError[];
}

type Row = Record<string, string>;

function readRows(kind: ImportKind, content: Uint8Array): Row[] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    throw new ImportFormatError("The file must be UTF-8 encoded CSV.");
  }

  let records: string[][];
  try {
    records = parse(text, { relax_column_count: true, skip_empty_lines: true, bom: true }) as string[][];
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unreadable file";
    throw new ImportFormatError(`Could not parse the CSV: ${detail}`);
  }
  if (records.length === 0) throw new ImportFormatError("The CSV needs a header row.");

  const header = records[0].map((name) => name.trim().toLowerCase());
  const orgExport = kind === "hris" && !header.includes("name") && header.includes("full name");
  const missing = REQUIRED_COLUMNS[kind].filter(
    (column) => !header.includes(column) && !(orgExport && column === "name"),
  );
  if (missing.length > 0) {
    throw new ImportFormatError(`Missing required columns: ${missing.join(", ")}.`);
  }
  return records.slice(1).map((values) => {
    const row: Row = {};
    header.forEach((name, index) => {
      row[name] = (values[index] ?? "").trim();
    });
    if (orgExport) {
      row.name = row["full name"] ?? "";
      row.manager_name = row["direct manager"] ?? "";
      row.chain = row["reporting chain"] ?? "";
    }
    return row;
  });
}

function text(row: Row, column: string, required = false): string {
  const value = row[column] ?? "";
  if (required && value === "") throw new Error(`${column} is required`);
  return value;
}

function timestamp(row: Row, column: string, required = false): Date | null {
  const raw = row[column] ?? "";
  if (raw === "") {
    if (required) throw new Error(`${column} is required`);
    return null;
  }
  try {
    return parseTimestamp(raw);
  } catch {
    throw new Error(`${column} must be an ISO 8601 date or datetime, got '${raw}'`);
  }
}

function email(row: Row, column: string): string {
  const raw = row[column] ?? "";
  if (raw === "") throw new Error(`${column} is required`);
  return normalizeEmail(raw);
}

function checkCompletion(assignedAt: Date, completedAt: Date | null): void {
  if (completedAt !== null && completedAt < assignedAt) {
    throw new Error("completed_at cannot be before assigned_at");
  }
}

class Collector {
  readonly report: ImportReport;

  constructor(kind: string) {
    this.report = { kind, rows: 0, imported: 0, skipped: 0, errors: [], warnings: [] };
  }

  each(rows: Row[], handle: (line: number, row: Row) => void): void {
    rows.forEach((row, index) => {
      const line = index + 2;
      this.report.rows += 1;
      try {
        handle(line, row);
        this.report.imported += 1;
      } catch (error) {
        this.report.skipped += 1;
        if (this.report.errors.length < MAX_REPORTED_ERRORS) {
          this.report.errors.push({ line, message: error instanceof Error ? error.message : String(error) });
        }
      }
    });
  }

  warn(line: number, message: string): void {
    if (this.report.warnings.length < MAX_REPORTED_ERRORS) this.report.warnings.push({ line, message });
  }
}

interface PersonInput {
  email: string;
  name: string;
  title: string;
  team: string;
  managerEmail: string | null;
  keepManager: boolean;
}

interface AssignmentInput {
  email: string;
  source: string;
  externalId: string;
  title: string;
  kind: string;
  defaultKind: string;
  assignedAt: Date;
  dueAt: Date | null;
  completedAt: Date | null;
}

async function directoryEmails(db: Db): Promise<Set<string>> {
  const rows = await db.query<{ email: string }>("select email from people");
  return new Set(rows.map((row) => row.email));
}

function knownPerson(directory: Set<string>, row: Row): string {
  const address = email(row, "email");
  if (!directory.has(address)) {
    throw new Error(`${address} is not in the HRIS directory; import HRIS first`);
  }
  return address;
}

async function writePeople(db: Db, people: PersonInput[]): Promise<void> {
  const upsert = async (batch: PersonInput[], updateManager: boolean) => {
    if (batch.length === 0) return;
    await db.query(
      `insert into people (email, name, title, team, manager_email)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
       on conflict (email) do update set
         name = excluded.name,
         title = excluded.title,
         team = excluded.team
         ${updateManager ? ", manager_email = excluded.manager_email" : ""}`,
      [
        batch.map((p) => p.email),
        batch.map((p) => p.name),
        batch.map((p) => p.title),
        batch.map((p) => p.team),
        batch.map((p) => p.managerEmail),
      ],
    );
  };
  await upsert(people.filter((p) => !p.keepManager), true);
  await upsert(people.filter((p) => p.keepManager), false);
}

function mergeAssignments(inputs: AssignmentInput[]): AssignmentInput[] {
  const merged = new Map<string, AssignmentInput>();
  for (const input of inputs) {
    const key = JSON.stringify([input.email, input.source, input.externalId]);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...input });
      continue;
    }
    if (input.assignedAt < existing.assignedAt) existing.assignedAt = input.assignedAt;
    if (input.dueAt) existing.dueAt = input.dueAt;
    existing.completedAt ??= input.completedAt;
    if (input.title) existing.title = input.title;
    if (input.kind) existing.kind = input.kind;
  }
  return [...merged.values()];
}

async function writeAssignments(db: Db, inputs: AssignmentInput[]): Promise<void> {
  const rows = mergeAssignments(inputs);
  if (rows.length === 0) return;

  const trainings = new Map<string, AssignmentInput>();
  for (const row of rows) {
    const key = JSON.stringify([row.source, row.externalId]);
    const existing = trainings.get(key);
    if (!existing) trainings.set(key, { ...row });
    else {
      if (row.title) existing.title = row.title;
      if (row.kind) existing.kind = row.kind;
    }
  }
  const training = [...trainings.values()];
  const sources = training.map((t) => t.source);
  const externalIds = training.map((t) => t.externalId);
  await db.query(
    `insert into trainings (source, external_id, title, kind)
     select * from unnest($1::text[], $2::text[], $3::text[], $4::text[])
     on conflict (source, external_id) do nothing`,
    [sources, externalIds, training.map((t) => t.title || t.externalId), training.map((t) => t.kind || t.defaultKind)],
  );
  await db.query(
    `update trainings set
       title = case when r.title <> '' then r.title else trainings.title end,
       kind = case when r.kind <> '' then r.kind else trainings.kind end
     from unnest($1::text[], $2::text[], $3::text[], $4::text[]) as r(source, external_id, title, kind)
     where trainings.source = r.source and trainings.external_id = r.external_id`,
    [sources, externalIds, training.map((t) => t.title), training.map((t) => t.kind)],
  );
  await db.query(
    `insert into assignments (person_id, training_id, assigned_at, due_at, completed_at)
     select p.id, t.id, a.assigned_at, a.due_at, a.completed_at
     from unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[], $5::timestamptz[], $6::timestamptz[])
       as a(email, source, external_id, assigned_at, due_at, completed_at)
     join people p on p.email = a.email
     join trainings t on t.source = a.source and t.external_id = a.external_id
     on conflict (person_id, training_id) do update set
       assigned_at = least(assignments.assigned_at, excluded.assigned_at),
       due_at = coalesce(excluded.due_at, assignments.due_at),
       completed_at = coalesce(assignments.completed_at, excluded.completed_at)`,
    [
      rows.map((r) => r.email),
      rows.map((r) => r.source),
      rows.map((r) => r.externalId),
      rows.map((r) => r.assignedAt),
      rows.map((r) => r.dueAt),
      rows.map((r) => r.completedAt),
    ],
  );
}

const CHAIN_SEPARATOR = " > ";

/** The leader each person sits under, found from the reporting chains shared by the whole file. */
function chainTeams(rows: Row[]): (string | null)[] {
  const chains = rows.map((row) =>
    (row.chain ?? "")
      .split(CHAIN_SEPARATOR)
      .map((part) => part.trim())
      .filter(Boolean),
  );
  const shared = chains.filter((chain) => chain.length > 0);
  if (shared.length === 0) return rows.map(() => null);
  let prefix = shared[0].length;
  for (const chain of shared) {
    let i = 0;
    while (i < prefix && i < chain.length && chain[i] === shared[0][i]) i += 1;
    prefix = i;
  }
  return chains.map((chain) => (chain[prefix] ? `${chain[prefix]}'s org` : null));
}

async function importHris(db: Db, rows: Row[], collector: Collector): Promise<void> {
  const fileTeams = "team" in (rows[0] ?? {}) ? null : chainTeams(rows);
  const parsed: { line: number; person: PersonInput; managerName: string }[] = [];
  collector.each(rows, (line, row) => {
    const address = email(row, "email");
    const name = text(row, "name", true);
    const managerEmail = row.manager_email ? normalizeEmail(row.manager_email) : null;
    if (managerEmail === address) throw new Error("manager_email cannot be the same as email");
    const index = line - 2;
    parsed.push({
      line,
      managerName: managerEmail ? "" : text(row, "manager_name"),
      person: {
        email: address,
        name,
        title: text(row, "title"),
        team: text(row, "team") || fileTeams?.[index] || "",
        managerEmail,
        keepManager: false,
      },
    });
  });

  const needsLookup = parsed.some((entry) => entry.managerName !== "");
  if (needsLookup) {
    const byName = new Map<string, Set<string>>();
    const remember = (name: string, address: string) => {
      const key = name.trim().toLowerCase();
      byName.set(key, (byName.get(key) ?? new Set()).add(address));
    };
    for (const row of await db.query<{ email: string; name: string }>("select email, name from people")) {
      remember(row.name, row.email);
    }
    for (const { person } of parsed) remember(person.name, person.email);

    for (const entry of parsed) {
      if (entry.managerName === "") continue;
      const matches = byName.get(entry.managerName.toLowerCase());
      if (matches?.size === 1) {
        const [manager] = matches;
        if (manager === entry.person.email) {
          collector.warn(entry.line, `${entry.person.name} is listed as their own manager; the reporting line was left unchanged`);
          entry.person.keepManager = true;
        } else {
          entry.person.managerEmail = manager;
        }
      } else {
        const why = matches ? "matches more than one person" : "is not in this file or the directory";
        collector.warn(
          entry.line,
          `Manager "${entry.managerName}" ${why}, so ${entry.person.name}'s reporting line was left unchanged. ` +
            "Add the manager as a row with their email and re-import.",
        );
        entry.person.keepManager = true;
      }
    }
  }

  const people = new Map<string, PersonInput>();
  for (const { person } of parsed) people.set(person.email, person);
  await writePeople(db, [...people.values()]);
}

async function importAssignments(db: Db, rows: Row[], collector: Collector): Promise<void> {
  const directory = await directoryEmails(db);
  const inputs: AssignmentInput[] = [];
  collector.each(rows, (_line, row) => {
    const source = text(row, "source", true).toLowerCase();
    if (!(ASSIGNMENT_SOURCES as readonly string[]).includes(source)) {
      throw new Error(`source must be one of: ${ASSIGNMENT_SOURCES.join(", ")}`);
    }
    const externalId = text(row, "external_id", true);
    const address = knownPerson(directory, row);
    const assignedAt = timestamp(row, "assigned_at", true) as Date;
    const dueAt = timestamp(row, "due_at");
    const completedAt = timestamp(row, "completed_at");
    checkCompletion(assignedAt, completedAt);
    inputs.push({
      email: address,
      source,
      externalId,
      title: text(row, "title"),
      kind: text(row, "kind"),
      defaultKind: "course",
      assignedAt,
      dueAt,
      completedAt,
    });
  });
  await writeAssignments(db, inputs);
}

async function importZoom(db: Db, rows: Row[], collector: Collector): Promise<void> {
  const directory = await directoryEmails(db);
  const now = new Date();
  const inputs: AssignmentInput[] = [];
  collector.each(rows, (_line, row) => {
    const meetingId = text(row, "meeting_id", true);
    const address = knownPerson(directory, row);
    const attendedAt = timestamp(row, "attended_at");
    const assignedAt = timestamp(row, "assigned_at") ?? attendedAt ?? now;
    checkCompletion(assignedAt, attendedAt);
    inputs.push({
      email: address,
      source: "zoom",
      externalId: meetingId,
      title: text(row, "meeting_title"),
      kind: "live_session",
      defaultKind: "live_session",
      assignedAt,
      dueAt: null,
      completedAt: attendedAt,
    });
  });
  await writeAssignments(db, inputs);
}

const IMPORTERS: Record<ImportKind, (db: Db, rows: Row[], collector: Collector) => Promise<void>> = {
  hris: importHris,
  assignments: importAssignments,
  zoom: importZoom,
};

export function isImportKind(value: string): value is ImportKind {
  return (IMPORT_KINDS as readonly string[]).includes(value);
}

export async function runImport(database: Database, kind: string, content: Uint8Array): Promise<ImportReport> {
  if (!isImportKind(kind)) throw new ImportFormatError(`Unknown import type: ${kind}`);
  const rows = readRows(kind, content);
  const collector = new Collector(kind);
  await database.transaction((tx) => IMPORTERS[kind](tx, rows, collector));
  return collector.report;
}
