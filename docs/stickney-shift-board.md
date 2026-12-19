# Stickney scheduling

The department Scheduling page uses the new shift board. Other departments and the read-only Test View retain their separate workspaces. The application resolves the department through the portal host and the employee through the authenticated login. A member cannot switch identities. Scheduling management and schedule setup are separate permissions. Employees remains authoritative for identity, service, pay rank, single-role status and clearance. A shorter scheduling end date can be saved in Schedule roster. Check missing start dates there before using seniority. A saved recurring pattern can run without a hire date. For auto-fill, known dates sort before unknown dates at a seniority tie.

## Schedule overview and roster

The smaller Home tiles include **Acknowledgment** for admins with setup permission. It shows how many active members still need to confirm the current message, or Off. Select the tile to open the message and confirmation list. Published schedule change receipts remain separate. On narrow screens, the shortcut spans the row below the four counts.

**Schedule roster** lists active members without an end date. Use **Manage last working days** to review or correct scheduling-only dates. Employment dates are managed in Employees. Hiding someone from this list preserves their record and schedule history.

## Opening options

In **Setup → Opening options**, review and save each switch separately. All three choices start on. Turning all three off leaves a read-only list of open positions.

- **Pickup** submits the position for approval.
- **Interested** records interest only. The member can still submit a separate pickup when enabled.
- **Add to my availability** saves the hours for any eligible position. It creates no request or assignment. Review the exact hours before saving. Contiguous windows with the same start date may extend existing availability. To change a recurring or unavailable entry or resolve separate windows, use **My schedule → Availability**.

The opening’s deadline applies to all choices here. The separate availability calendar remains accessible. Hiding choices preserves existing requests and calendar entries.

## Smart trades and giveaways

**Setup → Smart trades & giveaways** has independent switches. Both start off. Turning one on applies to new open offers. Named invitations still require the exact role. Turning it off prevents approval of accepted smart plans until the option is restored or the request is withdrawn and replaced.

A member with full availability can take an open offer when the team can cover each affected seat. The scheduler looks for an officer, then an acting officer, followed by Engine Driver, Ambulance Driver and FF/Attendant. It uses employee qualifications and only moves members working the same shift pattern, date and hours. For example, an engine driver qualified to act as officer can take that seat, the ambulance driver can move to engine, the attendant can drive the ambulance and the new member can cover the attendant seat if each is cleared.

The member reviews the proposed positions before accepting. Trades also require agreement on the return shift. Approval checks both crews again and applies the entire change together using existing approval settings. If the plan changes, review a new offer. Members moving seats cannot approve their own change. Approved changes appear in the affected members’ schedule updates.

## Shift Builder

Open **Setup → Shift Builder** and choose a shift pattern to set its hours, positions and workers. Expand **Recurring assignments** to see repeats across shifts. Choose an assignment to edit it or use **Stop repeating**. The recurring assignment count in Month setup and existing roster links open this list directly.

### Navigation decision · December 19, 2026

Shift Builder replaces the separate Shifts and Recurring crews entries. Both workflows use the same saved assignments. Keeping the list inside the builder preserves individual edits and makes cross-shift review available without a second Setup tab. Permissions and the review and save steps stay the same.

The isolated board retained the active button's colors and geometry at 1180 and 1388 CSS pixels. In both themes at 390 and 820 pixels, the longer label takes about 43–45 more pixels of width. At 390 it moves to the next row. Setup navigation now has a 44 px minimum target height. No horizontal page overflow was measured in these viewports. Physical devices and production records were outside this check.

## Shift request due dates

In **Setup → Reminders → Shift requests**, choose **Add due date**. The suggested first date is the next 15th at 5 PM Central. Change the first date and time to match the department's policy. Choose monthly, every week, every two weeks, every two months or one time. Use **Add another due date** for independent schedules, such as the 1st and 15th each month. Up to 12 schedules can share the reminder. Check the upcoming dates before saving.

**Block late requests** starts off. When on, choose the first and last shift start dates covered by that cutoff. For example, a January 15 deadline can apply to February 3 through February 10 only. A shift that starts February 10 and ends February 11 is included. The range repeats by the same calendar interval. Short months clamp dates to month-end, and a multi-day range ending on the last day continues through month-end. Only the first due date and later occurrences apply.

Save through the existing review step. Pausing Shift requests also pauses its recurring blocks. The earliest active cutoff, including any individual deadline, governs new requests and the availability shortcut from an opening. Pending requests, trades, giveaways and leave are unchanged. The member home screen lists upcoming due dates. Reminder times are in-app previews only. No new email, text or push delivery is enabled.

## Plan a month

1. Choose the month on Home and open Plan this month. Check the shift hours as well as the color name.
2. Review the saved positions and availability. Keep the matching existing positions when building. Requested shifts only requires a matching pending pickup and full availability and pauses recurring workers.
3. Preview and save privately. All dates share one department draft. Setup choices and approved requests take effect when saved.
4. Check the draft dates, member changes, limits and conflicts. Undo unwanted rows before publishing. Optional acknowledgments apply to affected members. Messages appear inside the scheduler. No new external delivery service or job is enabled.
5. Use Setup / History to inspect current and archived station positions by month. Revision zero is retained at the first save. The history list shows the 100 most recent new revisions. Prior archive entries remain separate from active staffing.

## Department data

The read path loads station entries, assignments, profiles, availability and settings from the existing department database. No sample data is imported. No initialization write occurs on page load. Pattern definitions and recurring crews initially come from the active station definitions and eligible existing standing records. Subsequent setup edits, new requests, planning rules, acknowledgments, notifications and draft details are versioned under the department-specific shift-board key in system_meta. The station tables remain authoritative for published positions and availability. Each save retains compressed immutable revision chunks, an audit reference and an idempotency receipt. A single portal database transaction checks the previous version and native data fingerprint before writing. No new database objects are required. Old scheduler writes are blocked for Stickney.

Publication reuses existing slot IDs. New positions use explicit start and end times. Removing a future position marks it cancelled. Saved rows of past and started shifts are protected. Rig labels are stored only when provided. Daily Log still reads filled active slots by employee ID, uses the 06:00 operational day, and preserves saved attendance, sign-offs and acting officer decisions. Live Ops still prioritizes actual saved staffing and uses the department schedule for upcoming coverage. Payroll keeps the existing station feed. No test publication, attendance or payroll entry should be made in production.

Before any future rollback retain the revision data and reconcile pending requests, draft edits and newer publication records. Reverting a deployment alone cannot transfer the new request workflow into the previous scheduler.
