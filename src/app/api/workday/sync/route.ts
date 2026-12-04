import { route } from "@/server/http";
import { workdaySync } from "@/server/services";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = route(({ db, viewer }) => workdaySync(db, viewer), { write: true });
