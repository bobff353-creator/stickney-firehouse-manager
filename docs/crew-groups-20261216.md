# Employees: groups and apparatus work

Employees → Groups manages Vehicle maintenance, EMS, Tool maintenance, Radios,
Airpacks and Gear. These are empty configuration groups; no employees are assigned
automatically. Administrators can add groups, select current employees, pause a
group, and check its equipment topics, update types and allowed work actions.

My Account → Groups & work gives members their matching write-ups, notification
choices and recent updates. Each member can select all allowed updates or individual
types, turn push off, and opt into email separately for each group. Email defaults
off. Device push permission is still controlled by the existing portal push setup.

Group members can only perform the actions enabled for a matching topic. Progress,
scheduled repair, reported repair, saved replacement, out-of-service and retirement
are separate actions. Reported repairs and replacements retain existing crew
verification. Replacement selects an existing compatible saved item on the same
apparatus; the original item and write-up remain. Retirement preserves history and
rejects containers with active contents. Full inventory editing remains in Inventory.

## Capture and delivery

Database triggers capture new deficiencies, SCBA failures/corrections, completed
apparatus checks, work-order progress and inventory changes from the existing
screens. Topics use existing equipment categories, check types and item names;
administrators can include Other equipment where needed. Unclassifiable names may
require selecting that topic. Existing history is not replayed to newly added members.

The cron worker runs every five minutes. Overdue checks, service dates and repair
dates produce one digest per topic/day. A group form save also wakes the worker.
Overlapping groups deduplicate delivery per event/member/channel/device. Dispatch
retains its separate emergency queue. Current membership, employment, inventory
access, preferences and owned device subscriptions are checked before claiming a
delivery. Retry leases and device receipts prevent duplicate processing. Provider
acceptance does not prove a notification was displayed or read.

Optional email uses Resend only when NOTIFICATION_EMAIL_ENABLED=true,
NOTIFICATION_EMAIL_FROM (or the existing AUTH_EMAIL_FROM) is a valid sender address
and RESEND_API_KEY is configured. Existing display-name senders are supported.
Email remains off without those settings; the interface reports this. The existing
Bob-only Outlook test endpoint is not used. No automatic text delivery is added.

The December 16 follow-up adds phone setup and a personal group push test directly
to My notifications. The test targets only the signed-in member's current registered
device and opens Groups & work; receipt requires the member's confirmation. iPhone
and iPad setup explains Add to Home Screen and permission from the installed app.
Expired endpoints can be replaced by Enable push, changed server keys require a
reconnect, and startup has a recovery timeout. Apparatus-only members can register
without granting access to scheduling or CAD. Existing department-required push
policy is preserved. Email and group push remain separate saved preferences.

An administrator can inspect email domain verification through the authenticated
read-only groups API with delivery=check. This returns readiness only; no sender,
credential, endpoint or recipient information is exposed and no message is sent.
DNS records returned by this administrator check are limited to the configured
department sender domain. Check email setup requests verification for that exact
saved domain. The queue and interface both hold email until the provider confirms
verification, even when the environment delivery flag is enabled. No unrelated
provider domains are exposed. Once DNS is verified, opted-in group email activates
without changing employee preferences or issuing a new deployment.
The follow-up's 96 targeted notification/access tests passed, including email-only
opt-in, withdrawal before delivery, exact sender-domain verification, provider
receipt handling, owned-device testing and group notification links. Isolated React
forms covered Android setup, iPhone installation guidance, expired-device recovery,
email-only saving and test acknowledgement, plus light/dark responsive layouts.
The follow-up additionally tests holding unverified email and restricting provider
verification to the configured sender. Real physical-device receipt and mailbox delivery require the receiving member's
verification; fixture acceptance does not establish either.

For support from a computer, Test my registered phones sends a clearly marked
personal test only to the current signed-in account's active registrations. Client
account identifiers are ignored. It preserves department boundaries and reports
provider acceptance separately from actual receipt. A member who does not see it
must check Android Chrome notification permissions and Do Not Disturb, then
reconnect push on the intended phone if the registration is stale.

## Permissions and persistence

The API derives the department, login and grants from the verified inventory session,
checks same-origin writes and resolves the existing employee account link. No client
department or employee identity controls a save. Private RLS-enabled tables and
functions have no browser grants; the existing trusted server bridge calls them only
after authorization. Group administration requires employees.manage. Existing
inventory administrator grants remain usable; membership grants only matching work
actions. Updates use saved versions, row locks and action receipts. Notification
preferences also serialize initial saves to avoid overwriting concurrent choices.

## Verification

- Node 24, npm ci with the committed lock, TypeScript, production build and changed-file ESLint passed.
- The 301-check regression run passed 300 checks and found an outdated shell-cache
  expectation (v3 versus the existing v5). The corrected cache test now also checks
  crew receipt preservation. All 25 targeted group/worker tests passed afterward.
- Isolated PostgreSQL tests execute the migration and the existing crew verification
  trigger. Coverage includes authorization, department isolation, current employment,
  version conflicts, idempotency, scheduling, replacement history, safe retirement,
  SCBA failures/corrections, event capture, email opt-in, deduplication, revoked access,
  retry leases and overdue digests. API fixtures reject unauthorized/cross-origin writes.
  The actual SQL adapter is also exercised against PostgreSQL for workspace reads,
  preference saves and worker claims. Explicit boolean casts preserve compatibility
  with the legacy gateway's numeric boolean encoding.
- Actual React form fixtures exercised failed save, preserved choices, retry, member
  selection, notification choices and work progress. Widths 320, 390, 820 and 1440
  were checked in light and dark themes without horizontal overflow.
- Live production writes/messages are not used as test fixtures. Physical device
  delivery, email delivery and concurrent real users are not established by these tests.

Deployment SHA, applied migration, production health and live read-only review are
reported separately in the release handoff.
