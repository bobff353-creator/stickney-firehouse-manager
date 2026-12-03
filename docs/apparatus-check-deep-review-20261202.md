# Apparatus check review

The review followed rig selection, checklist start and resume, section navigation, container contents, individual readings, submission, saved reports, and inventory setup. Crew actions that write results were rehearsed with fictional data. Production verification used the signed-in member preview.

| Failure | Fix |
| --- | --- |
| Starting a routine check could save the header and then fail to save the items, leaving an empty check. | The header and items now save in one database transaction. The existing active-check constraint lets another crew member resume the same inspection. |
| A completed or archived check link could fall back to a different open checklist. | Keep the selected check ID in the URL, retain that identity on refresh, and route a closed check to saved reports. |
| Filtering by result or location could unmount the editor and lose a typed reading. | Keep mounted rows and their container hierarchy while filters hide them. Returning from review shows saved results in the selected section. |
| The progress summary could say “Ready to review” with zero items, and a successful HTTP response alone could show “Submitted.” | The progress summary distinguishes empty, stale, busy, and draft states. Submission requires a confirmed completion response. |
| The retired bulk pass request and generic item save could skip required readings. | Location review continues to require individual decisions. The generic save directs snapshot-based equipment, medication, and meter entries to the required reading form. |
| An air-pack line defaulted to Pass, a blank PSI could be treated as zero, and a stale draft could overwrite a teammate’s entry. | Require an explicit result and an entered whole-number pressure. Compare the saved revision again on write and retain a conflicting draft for review. |

Production inventory grouping placed 37 existing items under the matching containers in their own compartments. On 1203, the EMS bag has one linked item, the Tool Box has 21, and the Hi-Rise Bag has six. On 1204, the High Rise Bag has seven and the Saw Tool Box has two. The 1203 Saw tool box in Compartment 4 was classified as a toolbox, with no labeled contents in that compartment. The two 1201 EMS bags have distinct contents and checklist membership and remain separate.

Four grouping records were added where inventory named a container through its contents. They do not add a new required check line. Existing item IDs, checklist memberships, location IDs, and historical results were preserved. Before and after fingerprints matched for check headers, standard results, and SCBA results. The 1203 and 1204 groups were opened through live member preview.

The isolated browser run verified that a rejected odometer save kept its value and retry recorded one result. A pressure draft survived moving to the next section and back. Admin preview did not create records and fit at 390, 820, and 1388 pixels. Database tests covered start rollback, scope and permission enforcement, and a same-check retry. The focused inventory suite passed 235 tests. Physical scanning, live operational writes, and every legacy record combination were outside the verified coverage.

A second crew rehearsal hid and restored the toolbox item through search without losing its pressure draft. It also completed a three-item fictional inspection and followed the confirmation to Reports. The workflow fixture lacks the paged history endpoint. The signed-in production report list and an existing detail were instead opened read-only.

Application revision `a793dded3f6c1c356efc9c49129f403ff82e1e18` was pushed and deployed as `dpl_5eoFdiLZLJfaBY9Ui3xM52XyZKBR`. The canonical production health endpoint reported `a793dded3f6c`. Vercel built the exact pushed revision. Migration `20261203010858` was applied and verified as an invoker function with execution denied to anonymous users.
