# Scheduling reliability review

The review followed the member schedule, saved availability, shift requests and trades, plus administrator staffing, recurring crews, approvals, and Auto-Distribution. Live inspection was read-only. Save failures, competing edits, and role boundaries were exercised with fictional schedules.

| Finding | Change |
| --- | --- |
| A large availability repeat saved in multiple transactions. The first group of dates could survive a later failure. | Save every selected date together. Reject invalid dates, oversized repeats, and changes to dates that no longer match the form's saved snapshot. |
| Editing or removing an availability entry from an old tab could erase a newer edit. A single-date edit also offered repeat controls. | Check the original entry before overwriting or removing it. A saved-date editor now edits that date. New requests retain repeat options and show how many existing dates they replace. |
| A lost response let users retry without knowing whether a save happened. Late refresh responses could replace newer displayed data. | Block writes until refresh after an uncertain response. Keep the draft, compare it with the current saved entries, and offer Done when they match. Ignore superseded reads. |
| Direct assignment changes deleted request history before confirming the assignment and accepted out-of-date position selections. | Compare the saved member, role, date, and hours. Save the assignment and cancellation of affected pending requests together. Keep historical claims and trades. |
| A trade for a shift that started earlier that day could proceed, and some closed or duplicate requests produced confusing results. | Check the actual start time through offer, acceptance, and approval. Prevent stale claim denials and return clear responses for duplicate trades and out-of-date saves. |
| The scheduler mutation endpoint did not explicitly verify the request origin. | Reuse the portal's same-origin check before any scheduler write. |
| Retired patterns from the December import displayed “Every 0 days” and offered an edit link. | Show the saved interval only when present, and label the retired action “View saved pattern.” |

Auto-Distribution still checks saved availability for the full shift, including overnight coverage. A blank calendar, recurring crew membership, or a shift request alone does not grant availability for Auto-Distribution. The existing qualification, time-off, overlap and priority checks remain in place. No live distribution run or scheduling mutation was used for testing.

The focused suite passed 197 tests. Isolated PostgreSQL verified rollback, stale-save conflicts, scope, and request history. Browser rehearsal verified loss of a save response, recovery without a second write, month pagination, opening a single saved date, and an administrator assignment. The edit dialog fit at 390, 820, and 1388 pixels with light and dark browser preferences. Live read-only checks opened the member schedule, administration, recurring crews and the distribution rules. The production build and TypeScript checks passed. ESLint reported one existing unused component warning.

Coverage does not include every control, a physical phone, live delivery or simultaneous activity through every legacy staffing tool. Explicit one-day position removal and editing in the legacy tool were outside the transaction changes for direct assignments. No schema migration or new dependency was needed.

Production review also opened approvals, alerts, and shift patterns without changing them. The released member form retained an unsaved draft until explicitly discarded. After the label fix, a retired pattern opened with the saved details and no edit action. The final label revision passed 15 focused checks and Vercel built it from the pushed commit.

Revision `52a24aa96aa85a9799e57ee469230b0b304adc8c` is live on deployment `dpl_HtNwjQLeRvY363guuVT3GCcEso7q`. The canonical health endpoint reported `52a24aa96aa8`. Before and after fingerprints matched for assignments, shift patterns, recurring crews, and availability. Enabled automatic email, text, and scheduler push rule counts remained zero.
