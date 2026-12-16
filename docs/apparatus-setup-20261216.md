# One apparatus setup menu

The numbered rig shortcut row duplicated the existing administration menu. It has
been removed, along with its transient shortcut state and unused styles. Setup
keeps the complete administration menu: checks, air packs, apparatus and locations,
equipment and kits, medication stock, work orders, preventive maintenance and fleet
settings. Phones and tablets use its existing Setup section dropdown.

Apparatus and locations retains its local Apparatus, Compartments, Photos and
Hotspots controls. Checklists and schedules retains Member preview, editing and
schedule controls. These are tools within the selected section. Existing access,
real records, rig selection and unsaved-work protection remain in place.

Validation: 12 focused administration/navigation/rig/session tests, TypeScript,
changed-file ESLint, production build and diff checks passed. The actual React
fixture opened all eight sections and the compartment/photo/hotspot tools and
member preview. Unsaved editor cancellation retained its draft. Navigation used
zero fixture writes. Phone/tablet/desktop layouts at 390, 820 and 1440 widths were
checked in light and dark themes without horizontal overflow. Production release
and read-only verification are reported separately.

This change adds no database migration and requires no operational record edits.
