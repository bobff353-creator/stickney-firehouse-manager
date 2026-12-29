import { ensureDatabase } from '../../../db/bootstrap';
import { hasPermission } from '../../server-permissions';
import { validateBoardConfiguration } from '../../board-configuration';
import { greetingRoster, BoardConfigurationConflict, readBoardConfiguration, saveBoardConfiguration } from '../../board-configuration-store';
const headers = { 'Cache-Control': 'private, no-store' };
async function canUseProfiles(request: Request, db: Awaited<ReturnType<typeof ensureDatabase>>) {
  return hasPermission(request,db,'employees.manage');
}
export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!await hasPermission(request, db, 'settings.manage')) return Response.json({ error: 'Administrator access is required.' }, { status: 403, headers });
    if (new URL(request.url).searchParams.get('employees') === '1') {
      if (!await canUseProfiles(request,db)) return Response.json({error:'Employee administration access is required.'},{status:403,headers});
      return Response.json({employees:await greetingRoster(db)},{headers});
    }
    return Response.json({ saved: await readBoardConfiguration(db) }, { headers });
  } catch { return Response.json({ error: 'Saved settings could not be loaded. Retry before editing.' }, { status: 503, headers }); }
}
export async function PUT(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!await hasPermission(request, db, 'settings.manage')) return Response.json({ error: 'Administrator access is required.' }, { status: 403, headers });
    let body;
    try {
      const raw = await request.text();
      if (raw.length > 24000) throw Error('Board settings are too long.');
      body = JSON.parse(raw);
      if (!body || typeof body.revision !== 'string' || body.revision.length > 80) throw Error('Reload saved settings before publishing.');
      body.configuration = validateBoardConfiguration(body.configuration);
    } catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Invalid board settings.' }, { status: 400, headers }); }
    const linked = (body.configuration.recognition ?? []).filter((row: {employeeId?:string})=>row.employeeId);
    if (body.configuration.automatic || linked.length) {
      if (!await canUseProfiles(request,db)) return Response.json({error:'Employee administration access is required.'},{status:403,headers});
      const people = await greetingRoster(db);
      for (const entry of linked) {
        const employee = people.find(p=>p.id===entry.employeeId);
        if (!employee || (entry.photoVersion && entry.photoVersion!==employee.photoVersion))
          return Response.json({error:'The employee or photo changed. Refresh the employee list and check the greeting.'},{status:400,headers});
      }
    }
    return Response.json({ saved: await saveBoardConfiguration(db, body.configuration, body.revision, request.headers.get('oai-authenticated-user-email') ?? '') }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof BoardConfigurationConflict ? error.message : 'Publishing could not be confirmed. Your draft is kept. Retry or reload saved settings.' }, { status: error instanceof BoardConfigurationConflict ? 409 : 503, headers });
  }
}
