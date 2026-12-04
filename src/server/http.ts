import { getIdentity, requireTeamRole, type VerifiedIdentity } from "../../cursor/identity";
import { adminEmails } from "./config";
import { countPeople } from "./data";
import { getDatabase, type Database } from "./db";
import { resolveViewer, type Viewer } from "./rbac";
import { normalizeEmail } from "./util";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const WRITE_HEADER = "x-radar-request";
export const VIEW_AS_HEADER = "x-radar-view-as";

const NO_STORE = { "cache-control": "private, no-store" };

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function person(identity: VerifiedIdentity): Extract<VerifiedIdentity, { kind: "person" }> {
  if (identity.kind !== "person") {
    throw new HttpError(403, "Readiness Radar is for signed-in people, not API keys.");
  }
  return identity;
}

async function isAdmin(db: Database, identity: VerifiedIdentity, email: string, viewingAs: boolean): Promise<boolean> {
  if (adminEmails().has(email)) return true;
  if (viewingAs) return false;
  if (identity.appVisibility === "team" && !(requireTeamRole(identity, ["admin"]) instanceof Response)) {
    return true;
  }
  // Until a directory exists nobody can be matched to a person, so the owner of a private app
  // can still sign in and load it.
  return identity.appVisibility === "private" && (await countPeople(db)) === 0;
}

export async function authenticate(request: Request, db: Database): Promise<{ viewer: Viewer; stage: string }> {
  const identity = await getIdentity(request);
  if (!identity.verified) throw new HttpError(401, "Sign in to view Readiness Radar.");
  const signedIn = person(identity);

  const viewAs = identity.simulated ? request.headers.get(VIEW_AS_HEADER) : null;
  let email: string;
  try {
    email = normalizeEmail(viewAs || signedIn.email);
  } catch {
    throw new HttpError(403, "Your account has no email address, so it cannot be matched to the people directory.");
  }

  const viewer = await resolveViewer(db, {
    email,
    displayName: viewAs ? "" : signedIn.name,
    isAdmin: await isAdmin(db, identity, email, Boolean(viewAs)),
  });
  if (viewer === null) {
    throw new HttpError(
      403,
      "Your account is not in the people directory. Ask an admin to re-run the HRIS import.",
    );
  }
  return { viewer, stage: identity.stage };
}

export interface RouteContext {
  request: Request;
  db: Database;
  viewer: Viewer;
  params: Record<string, string>;
}

interface RouteOptions {
  write?: boolean;
}

type Handler = (context: RouteContext) => Promise<Response | unknown>;
type NextContext = { params: Promise<Record<string, string | string[] | undefined>> };

export function route(handler: Handler, options: RouteOptions = {}) {
  return async (request: Request, context?: NextContext): Promise<Response> => {
    try {
      if (options.write && request.headers.get(WRITE_HEADER) !== "1") {
        throw new HttpError(403, "This request did not come from the Readiness Radar page.");
      }
      const db = await getDatabase();
      const { viewer, stage } = await authenticate(request, db);
      if (options.write && stage !== "production") {
        throw new HttpError(
          403,
          "Imports and Workday syncs are turned off on the preview copy so test traffic cannot change the live directory.",
        );
      }
      const raw = (await context?.params) ?? {};
      const params = Object.fromEntries(
        Object.entries(raw).map(([key, value]) => [key, Array.isArray(value) ? (value[0] ?? "") : (value ?? "")]),
      );
      const result = await handler({ request, db, viewer, params });
      return result instanceof Response ? result : json(result);
    } catch (error) {
      if (error instanceof HttpError) return json({ detail: error.message }, error.status);
      console.error("radar: unexpected error:", error instanceof Error ? error.message : "unknown");
      return json({ detail: "Something went wrong. Try again in a moment." }, 500);
    }
  };
}
