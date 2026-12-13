# Stickney roof review, December 2026

Open **Preplans → Apartments & condos** with preplan editing access. Search by street number. Choose **Verify roof** to inspect the overhead view. Verify the address, the whole building and its edges before accepting the outline. Tap the front wall for Side A and check the remaining sides. Coordinates come from the accepted polygon. No crew verification, occupancy response, approval or Side A is inferred from public data.

## Evidence

The [Cook County 2026 parcel universe](https://datacatalog.cookcountyil.gov/Property-Taxation/Assessor-Parcel-Universe-Current-/pabr-t5kh) was filtered to the Village of Stickney and joined by full PIN and year to [parcel addresses](https://datacatalog.cookcountyil.gov/Property-Taxation/Assessor-Parcel-Addresses/3723-97qp). Residential apartment classes 211, 314 and 315 and residential condominium class 299 follow the [Assessor's definitions](https://prodassets.cookcountyassessoril.gov/s3fs-public/form_documents/Class_codes_definitions_12.16.24.pdf). Units are grouped by street address. Two mixed-use entries require an existing plan identifying apartments above and a saved outline. The list is a snapshot of documented property types, not evidence of current occupancy.

Address points come from the National Address Database via [Overture Maps](https://docs.overturemaps.org/attribution/), release 2026-11-18.0. Roofs were reviewed against [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) at zoom 19. Imagery dates vary. Mapped outlines retain their source IDs. Traces were digitized on the north-up imagery. No aerial images, individual units, owner names, parcel IDs or department records are bundled with these changes.

## Maintenance

- The county address index lives in `app/arrival/lib/housing.json`. Directory entries link to existing records or start a device draft. They create no department records until an authorized user saves.
- The authenticated roof endpoint supplies `reviewed-roofs.json` to the lookup. Coordinates are longitude then latitude. A null value withholds automatic and neighboring suggestions for unresolved locations or saved-only records. Existing outlines take precedence.
- For a refresh, compare address points, county records, aerial edges and existing outlines again. Resolve duplicates or conflicts before releasing a held suggestion. Keep the roof unverified and leave Side A unset. Run `node --test tests/arrival-roof-lookup.test.mjs` and check the crew view in both themes.
