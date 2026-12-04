import { route } from "@/server/http";
import { me } from "@/server/services";

export const dynamic = "force-dynamic";

export const GET = route(({ viewer }) => Promise.resolve(me(viewer)));
