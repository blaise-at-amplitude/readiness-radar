import type { Db } from "./db";
import type { AssignmentRow } from "./metrics";

export interface PersonRecord {
  email: string;
  name: string;
  title: string;
  team: string;
  manager_email: string | null;
}

export async function loadPeople(db: Db, emails?: string[]): Promise<PersonRecord[]> {
  if (emails === undefined) {
    return db.query<PersonRecord>(
      "select email, name, title, team, manager_email from people order by name, email",
    );
  }
  return db.query<PersonRecord>(
    "select email, name, title, team, manager_email from people where email = any($1::text[]) order by name, email",
    [emails],
  );
}

interface AssignmentRecord {
  email: string;
  team: string;
  source: string;
  external_id: string;
  title: string;
  kind: string;
  assigned_at: Date;
  due_at: Date | null;
  completed_at: Date | null;
}

export async function loadAssignments(db: Db, emails?: string[]): Promise<AssignmentRow[]> {
  const filter = emails === undefined ? "" : "where p.email = any($1::text[])";
  const rows = await db.query<AssignmentRecord>(
    `select p.email, p.team, t.source, t.external_id, t.title, t.kind, a.assigned_at, a.due_at, a.completed_at
     from assignments a
     join people p on p.id = a.person_id
     join trainings t on t.id = a.training_id
     ${filter}`,
    emails === undefined ? [] : [emails],
  );
  return rows.map((row) => ({
    email: row.email,
    team: row.team,
    source: row.source,
    externalId: row.external_id,
    title: row.title,
    kind: row.kind,
    assignedAt: new Date(row.assigned_at),
    dueAt: row.due_at ? new Date(row.due_at) : null,
    completedAt: row.completed_at ? new Date(row.completed_at) : null,
  }));
}

export async function reportsOf(db: Db, email: string): Promise<string[]> {
  const rows = await db.query<{ email: string }>(
    "select email from people where manager_email = $1 order by email",
    [email],
  );
  return rows.map((row) => row.email);
}

export async function findPerson(db: Db, email: string): Promise<PersonRecord | null> {
  const rows = await db.query<PersonRecord>(
    "select email, name, title, team, manager_email from people where email = $1",
    [email],
  );
  return rows[0] ?? null;
}

export async function countPeople(db: Db): Promise<number> {
  const rows = await db.query<{ count: string | number }>("select count(*) as count from people");
  return Number(rows[0]?.count ?? 0);
}
