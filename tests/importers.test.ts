import { beforeEach, describe, expect, it } from "vitest";

import type { Database } from "../src/server/db";
import { ImportFormatError, runImport } from "../src/server/importers";
import { bytes, freshDatabase } from "./helpers";

const HRIS = `email,name,title,team,manager_email
ada@example.com,Ada Lovelace,Director,Growth,
bo@example.com,Bo Chen,Analyst,Growth,ada@example.com
`;

let db: Database;

beforeEach(async () => {
  db = await freshDatabase();
});

async function completedAt(email: string, externalId: string): Promise<Date | null> {
  const rows = await db.query<{ completed_at: Date | null }>(
    `select a.completed_at from assignments a
     join people p on p.id = a.person_id join trainings t on t.id = a.training_id
     where p.email = $1 and t.external_id = $2`,
    [email, externalId],
  );
  return rows[0]?.completed_at ? new Date(rows[0].completed_at) : null;
}

describe("HRIS import", () => {
  it("links direct reports by manager email", async () => {
    const report = await runImport(db, "hris", bytes(HRIS));
    expect(report).toMatchObject({ imported: 2, skipped: 0 });
    const rows = await db.query<{ manager_email: string }>("select manager_email from people where email = $1", [
      "bo@example.com",
    ]);
    expect(rows[0].manager_email).toBe("ada@example.com");
  });

  it("updates people in place and normalizes emails", async () => {
    await runImport(db, "hris", bytes(HRIS));
    await runImport(db, "hris", bytes("email,name,title\n  BO@Example.com ,Bo Chen-Park,Lead\n"));
    const rows = await db.query<{ name: string; title: string; manager_email: string | null }>(
      "select name, title, manager_email from people where email = 'bo@example.com'",
    );
    expect(rows).toEqual([{ name: "Bo Chen-Park", title: "Lead", manager_email: null }]);
    expect((await db.query("select 1 from people")).length).toBe(2);
  });

  it("rejects a person who manages themselves", async () => {
    const report = await runImport(db, "hris", bytes("email,name,manager_email\na@example.com,A,a@example.com\n"));
    expect(report.skipped).toBe(1);
    expect(report.errors[0].message).toContain("manager_email cannot be the same");
  });

  it("handles quoted commas and a byte order mark", async () => {
    const csv = '\uFEFFEmail,Name,Title\nada@example.com,"Lovelace, Ada","VP, Enablement"\n';
    await runImport(db, "hris", bytes(csv));
    const rows = await db.query<{ name: string; title: string }>("select name, title from people");
    expect(rows).toEqual([{ name: "Lovelace, Ada", title: "VP, Enablement" }]);
  });
});

describe("assignment import", () => {
  it("skips bad rows and reports each with its line number", async () => {
    await runImport(db, "hris", bytes(HRIS));
    const csv = `source,external_id,title,email,assigned_at,due_at,completed_at
yoodli,pm-101,PM basics,bo@example.com,2026-01-05,2026-02-01,2026-01-20
spekit,onboard-1,Onboarding,nobody@example.com,2026-01-05,,
slack,x,X,bo@example.com,2026-01-05,,
spekit,onboard-1,Onboarding,bo@example.com,2026-01-10,,2026-01-01
`;
    const report = await runImport(db, "assignments", bytes(csv));
    expect(report.rows).toBe(4);
    expect(report.imported).toBe(1);
    expect(report.skipped).toBe(3);
    expect(report.errors.map((error) => error.line)).toEqual([3, 4, 5]);
    expect(await completedAt("bo@example.com", "pm-101")).toEqual(new Date("2026-01-20T00:00:00Z"));
  });

  it("never clears a completion when the file is re-imported", async () => {
    await runImport(db, "hris", bytes(HRIS));
    const head = "source,external_id,email,assigned_at,completed_at\n";
    await runImport(db, "assignments", bytes(`${head}yoodli,pm-101,bo@example.com,2026-01-05,2026-01-20\n`));
    await runImport(db, "assignments", bytes(`${head}yoodli,pm-101,bo@example.com,2026-01-05,\n`));
    expect(await completedAt("bo@example.com", "pm-101")).toEqual(new Date("2026-01-20T00:00:00Z"));
  });

  it("keeps the earliest assigned date and merges duplicate rows in one file", async () => {
    await runImport(db, "hris", bytes(HRIS));
    const head = "source,external_id,title,email,assigned_at,completed_at\n";
    await runImport(
      db,
      "assignments",
      bytes(`${head}spekit,s1,,bo@example.com,2026-03-05,\nspekit,s1,Safety,bo@example.com,2026-03-01,2026-03-09\n`),
    );
    const rows = await db.query<{ assigned_at: Date; title: string }>(
      "select a.assigned_at, t.title from assignments a join trainings t on t.id = a.training_id",
    );
    expect(rows).toHaveLength(1);
    expect(new Date(rows[0].assigned_at)).toEqual(new Date("2026-03-01T00:00:00Z"));
    expect(rows[0].title).toBe("Safety");
  });

  it("keeps an existing title when a later file leaves it blank", async () => {
    await runImport(db, "hris", bytes(HRIS));
    const head = "source,external_id,title,email,assigned_at\n";
    await runImport(db, "assignments", bytes(`${head}spekit,s1,Safety,bo@example.com,2026-03-01\n`));
    await runImport(db, "assignments", bytes(`${head}spekit,s1,,bo@example.com,2026-03-01\n`));
    const rows = await db.query<{ title: string }>("select title from trainings");
    expect(rows).toEqual([{ title: "Safety" }]);
  });
});

