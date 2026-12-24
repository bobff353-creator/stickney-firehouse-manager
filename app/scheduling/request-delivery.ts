import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { PostgresD1Adapter as Db } from "../../db/postgres-adapter";
import { departmentId } from "./push-policy";
import { loadStore, requestQueue } from "./store";
import { textOptIn, todayTime } from "./lib/board";
import { enabledFor } from "./lib/immediate";
import { deliverShiftMail, sendShiftMail } from "./shift-mailer";
import { visibleEvent } from "./shift-events";
import { messageFor, type Activity } from "./request-events";
import {
  emptyOptions,
  requestOptions,
  type RequestOptions,
  type RequestSettings,
} from "./lib/request-alerts";
import { deliverSchedulerPush, webPushPublicConfig } from "../cad-push";

const prefix = "request-alerts:" + departmentId + ":";
const pref = prefix + "prefs:",
  queue = requestQueue,
  report = prefix + "last:";
type Saved = {
  version: string;
  options: RequestOptions;
  member: string;
  phoneHash: string;
  loginHash: string;
};
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function mobileNumber(raw: string) {
  const n = raw.replace(/[().\s-]/g, "");
  return /^\+?1?[2-9]\d{9}$/.test(n) ? "+1" + n.slice(-10) : "";
}
function smsConfig() {
  const {
    SCHEDULE_SMS_ENABLED,
    SCHEDULE_TWILIO_ACCOUNT_SID: account,
    SCHEDULE_TWILIO_AUTH_TOKEN: token,
    SCHEDULE_TWILIO_FROM: from,
  } = process.env;
  return SCHEDULE_SMS_ENABLED === "true" &&
    account &&
    /^AC[0-9a-f]{32}$/i.test(account) &&
    token &&
    from &&
    /^\+1\d{10}$/.test(from)
    ? { account, token, from }
    : null;
}
async function sendText(to: string, body: string) {
  const cfg = smsConfig();
  if (!cfg || !to) throw Error("Text not configured");
  const res = await fetch(
    "https://api.twilio.com/2010-04-01/Accounts/" +
      cfg.account +
      "/Messages.json",
    {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      headers: {
        Authorization:
          "Basic " +
          Buffer.from(cfg.account + ":" + cfg.token).toString("base64"),
      },
      body: new URLSearchParams({ To: to, From: cfg.from, Body: body }),
    },
  );
  if (!res.ok || !(await res.json()).sid) throw Error("Text not accepted");
}
async function contact(
  db: Db,
  member: string,
  recipient?: { id: string; loginHash: string },
) {
  if (!member) return { phone: "", consent: false };
  const { board } = await loadStore(db);
  const row = await db
    .prepare(
      "select ep.phone, lower(trim(ep.email)) email,exists(select 1 from employee_account_links l where l.employee_id=e.id and l.user_id::text=?) linked from employees e join employee_profiles ep on ep.employee_id=e.id where e.id=? and e.active=1 and (coalesce(ep.end_date,'')='' or ep.end_date>=to_char(now() at time zone 'America/Chicago','YYYY-MM-DD'))",
    )
    .bind(recipient?.id || "", member)
    .first<{ phone: string; email: string; linked: boolean }>();
  return {
    phone: mobileNumber(row?.phone || ""),
    consent:
      textOptIn(board, member) &&
      (!recipient ||
        !!row?.linked ||
        hash(row?.email || "") === recipient.loginHash),
  };
}
export async function readSettings(
  db: Db,
  id: string,
  email: string,
): Promise<RequestSettings> {
  const row = await db
    .prepare(
      "select employee_id_for_login(?) member,(select value from system_meta where key=?) settings,(select value from system_meta where key=?) last,(select count(*) from push_subscriptions where user_id=? and department_id=? and active=1) devices",
    )
    .bind(email, pref + id, report + id, id, departmentId)
    .first<{
      member: string;
      settings: string;
      last: string;
      devices: number;
    }>();
  if (!row) throw Error("Unavailable");
  const current: Saved | undefined = row.settings
    ? JSON.parse(row.settings)
    : undefined;
  const { phone, consent } = await contact(db, row.member);
  return {
    options: current ? requestOptions.parse(current.options) : emptyOptions(),
    version: current?.version || "",
    devices: Number(row.devices),
    pushConfigured: webPushPublicConfig().configured,
    textConfigured: !!smsConfig(),
    mobile: !!phone,
    consent:
      consent &&
      (!current?.options.text.length || current.phoneHash === hash(phone)),
    last: row.last || undefined,
  };
}
export async function saveSettings(
  db: Db,
  id: string,
  email: string,
  version: string,
  options: RequestOptions,
) {
  const member =
    (
      await db
        .prepare("select employee_id_for_login(?) member")
        .bind(email)
        .first<{ member: string }>()
    )?.member || "";
  const { phone, consent } = await contact(db, member);
  if (options.text.length && (!consent || !phone)) return "consent";
  const value: Saved = {
    version: randomUUID(),
    options,
    member,
    phoneHash: phone ? hash(phone) : "",
    loginHash: hash(email.trim().toLowerCase()),
  };
  const key = pref + id;
  const write = version
    ? db
        .prepare(
          "update system_meta set value=?,updated_at=CURRENT_TIMESTAMP where key=? and value::jsonb->>'version'=?",
        )
        .bind(JSON.stringify(value), key, version)
    : db
        .prepare(
          "insert into system_meta(key,value) values(?,?) on conflict(key) do nothing",
        )
        .bind(key, JSON.stringify(value));
  return (await write.run()).meta.changes === 1 ? "saved" : "conflict";
}
// Snapshot the subscription revision in the same transaction as the
// request. No job is created for a user who has all switches off.
export function queueRequestAlerts(
  db: Db,
  events: Activity[],
  version: number,
  now: number,
) {
  const key = queue + String(version).padStart(12, "0") + ":";
  // Limit a large month publication to one summary per kind and time window.
  const groups = new Map<string, Activity>();
  for (const event of events) {
    const key = event.kind + ":" + event.soon;
    const previous = groups.get(key);
    if (!previous) groups.set(key, { ...event, count: 1 });
    else {
      const earliest = previous.start <= event.start ? previous : event;
      groups.set(key, { ...earliest, count: (previous.count || 1) + 1 });
    }
  }
  return db
    .prepare(
      `insert into system_meta(key,value)
 select ? || right(key,36),jsonb_build_object('version',value::jsonb->>'version','at',?::bigint,'events',?::jsonb)::text
 from system_meta where case when key like ? then (jsonb_array_length(value::jsonb->'options'->'push')>0 or jsonb_array_length(value::jsonb->'options'->'text')>0) else false end`,
    )
    .bind(key, now, JSON.stringify([...groups.values()]), pref + "%");
}

