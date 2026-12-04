import { adminEmails, missingWorkdaySettings, workdaySettings } from "./config";
import { findPerson, loadAssignments, loadPeople, type PersonRecord } from "./data";
import type { Database, Db } from "./db";
import { HttpError } from "./http";
import {
  ImportFormatError,
  MAX_UPLOAD_BYTES,
  isImportKind,
  runImport,
  type ImportReport,
} from "./importers";
import {
  Stats,
  elapsedDays,
  statusOf,
  summarize,
  type AssignmentRow,
  type StatsOut,
} from "./metrics";
import { canImport, canView, canViewBenchmark, type Viewer } from "./rbac";
import { normalizeEmail, toIso } from "./util";
import { syncWorkday, WorkdayError, type FetchLike } from "./workday";

type Relationship = "self" | "direct_report" | "other";

export interface PersonRowOut extends PersonRecord {
  relationship: Relationship;
  stats: StatsOut;
}

const teamLabel = (team: string) => team || "Unassigned";

function rankKey(rate: number | null, name: string): [number, number, string] {
  return [rate === null ? 1 : 0, -(rate ?? 0), name];
}

function compareRank(a: [number, number, string], b: [number, number, string]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]);
}

function personRows(people: PersonRecord[], assignments: AssignmentRow[], viewer: Viewer, now: Date): PersonRowOut[] {
  const byPerson = summarize(assignments, now, (a) => a.email);
  return people.map((person) => ({
    ...person,
    relationship:
      person.email === viewer.email ? "self" : viewer.directReportEmails.has(person.email) ? "direct_report" : "other",
    stats: (byPerson.get(person.email) ?? new Stats()).toJSON(),
  }));
}

function require(allowed: boolean, detail: string): void {
  if (!allowed) throw new HttpError(403, detail);
}

export function me(viewer: Viewer) {
  return {
    email: viewer.email,
    name: viewer.name,
    role: viewer.role,
    direct_report_count: viewer.directReportEmails.size,
    can_view_benchmark: canViewBenchmark(viewer),
    can_import: canImport(viewer),
  };
}

export async function devPeople(db: Db, simulated: boolean) {
  if (!simulated) throw new HttpError(404, "Not found");
  const people = await loadPeople(db);
  const admins = adminEmails();
  const firstAdmin = people.find((person) => admins.has(person.email));
  return {
    default_email: firstAdmin?.email ?? people[0]?.email ?? "",
    people: people.map(({ email, name, title }) => ({ email, name, title })),
  };
}

export async function dashboard(db: Db, viewer: Viewer, now = new Date()) {
  let scope: "company" | "team" | "self";
  let emails: string[] | undefined;
  if (viewer.role === "admin") {
    scope = "company";
  } else if (viewer.role === "manager") {
    scope = "team";
    emails = [viewer.email, ...viewer.directReportEmails];
  } else {
    scope = "self";
    emails = [viewer.email];
  }
  const [people, assignments] = await Promise.all([loadPeople(db, emails), loadAssignments(db, emails)]);
  return { generated_at: toIso(now), scope, people: personRows(people, assignments, viewer, now) };
}

export async function benchmark(db: Db, viewer: Viewer, now = new Date()) {
  require(canViewBenchmark(viewer), "The company benchmark is available to managers and admins.");
  const [people, assignments] = await Promise.all([loadPeople(db), loadAssignments(db)]);

  const rows = personRows(people, assignments, viewer, now);
  rows.sort((a, b) => compareRank(rankKey(a.stats.completion_rate, a.name), rankKey(b.stats.completion_rate, b.name)));

  const company = new Stats();
  for (const assignment of assignments) company.add(assignment, now);
  const bySource = summarize(assignments, now, (a) => a.source);
  const byTeam = summarize(assignments, now, (a) => teamLabel(a.team));
  const headcount = new Map<string, number>();
  for (const person of people) {
    const team = teamLabel(person.team);
    headcount.set(team, (headcount.get(team) ?? 0) + 1);
  }
  const teams = [...headcount.entries()].map(([team, count]) => ({
    team,
    headcount: count,
    stats: (byTeam.get(team) ?? new Stats()).toJSON(),
  }));
  teams.sort((a, b) =>
    compareRank(rankKey(a.stats.completion_rate, a.team), rankKey(b.stats.completion_rate, b.team)),
  );

  return {
    generated_at: toIso(now),
    company: company.toJSON(),
    by_source: Object.fromEntries(
      [...bySource.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([source, stats]) => [source, stats.toJSON()]),
    ),
    teams,
    people: rows,
  };
}

export async function personDetail(db: Db, viewer: Viewer, rawEmail: string, now = new Date()) {
  const notFound = new HttpError(404, "Person not found");
  let target: string;
  try {
    target = normalizeEmail(rawEmail);
  } catch {
    throw notFound;
  }
  if (!canView(viewer, target)) throw notFound;
  const person = await findPerson(db, target);
  if (person === null) throw notFound;

  const assignments = await loadAssignments(db, [target]);
  const stats = new Stats();
  for (const assignment of assignments) stats.add(assignment, now);
  assignments.sort(
    (a, b) =>
      Number(a.completedAt !== null) - Number(b.completedAt !== null) ||
      (a.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER) ||
      a.title.localeCompare(b.title),
  );
  return {
    person,
    stats: stats.toJSON(),
    assignments: assignments.map((a) => ({
      source: a.source,
      external_id: a.externalId,
      title: a.title,
      kind: a.kind,
      assigned_at: toIso(a.assignedAt),
      due_at: toIso(a.dueAt),
      completed_at: toIso(a.completedAt),
      status: statusOf(a, now),
      days_to_complete: elapsedDays(a),
    })),
  };
}

export async function importCsv(
  database: Database,
  viewer: Viewer,
  kind: string,
  file: { size: number; bytes: () => Promise<Uint8Array> } | null,
): Promise<ImportReport> {
  require(canImport(viewer), "Only admins can import data.");
  if (!isImportKind(kind)) throw new HttpError(404, `Unknown import type: ${kind}`);
  if (file === null) throw new HttpError(400, "Choose a CSV file to import.");
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "The file is larger than 5 MB.");
  try {
    return await runImport(database, kind, await file.bytes());
  } catch (error) {
    if (error instanceof ImportFormatError) throw new HttpError(400, error.message);
    throw error;
  }
}

export function workdayStatus(viewer: Viewer) {
  require(canImport(viewer), "Only admins can manage the Workday connection.");
  const settings = workdaySettings();
  return {
    configured: missingWorkdaySettings(settings).length === 0,
    missing: missingWorkdaySettings(settings),
    root_email: settings.rootEmail || null,
    depth: settings.depth,
  };
}

export async function workdaySync(database: Database, viewer: Viewer, fetchImpl?: FetchLike) {
  require(canImport(viewer), "Only admins can sync from Workday.");
  try {
    const result = await syncWorkday(database, workdaySettings(), fetchImpl);
    return {
      fetched: result.fetched,
      unreadable_rows: result.unreadableRows,
      selected: result.selected,
      imported: result.report.imported,
      skipped: result.report.skipped,
      errors: result.report.errors,
    };
  } catch (error) {
    if (error instanceof WorkdayError) throw new HttpError(error.status, error.message);
    throw error;
  }
}
