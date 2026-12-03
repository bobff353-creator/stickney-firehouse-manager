import { ensureDatabase } from "../../../db/bootstrap";
import { hasPermission } from "../../server-permissions";
import { getPortalDepartment } from "../../department-portal";

const categories = ["fire", "hospital", "misc"];
const columns = "id, category, name, emergency_number AS emergencyNumber, non_emergency_number AS nonEmergencyNumber, notes, sort_order AS sortOrder";
// A content revision detects competing edits even within the same second.
const revision = "md5(jsonb_build_array(category,name,emergency_number,non_emergency_number,notes,sort_order)::text)";
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
type Contact = { id: string; category: string; name: string; emergencyNumber: string; nonEmergencyNumber: string; notes: string; sortOrder: number; revision: string };
const content = (row: Omit<Contact, "revision">) => JSON.stringify([row.category, row.name, row.emergencyNumber, row.nonEmergencyNumber, row.notes, row.sortOrder]);
async function boundary(request: Request) {
  const department = await getPortalDepartment();
  return Boolean(request.headers.get("oai-authenticated-user-email")) && request.headers.get("x-department-id") === department.id;
}
export async function GET(request: Request) {
  try {
    if (!await boundary(request)) return json({ error: "Verified department access is required." }, 401);
    const db = await ensureDatabase();
    const rows = await db.prepare(`SELECT ${columns}, ${revision} AS revision FROM important_phone_numbers ORDER BY CASE category WHEN 'fire' THEN 1 WHEN 'hospital' THEN 2 ELSE 3 END, sort_order, name`).all();
    return json({ numbers: rows.results, canEdit: await hasPermission(request, db, "settings.manage") });
  } catch { return json({ error: "The directory could not load. Retry to confirm the latest contacts." }, 503); }
}

export async function POST(request: Request) {
  try {
    if (!await boundary(request)) return json({ error: "Verified department access is required." }, 401);
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return json({ error: "Open the directory in this portal before saving." }, 403);
    const db = await ensureDatabase();
    if (!await hasPermission(request, db, "settings.manage")) return json({ error: "Department settings permission is required." }, 403);
    const body = await request.json() as Record<string, unknown>;
    const action = body.action ?? "save", id = typeof body.id === "string" ? body.id : "";
    if (!["save", "delete"].includes(String(action)) || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return json({ error: "Reload the directory and choose a contact." }, 400);
    const current = await db.prepare(`SELECT ${columns}, ${revision} AS revision FROM important_phone_numbers WHERE id=?`).bind(id).first<Contact>();
    const expected = typeof body.revision === "string" ? body.revision : "";
    const actor = request.headers.get("oai-authenticated-user-email")!;
    const auditId=crypto.randomUUID();
    const backup = () => db.prepare("INSERT INTO system_meta(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)").bind(`record-backup:phone-contact:${auditId}`,JSON.stringify({id,before:current}));
    const audit = (label: string) => db.prepare("INSERT INTO record_revisions(id,record_type,record_id,revision_number,action,summary,actor) SELECT ?,'phone-contact',?,COALESCE(MAX(revision_number),0)+1,?,?,? FROM record_revisions WHERE record_type='phone-contact' AND record_id=?").bind(auditId, id, label,`Contact ${label.toLowerCase()}. Prior details preserved with revision ${auditId}.`, actor, id);
    if (action === "delete") {
      if (!expected) return json({ error: "Refresh the contact before removing it." }, 409);
      if (!current) return json({ ok: true, id });
      if (current.revision !== expected) return json({ error: "This contact changed. Refresh and review it before removing it." }, 409);
      await db.batch([db.prepare(`DELETE FROM important_phone_numbers WHERE id=? AND ${revision}=?`).bind(id, expected).expectChanges(1), backup(), audit("Removed")]);
      return json({ ok: true, id });
    }
    const row = { id, category: String(body.category ?? "misc"), name: String(body.name ?? "").trim(), emergencyNumber: String(body.emergencyNumber ?? "").trim(), nonEmergencyNumber: String(body.nonEmergencyNumber ?? "").trim(), notes: String(body.notes ?? "").trim(), sortOrder: Number(body.sortOrder) };
    if (!categories.includes(row.category) || !row.name || row.name.length > 200 || row.emergencyNumber.length > 100 || row.nonEmergencyNumber.length > 100 || row.notes.length > 2000 || typeof body.sortOrder !== "number" || !Number.isSafeInteger(row.sortOrder) || row.sortOrder < 0 || row.sortOrder > 100000) return json({ error: "Enter a contact name, listed section, and a whole display order from 0 to 100000. Keep notes under 2000 characters." }, 400);
    // Identical retries after a lost response do not create another row or audit.
    if (current && content(current) === content(row)) return json({ ok: true, id });
    if ((current && current.revision !== expected) || (!current && expected)) return json({ error: "This contact changed or was removed. Your edits are kept. Refresh and review the saved contact before trying again." }, 409);
    const values = [row.category, row.name, row.emergencyNumber, row.nonEmergencyNumber, row.notes, row.sortOrder];
    const change = current
      ? db.prepare(`UPDATE important_phone_numbers SET category=?,name=?,emergency_number=?,non_emergency_number=?,notes=?,sort_order=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND ${revision}=?`).bind(...values, id, expected)
      : db.prepare("INSERT INTO important_phone_numbers(id,category,name,emergency_number,non_emergency_number,notes,sort_order,updated_at) VALUES(?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO NOTHING").bind(id, ...values);
    await db.batch([change.expectChanges(1), backup(), audit(current ? "Updated" : "Created")]);
    return json({ ok: true, id });
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "The contact request was invalid. Reload and retry." }, 400);
    if (error instanceof Error && error.message.includes("SAVE_CONFLICT")) return json({ error: "This contact changed while saving. Your edits are kept. Refresh and review the saved contact." }, 409);
    return json({ error: "The change was not confirmed. Keep your edits and retry with the same contact." }, 503);
  }
}
