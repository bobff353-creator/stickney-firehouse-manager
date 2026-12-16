# Stickney request alerts

Open **Scheduling → Requests → My request alerts**. Setup admins can also use **Setup → Reminders → My request alerts**. Each scheduling admin saves their own choices. The initial settings are off.

- Choose **All new requests** under Push or Text to select the five new request types. Turn off individual types to narrow the list.
- **Open shift requested** means a member applied. **Open shift filled** means a previously open position on the published schedule now has a member. Interest alone does not assign anyone.
- **Any activity within 12 hours** adds alerts for the listed events when a shift starts within the next 12 hours. To get only these alerts, leave the rest off. The time check happens when the change is saved, using the earlier upcoming shift in a trade. A pending request does not trigger again just because the shift gets closer.
- One saved change generates at most one text and one push per registered device per admin. A batch of filled positions shows the earliest start and a count. Open Scheduling to review the current details. The messages omit names, reasons and notes.

## Delivery

Admin push choices use the portal’s registered devices. Enable push on each device. These choices are independent of the reminder previews. Provider acceptance does not prove a person saw an alert.

Text requires the recipient’s own consent under **My schedule → Reminders → Edit reminder preferences**, their linked employee profile and a valid mobile number. A changed number requires confirming the new number and saving alert settings again. The service switch is separate. Keep automatic SMS disabled until authorized. A dedicated production Twilio sender requires the server variables `SCHEDULE_TWILIO_ACCOUNT_SID`, `SCHEDULE_TWILIO_AUTH_TOKEN`, `SCHEDULE_TWILIO_FROM` (US number with +1) and `SCHEDULE_SMS_ENABLED=true`. Never reuse the one-recipient test settings. Enabling the service allows previously saved selections with current consent to send on future events.

The existing scheduler cron can process unclaimed jobs if the immediate worker is unavailable. Jobs expire after 30 minutes or when the relevant shift starts. Changes to alert preferences cancel outstanding jobs for the previous choices. The worker rechecks permissions and claims each job before sending. A failed or uncertain provider attempt is not automatically resent. Check **Last attempt** and review the Requests page directly if an alert is missed.