type Providers = {
  mail: typeof sendShiftMail;
  push: typeof deliverSchedulerPush;
  text: typeof sendText;
  configured: () => { push: boolean; text: boolean };
};
const providers: Providers = {
  mail: sendShiftMail,
  push: deliverSchedulerPush,
  text: sendText,
  configured: () => ({
    push: webPushPublicConfig().configured,
    text: !!smsConfig(),
  }),
};
type Subscription = { endpoint: string; p256dh: string; auth: string };
type Job = { key: string; value: string };
async function deliverShiftEvents(db: Db, job: Job, sender: Providers) {
  const data = JSON.parse(job.value) as {
    at: number; ids: string[]; emailMembers?: string[]; attempts?: number; retryAt?: number; failed?: string[];
  };
  const remove = (value: string) => db.prepare("delete from system_meta where key=? and value=?")
    .bind(job.key, value).run();
  const replace = (prior: string, next: string) => db.prepare(
    "update system_meta set value=?,updated_at=CURRENT_TIMESTAMP where key=? and value=?"
  ).bind(next, job.key, prior).run();
  if (Date.now() - data.at >= 1800000 || (data.attempts || 0) >= 5) {
    await remove(job.value);
    return;
  }
  if (!data.emailMembers && !sender.configured().push) {
    await replace(job.value, JSON.stringify({ ...data, retryAt: Date.now() + 60000 }));
    return;
  }
  const { board } = await loadStore(db);
  const ids = new Set(data.ids);
  const events = board.shiftEvents?.filter(e => ids.has(e.id) && enabledFor(board.immediate,e.kind));
  if (!events?.length) {
    await remove(job.value);
    return;
  }
  const devices = data.emailMembers ? {results: []} : await db.prepare(`with accounts as (
    select a->>'id' as uid, a->>'employeeId' as member
    from jsonb_array_elements(employee_account_setup()->'accounts') a
    where (a->>'verified')::boolean and (a->>'activated')::boolean
  )
  select s.endpoint,s.p256dh,s.auth,s.user_id as uid,accounts.member,
    scheduler_push_permission(s.user_id,'scheduling.manage') as admin
  from push_subscriptions s join accounts on accounts.uid=s.user_id
  where s.active=1 and s.department_id=?
    and (scheduler_push_permission(s.user_id,'scheduling.view')
      or scheduler_push_permission(s.user_id,'scheduling.manage'))`)
    .bind(departmentId).all<Subscription & {uid:string;member:string;admin:boolean}>();
  const now = todayTime();
  // Compare and swap the exact job before sending. A stopped worker's lease
  // expires. A stable receipt ID lets the service worker suppress redelivery.
  const attempts = (data.attempts || 0) + 1;
  const lease = JSON.stringify({ ...data, attempts, retryAt: Date.now() + 90000 });
  if (!(await replace(job.value, lease)).meta.changes) return;
  const failed = data.emailMembers
    ? await deliverShiftMail(db,board,events,data.emailMembers,now,job.key,sender.mail,data.failed)
    : [];
  await Promise.all(devices.results.map(async device => {
    const key = hash(JSON.stringify([device.uid, device.member, device.endpoint]));
    if (data.failed && !data.failed.includes(key)) return;
    const person = board.people.find(p => p.id === device.member);
    if ((!person?.active && !(device.admin && !device.member)) ||
        (!board.requirePush && !person?.push)) return;
    const alerts = events.flatMap(e => {
      const item = visibleEvent(board,e,device.member || "",device.admin,now);
      return item ? [item] : [];
    });
    if (!alerts.length) return;
    const first = alerts[0];
    const receipt = hash(job.key + ":" + key);
    const eventId = [receipt.slice(0,8), receipt.slice(8,12), receipt.slice(12,16),
      receipt.slice(16,20), receipt.slice(20,32)].join("-");
    const { endpoint, p256dh, auth } = device;
    try {
      await sender.push({ endpoint, p256dh, auth }, {
        eventId, kind: "scheduler", tag: "shift-" + first.id,
        title: alerts.length > 1 ? alerts.length + " schedule updates" : first.title,
        body: first.detail + (alerts.length > 1 ? " and more" : "") + ". Open Schedule for details.",
        url: "/?display=portal&page=scheduling&adminTask=" +
          (first.admin ? "requests" : first.kind === "award" || first.kind === "assignmentChanged" ? "myAwards" : "myRequests") +
          (first.ticket ? "&shiftRequest=" + encodeURIComponent(first.ticket) : ""),
      }, 900);
    } catch (error) {
      const status = (error as {statusCode?: number} | null)?.statusCode;
      if (status !== 404 && status !== 410) failed.push(key);
    }
  }));
  if (!failed.length || attempts >= 5) {
    await remove(lease);
    if (failed.length) throw Error("Shift alert retries exhausted");
  } else {
    // Retry only failed subscriptions. Resolve permission, active status,
    // current ticket state and department rules again on every attempt.
    await replace(lease, JSON.stringify({ ...data, attempts, failed,
      retryAt: Date.now() + 60000 * attempts }));
  }
}

