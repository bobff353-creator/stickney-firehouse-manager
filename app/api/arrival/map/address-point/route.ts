import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { body, handle, identity, json, HttpError } from "@/app/arrival/lib/server";
import { exactAddressPoint, type Catalog } from "@/app/arrival/lib/roof-lookup";
import review from "@/app/arrival/lib/reviewed-roofs.json";

let catalog: Catalog | undefined;
const site = z.object({
  address: z.string().max(500),
  city: z.string().max(150),
  region: z.string().max(100),
});

export async function POST(req: Request) {
  return handle(async () => {
    await identity(req);
    const parsed = site.safeParse(await body(req));
    if (!parsed.success) throw new HttpError(422, "Check the building address.");
    catalog ??= JSON.parse(readFileSync(
      join(process.cwd(), "app/arrival/lib/area-roofs.json"), "utf8",
    )) as Catalog;
    return json({ point: exactAddressPoint(catalog, parsed.data, review) });
  });
}
