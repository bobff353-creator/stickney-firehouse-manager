# Stickney CIS app-side handoff

Direct CIS delivery is disabled by default. These changes do not configure the hosted secret, approve identifiers, or certify the vendor connection. Existing approved CAD email delivery continues.

## Administrator setup

1. Administration → CIS CAD Integration, enter the department agency identifiers supplied by dispatch. This is an agency scope, not a city or incident-type filter; EMS and out-of-town mutual aid are included.
2. Explicitly map each exact CIS unit name to an existing department Fleet apparatus. Do not guess prefixes or use the department-wide STIF identifier as a rig. Unknown units remain unmapped and appear in delivery receipts.
3. Save the agency ID with delivery disabled. Under **CAD field mapping & preview**, enter any alternate field labels and preview de-identified new, update and clear packets together. Field labels apply across this CIS feed. Blank fields keep built-in aliases. This maps labels only. Custom status codes, nested formats, date conversions or append-only notes may require an adapter. Samples stay in browser memory. Compare the preview against vendor expectations, then save settings with live delivery off.
4. After dispatch IT approves the route and authentication, use **Create dispatch key** and choose the saved agency. Generate a test key for Shadow test mode. Copy the key once and transfer it privately through an approved channel. Set the HTTP Authorization header to the word Bearer followed by a space and the key. Never place credentials in a URL, sample, ticket, or message body. Keep workstation VPN access separate.
5. Save **Shadow test** after authentication is configured. Shadow receipts and incident state are separate from live mode: no dispatch/Daily Log records, board call alerts, or push outbox writes.
6. Test new, partial notes, full unit snapshot, unit assignment/removal, duplicate, older update, full incident close, and a late event after close. Verify two rigs on one call and simultaneous calls, including EMS/mutual aid. Confirm unknown agencies are rejected and unknown units never route to a guessed apparatus.
7. Only after vendor approval and testing, an authorized administrator may create a separate live key for a mapped agency and explicitly confirm live writes. Test keys never authorize live writes. The application still labels end-to-end verification as pending; an accepted receipt alone does not prove a real CIS connection or field-device delivery.
8. Respond Device Modes, select Apparatus Respond, choose the saved Fleet rig, then Save device mode on **each device**. The Live Operations board remains department-wide; Respond and its completed-call history are apparatus-filtered. The board's normal selector and synchronized TV rotation show every active department call. Selecting a call never bypasses the apparatus filter.

## Key handling

- Keys are separate from routing settings. Each applies to one agency and one mode. The server stores a SHA-256 digest, key ID and audit metadata under the department in system_meta. Only the initial creation response returns the key. The panel removes the copy after five minutes or when dismissed.
- To rotate, create a replacement for the same agency and mode, coordinate the switch with dispatch and check delivery before revoking the old one. Unlock and type REVOKE. The unlock code is single-use, specific to the requesting administrator and key, and expires after two minutes. Cancel and lock invalidates it immediately.
- If a response is lost, refresh status and inspect the key list before retrying. Revoke an inaccessible new key. Changing delivery mode does not reset keys. Revocation of a generated key has no effect on independently configured server credentials.
- Approved dispatch sources must share a unique department incident numbering scheme. Review possible ID collisions with existing email calls before enabling any feed.

## Prepared receiver contract (must be confirmed with CIS)

`POST /api/cad/cis` accepts a scoped Bearer dispatch key, a separately configured server-held Bearer secret or `x-cis-signature: sha256=<hex HMAC-SHA256 of exact request body>`. The database integration credential remains server-only and is independent of any browser session. Limit: 64 KB UTF-8 per delivery; exceptionally large merged incidents are rejected rather than partially saved.

Preferred canonical JSON fields:

- `incidentId`: stable identifier, at most 128 characters; never reuse across unrelated incidents.
- `eventId`: stable delivery identifier, at most 128 characters; duplicates are scoped to incident and shadow/live mode. Missing event IDs fall back to an exact body fingerprint.
- `agency`: approved department agency identifier; required on initial events, inherited only on an already accepted incident.
- `status`: `new`, `update`, or explicit incident `closed`. `incidentStatus: closed` explicitly closes the whole incident. `timeIn` alone or a unit becoming available never closes it.
- `dispatchedAt`: initial dispatch date/time with explicit timezone offset or Z. Required on a new incident. `callType` and/or `address` are also required initially.
- `sequence`: nonnegative, safe integer, monotonically increasing per incident; if used initially, required on every subsequent event. Alternatively every update requires `eventAt` with an explicit timezone, strictly later than the last event. Do not send a date/time without an offset.
- `respondingUnits`: complete current unit snapshot (string or scalar array); an explicit empty list clears current assignments. Omitting the field preserves assignments.
- `unitId` plus `unitAction: assigned` / `available` (or equivalent action/status): add or remove just that unit. This does not close the incident. Do not mix a partial unit list with the full-snapshot field.
- `narrative`: replacement current CAD notes, not an append-only delta. Omitted/blank scalar fields preserve prior details. Coordinates require a valid latitude/longitude pair; blanks never become zero/zero.

