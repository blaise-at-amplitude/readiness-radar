import { route } from "@/server/http";
import { benchmark } from "@/server/services";

export const dynamic = "force-dynamic";

export const GET = route(({ db, viewer }) => benchmark(db, viewer));
