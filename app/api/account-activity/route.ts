import { ensureDatabase } from "../../../db/bootstrap";
import { canViewAccountActivity } from "../../account-activity-access";
import { readAccountActivity } from "../../account-activity-server";
import { getPortalDepartment } from "../../department-portal";
import { permissionsForEmail } from "../../server-permissions";

const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const largestActivityId = BigInt("9223372036854775807");

export async function GET(request: Request) {
  const email = request.headers.get("oai-authenticated-user-email");
  if (!email) return Response.json({ error: "Sign in to continue." }, { status: 401, headers });

  try {
    const department = await getPortalDepartment();
    if (department.isolated || !canViewAccountActivity(await permissionsForEmail(email, await ensureDatabase()))) {
      return Response.json({ error: "Account Activity access is required." }, { status: 403, headers });
    }
    const before = new URL(request.url).searchParams.get("before");
    if (before !== null && (!/^[1-9]\d{0,18}$/.test(before) || BigInt(before) > largestActivityId)) {
      return Response.json({ error: "That page is unavailable. Return to the newest activity." }, { status: 400, headers });
    }
    return Response.json(await readAccountActivity(department, before), { headers });
  } catch {
    return Response.json({ error: "Account activity could not be loaded." }, { status: 503, headers });
  }
}
