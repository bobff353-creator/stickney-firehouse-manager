import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicSupabaseConfig } from "./app/supabase-config";
import { confirmationExemptRequest } from "./app/required-confirmation-policy";
import { definitiveAuthFailure } from "./app/auth-failure-policy";
import { resolvePortalDepartment } from './app/department-portal';

import { tvCookie, tvRoute, boundDisplay } from './app/tv-gate';
import { portalServerHeaders } from './app/portal-server-headers';
import { stickneyBoard } from './app/respond-device';

const publicApiPaths = new Set([
  "/api/health",
  "/api/close-call-news",
  "/api/river-gauge",
  "/api/usfa-fatalities",
  "/api/weather",
  // Public-source-only snapshots; no member/session-specific values are cached.
  "/api/board-feeds",
  "/api/training-sites",
]);

const signedWebhookPaths = new Set([
  // Device credential, scope, rate limit and fix validation are enforced by this exact POST route.
  "/api/apparatus-locations/ingest",
  "/api/dispatch-bridge",
  "/api/resend-dispatch",
  "/api/admin/migration-export",
  "/api/auth/send-email-hook",
  "/api/fire-inspections/email/webhook",
]);

const publicAuthPostPaths = new Set([
  "/api/auth/activate",
  "/api/auth/login",
]);

const pinSetupPaths = new Set([
  "/api/auth/context",
  "/api/auth/pin",
]);

function configuration() {
  const { url, key } = getPublicSupabaseConfig();
  const departmentId = process.env.PAYROLL_DEPARTMENT_ID?.trim();
  return { url, key, departmentId };
}

