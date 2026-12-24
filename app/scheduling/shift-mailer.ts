import "server-only";
import { createHash } from "node:crypto";
import type { PostgresD1Adapter as Db } from "../../db/postgres-adapter";
import type { Board } from "./lib/board";
import type { ShiftEvent } from "./lib/immediate";
import { receivesEmail } from "./lib/shift-email";
import { visibleEvent } from "./shift-events";

const address = /^[A-Za-z0-9_%+'-]+([.][A-Za-z0-9_%+'-]+)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?[.])+[A-Za-z]{2,63}$/;
function config() {
  const from = (process.env.SCHEDULE_EMAIL_FROM || process.env.AUTH_EMAIL_FROM || "").trim();
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key || !from || /[\r\n]/.test(from) || !address.test(from.match(/<([^<>]+)>$/)?.[1] || from)) return;
  return { key, from };
}
export const shiftMailerConfigured = () => !!config();
type Mail = { to: [string]; subject: string; text: string };
export async function sendShiftMail(messages: Mail[], id: string) {
  const settings = config();
  if (!settings) throw Error("Shift email unavailable");
  const response = await fetch("https://api.resend.com/emails/batch", {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { authorization: "Bearer " + settings.key, "content-type": "application/json",
      "idempotency-key": id },
    body: JSON.stringify(messages.map(m => ({ ...m, from: settings.from }))),
  });
  if (!response.ok) throw Error("Shift email was not accepted");
  const result = await response.json();
  if (result?.data?.length !== messages.length || !result.data.every((item: {id?: string}) => !!item.id))
    throw Error("Incomplete shift email response");
}

export async function deliverShiftMail(db: Db, board: Board, events: ShiftEvent[], members: string[],
  now: string, job: string, send: typeof sendShiftMail, retry?: string[]) {
  // The dedicated Stickney database is selected by the authenticated worker.
  // Members need an active profile, independent of phone registration.
  const rows = await db.prepare(`with reviewers as (
    select a->>'employeeId' as id from jsonb_array_elements(employee_account_setup()->'accounts') a
    where (a->>'verified')::boolean and (a->>'activated')::boolean
      and scheduler_push_permission(a->>'id','scheduling.manage')
  )
  select e.id,trim(ep.email) as email,exists(select 1 from reviewers r where r.id=e.id) as admin
  from employees e join employee_profiles ep on e.id=ep.employee_id
  where e.active=1 and coalesce(ep.end_date,'')='' and trim(coalesce(ep.email,''))<>''
    and e.id in (select jsonb_array_elements_text(?::jsonb))
  order by e.id`).bind(JSON.stringify(members)).all<{id:string;email:string;admin:boolean}>();
  const messages: Mail[] = [];
  for (const row of rows.results) {
    const p = board.people.find(p => p.id === row.id);
    if (!p || !receivesEmail(board,p) || !address.test(row.email) || row.email.length > 254 || row.email.indexOf("@") > 64) continue;
    const items = events.flatMap(e => {
      const alert = visibleEvent(board,e,row.id,row.admin,now);
      return alert ? [alert] : [];
    });
    if (!items.length) continue;
    const first = items[0];
    const target = first.admin ? "requests" : first.ticket ? "myRequests" : "myAwards";
    const link = "https://stickney-firehouse-manager.vercel.app/?display=portal&page=scheduling&adminTask=" +
      target + (first.ticket ? "&shiftRequest=" + encodeURIComponent(first.ticket) : "");
    const title = items.length === 1 ? first.title : items.length + " schedule updates";
    messages.push({
      to: [row.email], subject: "Stickney FD · " + title.replace(/[\r\n]/g," "),
      text: items.map(item => item.title + "\n" + item.detail).join("\n\n") +
        "\n\nTimes are Central. Open Schedule for the latest assignments.\n" + link,
    });
  }
  const failed: string[] = [];
  for (let i=0; i<messages.length; i+=100) {
    const batch = messages.slice(i,i+100);
    const key = "shift-mail-" + createHash("sha256").update(job + "/" + i).digest("hex");
    if (retry && !retry.includes(key)) continue;
    try { await send(batch,key); } catch { failed.push(key); }
  }
  return failed;
}
