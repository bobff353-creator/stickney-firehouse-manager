import { ensureDatabase } from "../../../db/bootstrap";
import { currentEmploymentSql, departmentToday } from "../../employment-status";
import { permissionsForEmail } from "../../server-permissions";

export type MyAccountProfile = {
  name: string;
  phone: string | null;
  email: string | null;
  secondaryEmail: string | null;
  emergencyName: string | null;
  emergencyRelationship: string | null;
  emergencyPhone: string | null;
  rank: string;
  employeeNumber: string | null;
  startDate: string | null;
  employmentType: string | null;
};

const headers = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET(request: Request) {
  // The API proxy replaces identity and department headers after membership, PIN,
  // and confirmation checks. The database adapter resolves the portal by hostname.
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  if (!email || !request.headers.get("x-authenticated-user-id") || !request.headers.get("x-department-id")) {
    return Response.json({ error: "Sign in to view your account." }, { status: 401, headers });
  }

  try {
    const db = await ensureDatabase();
    if (!(await permissionsForEmail(email, db)).size) {
      return Response.json({ error: "Your account access could not be verified." }, { status: 403, headers });
    }
    const today = departmentToday();
    const { results } = await db.prepare(`
      SELECT e.name, ep.phone, ep.email, ep.secondary_email AS secondaryEmail,
        ep.emergency_name AS emergencyName, ep.emergency_relationship AS emergencyRelationship,
        ep.emergency_phone AS emergencyPhone, p.label AS rank, ep.employee_number AS employeeNumber,
        ep.start_date AS startDate, ep.employment_type AS employmentType
      FROM employees e
      JOIN pay_scales p ON p.id = e.pay_scale_id
      JOIN employee_profiles ep ON ep.employee_id = e.id
      WHERE e.id = employee_id_for_login(?) AND ${currentEmploymentSql}
      LIMIT 2
    `).bind(email, today, today).all<MyAccountProfile>();
    return Response.json({ profile: results.length === 1 ? results[0] : null }, { headers });
  } catch {
    return Response.json({ error: "Your employee record could not load. Try again." }, { status: 503, headers });
  }
}
