import { z } from "zod";
import { ensureDatabase } from "../../../../db/bootstrap";
import {
  verifyPushRequest,
  sameOriginInventoryRequest,
  sessionFailureResponse,
} from "../../../lib/inventory-session";
import { getPortalDepartment } from "../../../department-portal";
import { departmentId } from "../../../scheduling/push-policy";
import { requestOptions } from "../../../scheduling/lib/request-alerts";
import {
  readSettings,
  saveSettings,
} from "../../../scheduling/request-delivery";
export const dynamic = "force-dynamic";
const schema = z
  .object({
    options: requestOptions,
    version: z.union([z.string().uuid(), z.literal("")]),
  })
  .strict();
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store, private" },
  });
async function handle(req: Request) {
  try {
    if (
      req.method === "POST" &&
      (!sameOriginInventoryRequest(req) ||
        !req.headers.get("content-type")?.startsWith("application/json"))
    )
      return reply({ error: "Open Scheduling in the portal." }, 403);
    const session = await verifyPushRequest(req);
    if (!session.ok) return sessionFailureResponse(session);
    const { user, department, grants } = session.context;
    if (
      department.id !== departmentId ||
      (await getPortalDepartment()).id !== departmentId ||
      !grants.includes("scheduling.manage") ||
      !z.string().uuid().safeParse(user.id).success
    )
      return reply({ error: "Scheduling admin access required." }, 403);
    const db = await ensureDatabase();
    if (req.method === "POST") {
      const parsed = schema.safeParse(await req.json().catch(() => null));
      if (!parsed.success)
        return reply({ error: "Check your selections." }, 422);
      const result = await saveSettings(
        db,
        user.id,
        user.email,
        parsed.data.version,
        parsed.data.options,
      );
      if (result === "conflict")
        return reply(
          { error: "Your settings changed elsewhere. Reload before saving." },
          409,
        );
      if (result === "consent")
        return reply(
          {
            error:
              "Check your mobile number and opt in under My schedule → Reminders first.",
          },
          422,
        );
    }
    return reply(await readSettings(db, user.id, user.email));
  } catch {
    return reply(
      { error: "Could not verify your saved alerts. Reload to check them." },
      503,
    );
  }
}
export const GET = handle;
export const POST = handle;
