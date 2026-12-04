import { route } from "@/server/http";
import { personDetail } from "@/server/services";

export const dynamic = "force-dynamic";

export const GET = route(({ db, viewer, params }) => personDetail(db, viewer, params.email));
