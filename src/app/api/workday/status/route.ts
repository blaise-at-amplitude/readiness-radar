import { route } from "@/server/http";
import { workdayStatus } from "@/server/services";

export const dynamic = "force-dynamic";

export const GET = route(({ viewer }) => Promise.resolve(workdayStatus(viewer)));
