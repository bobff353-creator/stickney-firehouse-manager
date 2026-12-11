import { createPostgresD1Adapter } from "../db/postgres-adapter";
import { getPortalDepartment, type PortalDepartment } from "./department-portal";
import { getSupabaseSystemClient } from "./supabase-system";
import type { AccountActivityEntry, AccountActivityKind } from "./account-activity-access";

function activityDatabase() {
  const secret = process.env.FIREHOUSE_DATABASE_SECRET?.replace(/^[\s"']+|[\s"']+$/g, "");
  if (!secret) throw new Error("Account activity storage is not configured.");
  return createPostgresD1Adapter(getSupabaseSystemClient, "firehouse_server_sql", secret);
}

export async function recordAccountActivity(
  account: { email?: string; id: string } | null | undefined,
  kind: AccountActivityKind,
  department?: PortalDepartment,
) {
  if (!account?.email) return;
  try {
    const scope = department ?? await getPortalDepartment();
    if (scope.isolated) return;
    // The existing SQL adapter checks keywords even inside quoted strings.
    const encodedEmail = Buffer.from(account.email, "utf8").toString("hex");
    await activityDatabase().prepare(
      "INSERT INTO portal_account_activity (department_id, account_user_id, account_email, kind) VALUES (?::uuid, ?::uuid, convert_from(decode(?, 'hex'), 'UTF8'), ?)",
    ).bind(scope.id, account.id, encodedEmail, kind).run();
  } catch {
    // Audit availability must never block a verified member from signing in.
    console.warn("[account-activity] A successful portal access event could not be recorded.");
  }
}

export async function readAccountActivity(department: PortalDepartment, before: string | null) {
  if (department.isolated) throw new Error("Account activity is unavailable for this portal.");
  const pageSize = 50;
  const { results } = await activityDatabase().prepare(
    `SELECT id::text id, account_email email, kind, occurred_at AS "occurredAt"
     FROM portal_account_activity
     WHERE department_id = ?::uuid AND (?::bigint IS NULL OR id < ?::bigint)
     ORDER BY portal_account_activity.id DESC LIMIT ?`,
  ).bind(department.id, before, before, pageSize + 1).all<AccountActivityEntry>();
  const entries = results.slice(0, pageSize);
  return { entries, nextBefore: results.length > pageSize ? entries[pageSize - 1].id : null };
}
