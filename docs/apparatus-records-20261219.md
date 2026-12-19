# Finding an equipment record

Use **Apparatus & checks → Find equipment** to search the equipment directory. From a rig in Today’s checks, All Checks, Inventory counts or Apparatus status, select **Equipment records** to start with that rig. Clear filters to search every apparatus. Equipment alerts, QR labels and **View record** in equipment setup all use the same saved equipment ID.

Use **Show equipment → Hydro test alerts** to find dates needing review. Open a bottle to see its saved dates, attention messages, service schedule, equipment history and QR label. **Open bottle & hydro tests** opens the matching air asset. A missing date needs verification. The directory does not determine serviceability.

**Back to equipment records** returns to the search results. The selected record replaces the long result list while it is open, so the details do not start below the first 50 items. The inventory and apparatus status cards use the same light and dark colors as the crew workspace.

## Weekly air checks

Crew members can preview and run checks with their existing permissions. To change the checklist or schedule, open **Administration → Air packs & bottles → Weekly checks**, choose a rig and expand **Customize weekly checklist & schedule**. This requires setup access.

## Isolated verification

Run `node scripts/audit-equipment-records.mjs` to exercise the directory, hydro filter, QR display, air record, setup permissions, paged results and inventory card links in both themes at 390, 820 and 1440 pixels. The fixture uses fictional equipment and intercepts application requests. It does not verify physical QR printing, real device behavior or production data.