The parser also supports common aliases and flat form/XML/labeled-text packets. A sanitized actual vendor sample is still required to validate their structure and semantics; this is not a claim of arbitrary vendor-schema compatibility.

## Delivery behavior

- The receipt, merged state, operational incident, Daily Log projection and durable push outbox commit in one existing PostgreSQL transaction. Optimistic guards retry conflicting deliveries; failed saves roll back. No new public tables or permissions are added.
- New notifications use the existing durable outbox/worker. Duplicate or ignored stale events do not schedule another delivery. Realtime board/Respond signaling and fallback timing remain unchanged.
- A first partial update returns retryable HTTP 409 until the full initial snapshot arrives. Closed incidents stay closed, including after late new/update events. Incident IDs must not be recycled.
- Full CIS closure also closes a matching prior email incident. A member-entered return time is preserved. If CAD supplies no reliable closure time, the incident is still suppressed from active/fallback lists without fabricating a return time.
- Current assigned units drive Respond. The union of involved rigs is retained in the Daily Log/history after individual rigs clear.
- CIS becomes authoritative only for an incident it has committed. Later copies from the email/bridge paths cannot overwrite its assignment, notes or closure. Other email incidents are unchanged.
- CIS incidents remain active until explicitly closed; they are not aged out at 12 hours. Existing email-only expiry behavior is retained. Active pools have no pre-filter 12/24-call cap; completed history is filtered before its 25-record cap.

## Verification

Local PostgreSQL/API tests cover authentication, admin gates, disabled/shadow/live isolation, strict scope/mappings, partial updates, unit clear, history, incident closure, email handoff, concurrent duplicates, stale events, rollback/retry, and active query behavior. All test records are fictional and no production incidents are sent. Vendor-side authentication, network delivery, actual payload mapping, live board display, acknowledgments/retries and real device delivery remain required before commissioning.

## Stickney and Cicero commissioning checklist

### Before connecting anything

- Have Stickney designate an approving officer and have Cicero Consolidated Dispatch designate a CAD owner and network contact. Confirm who can pause delivery, who reconciles incidents during an outage, and who supports the pilot after hours.
- Ask the CAD owner and CIS to confirm the installed version, supported outbound interface, available test environment, delivery authentication, acknowledgment and retry rules, and whether the feed provides a heartbeat or an official way to reconcile active incidents.
- Ask dispatch IT to confirm the approved server-to-server route and which side initiates the connection. Describe the Cisco VPN on department PCs to IT. Keep workstation VPN access separate from the hosted receiver design. If the delivery path requires a private network, ask IT and CIS about an approved managed relay or equivalent service.
- Agree on Stickney agency identifiers, exact CAD-to-Fleet unit aliases, fire and EMS scope, mutual aid handling, and which incident fields devices need. Agree on who can see CAD data, which fields can be retained in receipts and offline device storage, and how those records expire. Use sanitized sample packets and an approved private exchange.

### Witness a shadow test

Use a designated test environment and dispatch-approved exercise packets. Keep the existing dispatch and radio procedures in service. Direct CAD stays out of live mode. Keep automatic texts and emails off and confirm the shadow test creates zero notification jobs, including push.

| Exercise | Evidence to record |
| --- | --- |
| New fire and EMS calls, two calls at once, and two Stickney rigs on one call | Match incident IDs, timestamps, routing, and exact rig aliases against the dispatcher’s test log. Include an out-of-scope agency and an unknown unit. |
| Partial notes update, rig reassignment or release, and explicit incident close | Verify omitted fields are preserved, a unit release keeps the other rigs assigned, and only an explicit close clears the incident. |
| Duplicate, out-of-order, late after close, and retried delivery | Verify each event has the expected receipt outcome. Confirm that replay neither duplicates nor reopens a call. |
| Connection loss and missing clear | Measure when operators see loss of freshness and record how dispatch and Stickney reconcile the active incident list. Rehearse who pauses and resumes the feed. |
| Current email bridge and direct CAD see the same incident | Prove how the two sources will be matched before cutover. Confirm how ownership and closure will work once direct CAD is enabled. |
| Shadow isolation and response-device rehearsal | Confirm zero live Response incidents, Daily Log entries, and notification jobs from shadow packets. Use a separate test environment to exercise assigned-rig routing and the Response preplan brief on a phone, tablet, and computer, including missing photos and access notes. |

### Decide whether to activate

Record the test date, approvers, tested CAD version and interface, incident and receipt IDs, observed results, and any open issues. Keep live writes disabled until there is an approved connection, confirmed delivery and persistence, verified device routing, agreed data handling, and a rehearsed rollback. Until those gates pass, treat an empty Response screen as the app’s view and use normal dispatch procedures.

### Note for the department to forward

> Stickney Fire is preparing a CAD shadow test for Firehouse Manager. Could you connect us with the Cicero Consolidated Dispatch CAD administrator and the CIS interface contact? We need to confirm the supported outbound interface and test environment, get sanitized examples of new calls, updates, unit releases and incident closes, and review approved network access and data handling. We’d also like to agree on what to do if the feed stops or a close event is missed. The test would leave the existing dispatch process in service.