function jsonError(error: string, status: number) {
  return NextResponse.json(
    { error },
    { status, headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  // This exact endpoint verifies signed raw bytes before even looking up the portal host.
  if (request.method === 'POST' && pathname === '/api/fire-inspections/email/webhook') return NextResponse.next();
  // Silent SMS sink exposes no data or actions and never reads the incoming body.
  if (request.method === 'POST' && pathname === '/api/twilio-sms-test/inbound') return NextResponse.next();
  let department;
  try { department = await resolvePortalDepartment(request.nextUrl.hostname); }
  catch { return jsonError('This department portal has not been published.', 503); }
  const signedWebhookRequest = request.method === "POST"
    && (signedWebhookPaths.has(pathname) || pathname === "/api/cad/cis");
  const publicAuthRequest = request.method === "POST" && publicAuthPostPaths.has(pathname);
  // Exact cron routes authenticate themselves before database/source I/O.
  const signedCronRequest = request.method === 'GET' && ['/api/cron/cad-push', '/api/cron/dispatch-recovery', '/api/cron/scheduler-reminders', '/api/cron/board-feeds', '/api/cron/daily-refresh', '/api/cron/inspection-reminders'].includes(pathname);
  if (department.isolated && (signedWebhookRequest || signedCronRequest)) return jsonError('This department integration is not configured.', 503);
  if (publicApiPaths.has(pathname) || signedWebhookRequest || publicAuthRequest || signedCronRequest) {
    return NextResponse.next();
  }

  const { url, key } = configuration();
  const departmentId = department.id;
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    const origin = request.headers.get("origin");
    if (!origin || origin !== request.nextUrl.origin) return jsonError("Open this action from the department portal.", 403);
  }
  if (!url || !key || !departmentId) {
    return jsonError("Verified department sign-in is not configured.", 503);
  }

  let response = NextResponse.next({ request });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete('x-portal-confirmation');
  const stationToken = request.cookies.get(tvCookie)?.value;
  const stationRoute = stationToken ? tvRoute(request.nextUrl, request.method) : null;
  if (stationRoute === 'blocked') return jsonError('This browser is paired for station display only.',403);
  const client = createServerClient(url, key, {
    ...(stationRoute==='display' ? {global:{headers:portalServerHeaders()}} : {}),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request: { headers: requestHeaders } });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const { data: userResult, error: userError } = await client.auth.getUser().catch(() => ({ data: { user: null }, error: { status: 503 } }));
  if (userError && !definitiveAuthFailure(userError)) {
    return jsonError("Secure access is temporarily unavailable. Retry when the connection is available.", 503);
  }
  const user = userResult.user;
  if (userError || !user?.email) {
    return jsonError("Your session has expired. Sign in again.", 401);
  }

  const [membershipResult, ownerResult] = await Promise.all([
    client
      .from("department_memberships")
      .select("role,status")
      .eq("department_id", departmentId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle(),
    client.rpc("is_platform_owner"),
  ]);
  if (membershipResult.error || ownerResult.error) {
    return jsonError("Department authorization could not be verified.", 503);
  }

  const isOwner = ownerResult.data === true;
  let membership = membershipResult.data as { role?: string } | null;
  if (!membership && !isOwner) {
    // Confirmation links can legitimately return to either the dedicated invite
    // page or the app root, depending on the email template/provider. Redeem a
    // matching, unexpired administrator invitation before denying access.
    await client.rpc("accept_department_invite");
    const membershipRetry = await client
      .from("department_memberships")
      .select("role,status")
      .eq("department_id", departmentId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    if (membershipRetry.error) {
      return jsonError("Department authorization could not be verified.", 503);
    }
    membership = membershipRetry.data as { role?: string } | null;
  }
  if (!membership && !isOwner) {
    return jsonError(
      "Your email is confirmed. A department administrator must approve access before records can open.",
      403,
    );
  }

  const unlockToken = request.cookies.get("__Secure-firehouse-pin")?.value ?? "";
  const { data: pinRows, error: pinError } = await client.rpc("portal_pin_status", {
    p_unlock_token: unlockToken || null,
  });
  if (pinError) return jsonError("Portal PIN security could not be verified.", 503);
  const pinStatus = (Array.isArray(pinRows) ? pinRows[0] : pinRows) as { configured?: boolean; unlocked?: boolean } | null;
  const pinConfigured = Boolean(pinStatus?.configured);
  const pinUnlocked = !pinConfigured || Boolean(pinStatus?.unlocked);
  if (!pinConfigured && !pinSetupPaths.has(pathname)) {
    return jsonError("Create your portal PIN before opening department records.", 423);
  }
  if (!pinUnlocked && !pinSetupPaths.has(pathname)) {
    return jsonError("Enter your portal PIN to unlock department records.", 423);
  }

  if (stationRoute==='display' && stationToken) {
    if (!stickneyBoard(departmentId) || department.isolated) return jsonError('Invalid station display.',403);
    try {
      // Fixed Stickney key, matching the signed portal adapter. No client input enters SQL.
      const { data, error } = await client.rpc('firehouse_sql',{
        p_sql:"SELECT value FROM system_meta WHERE key='station-tv:v1:14a76771-4c24-481b-8def-e6cce005c17b' LIMIT 1",p_mode:'first',p_secret:null
      });
      if (error) return jsonError('Unable to confirm the TV right now.',503);
      if (!data?.value || !boundDisplay(data.value,stationToken,user.id,departmentId)) return jsonError('Pair this TV to continue.',403);
    } catch { return jsonError('Unable to confirm the TV right now.',503); }
  }
  const confirmationExempt = confirmationExemptRequest(request.nextUrl,request.method);
  const viewerCheck = pathname === '/api/permissions' && request.nextUrl.searchParams.get('scope') === 'viewer';
  if (pinConfigured && pinUnlocked && (!confirmationExempt || viewerCheck)) {
    const confirmation = department.isolated
      ? await client.rpc('department_portal_confirmation_status', { p_department: departmentId })
      : await client.rpc('portal_confirmation_status');
    // A failed acknowledgment check must not revoke live-call permissions.
    // Regular tools remain closed until confirmation can be verified.
    if (viewerCheck) requestHeaders.set('x-portal-confirmation',JSON.stringify(confirmation.error ? null : confirmation.data));
    if (!confirmationExempt) {
      if (confirmation.error || typeof confirmation.data?.required !== 'boolean') return jsonError('Required confirmation could not be checked. Retry before opening regular tools.',503);
      if (confirmation.data.required) return NextResponse.json({ error:'Confirm the department message before using this tool.',code:'CONFIRMATION_REQUIRED' },{status:428,headers:{'Cache-Control':'private, no-store'}});
    }
  }

  // Prevent open tabs using the former scheduling API from bypassing
  // draft publication or the employee-specific acknowledgment gate.
  if (departmentId === "14a76771-4c24-481b-8def-e6cce005c17b" &&
      /^\/api\/station-scheduler\/?$/.test(pathname) && request.method !== "GET")
    return jsonError("Scheduling has moved. Reload the department schedule before editing.", 409);
  requestHeaders.set("oai-authenticated-user-email", user.email.toLowerCase());
  requestHeaders.set("x-authenticated-user-id", user.id);
  requestHeaders.set("x-department-id", departmentId);
  requestHeaders.set("x-department-role", isOwner ? "owner" : membership?.role || "member");
  requestHeaders.set("x-portal-pin-configured", String(pinConfigured));
  requestHeaders.set("x-portal-pin-unlocked", String(pinUnlocked));
  // Keep refreshed auth cookies on both the forwarded request and final response.
  requestHeaders.set("cookie", request.cookies.toString());
  const refreshedCookies = response.cookies.getAll();
  response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const cookie of refreshedCookies) response.cookies.set(cookie);
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}

export const config = {
  matcher: ["/api/:path*"],
};
