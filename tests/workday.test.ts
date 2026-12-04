import { beforeEach, describe, expect, it } from "vitest";

import { workdaySettings, type WorkdaySettings } from "../src/server/config";
import type { Database } from "../src/server/db";
import { HttpError } from "../src/server/http";
import { workdaySync, workdayStatus } from "../src/server/services";
import { WorkdayError, mapPeople, reportUrl, selectSubtree, syncWorkday, type FetchLike } from "../src/server/workday";
import { freshDatabase, viewerFor, ADA, HRIS, bytes } from "./helpers";
import { runImport } from "../src/server/importers";

const REPORT = "https://wd.example.com/ccx/service/customreport2/acme/isu/Readiness_Org";

const settings = (overrides: Partial<WorkdaySettings> = {}): WorkdaySettings => ({
  reportUrl: REPORT,
  username: "isu_radar",
  password: "s3cret-pass",
  rootEmail: "nate@example.com",
  depth: "all",
  fieldNames: { email: "email", name: "name", title: "title", team: "team", manager_email: "manager_email" },
  ...overrides,
});

const entry = (email: string, name: string, manager = "") => ({
  email,
  name,
  title: "Role",
  team: "Org",
  manager_email: manager,
});

const ORG = [
  entry("nate@example.com", "Nate", "boss@example.com"),
  entry("boss@example.com", "Boss"),
  entry("vp@example.com", "Vp", "nate@example.com"),
  entry("ic@example.com", "Ic", "vp@example.com"),
  entry("elsewhere@example.com", "Elsewhere", "boss@example.com"),
];

function reply(body: unknown, status = 200): FetchLike & { calls: { url: string; init?: RequestInit }[] } {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return Object.assign(fn, { calls });
}

let db: Database;
beforeEach(async () => {
  db = await freshDatabase();
});

describe("connecting", () => {
  it("sends basic auth and asks for JSON while keeping other query parameters", async () => {
    const fetcher = reply({ Report_Entry: ORG });
    await syncWorkday(db, settings({ reportUrl: `${REPORT}?Include=1` }), fetcher);
    const { url, init } = fetcher.calls[0];
    expect(new URL(url).searchParams.get("format")).toBe("json");
    expect(new URL(url).searchParams.get("Include")).toBe("1");
    const header = ((init as RequestInit).headers as Record<string, string>).Authorization;
    expect(Buffer.from(header.replace("Basic ", ""), "base64").toString()).toBe("isu_radar:s3cret-pass");
  });

  it("refuses a report address that is not https", () => {
    expect(() => reportUrl("http://wd.example.com/report")).toThrow(/https/);
    expect(() => reportUrl("not a url")).toThrow(/https/);
  });
});

describe("choosing who to pull", () => {
  const { people } = mapPeople(ORG, settings().fieldNames);

  it("pulls the root and everyone beneath, at every level", () => {
    const emails = selectSubtree(people, "nate@example.com", "all").map((p) => p.email);
    expect(emails.sort()).toEqual(["ic@example.com", "nate@example.com", "vp@example.com"]);
  });

  it("can stop at direct reports", () => {
    const emails = selectSubtree(people, "nate@example.com", "direct").map((p) => p.email);
    expect(emails.sort()).toEqual(["nate@example.com", "vp@example.com"]);
  });

  it("survives a reporting loop", () => {
    const loop = mapPeople([entry("a@example.com", "A", "b@example.com"), entry("b@example.com", "B", "a@example.com")], settings().fieldNames);
    expect(selectSubtree(loop.people, "a@example.com", "all")).toHaveLength(2);
  });

  it("explains a root that is not in the report", () => {
    expect(() => selectSubtree(people, "missing@example.com", "all")).toThrow(/not found in the Workday report/);
  });

  it("reads reference fields by their display name and honors custom column names", () => {
    const rows = [
      {
        Work_Email: "z@example.com",
        Legal_Name: "Zed",
        Job: { Descriptor: "Engineer", ID: [] },
        Org: [{ Descriptor: "Platform" }],
        Mgr: "BOSS@example.com",
      },
      { Work_Email: "bad", Legal_Name: "No Email" },
    ];
    const names = { email: "Work_Email", name: "Legal_Name", title: "Job", team: "Org", manager_email: "Mgr" };
    const mapped = mapPeople(rows, names);
    expect(mapped.unreadable).toBe(1);
    expect(mapped.people).toEqual([
      { email: "z@example.com", name: "Zed", title: "Engineer", team: "Platform", manager_email: "boss@example.com" },
    ]);
  });
});

