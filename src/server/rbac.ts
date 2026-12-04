import type { Db } from "./db";
import { findPerson, reportsOf } from "./data";

export type Role = "employee" | "manager" | "admin";

export interface Viewer {
  email: string;
  name: string;
  role: Role;
  directReportEmails: ReadonlySet<string>;
}

export const canView = (viewer: Viewer, email: string): boolean =>
  viewer.role === "admin" || email === viewer.email || viewer.directReportEmails.has(email);

export const canViewBenchmark = (viewer: Viewer): boolean => viewer.role !== "employee";

export const canImport = (viewer: Viewer): boolean => viewer.role === "admin";

export interface Who {
  email: string;
  displayName: string;
  isAdmin: boolean;
}

/**
 * Roles come from the people directory: an admin is configured, a manager has direct reports,
 * everyone else sees only themselves. An admin who is not in the directory can still sign in so
 * they can load it.
 */
export async function resolveViewer(db: Db, who: Who): Promise<Viewer | null> {
  const person = await findPerson(db, who.email);
  if (person === null && !who.isAdmin) return null;
  const reports = await reportsOf(db, who.email);
  const role: Role = who.isAdmin ? "admin" : reports.length > 0 ? "manager" : "employee";
  return {
    email: who.email,
    name: person?.name ?? (who.displayName || who.email),
    role,
    directReportEmails: new Set(reports),
  };
}
