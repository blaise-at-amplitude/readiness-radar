import { createEmbeddedDatabase, type Database } from "../src/server/db";
import { runImport } from "../src/server/importers";
import { resolveViewer, type Viewer } from "../src/server/rbac";

export const ADA = "ada@example.com";
export const MIA = "mia@example.com";
export const BO = "bo@example.com";
export const CY = "cy@example.com";
export const DEE = "dee@example.com";
export const ELI = "eli@example.com";

export const HRIS = `email,name,title,team,manager_email
ada@example.com,Ada Lovelace,VP,Enablement,
mia@example.com,Mia Chen,Manager,Enablement,ada@example.com
bo@example.com,Bo Park,Specialist,Enablement,mia@example.com
cy@example.com,Cy Ortiz,Specialist,Enablement,mia@example.com
dee@example.com,Dee Patel,Manager,Sales Engineering,ada@example.com
eli@example.com,Eli Novak,Engineer,Sales Engineering,dee@example.com
`;

export const ASSIGNMENTS = `source,external_id,title,kind,email,assigned_at,due_at,completed_at
yoodli,pm-101,PM basics,roleplay,bo@example.com,2025-01-01,2025-01-31,2025-01-03T00:00:00Z
spekit,onboard,Onboarding,content,bo@example.com,2025-01-01,2025-01-15,
spekit,onboard,Onboarding,content,cy@example.com,2025-01-01,2099-12-31,
spekit,onboard,Onboarding,content,eli@example.com,2025-01-01,2025-01-15,2025-01-02T00:00:00Z
`;

export const bytes = (text: string) => new TextEncoder().encode(text);

export async function freshDatabase(): Promise<Database> {
  return createEmbeddedDatabase();
}

export async function loadedDatabase(): Promise<Database> {
  const database = await freshDatabase();
  await runImport(database, "hris", bytes(HRIS));
  await runImport(database, "assignments", bytes(ASSIGNMENTS));
  return database;
}

export async function viewerFor(database: Database, email: string, admin = false): Promise<Viewer> {
  const viewer = await resolveViewer(database, { email, displayName: "", isAdmin: admin });
  if (!viewer) throw new Error(`${email} is not in the directory`);
  return viewer;
}