async function deliver(db: Db, job: Job, sender: Providers) {
  if (job.key.endsWith(":immediate") || job.key.endsWith(":email")) return deliverShiftEvents(db,job,sender);
  const id = job.key.slice(-36);
  const data = JSON.parse(job.value) as {
    version: string;
    at: number;
    events: Activity[];
  };
  const now = Date.now();
  const setting = await db
    .prepare(
      "select value from system_meta where key=? and value::jsonb->>'version'=? and scheduler_push_permission(?,'scheduling.manage')",
    )
    .bind(pref + id, data.version, id)
    .first<{ value: string }>();
  const saved: Saved | undefined = setting
    ? JSON.parse(setting.value)
    : undefined;
  const valid = saved && now - data.at < 1800000;
  const push = valid ? messageFor(data.events, saved.options.push, now) : null;
  const sms = valid ? messageFor(data.events, saved.options.text, now) : null;
  const config = sender.configured();
  const devices =
    push && config.push
      ? (
          await db
            .prepare(
              "select endpoint,p256dh,auth from push_subscriptions where user_id=? and department_id=? and active=1",
            )
            .bind(id, departmentId)
            .all<Subscription>()
        ).results
      : [];
  const phone =
    sms && config.text && saved
      ? await contact(db, saved.member, { id, loginHash: saved.loginHash })
      : null;
  // Claim once before contacting a provider. A retry after an uncertain
  // provider response must never generate a second billable text.
  const claimed = await db
    .prepare("delete from system_meta where key=? and value=?")
    .bind(job.key, job.value)
    .run();
  if (!claimed.meta.changes || (!push && !sms) || !saved) return;
  const allowed = await db
    .prepare(
      "select 1 ok from system_meta where key=? and value=? and scheduler_push_permission(?,'scheduling.manage')",
    )
    .bind(pref + id, setting!.value, id)
    .first();
  if (!allowed) return;
  const eventId = randomUUID();
  const results = await Promise.all([
    (async () => {
      if (!push) return "";
      if (!config.push) return "Push unavailable";
      if (!devices.length) return "No push device";
      const payload = {
        kind: "scheduler",
        tag: "request-" + eventId,
        eventId,
        title: push.title,
        body: push.body,
        url: "/?display=portal&page=scheduling&adminTask=requests",
      };
      const sent = await Promise.allSettled(
        devices.map((d) => sender.push(d, payload, push.ttl)),
      );
      return (
        "Push provider accepted " +
        sent.filter((s) => s.status === "fulfilled").length +
        " of " +
        sent.length +
        " devices"
      );
    })(),
    (async () => {
      if (!sms) return "";
      if (!config.text) return "Text service off";
      if (
        !phone?.consent ||
        !phone.phone ||
        hash(phone.phone) !== saved.phoneHash
      )
        return "Text skipped · Check consent and number";
      try {
        await sender.text(
          phone.phone,
          ("Stickney Fire: " + sms.title + ". " + sms.body).replaceAll(
            "·",
            "-",
          ),
        );
        return "Text accepted by provider";
      } catch {
        return "Text acceptance unconfirmed";
      }
    })(),
  ]);
  const stamp = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(now);
  await db
    .prepare(
      "insert into system_meta(key,value) values(?,?) on conflict(key) do update set value=excluded.value,updated_at=CURRENT_TIMESTAMP",
    )
    .bind(report + id, stamp + " CT · " + results.filter(Boolean).join(" · "))
    .run();
}
export async function drainRequestAlerts(
  db: Db,
  sender: Providers = providers,
) {
  const jobs = await db
    .prepare(
      `select key,value from system_meta where case when key like ?
       then coalesce((value::jsonb->>'retryAt')::bigint,0) <= ?::bigint else false end
       order by key limit 12`,
    )
    .bind(queue + "%", Date.now())
    .all<Job>();
  const results = await Promise.allSettled(
    jobs.results.map((job) => deliver(db, job, sender)),
  );
  if (results.some((r) => r.status === "rejected"))
    throw Error("Request alert processing incomplete");
  return jobs.results.length;
}
