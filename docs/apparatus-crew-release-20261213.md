# Stickney apparatus and checks

The existing /inventory route uses department records. No sample data, automatic mail, text messages or new accounts are installed. The QR component qrcode.react 4.2.0 encodes a local link to the protected workspace. Labels contain no login credentials.

## Crew

Use Check my rig to pick a vehicle or resume shared work. Confirm each item. What’s left opens unfinished sections. The rig view includes compartment photos and the last shift’s activity. Use Find equipment to look up a serial, asset tag, barcode, container or compartment. A problem opens a repair order. Add observations to an existing order when appropriate. Newly completed repairs go to the crew for confirmation. A return opens a linked follow-up and preserves the prior work.

What’s outstanding includes due checks, findings, repair follow-ups, asset dates, recurring vehicle service and supplies. Optional calendar downloads are manual snapshots of known dates. Treat the file as department information. Calendar software controls delivery. Use department stock and equipment records to maintain dates.

Keep the tab open if connectivity drops. The app can recover numeric and vehicle drafts in the same tab for up to 24 hours after reconnecting and signing in. Recheck changed items and confirm saves. An offline device cannot submit checks. Refresh open tabs after an upgrade before starting a new check.

## Administration

Open Administration in Apparatus & checks. Choose the rig, edit optional identifiers, organize compartments and gear, add photos, define checks and schedules, and use Crew preview before putting changes into service. Identifiers are cross-references only. Existing integrations and the permanent vehicle key stay in place. First-out changes are under Fleet settings.

Equipment & kits contains move, swap, reserve transfer and setup copy. Review destination compartments, kit contents and the record count. Complete active checks and resolve pending moves first. Vehicle check lines stay on their apparatus during transfers. Review rig-specific readings, weekly roles, air positions and stock separately after reassignment. Setup copy requires an empty destination. It creates out-of-service equipment and inactive inspection schedules. Review identifiers, service dates and stock before enabling use.

Use Maintenance and select a vehicle to configure recurring service based on the last service date and optional mileage. Select a completed order or enter the date manually. The odometer is manually maintained. A due reminder does not close work, change availability or certify readiness.

## Release checks

- The production build and focused inventory, integration and session tests cover the existing application plus an isolated PostgreSQL rehearsal with fictional data. The rehearsal uses schema-only fixtures, simulated access helpers, the existing location trigger and problem reporter, and a stub for the inner item writer. Existing tests exercise the original writer separately.
- Browser checks used local fictional data at 390, 768 and 1366 CSS pixels across light and dark modes. Coverage included rig selection, the compartment panel, an air check with unanswered sections, outstanding supplies, equipment lookup, administration, crew preview and the recurring service editor. No live record was used for a test save.
- Migration 20261213192904 adds nullable columns, caller-scoped functions and a trigger for future repair status changes. The 23 scoped table fingerprints matched across the migration when excluding only the five added columns. Fingerprints verify existing rows and do not constitute a database backup.
- For rollback, return Vercel to the prior verified release. Retain additive schema and any new records. Do not reset the database or replay seed data. No physical scanner, printer, device recovery, calendar delivery or live concurrent writes were tested.
