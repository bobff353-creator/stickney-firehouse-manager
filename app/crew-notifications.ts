import "server-only";
import { after } from "next/server";
import { backgroundDatabase } from "./background-database";
import { deliverSchedulerPush, webPushPublicConfig } from "./cad-push";
export function crewEmailSender() {
  const from = (
    process.env.NOTIFICATION_EMAIL_FROM ||
    process.env.AUTH_EMAIL_FROM ||
    ""
  ).trim();
  const address = from.match(/^[^<>\r\n]*<([^<>\s]+)>$/)?.[1] || from;
  const valid =
    from.length < 320 &&
    !/[\r\n]/.test(from) &&
    /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(address);
  return { from, address, valid };
}
export function crewDeliveryConfig() {
  const { from, valid } = crewEmailSender();
  return {
    push: webPushPublicConfig().configured,
    email:
      process.env.NOTIFICATION_EMAIL_ENABLED === "true" &&
      !!process.env.RESEND_API_KEY &&
      valid,
    from,
  };
}
// Admin read-only check. Never return sender addresses, API keys or recipient data.
export async function inspectCrewEmail() {
  const config = crewDeliveryConfig(),
    sender = crewEmailSender();
  if (!sender.valid || !process.env.RESEND_API_KEY)
    return { configured: config.email, provider: "not_configured" };
  try {
    const response = await fetch("https://api.resend.com/domains", {
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok)
      return {
        configured: config.email,
        provider: "unavailable",
        status: response.status,
      };
    const payload = (await response.json()) as {
      data?: { name?: string; status?: string }[];
    };
    const domain = sender.address.split("@")[1].toLowerCase();
    const saved = payload.data?.find((d) => d.name?.toLowerCase() === domain);
    return {
      configured: config.email,
      provider: saved?.status === "verified" ? "verified" : "unverified",
      senderDomain: domain,
      domains: (payload.data || []).map(d=>({name:d.name,status:d.status})),
    };
  } catch {
    return { configured: config.email, provider: "unavailable" };
  }
}
export type CrewDeliveryJob = {
  id: string;
  lease: string;
  channel: "push" | "email";
  eventId: string;
  title: string;
  body: string;
  email: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  ttl: number;
};
export async function drainCrewJobs(
  jobs: CrewDeliveryJob[],
  send: (job: CrewDeliveryJob) => Promise<number>,
) {
  return Promise.all(
    jobs.map(async (job) => {
      let status = 0;
      try {
        status = await send(job);
      } catch (error) {
        const code = Number((error as { statusCode?: number })?.statusCode);
        status = code >= 400 && code <= 599 ? code : 0;
      }
      return { id: job.id, lease: job.lease, status };
    }),
  );
}
export async function runCrewNotifications() {
  const db = backgroundDatabase(),
    config = crewDeliveryConfig();
  await db.prepare("SELECT crew_enqueue() AS count").first();
  const rows = await db
    .prepare("SELECT crew_claim(?::boolean,?::boolean) AS job")
    .bind(config.email, config.push)
    .all<{ job: CrewDeliveryJob }>();
  const outcomes = await drainCrewJobs(
    rows.results.map((r) => r.job),
    async (job) => {
      if (job.channel === "push") {
        await deliverSchedulerPush(
          job,
          {
            kind: "crew",
            eventId: job.eventId,
            title: job.title,
            body: job.body,
            tag: "crew-" + job.eventId,
            url: "/?display=portal&page=my-account&crew=work",
          },
          job.ttl,
        );
        return 201;
      }
      const result = await fetch("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": job.id,
        },
        body: JSON.stringify({
          from: config.from,
          to: [job.email],
          subject: "Stickney · " + job.title,
          text:
            job.body +
            "\n\nOpen Groups & work:\nhttps://stickney-firehouse-manager.vercel.app/?display=portal&page=my-account&crew=work\n\nChange email or push choices under My notifications in Groups & work.",
        }),
      });
      if (!result.ok) return result.status;
      const receipt = await result.json().catch(() => null);
      return typeof receipt?.id === "string" ? 201 : 0;
    },
  );
  if (outcomes.length)
    await db
      .prepare("SELECT crew_finish(?) AS saved")
      .bind(Buffer.from(JSON.stringify(outcomes)).toString("base64"))
      .first();
  return {
    accepted: outcomes.filter((o) => o.status >= 200 && o.status < 300).length,
    failed: outcomes.filter((o) => o.status < 200 || o.status >= 300).length,
    emailConfigured: config.email,
    pushConfigured: config.push,
  };
}
export function wakeCrewNotifications() {
  try {
    after(async () => {
      try {
        await runCrewNotifications();
      } catch {
        console.error(
          "Group notifications remain queued for scheduled recovery.",
        );
      }
    });
  } catch {
    /* Cron owns recovery. */
  }
}
