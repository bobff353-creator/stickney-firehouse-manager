import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { ensureDatabase } from "../db/bootstrap";
import { getPortalDepartment } from "./department-portal";
import { cisSettingsKey, encodeCisRecord, readCisSettings } from "./cis-cad-store";

type Database = Awaited<ReturnType<typeof ensureDatabase>>;
export type DispatchKey = {
  id: string;
  name: string;
  agency: string;
  mode: "shadow" | "live";
  created: string;
};
type StoredKey = DispatchKey & {
  digest: string;
  actor: string;
  unlock?: { actor: string; expires: number; digest: string };
};
type Register = { revision: string; keys: StoredKey[] };
export type DispatchAccess = { agency: string; mode: DispatchKey["mode"]; key: string; value: string };
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const matches = (token: string, hashed: string) =>
  timingSafeEqual(Buffer.from(digest(token)), Buffer.from(hashed));
const reply = (body: object, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
});

async function readRegister(db: Database, department: string) {
  const key = "cis-dispatch-keys:v1:" + department;
  const row = await db.prepare("SELECT value FROM system_meta WHERE key=?").bind(key).first<{ value: string }>();
  const data: Register = row ? JSON.parse(Buffer.from(row.value, "base64").toString("utf8")) : { revision: "", keys: [] };
  if (typeof data.revision !== "string" || !Array.isArray(data.keys)) throw Error("Invalid key list");
  return { key, value: row?.value, data };
}

function describe(data: Register) {
  return {
    revision: data.revision,
    keys: data.keys.map(({ id, name, agency, mode, created }) => ({ id, name, agency, mode, created })),
  };
}

export async function dispatchKeyList(db: Database) {
  const department = await getPortalDepartment();
  if (department.isolated) return null;
  return describe((await readRegister(db, department.id)).data);
}

export async function verifyDispatchKey(db: Database, token: string): Promise<DispatchAccess | null> {
  const department = await getPortalDepartment();
  if (department.isolated || !/^cad_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const { key, value, data } = await readRegister(db, department.id);
  const found = data.keys.find(item => matches(token, item.digest));
  return found && value ? { key, value, agency: found.agency, mode: found.mode } : null;
}

// Called only after the route verifies both settings and CAD management permissions.
export async function changeDispatchKey(request: Request, db: Database, body: Record<string, unknown>) {
  const department = await getPortalDepartment();
  const actor = request.headers.get("x-authenticated-user-id");
  if (!actor || department.isolated || request.headers.get("x-department-id") !== department.id ||
      request.headers.get("origin") !== new URL(request.url).origin) {
    return reply({ error: "Use the signed-in department portal." }, 403);
  }
  const conflict = () => reply({ error: "Settings changed. Refresh status before trying again." }, 409);
  try {
    const { data, key, value } = await readRegister(db, department.id);
    if (body.revision !== data.revision) return conflict();
    const now = new Date().toISOString();
    const writes = [];
    let token: string | undefined;
    let unlockCode: string | undefined;
    let item = data.keys.find(k => k.id === body.id);
    if (body.keyAction === "issue") {
      const config = await readCisSettings(db);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const { mode, agency } = body;
      if (!config.value || config.settings.revision !== body.routingRevision) return conflict();
      if (!name || name.length > 64 || Array.from(name).some(c => c.charCodeAt(0) < 32) ||
          typeof agency !== "string" || !config.settings.agencies.includes(agency) ||
          (mode !== "shadow" && mode !== "live") ||
          (mode === "live" && (body.confirmLiveKey !== true || !config.settings.units.some(u => u.agency === agency)))) {
        return reply({ error: "Use a center name and saved agency. A live key requires a mapped unit and confirmation." }, 400);
      }
      if (data.keys.length >= 32) return reply({ error: "Revoke unused keys before creating more." }, 400);
      token = "cad_" + randomBytes(32).toString("base64url");
      item = { id: crypto.randomUUID(), name, mode, agency, created: now, actor, digest: digest(token) };
      data.keys.push(item);
      writes.push(db.prepare("UPDATE system_meta SET value=value WHERE key=? AND value=?")
        .bind(cisSettingsKey, config.value).expectChanges(1));
    } else if (item && body.keyAction === "unlock") {
      unlockCode = randomBytes(32).toString("hex");
      item.unlock = { actor, expires: Date.now() + 120000, digest: digest(unlockCode) };
    } else if (item && body.keyAction === "lock") {
      delete item.unlock;
    } else if (item && body.keyAction === "revoke") {
      const proof = item.unlock;
      if (!proof || proof.actor !== actor || proof.expires <= Date.now() || typeof body.unlockCode !== "string" ||
          !matches(body.unlockCode, proof.digest) || body.confirm !== "REVOKE") {
        return reply({ error: "Key locked. Unlock it again and type REVOKE." }, 403);
      }
      data.keys = data.keys.filter(k => k.id !== body.id);
    } else return reply({ error: "Check the key and action." }, 400);

    data.revision = crypto.randomUUID();
    const next = encodeCisRecord(data);
    writes.push(value === undefined
      ? db.prepare("INSERT INTO system_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING").bind(key, next).expectChanges(1)
      : db.prepare("UPDATE system_meta SET value=?,updated_at=CURRENT_TIMESTAMP WHERE key=? AND value=?").bind(next, key, value).expectChanges(1));
    const audit = { actor, at: now, action: body.keyAction, id: item.id, name: item.name, agency: item.agency, mode: item.mode };
    writes.push(db.prepare("INSERT INTO system_meta(key,value) VALUES(?,?)")
      .bind(key + ":audit:" + data.revision, encodeCisRecord(audit)).expectChanges(1));
    await db.batch(writes);
    return reply({ register: describe(data), token, unlockCode });
  } catch (error) {
    if (error instanceof Error && error.message.includes("SAVE_CONFLICT")) return conflict();
    return reply({ error: "Key change not confirmed. Refresh status before trying again." }, 503);
  }
}