describe("zoom import", () => {
  it("counts attendance as completion", async () => {
    await runImport(db, "hris", bytes(HRIS));
    const csv = `meeting_id,meeting_title,email,assigned_at,attended_at
m-1,Pricing deep dive,bo@example.com,2026-02-01,2026-02-03T17:05:00Z
m-1,Pricing deep dive,ada@example.com,2026-02-01,
`;
    const report = await runImport(db, "zoom", bytes(csv));
    expect(report.imported).toBe(2);
    expect(await completedAt("bo@example.com", "m-1")).toEqual(new Date("2026-02-03T17:05:00Z"));
    expect(await completedAt("ada@example.com", "m-1")).toBeNull();
    const kinds = await db.query<{ kind: string; source: string }>("select kind, source from trainings");
    expect(kinds).toEqual([{ kind: "live_session", source: "zoom" }]);
  });
});

describe("file format errors", () => {
  it("requires the columns for the import type", async () => {
    await expect(runImport(db, "zoom", bytes("email\nx@example.com\n"))).rejects.toThrow(/meeting_id/);
  });

  it("rejects files that are not UTF-8", async () => {
    const latin1 = Uint8Array.from(Buffer.from("email,name\né@example.com,Zoë\n", "latin1"));
    await expect(runImport(db, "hris", latin1)).rejects.toThrow(/UTF-8/);
  });

  it("rejects unknown import types and empty files", async () => {
    await expect(runImport(db, "nope", bytes("a\n1\n"))).rejects.toBeInstanceOf(ImportFormatError);
    await expect(runImport(db, "hris", bytes(""))).rejects.toThrow(/header/);
  });

  it("rolls back everything when the database write fails", async () => {
    await runImport(db, "hris", bytes(HRIS));
    await db.query("drop table assignments");
    await expect(
      runImport(db, "assignments", bytes("source,external_id,email,assigned_at\nyoodli,a,bo@example.com,2026-01-01\n")),
    ).rejects.toThrow();
    expect(await db.query("select 1 from trainings")).toHaveLength(0);
  });
});

describe("Workday org export format", () => {
  const EXPORT = `Full Name,Title,Reporting Level,Direct Manager,Reporting Chain,City / Location,Email
Brian Lee,VP Solutions,Direct (Level 1),Nate Crook,Sam Boss > Nate Crook > Brian Lee,New York,brian.lee@example.com
Becca Ray,Sr Manager,Indirect (Level 2),Brian Lee,Sam Boss > Nate Crook > Brian Lee > Becca Ray,Remote,becca.ray@example.com
Gina Fox,VP Sales,Direct (Level 1),Nate Crook,Sam Boss > Nate Crook > Gina Fox,London,gina.fox@example.com
`;

  it("resolves managers by name, derives each person's org, and warns about managers it cannot find", async () => {
    const report = await runImport(db, "hris", bytes(EXPORT));
    expect(report).toMatchObject({ rows: 3, imported: 3, skipped: 0 });
    expect(report.warnings.map((w) => w.line)).toEqual([2, 4]);
    expect(report.warnings[0].message).toContain("Nate Crook");

    const rows = await db.query<{ email: string; name: string; team: string; manager_email: string | null }>(
      "select email, name, team, manager_email from people order by email",
    );
    expect(rows).toEqual([
      { email: "becca.ray@example.com", name: "Becca Ray", team: "Brian Lee's org", manager_email: "brian.lee@example.com" },
      { email: "brian.lee@example.com", name: "Brian Lee", team: "Brian Lee's org", manager_email: null },
      { email: "gina.fox@example.com", name: "Gina Fox", team: "Gina Fox's org", manager_email: null },
    ]);
  });

  it("links the leader once their own row is added, and never unlinks an existing manager", async () => {
    await runImport(db, "hris", bytes(EXPORT));
    await runImport(db, "hris", bytes("email,name,title\nnate@example.com,Nate Crook,SVP\n"));
    const relinked = await runImport(db, "hris", bytes(EXPORT));
    expect(relinked.warnings).toEqual([]);
    const rows = await db.query<{ manager_email: string | null }>(
      "select manager_email from people where email = 'brian.lee@example.com'",
    );
    expect(rows[0].manager_email).toBe("nate@example.com");

    await db.query("delete from people where email = 'nate@example.com'");
    const again = await runImport(db, "hris", bytes(EXPORT));
    expect(again.warnings).toHaveLength(2);
    const kept = await db.query<{ manager_email: string | null }>(
      "select manager_email from people where email = 'brian.lee@example.com'",
    );
    expect(kept[0].manager_email).toBe("nate@example.com");
  });

  it("does not guess when two people share the manager's name", async () => {
    const csv = `Full Name,Direct Manager,Email
Pat Kim,,pat1@example.com
Pat Kim,,pat2@example.com
Ana Ruiz,Pat Kim,ana@example.com
`;
    const report = await runImport(db, "hris", bytes(csv));
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0].message).toContain("more than one person");
  });
});
