import {
  verifyInventoryRequest,
  sameOriginInventoryRequest,
  sessionFailureResponse,
} from "../../lib/inventory-session";
import { ensureDatabase } from "../../../db/bootstrap";
import { backgroundDatabase } from "../../background-database";
import { memberAlerts } from "../../locker/store";
import { crewCommand } from "../../crew-groups-model";
import {
  crewDeliveryConfig,
  wakeCrewNotifications,
  inspectCrewEmail,
  requestCrewEmailVerification,
} from "../../crew-notifications";
const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
async function identity(email: string) {
  return (
    (
      await (await ensureDatabase())
        .prepare("SELECT employee_id_for_login(?) AS id")
        .bind(email)
        .first<{ id: string | null }>()
    )?.id || null
  );
}
export async function GET(request: Request) {
  const session = await verifyInventoryRequest(request);
  if (!session.ok) return sessionFailureResponse(session);
  if(new URL(request.url).searchParams.get('delivery')==='check') {
    if(!session.context.grants.includes('employees.manage')) return json({error:'Employee management access is required.'},403);
    return json({email:await inspectCrewEmail(true),push:{configured:crewDeliveryConfig().push}});
  }
  try {
    const { department, user, grants } = session.context,
      employee = await identity(user.email),
      manage = grants.includes("employees.manage");
    const row = await backgroundDatabase()
      .prepare("SELECT crew_workspace(?,?,?::boolean) || jsonb_build_object('kitAlerts',kit_expirations(?,?,?::boolean),'checkAlerts',check_alerts(?,'group',?)) AS payload")
      .bind(department.id, employee, manage, department.id, employee, manage, department.id, employee)
      .first<{ payload: object }>();
    if (!row?.payload) throw Error("Missing workspace");
    const config = crewDeliveryConfig();
    const emailState=config.email?(await inspectCrewEmail()).provider:'disabled';
    return json({
      ...row.payload,
      gearAlerts: await memberAlerts(backgroundDatabase(), department.id, employee).catch(() => null),
      canManage: manage,
      employeeId: employee,
      canManageWork: grants.includes("inventory.repairs.manage"),
      canSetupInventory: grants.includes("inventory.setup.manage"),
      delivery: { push: config.push, email: config.email && emailState==='verified', emailState },
    });
  } catch {
    return json(
      {
        error: "Groups could not load. Retry without changing your saved work.",
      },
      503,
    );
  }
}
export async function POST(request: Request) {
  const session = await verifyInventoryRequest(request);
  if (!session.ok) return sessionFailureResponse(session);
  if (!sameOriginInventoryRequest(request))
    return json(
      { error: "Open this form from Stickney Firehouse Manager." },
      403,
    );
  const parsed = crewCommand.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return json(
      { error: "Review the group, members, dates, and checked options." },
      400,
    );
  const body = parsed.data,
    { department, user, grants } = session.context,
    manage = grants.includes("employees.manage");
  if (body.action === "assign" && (!manage || !grants.includes("inventory.setup.manage")))
    return json({ error: "Inventory setup and employee management access are required." }, 403);
  if ((body.action === "group" || body.action==='verify_email') && !manage)
    return json(
      { error: "Employee management access is required to edit groups." },
      403,
    );
  if (
    body.action === "work" &&
    ((body.op === "scheduled" &&
      (!body.scheduledAt || Date.parse(body.scheduledAt) <= Date.now())) ||
      (body.op === "replaced" && !body.replacement))
  )
    return json(
      { error: "Choose a future repair time or a saved replacement item." },
      400,
    );
  try {
    if(body.action==='verify_email') {
      try {
        const status=await requestCrewEmailVerification();
        return json({saved:true,notice:status.provider==='verified'?'Department email sender verified. Members can choose email notifications.':'Sender verification requested. Email stays paused until DNS verification completes.'});
      } catch {return json({error:'Sender verification could not be confirmed. Check the department DNS records in Cloudflare, then retry Check email setup. No group choices were changed.'},503);}
    }
    const employee = await identity(user.email);
    if (!employee && body.action !== "group" && body.action !== "assign")
      return json(
        { error: "Link this login to a current employee first." },
        403,
      );
    const adminWork =
      grants.includes("inventory.repairs.manage") &&
      (body.action !== "work" ||
        !["replaced", "retired", "out_of_service"].includes(body.op) ||
        grants.includes("inventory.setup.manage"));
    const row = await backgroundDatabase()
      .prepare(
        `SELECT ${body.action === "work" ? "crew_update_work" : body.action === "assign" ? "crew_assign_items" : "crew_save"}(?,?,?,?::boolean,?) AS saved`,
      )
      .bind(
        department.id,
        user.email,
        employee,
        body.action === "work" ? adminWork : manage,
        Buffer.from(JSON.stringify(body)).toString("base64"),
      )
      .first<{ saved: boolean }>();
    if (!row?.saved) throw Error("Unconfirmed save");
    if (body.action !== "assign") wakeCrewNotifications();
    return json({ saved: true });
  } catch {
    return json(
      {
        error:
          "Save not confirmed. A record or your access may have changed. Reload and review before retrying; your selections are kept.",
      },
      409,
    );
  }
}
