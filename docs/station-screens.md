# Stickney station displays

## Pair one TV

1. On a separate computer, open [Live Operations](https://stickney-firehouse-manager.vercel.app/?display=portal&page=operations-board) and select **Board Studio → Screens**. Screen management requires Live Operations and Manage department settings. Changing the call tone, apparatus filter or duration also requires Manage Respond Device Modes.
2. On a dedicated station browser, visit [the TV setup page](https://stickney-firehouse-manager.vercel.app/station). Use a verified station sign-in with the individual **View Live Operations Board** grant and **View Field preplans** for Respond. Complete the department PIN and any required confirmation first. Keep the TV browser separate from the administrator’s session.
3. Select **Show pairing code**. In Board Studio, select **Pair TV**, enter the six digits within ten minutes, choose the room and give it a unique name.
4. Select **Preview TV** to review, then **Back to board setup → Approve & pair**. Wait for the TV to check in. A screen appearing in the list alone does not confirm connection.
5. If sound is selected, tap **Enable sound** on the TV when prompted. Check speaker volume on site. Use the temporary controls at the top to enter full screen if the browser did not allow it at setup.

## Edit and recover

- Choose **Edit** next to a screen. Room presets change what is shown. Adjust the lead panel, rotation, night hours and dispatch options before saving. The shared board and existing individual permissions continue to work independently.
- A new eligible call opens Respond for 45 seconds by default. Options are 30, 45, 60 or 90 seconds. Selecting a unit limits sound and takeover to exact unit matches. Calls already present at startup do not replay.
- **New message** supports a regular bulletin, important or urgent full-screen message, or station-wide override. Choose a screen or all screens and check the target summary. Times in this editor use the administrator’s device zone. Every message requires an end time. Overrides last up to one hour. **End message** removes a message before expiry.
- Screen targeting controls where a message appears. Use only crew-approved content. PDFs use a QR link and require a signed-in board viewer. Other QR links must use HTTPS. A room selection does not create a private personnel file.
- **Reload TV** requests a browser refresh. Requests wait while Respond is open. An overdue check-in means the browser has not reported recently. Check power, connectivity and the sign-in on site. **Revoke** ends the pairing and removes messages targeting only that screen. A newly authorized display needs a new code.
- A TV check-in cannot verify a physical screen, speaker or CAD delivery. A preview uses the admin browser and its current data. It is not a screenshot of the TV. Night mode dims the board image. It does not change the hardware.

## Data sources

The duty, staffing, schedule, call, fleet, message, class and memorial sources are the existing Stickney services. The open seat view checks published regular positions beginning in the next 24 hours. NWS alerts use the same Stickney center point as Respond. Only actual severe or extreme alerts interrupt the layout. The Chicago radar image is withheld if the source timestamp is over 20 minutes old. Weather and network failures are shown separately from confirmed operational data.

Screen profiles, approval bindings, message metadata and check-ins use the existing department settings store. Media uses private portal storage. No new database schema or notification delivery setting is required.

## What refreshes on each TV

**Show for** controls the seconds each page stays visible. This rotation uses data already on the device. The On duty panel keeps every member together, switching to two columns for larger crews on wide screens.

- Chicago time governs the shared imports. Romeoville, IFSI and NIPSTA each run once at 8 AM. Close Calls runs at 6 AM, 11:45 AM and 5:45 PM. USFA runs at 6 AM, noon and 6 PM. Additional screens reuse the saved results. A missed or failed import waits for the next scheduled slot.
- The schedule checks at 5:45 AM, 10 AM, 11:45 AM, 3 PM, 5:45 PM and 9 PM. Saved changes, shifts and the rolling 24-hour window also update the display.
- Notes, published settings and check status changes use the existing private change signals. A check start, completion or review can update a TV. Individual item edits and TV check-ins do not. Reconnecting, crossing a shift or recovering from a missed update can require additional reads. The optional readiness summary checks stock and repairs every 30 minutes and refreshes after duty or fleet revisions.
- The shared forecast refreshes every 15 minutes. River readings refresh separately every 15 minutes. TVs check NWS warnings every two minutes and request radar only when configured, every ten minutes in quiet conditions and every five while a severe or extreme warning is active.
- The TV verifies access and screen changes every 20 seconds. Pairing codes check more often. A healthy connection receives dispatch changes immediately and rechecks calls every five minutes. If the connection is unhealthy the board checks calls every 30 seconds. Respond retains its own recovery timing. Access checks and call checks continue outside business hours.

## How the TV matches the Firehouse Manager

- Daily Log staffing takes priority. If that shift has no saved crew, the board labels the fallback as scheduled crew. The scheduled rig label matches a member ID and the current assignment window. Conflicting rig assignments require review. Retired shift types stay out of the published schedule.
- The Daily Log date changes at 6 AM Chicago time. The current duty and its check lookups use that same date through the night. Daily and weekly check failures are reported separately. The board reads saved apparatus profiles and status by department and equipment ID.
- The Daily Log calendar and Chief Board use the same event records. The board shows the next 20 events and up to 20 current notes separately. Times and dated events display in Chicago time. Existing training registration links and USFA report links come from the shared saved feeds.
- The NWS forecast, warning filter and backup forecast use the same town center as the Stickney Respond overview. The weather time is the forecast hour. An older saved result keeps its original location, source and timestamp until replaced by a successful scheduled update.
