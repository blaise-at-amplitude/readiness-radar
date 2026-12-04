import { beforeEach, describe, expect, it } from "vitest";

import type { Database } from "../src/server/db";
import { HttpError } from "../src/server/http";
import { resolveViewer } from "../src/server/rbac";
import { benchmark, dashboard, importCsv, personDetail } from "../src/server/services";
import { ADA, BO, CY, DEE, ELI, HRIS, MIA, bytes, loadedDatabase, viewerFor } from "./helpers";

const NOW = new Date("2026-06-01T00:00:00Z");
let db: Database;

beforeEach(async () => {
  db = await loadedDatabase();
});

const fail = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as HttpError;
  }
  throw new Error("expected the request to fail");
};

describe("roles come from the directory", () => {
  it("makes configured admins admins, people with reports managers, and the rest employees", async () => {
    expect((await viewerFor(db, ADA, true)).role).toBe("admin");
    const mia = await viewerFor(db, MIA);
    expect(mia.role).toBe("manager");
    expect(mia.directReportEmails.size).toBe(2);
    expect((await viewerFor(db, BO)).role).toBe("employee");
  });

  it("refuses people who are not in the directory, unless they are admins", async () => {
    expect(await resolveViewer(db, { email: "stranger@example.com", displayName: "", isAdmin: false })).toBeNull();
    const admin = await resolveViewer(db, { email: "owner@example.com", displayName: "Owner", isAdmin: true });
    expect(admin).toMatchObject({ role: "admin", name: "Owner" });
  });
});

describe("dashboard", () => {
  it("covers a manager's own row and direct reports only", async () => {
    const body = await dashboard(db, await viewerFor(db, MIA), NOW);
    expect(body.scope).toBe("team");
    expect(new Set(body.people.map((p) => p.email))).toEqual(new Set([MIA, BO, CY]));
  });

  it("reports completion, overdue and time to complete", async () => {
    const body = await dashboard(db, await viewerFor(db, MIA), NOW);
    const bo = body.people.find((p) => p.email === BO)!;
    expect(bo.relationship).toBe("direct_report");
    expect(bo.stats).toEqual({
      assigned: 2,
      completed: 1,
      overdue: 1,
      completion_rate: 0.5,
      median_days_to_complete: 2,
    });
  });

  it("shows employees only themselves and admins everyone", async () => {
    const employee = await dashboard(db, await viewerFor(db, BO), NOW);
    expect(employee.scope).toBe("self");
    expect(employee.people.map((p) => p.email)).toEqual([BO]);
    const admin = await dashboard(db, await viewerFor(db, ADA, true), NOW);
    expect(admin.scope).toBe("company");
    expect(admin.people).toHaveLength(6);
  });
});

describe("person detail", () => {
  it("lets a manager open a direct report but not someone outside the team", async () => {
    const mia = await viewerFor(db, MIA);
    const bo = await personDetail(db, mia, BO, NOW);
    expect(Object.fromEntries(bo.assignments.map((a) => [a.external_id, a.status]))).toEqual({
      "pm-101": "completed",
      onboard: "overdue",
    });
    expect((await fail(personDetail(db, mia, ELI, NOW))).status).toBe(404);
    expect((await fail(personDetail(db, await viewerFor(db, BO), CY, NOW))).status).toBe(404);
    expect((await fail(personDetail(db, mia, "not-an-email", NOW))).status).toBe(404);
  });
});

describe("benchmark", () => {
  it("is company-wide for managers", async () => {
    const body = await benchmark(db, await viewerFor(db, MIA), NOW);
    expect(new Set(body.people.map((p) => p.email))).toEqual(new Set([ADA, MIA, BO, CY, DEE, ELI]));
    expect(body.company).toMatchObject({ assigned: 4, completed: 2 });
    expect(new Set(body.teams.map((t) => t.team))).toEqual(new Set(["Enablement", "Sales Engineering"]));
    expect(Object.keys(body.by_source)).toEqual(["spekit", "yoodli"]);
  });

  it("ranks people with a completion rate first, best first", async () => {
    const body = await benchmark(db, await viewerFor(db, MIA), NOW);
    const rates = body.people.map((p) => p.stats.completion_rate);
    expect(rates.slice(0, 2)).toEqual([1, 0.5]);
    expect(rates.slice(-3)).toEqual([null, null, null]);
  });

  it("is hidden from employees", async () => {
    expect((await fail(benchmark(db, await viewerFor(db, BO), NOW))).status).toBe(403);
  });
});

describe("imports", () => {
  const file = (text: string) => ({ size: text.length, bytes: async () => bytes(text) });

  it("are limited to admins", async () => {
    expect((await fail(importCsv(db, await viewerFor(db, MIA), "hris", file(HRIS)))).status).toBe(403);
    const report = await importCsv(db, await viewerFor(db, ADA, true), "hris", file(HRIS));
    expect(report.imported).toBe(6);
  });

  it("reject unknown kinds, missing files, oversized files and bad CSV", async () => {
    const admin = await viewerFor(db, ADA, true);
    expect((await fail(importCsv(db, admin, "nope", file("a\n")))).status).toBe(404);
    expect((await fail(importCsv(db, admin, "hris", null))).status).toBe(400);
    expect((await fail(importCsv(db, admin, "hris", { size: 6 * 1024 * 1024, bytes: async () => bytes("") }))).status).toBe(413);
    const bad = await fail(importCsv(db, admin, "zoom", file("foo\n1\n")));
    expect(bad.status).toBe(400);
    expect(bad.message).toContain("meeting_id");
  });
});
