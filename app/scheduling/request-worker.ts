import "server-only";
import { after } from "next/server";
import { getPortalDepartment } from "../department-portal";
import { departmentId } from "./push-policy";
import { createPostgresD1Adapter } from "../../db/postgres-adapter";
import { getSupabaseSystemClient } from "../supabase-system";
import { portalServerHeaders } from "../portal-server-headers";
import { drainRequestAlerts } from "./request-delivery";

export async function runRequestAlerts() {
  if ((await getPortalDepartment()).id !== departmentId) return 0;
  const db = createPostgresD1Adapter(
    getSupabaseSystemClient,
    "firehouse_server_sql",
    portalServerHeaders()["x-firehouse-server-key"],
  );
  return drainRequestAlerts(db);
}
export function scheduleRequestAlerts() {
  try {
    after(async () => {
      try {
        await runRequestAlerts();
      } catch {
        console.error(
          "Request alerts could not be processed. Unclaimed jobs remain queued.",
        );
      }
    });
  } catch {
    console.error("Request alerts queued for scheduled processing.");
  }
}