describe("syncing", () => {
  it("loads the organization with manager links, and repeating it changes nothing", async () => {
    const fetcher = reply({ Report_Entry: ORG });
    const first = await syncWorkday(db, settings(), fetcher);
    expect(first).toMatchObject({ fetched: 5, selected: 3, unreadableRows: 0 });
    expect(first.report).toMatchObject({ imported: 3, skipped: 0 });
    await syncWorkday(db, settings(), fetcher);
    const rows = await db.query<{ email: string; manager_email: string | null }>(
      "select email, manager_email from people order by email",
    );
    expect(rows).toEqual([
      { email: "ic@example.com", manager_email: "vp@example.com" },
      { email: "nate@example.com", manager_email: "boss@example.com" },
      { email: "vp@example.com", manager_email: "nate@example.com" },
    ]);
  });

  it("never removes people who are already loaded", async () => {
    await runImport(db, "hris", bytes(HRIS));
    await syncWorkday(db, settings(), reply({ Report_Entry: ORG }));
    expect((await db.query("select 1 from people")).length).toBe(9);
  });

  it("explains missing settings and an invalid root email", async () => {
    await expect(syncWorkday(db, settings({ password: "", username: "" }))).rejects.toThrow(
      /Missing: RADAR_WORKDAY_USERNAME, RADAR_WORKDAY_PASSWORD/,
    );
    await expect(syncWorkday(db, settings({ rootEmail: "nate" }))).rejects.toThrow(/valid email/);
  });
});

describe("when Workday fails", () => {
  const cases: [number, RegExp][] = [
    [401, /rejected the credentials/],
    [403, /rejected the credentials/],
    [404, /HTTP 404/],
    [500, /HTTP 500/],
  ];

  it.each(cases)("explains HTTP %i without leaking the password", async (status, message) => {
    const error = await syncWorkday(db, settings(), reply("denied s3cret-pass", status)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WorkdayError);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message).not.toContain("s3cret-pass");
  });

  it("reports an unreachable Workday and a non-JSON answer", async () => {
    const unreachable: FetchLike = async () => {
      throw new TypeError("fetch failed: s3cret-pass");
    };
    const down = (await syncWorkday(db, settings(), unreachable).catch((e: unknown) => e)) as Error;
    expect(down.message).toMatch(/Could not reach Workday/);
    expect(down.message).not.toContain("s3cret-pass");
    await expect(syncWorkday(db, settings(), reply("<html></html>"))).rejects.toThrow(/did not return JSON/);
    await expect(syncWorkday(db, settings(), reply({ nothing: true }))).rejects.toThrow(/Report_Entry/);
  });
});

describe("admin endpoints", () => {
  it("are limited to admins", async () => {
    await runImport(db, "hris", bytes(HRIS));
    const mia = await viewerFor(db, "mia@example.com");
    expect(() => workdayStatus(mia)).toThrow(HttpError);
    await expect(workdaySync(db, mia)).rejects.toMatchObject({ status: 403 });
  });

  it("report status without exposing secrets", async () => {
    await runImport(db, "hris", bytes(HRIS));
    const admin = await viewerFor(db, ADA, true);
    const previous = { ...process.env };
    Object.assign(process.env, {
      RADAR_WORKDAY_REPORT_URL: REPORT,
      RADAR_WORKDAY_USERNAME: "isu_radar",
      RADAR_WORKDAY_PASSWORD: "s3cret-pass",
      RADAR_WORKDAY_ROOT_EMAIL: "Nate@Example.com",
    });
    try {
      const status = workdayStatus(admin);
      expect(status).toEqual({ configured: true, missing: [], root_email: "nate@example.com", depth: "all" });
      expect(JSON.stringify(status)).not.toContain("s3cret-pass");
      const synced = await workdaySync(db, admin, reply({ Report_Entry: ORG }));
      expect(synced).toMatchObject({ fetched: 5, selected: 3, imported: 3, skipped: 0 });
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
      Object.assign(process.env, previous);
    }
  });

  it("surfaces Workday failures with their status", async () => {
    const admin = await viewerFor(await seeded(), ADA, true);
    const previous = { ...process.env };
    Object.assign(process.env, {
      RADAR_WORKDAY_REPORT_URL: REPORT,
      RADAR_WORKDAY_USERNAME: "u",
      RADAR_WORKDAY_PASSWORD: "p",
      RADAR_WORKDAY_ROOT_EMAIL: "nate@example.com",
    });
    try {
      await expect(workdaySync(db, admin, reply("no", 401))).rejects.toMatchObject({ status: 502 });
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
      Object.assign(process.env, previous);
    }
  });

  it("reads settings from the environment", () => {
    const loaded = workdaySettings({
      RADAR_WORKDAY_DEPTH: "Direct",
      RADAR_WORKDAY_FIELD_EMAIL: "Work_Email",
      RADAR_WORKDAY_ROOT_EMAIL: " Nate@Example.com ",
    });
    expect(loaded).toMatchObject({ depth: "direct", rootEmail: "nate@example.com" });
    expect(loaded.fieldNames.email).toBe("Work_Email");
    expect(loaded.fieldNames.name).toBe("name");
  });

  async function seeded(): Promise<Database> {
    await runImport(db, "hris", bytes(HRIS));
    return db;
  }
});
