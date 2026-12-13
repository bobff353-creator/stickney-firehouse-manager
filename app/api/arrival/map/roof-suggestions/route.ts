import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  handle,
  body,
  identity,
  json,
  HttpError,
} from "@/app/arrival/lib/server";
import { lookupRoofs, type Catalog } from "@/app/arrival/lib/roof-lookup";
import review from "@/app/arrival/lib/reviewed-roofs.json";
import { z } from "zod";
let catalog: Catalog | undefined;
const location = z.object({
  address: z.string().max(500),
  city: z.string().max(150),
  region: z.string().max(100),
  latitude: z.string().max(25),
  longitude: z.string().max(25),
});
export async function POST(req: Request) {
  return handle(async () => {
    await identity(req, "field_preplans.edit");
    const parsed = location.safeParse(await body(req));
    if (!parsed.success)
      throw new HttpError(422, "Check the building address.");
    catalog ??= JSON.parse(
      readFileSync(
        join(process.cwd(), "app/arrival/lib/area-roofs.json"),
        "utf8",
      ),
    ) as Catalog;
    return json(lookupRoofs(catalog, parsed.data, review));
  });
}
