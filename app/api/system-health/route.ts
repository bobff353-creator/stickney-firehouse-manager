import { ensureDatabase } from "../../../db/bootstrap";
import { backgroundDatabase } from '../../background-database';
import { preplanJobHealth, type JobRun } from '../../background-job-health';
import { departmentToday, currentEmploymentSql } from '../../employment-status';
import { hasPermission } from "../../server-permissions";
import { getPublicSupabaseConfig } from "../../supabase-config";
import { getSupabaseBackupHealth } from "../../lib/supabase-backup-health";
import { nonnegativeMeasurement, releaseIdentity, summarizeHealth, type HealthCheck } from "../../system-health-model";

const unavailable = (id: string, label: string, detail: string): HealthCheck => ({
  id,
  label,
  state: "unavailable",
  value: "Monitoring not connected",
  detail,
  verifiedAt: null,
});

function formatBytes(value: unknown) {
  const bytes = nonnegativeMeasurement(value);
  if (bytes === null) return "Unavailable";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let amount = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && amount >= 1024; index += 1) {
    amount /= 1024;
    unit = units[index];
  }
  return `${amount >= 10 ? amount.toFixed(1) : amount.toFixed(2)} ${unit}`;
}

export async function GET(request: Request) {
  const checkedAt = new Date().toISOString();
  let db: Awaited<ReturnType<typeof ensureDatabase>>;
  try {
    db = await ensureDatabase();
  } catch {
    return Response.json({ error: "The system health check could not reach the portal database." }, { status: 503 });
  }

  if (!(await hasPermission(request, db, "settings.manage")) || !(await hasPermission(request, db, "system_health.view"))) {
    return Response.json({ error: "Administrator access is required." }, { status: 403 });
  }

  const checks: HealthCheck[] = [];
  // Admin-only, bounded, and independent of every call/dispatch polling path.
  const backupCheck = getSupabaseBackupHealth({
    supabaseUrl: getPublicSupabaseConfig().url,
    projectRef: process.env.SUPABASE_BACKUP_PROJECT_REF,
    token: process.env.SUPABASE_BACKUP_ACCESS_TOKEN,
    requiredAfter: process.env.SUPABASE_BACKUP_REQUIRED_AFTER,
  });
  try {
    const [database, activeMembers] = await Promise.all([
      db.prepare("SELECT 1 AS online").first<{ online: number }>(),
      db.prepare(`SELECT COUNT(*) AS count FROM employees e LEFT JOIN employee_profiles ep ON ep.employee_id=e.id WHERE ${currentEmploymentSql}`).bind(departmentToday(),departmentToday()).first<{ count: number }>(),
    ]);
    checks.push({
      id: "database",
      label: "Database",
      state: database?.online === 1 ? "healthy" : "warning",
      value: database?.online === 1 ? "Online" : "Unexpected response",
      detail: `${Number(activeMembers?.count ?? 0)} active employee records are available.`,
      verifiedAt: checkedAt,
    });
  } catch {
    checks.push({ id: "database", label: "Database", state: "warning", value: "Unavailable", detail: "The live verification query failed.", verifiedAt: checkedAt });
  }

  type ProviderUsage = {
    databaseBytes: number | string;
    storageBytes: number | string;
    objectCount: number | string;
    bucketCount: number | string;
    authUserCount: number | string;
  };

  let providerUsage: ProviderUsage | null = null;
  try {
    providerUsage = await db.prepare(
      "SELECT database_bytes AS databaseBytes, storage_bytes AS storageBytes, object_count AS objectCount, bucket_count AS bucketCount, auth_user_count AS authUserCount FROM system_health_usage()",
    ).first<ProviderUsage>();
    if (!providerUsage || Object.values(providerUsage).length !== 5
      || Object.values(providerUsage).some(value => nonnegativeMeasurement(value) === null)) {
      providerUsage = null;
      throw new Error("Valid provider usage was not returned.");
    }

    const authUserCount = Number(providerUsage.authUserCount ?? 0);
    checks.push({
      id: "users",
      label: "Authenticated accounts",
      state: "healthy",
      value: String(Number.isFinite(authUserCount) ? authUserCount : 0),
      detail: "Counted directly from Supabase Auth through a department-protected health function.",
      verifiedAt: checkedAt,
    });
  } catch {
    checks.push({ id: "users", label: "Authenticated accounts", state: "warning", value: "Unavailable", detail: "The protected Supabase health function is not available.", verifiedAt: checkedAt });
  }

  if (providerUsage) {
    const bucketCount = Number(providerUsage.bucketCount ?? 0);
    checks.push({
      id: "file-storage",
      label: "File inventory",
      state: "healthy",
      value: "Metadata available",
      detail: `${bucketCount} storage bucket${bucketCount === 1 ? "" : "s"} listed in the database. This counts file metadata; it does not test opening, uploading, or restoring a file.`,
      verifiedAt: checkedAt,
    });
  } else {
    checks.push({ id: "file-storage", label: "File inventory", state: "warning", value: "Unavailable", detail: "Storage metadata could not be read.", verifiedAt: checkedAt });
  }

  if (providerUsage) {
    checks.push({
      id: "database-usage",
      label: "Database used",
      state: "healthy",
      value: formatBytes(providerUsage.databaseBytes),
      detail: "Measured live from the Supabase PostgreSQL database. Plan capacity remains in the provider billing dashboard.",
      verifiedAt: checkedAt,
    });
  } else {
    checks.push(unavailable("database-usage", "Database used", "The live PostgreSQL size query is not available."));
  }

  if (providerUsage) {
    const objectCount = Number(providerUsage.objectCount ?? 0);
    checks.push({
      id: "storage-usage",
      label: "File storage used",
      state: "healthy",
      value: formatBytes(providerUsage.storageBytes),
      detail: `${objectCount} stored object${objectCount === 1 ? "" : "s"} counted from storage metadata. This excludes files hosted by other services. Plan capacity remains in the provider billing dashboard.`,
      verifiedAt: checkedAt,
    });
  } else {
    checks.push(unavailable("storage-usage", "File storage used", "The live Supabase Storage size query is not available."));
  }

  type LoginAudit = {
    monitoringSince: string;
    attemptCount24h: number | string;
    failedCount24h: number | string;
    lastEventAt: string | null;
  };

  try {
    const loginAudit = await db.prepare(
      "SELECT monitoring_since AS monitoringSince, attempt_count_24h AS attemptCount24h, failed_count_24h AS failedCount24h, last_event_at AS lastEventAt FROM system_health_login_audit()",
    ).first<LoginAudit>();
    if (!loginAudit?.monitoringSince) throw new Error("Portal login audit status was not returned.");

    const monitoringSince = new Date(loginAudit.monitoringSince);
    const coverageHours = Math.max(0, (Date.now() - monitoringSince.getTime()) / 3_600_000);
    const hasFullCoverage = Number.isFinite(coverageHours) && coverageHours >= 24;
    const attemptCount = Number(loginAudit.attemptCount24h ?? 0);
    const failedCount = Number(loginAudit.failedCount24h ?? 0);
    checks.push({
      id: "failed-logins",
      label: "Failed portal logins · last 24 hours",
      state: hasFullCoverage ? "healthy" : "warning",
      value: hasFullCoverage ? String(failedCount) : `${failedCount} since enabled`,
      detail: hasFullCoverage
        ? `${attemptCount} well-formed portal PIN attempt${attemptCount === 1 ? "" : "s"} audited in Supabase. No email address or PIN is stored in this security log.`
        : `Supabase audit recording is connected and building its first complete 24-hour window. Monitoring began ${monitoringSince.toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" })}.`,
      verifiedAt: checkedAt,
    });
  } catch {
    checks.push(unavailable("failed-logins", "Failed portal logins · last 24 hours", "The private portal login audit feed is not available."));
  }

  try {
    const run = await backgroundDatabase().prepare("SELECT status,started_at AS startedAt,finished_at AS finishedAt,summary FROM background_job_runs WHERE job_name='preplan-expiration' ORDER BY started_at DESC LIMIT 1").first<JobRun>();
    checks.push(preplanJobHealth(run));
  } catch { checks.push(unavailable('preplan-job', 'Overnight preplan check', 'The job result could not be read. Its completion is not verified.')); }

  const { commit, environment, builtAt } = releaseIdentity({ ...process.env, APP_BUILD_SHA: process.env.APP_BUILD_SHA, APP_BUILT_AT: process.env.APP_BUILT_AT });
  const branch = process.env.VERCEL_GIT_COMMIT_REF?.trim();
  const repository = process.env.VERCEL_GIT_REPO_SLUG?.trim();
  checks.push({
    id: "deployment",
    label: "Application deployment",
    state: environment === "production" && commit ? "healthy" : "warning",
    value: environment === "production" ? `Production · ${commit ?? "source revision unavailable"}` : "Test preview",
    statusLabel: environment === "production" && commit ? "Revision reported" : environment === "production" ? "Needs attention" : "Preview",
    detail: environment === "production"
      ? commit ? `Release metadata reports revision ${commit}${repository ? ` · repository ${repository}` : ""}${branch ? ` · branch ${branch}` : ""}. Compare this revision with the release record before rollback.`
        : "Production responded, but source revision metadata is missing. Check the deployment release record; this response does not prove which commit was deployed."
      : "This is a test deployment, not the live production release. Preview status is expected during migration testing.",
    verifiedAt: checkedAt,
  });

  if (builtAt) checks[checks.length-1].detail += ` Built ${new Date(builtAt).toLocaleString('en-US', { timeZone: 'America/Chicago', hour12: false })} Central.`;

  checks.push(
    await backupCheck,
    { ...unavailable("file-backup", "Independent photo & file backup", "Files are stored in Supabase, but Supabase database backups do not include the file contents. No independent file-backup service is configured."), value: "Not configured", statusLabel: "Not configured" },
    { ...unavailable("offsite-backup", "Independent off-site backup", "No separate department-owned backup destination is configured. This is separate from Supabase database service health."), value: "Not configured", statusLabel: "Not configured" },
    { ...unavailable("backup-verification", "Recovery testing", "No recurring restore test is configured. A successful database backup or migration copy is not evidence of an ongoing restore test."), value: "Not configured", statusLabel: "Not configured" },
  );

  return Response.json({
    summary: summarizeHealth(checks, checkedAt),
    checks,
  }, {
    headers: { "cache-control": "private, no-store, max-age=0", "x-content-type-options": "nosniff" },
  });
}
