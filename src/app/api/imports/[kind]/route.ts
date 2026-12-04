import { HttpError, route } from "@/server/http";
import { importCsv } from "@/server/services";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ request, db, viewer, params }) => {
    let file: FormDataEntryValue | null = null;
    try {
      file = (await request.formData()).get("file");
    } catch {
      throw new HttpError(400, "Upload the CSV as form data with a \"file\" field.");
    }
    return importCsv(db, viewer, params.kind, file instanceof File ? file : null);
  },
  { write: true },
);
