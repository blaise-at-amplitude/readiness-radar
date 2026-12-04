import { normalizeEmail } from "./util";

export const WORKDAY_FIELDS = ["email", "name", "title", "team", "manager_email"] as const;
export type WorkdayField = (typeof WORKDAY_FIELDS)[number];

export interface WorkdaySettings {
  reportUrl: string;
  username: string;
  password: string;
  rootEmail: string;
  depth: "all" | "direct";
  fieldNames: Record<WorkdayField, string>;
}

type Env = Record<string, string | undefined>;

function value(env: Env, name: string): string {
  return (env[name] ?? "").trim();
}

export function adminEmails(env: Env = process.env): Set<string> {
  const emails = new Set<string>();
  for (const raw of value(env, "RADAR_ADMIN_EMAILS").split(",")) {
    if (raw.trim() === "") continue;
    try {
      emails.add(normalizeEmail(raw));
    } catch {
      // A malformed entry grants nothing.
    }
  }
  return emails;
}

export function workdaySettings(env: Env = process.env): WorkdaySettings {
  const fieldNames = Object.fromEntries(
    WORKDAY_FIELDS.map((field) => [field, value(env, `RADAR_WORKDAY_FIELD_${field.toUpperCase()}`) || field]),
  ) as Record<WorkdayField, string>;
  return {
    reportUrl: value(env, "RADAR_WORKDAY_REPORT_URL"),
    username: value(env, "RADAR_WORKDAY_USERNAME"),
    password: env.RADAR_WORKDAY_PASSWORD ?? "",
    rootEmail: value(env, "RADAR_WORKDAY_ROOT_EMAIL").toLowerCase(),
    depth: value(env, "RADAR_WORKDAY_DEPTH").toLowerCase() === "direct" ? "direct" : "all",
    fieldNames,
  };
}

export function missingWorkdaySettings(settings: WorkdaySettings): string[] {
  const missing: string[] = [];
  if (!settings.reportUrl) missing.push("RADAR_WORKDAY_REPORT_URL");
  if (!settings.username) missing.push("RADAR_WORKDAY_USERNAME");
  if (!settings.password) missing.push("RADAR_WORKDAY_PASSWORD");
  if (!settings.rootEmail) missing.push("RADAR_WORKDAY_ROOT_EMAIL");
  return missing;
}
