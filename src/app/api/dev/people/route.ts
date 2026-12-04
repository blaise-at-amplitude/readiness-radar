import { getIdentity } from "../../../../../cursor/identity";
import { getDatabase } from "@/server/db";
import { HttpError, json } from "@/server/http";
import { devPeople } from "@/server/services";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const identity = await getIdentity(request);
    const simulated = identity.verified && identity.simulated;
    return json(await devPeople(await getDatabase(), simulated));
  } catch (error) {
    if (error instanceof HttpError) return json({ detail: error.message }, error.status);
    throw error;
  }
}
