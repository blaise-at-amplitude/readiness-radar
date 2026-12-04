import { describe, expect, it } from "vitest";

import { VIEW_AS_HEADER, WRITE_HEADER, authenticate, route } from "../src/server/http";
import { BO, loadedDatabase } from "./helpers";

// Without CURSOR_APP_ID the identity helper simulates a team-admin viewer, as it does on a dev server.

describe("authenticate", () => {
  it("honors the viewing-as header only for the simulated local viewer", async () => {
    const db = await loadedDatabase();
    const request = new Request("http://localhost/api/me", { headers: { [VIEW_AS_HEADER]: BO } });
    const { viewer } = await authenticate(request, db);
    expect(viewer).toMatchObject({ email: BO, role: "employee" });
  });

  it("does not make the simulated team admin an admin while viewing as someone else", async () => {
    const db = await loadedDatabase();
    const request = new Request("http://localhost/api/me", { headers: { [VIEW_AS_HEADER]: BO } });
    expect((await authenticate(request, db)).viewer.role).not.toBe("admin");
  });

  it("refuses a viewing-as address that is not in the directory", async () => {
    const db = await loadedDatabase();
    const request = new Request("http://localhost/api/me", { headers: { [VIEW_AS_HEADER]: "stranger@example.com" } });
    await expect(authenticate(request, db)).rejects.toMatchObject({ status: 403 });
  });

  it("treats the simulated team admin as an admin without a viewing-as header", async () => {
    const db = await loadedDatabase();
    const { viewer } = await authenticate(new Request("http://localhost/api/me"), db);
    expect(viewer).toMatchObject({ email: "dev@example.com", role: "admin" });
  });
});

describe("route", () => {
  it("rejects writes that do not carry the page's request header", async () => {
    const handler = route(async () => ({ ok: true }), { write: true });
    const without = await handler(new Request("http://localhost/api/x", { method: "POST" }));
    expect(without.status).toBe(403);
    expect(without.headers.get("cache-control")).toBe("private, no-store");
    const withHeader = await handler(
      new Request("http://localhost/api/x", { method: "POST", headers: { [WRITE_HEADER]: "1" } }),
    );
    expect(withHeader.status).toBe(200);
  });

  it("returns JSON error details", async () => {
    const handler = route(async () => {
      throw new Error("boom");
    });
    const response = await handler(new Request("http://localhost/api/x"));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ detail: "Something went wrong. Try again in a moment." });
  });
});
