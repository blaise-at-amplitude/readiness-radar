import { stringify } from "csv-stringify/sync";

import { WORKDAY_FIELDS, missingWorkdaySettings, type WorkdaySettings } from "./config";
import type { Database } from "./db";
import { runImport, type ImportReport } from "./importers";
import { normalizeEmail } from "./util";

const REQUEST_TIMEOUT_MS = 60_000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class WorkdayError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export interface WorkdaySyncResult {
  fetched: number;
  unreadableRows: number;
  selected: number;
  report: ImportReport;
}

export interface WorkdayPerson {
  email: string;
  name: string;
  title: string;
  team: string;
  manager_email: string;
}

export function reportUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new WorkdayError("RADAR_WORKDAY_REPORT_URL must be an https:// address.", 400);
  }
  if (parsed.protocol !== "https:") {
    throw new WorkdayError("RADAR_WORKDAY_REPORT_URL must be an https:// address.", 400);
  }
  parsed.searchParams.set("format", "json");
  return parsed.toString();
}

function textOf(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.length ? textOf(value[0]) : "";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return textOf(record.Descriptor ?? record.descriptor);
  }
  return "";
}

export async function fetchRows(
  settings: WorkdaySettings,
  fetchImpl: FetchLike = fetch,
): Promise<Record<string, unknown>[]> {
  const url = reportUrl(settings.reportUrl);
  const credentials = Buffer.from(`${settings.username}:${settings.password}`).toString("base64");

  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { Authorization: `Basic ${credentials}`, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new WorkdayError("Could not reach Workday. Check the report URL and network access.");
  }

  if (response.status === 401 || response.status === 403) {
    throw new WorkdayError("Workday rejected the credentials, or the integration user cannot read this report.");
  }
  if (response.status !== 200) {
    throw new WorkdayError(`Workday returned HTTP ${response.status} for the report.`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new WorkdayError(
      "Workday did not return JSON. Check that the report is enabled as a web service and the URL is correct.",
    );
  }
  const entries = (body as { Report_Entry?: unknown } | null)?.Report_Entry;
  if (!Array.isArray(entries)) {
    throw new WorkdayError("The Workday response had no Report_Entry rows. Check the report output.");
  }
  return entries.filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null);
}

export function mapPeople(
  rows: Record<string, unknown>[],
  fieldNames: WorkdaySettings["fieldNames"],
): { people: WorkdayPerson[]; unreadable: number } {
  const people = new Map<string, WorkdayPerson>();
  let unreadable = 0;
  for (const row of rows) {
    const values = Object.fromEntries(WORKDAY_FIELDS.map((name) => [name, textOf(row[fieldNames[name]])])) as Record<
      (typeof WORKDAY_FIELDS)[number],
      string
    >;
    let email: string;
    let manager = "";
    try {
      email = normalizeEmail(values.email);
      if (values.manager_email) manager = normalizeEmail(values.manager_email);
    } catch {
      unreadable += 1;
      continue;
    }
    if (!values.name) {
      unreadable += 1;
      continue;
    }
    people.set(email, {
      email,
      name: values.name,
      title: values.title,
      team: values.team,
      manager_email: manager === email ? "" : manager,
    });
  }
  return { people: [...people.values()], unreadable };
}

export function selectSubtree(people: WorkdayPerson[], rootEmail: string, depth: "all" | "direct"): WorkdayPerson[] {
  const byEmail = new Map(people.map((person) => [person.email, person]));
  const root = byEmail.get(rootEmail);
  if (!root) {
    throw new WorkdayError(
      `${rootEmail} was not found in the Workday report. ` +
        "Check RADAR_WORKDAY_ROOT_EMAIL and that the report includes that person.",
      422,
    );
  }
  const reports = new Map<string, string[]>();
  for (const person of people) {
    if (!person.manager_email) continue;
    reports.set(person.manager_email, [...(reports.get(person.manager_email) ?? []), person.email]);
  }

  const selected = [root];
  const seen = new Set([rootEmail]);
  let frontier = [rootEmail];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const manager of frontier) {
      for (const email of reports.get(manager) ?? []) {
        if (seen.has(email)) continue;
        seen.add(email);
        selected.push(byEmail.get(email) as WorkdayPerson);
        next.push(email);
      }
    }
    if (depth === "direct") break;
    frontier = next;
  }
  return selected;
}

function toHrisCsv(people: WorkdayPerson[]): Uint8Array {
  return Buffer.from(stringify(people, { header: true, columns: [...WORKDAY_FIELDS] }), "utf8");
}

export async function syncWorkday(
  database: Database,
  settings: WorkdaySettings,
  fetchImpl?: FetchLike,
): Promise<WorkdaySyncResult> {
  const missing = missingWorkdaySettings(settings);
  if (missing.length > 0) {
    throw new WorkdayError(`Workday is not configured. Missing: ${missing.join(", ")}.`, 400);
  }
  let rootEmail: string;
  try {
    rootEmail = normalizeEmail(settings.rootEmail);
  } catch {
    throw new WorkdayError("RADAR_WORKDAY_ROOT_EMAIL must be a valid email address.", 400);
  }
  const rows = await fetchRows(settings, fetchImpl);
  const { people, unreadable } = mapPeople(rows, settings.fieldNames);
  const selected = selectSubtree(people, rootEmail, settings.depth);
  const report = await runImport(database, "hris", toHrisCsv(selected));
  return { fetched: rows.length, unreadableRows: unreadable, selected: selected.length, report };
}
