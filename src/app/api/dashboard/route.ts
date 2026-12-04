import { route } from "@/server/http";
import { dashboard } from "@/server/services";

export const dynamic = "force-dynamic";

export const GET = route(({ db, viewer }) => dashboard(db, viewer));
