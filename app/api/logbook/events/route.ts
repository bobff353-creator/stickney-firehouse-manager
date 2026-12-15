import { ensureDatabase } from "../../../../db/bootstrap";
import { hasPermission } from "../../../server-permissions";
import {
  occurrences,
  type EventDraft,
  type CalendarItem,
} from "../../../log-events";
import { chicagoOperationalContext } from "../../../operational-day";

type Db = Awaited<ReturnType<typeof ensureDatabase>>;
async function allowed(request: Request, db: Db) {
  return (
    (await hasPermission(request, db, "settings.manage")) &&
    (await hasPermission(request, db, "daily_log.view")) &&
    (await hasPermission(request, db, "daily_log.manage"))
  );
}
const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });
const forbidden = () =>
  fail("Daily Log administration access is required.", 403);
const conflict = () =>
  fail(
    "This event changed. Return to events and review the latest version before editing.",
    409,
  );
const columns =
  "id, title, body, starts_at AS startsAt, ends_at AS endsAt, updated_at AS version, invite_status AS source";
export async function GET(request: Request) {
  try {
    const db = await ensureDatabase();
    if (!(await allowed(request, db))) return forbidden();
    const rows = await db
      .prepare(
        "SELECT " +
          columns +
          " FROM chief_board_items WHERE active=1 AND item_type='event' AND ends_at > ? ORDER BY starts_at,id",
      )
      .bind(new Date().toISOString())
      .all<CalendarItem>();
    return Response.json(
      {
        events: rows.results.map((r) => ({
          ...r,
          source: r.source === "board-only" ? "board-only" : "chief",
        })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return fail("Events unavailable. Try again.", 503);
  }
}
type Change = {
  action: "add" | "edit" | "cancel";
  requestId: string;
  id: string;
  version: string;
  draft: EventDraft;
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return forbidden();
  const actor = request.headers
    .get("oai-authenticated-user-email")
    ?.trim()
    .toLowerCase();
  if (!actor) return forbidden();
  try {
    const db = await ensureDatabase();
    if (!(await allowed(request, db))) return forbidden();
    const input = (await request.json().catch(() => null)) as Change | null;
    if (
      !input ||
      !uuid.test(input.requestId) ||
      !["add", "edit", "cancel"].includes(input.action)
    )
      return fail("Choose an event action.");
    const { action, requestId, draft, id, version } = input;
    const adding = action === "add",
      cancel = action === "cancel";
    if (!adding && (!uuid.test(id) || typeof version !== "string" || !version))
      return fail("Choose an existing event.");
    const signature = JSON.stringify([
      action,
      adding ? null : id,
      adding ? null : version,
      cancel ? null : draft,
    ]);
    const replay = async () => {
      const prev = await db
        .prepare(
          "SELECT actor,summary FROM record_revisions WHERE id=? AND record_type='logEvent'",
        )
        .bind(requestId)
        .first<{ actor: string; summary: string }>();
      if (!prev) return null;
      if (
        prev.actor !== actor ||
        JSON.parse(prev.summary).signature !== signature
      )
        return conflict();
      return Response.json({
        ok: true,
        requestId,
        count: JSON.parse(prev.summary).count,
      });
    };
    const prior = await replay();
    if (prior) return prior;
    const now = new Date().toISOString();
    const old = adding
      ? null
      : await db
          .prepare(
            "SELECT " +
              columns +
              " FROM chief_board_items WHERE id=? AND active=1 AND item_type='event' AND invite_status='board-only'",
          )
          .bind(id)
          .first<CalendarItem>();
    if (!adding && (!old || old.version !== version || old.endsAt <= now))
      return conflict();
    let dates: ReturnType<typeof occurrences> = [];
    if (!cancel) {
      if (
        !draft ||
        typeof draft.title !== "string" ||
        !draft.title.trim() ||
        draft.title.length > 100 ||
        typeof draft.body !== "string" ||
        !draft.body.trim() ||
        draft.body.length > 700
      )
        return fail("Enter a title and location or details.");
      if (!adding && draft.repeat !== "once")
        return fail("Edit one occurrence at a time.");
      try {
        dates = occurrences(draft);
      } catch (e) {
        return fail(
          e instanceof Error ? e.message : "Check event dates and times.",
        );
      }
      if (
        draft.date < chicagoOperationalContext().operationalDate ||
        dates[0].endsAt <= now
      )
        return fail("Choose a shift and time that have not ended.");
    }
    const total = cancel ? 1 : dates.length;
    const writes = [];
    for (let i = 0; i < total; i++) {
      const eventId = adding ? crypto.randomUUID() : id;
      const next = cancel ? null : dates[i];
      const fields = next
        ? [
            draft.title.trim(),
            draft.body.trim(),
            next.startsAt.slice(0, 10),
            next.startsAt,
            next.endsAt,
          ]
        : [];
      if (adding) {
        writes.push(
          db
            .prepare(
              "INSERT INTO chief_board_items (id,item_type,title,body,event_date,starts_at,ends_at,invite_status,active,created_by,created_at,updated_at) VALUES (?,'event',?,?,?,?,?,'board-only',1,?,?,?)",
            )
            .bind(eventId, ...fields, actor, now, now)
            .expectChanges(1),
        );
      } else {
        const set = cancel
          ? "active=0"
          : "title=?,body=?,event_date=?,starts_at=?,ends_at=?";
        writes.push(
          db
            .prepare(
              "UPDATE chief_board_items SET " +
                set +
                ",updated_at=? WHERE id=? AND active=1 AND item_type='event' AND invite_status='board-only' AND updated_at=?",
            )
            .bind(...fields, now, eventId, version)
            .expectChanges(1),
        );
      }
      writes.push(
        db
          .prepare(
            "INSERT INTO record_revisions (id,record_type,record_id,revision_number,action,summary,actor,changed_at) SELECT ?,'logEvent',?,COALESCE(MAX(revision_number),0)+1,?,?,?,? FROM record_revisions WHERE record_type='logEvent' AND record_id=?",
          )
          .bind(
            i === 0 ? requestId : crypto.randomUUID(),
            eventId,
            action,
            JSON.stringify({ signature, count: total, old, next }),
            actor,
            now,
            eventId,
          )
          .expectChanges(1),
      );
    }
    try {
      await db.batch(writes);
    } catch (e) {
      const retry = await replay();
      if (retry) return retry;
      if (e instanceof Error && /SAVE_CONFLICT/.test(e.message))
        return conflict();
      throw e;
    }
    return Response.json({ ok: true, requestId, count: total });
  } catch {
    return fail(
      "Could not confirm the change. Keep the form open and retry.",
      503,
    );
  }
}
