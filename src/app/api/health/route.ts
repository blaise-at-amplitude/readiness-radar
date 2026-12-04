import { json } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = () => json({ status: "ok" });
