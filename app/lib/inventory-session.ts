import { createInventorySupabaseClient } from "./supabase-server";
import { cookies } from "next/headers";
import { ensureDatabase } from "../../db/bootstrap";
import { permissionsForEmail } from "../server-permissions";
import { definitiveAuthFailure } from "../auth-failure-policy";
import { getPortalDepartment } from '../department-portal';

export const INVENTORY_MODULE_ID = "inventory";
export const STICKNEY_DEPARTMENT_SLUG = "stickney-fire-department";

export type InventorySessionContext = {
  user: {
    id: string;
    email: string;
  };
  department: {
    id: string;
    name: string;
    slug: string;
  };
  role: string;
  grants: string[];
  expiresAt: number;
};

export type InventorySessionResult =
  | {
    ok: true;
    token: string;
    context: InventorySessionContext;
  }
  | {
    ok: false;
    status: number;
    error: string;
  };

async function verifiedSession(requiredPermissions = ['inventory.view']): Promise<InventorySessionResult> {
  try {
    const supabase = await createInventorySupabaseClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError && !definitiveAuthFailure(userError)) {
      return { ok: false, status: 503, error: "Secure access is temporarily unavailable. Your login has not been removed. Retry after reconnecting." };
    }
    if (userError || !user?.id || !user.email) {
      return {
        ok: false,
        status: 401,
        error: "Your session has expired. Sign in to the department portal again.",
      };
    }

    const configuredDepartment = await getPortalDepartment();
    const [{ data: department, error: departmentError }, ownerResult] = await Promise.all([
      supabase
        .from("departments")
        .select("id,name,slug")
        .eq("id", configuredDepartment.id)
        .maybeSingle(),
      supabase.rpc("is_platform_owner"),
    ]);
    if (departmentError || !department?.id) {
      return {
        ok: false,
        status: 503,
        error: "Stickney Inventory has not finished connecting to the department record.",
      };
    }

    const membershipResult = await supabase
      .from("department_memberships")
      .select("role,status")
      .eq("department_id", department.id)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    if (ownerResult.error || membershipResult.error) {
      return {
        ok: false,
        status: 503,
        error: "Department authorization could not be verified.",
      };
    }

    const isOwner = ownerResult.data === true;
    const membership = membershipResult.data as { role?: string } | null;
    if (!isOwner && !membership?.role) {
      return {
        ok: false,
        status: 403,
        error: "A Stickney administrator must approve Inventory access for this account.",
      };
    }

    const cookieStore = await cookies();
    const unlockToken = cookieStore.get("__Secure-firehouse-pin")?.value ?? "";
    const { data: pinRows, error: pinError } = await supabase.rpc("portal_pin_status", {
      p_unlock_token: unlockToken || null,
    });
    if (pinError) {
      return { ok: false, status: 503, error: "Portal PIN security could not be verified." };
    }
    const pinStatus = (Array.isArray(pinRows) ? pinRows[0] : pinRows) as { configured?: boolean; unlocked?: boolean } | null;
    if (!pinStatus?.configured) {
      return { ok: false, status: 423, error: "Open the Operations Portal and create your 4 to 6 digit PIN before opening Inventory." };
    }
    if (pinStatus?.configured && !pinStatus.unlocked) {
      return { ok: false, status: 423, error: "Open the Operations Portal and enter your PIN before opening Inventory." };
    }

    const portalPermissions = await permissionsForEmail(user.email, await ensureDatabase());
    if (!requiredPermissions.some(permission => portalPermissions.has(permission as Parameters<typeof portalPermissions.has>[0]))) {
      return {
        ok: false,
        status: 403,
        error: "Access to this tool is not enabled for this account.",
      };
    }

    return {
      ok: true,
      token: "",
      context: {
        user: { id: user.id, email: user.email.toLowerCase() },
        department: {
          id: String(department.id),
          name: String(department.name),
          slug: String(department.slug),
        },
        role: isOwner ? "owner" : String(membership?.role || "user"),
        grants: [INVENTORY_MODULE_ID, ...portalPermissions],
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
    };
  } catch {
    return {
      ok: false,
      status: 503,
      error: "Inventory secure access is temporarily unavailable.",
    };
  }
}

export async function verifyLockerRequest() {
  return verifiedSession(["employees.manage"]);
}

export async function verifyInventoryRequest(request: Request) {
  void request;
  return verifiedSession();
}

// Authenticate the same portal session without requiring access to Inventory.
// Disciplinary authorization is checked separately in its API and database RLS.
export async function verifyDisciplinaryRequest(request: Request) {
  void request;
  return verifiedSession(['payroll.view_own']);
}

export async function verifyInventoryServerSession() {
  return verifiedSession();
}

// Reuse all session, department and PIN checks without requiring unrelated
// Inventory access just to register a scheduling/Respond notification device.
export async function verifyPushRequest(request: Request) {
  void request;
  return verifiedSession(['field_preplans.view', 'scheduling.view', 'scheduling.manage', 'inventory.view']);
}

export function sameOriginInventoryRequest(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function canMutateInventory(
  context: InventorySessionContext,
  permission: "inventory.check" | "inventory.repairs.manage" | "inventory.setup.manage",
) {
  return context.grants.includes(permission);
}

export function sessionFailureResponse(
  result: Extract<InventorySessionResult, { ok: false }>,
) {
  return Response.json(
    { authenticated: false, error: result.error },
    {
      status: result.status,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
      },
    },
  );
}

export async function verifySignoutAlerts() { return verifiedSession(["daily_log.view"]); }
