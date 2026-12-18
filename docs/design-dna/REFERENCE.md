# Stickney crew screens

Use this reference for visual work in Stickney Firehouse Manager. Start from
the screen the crew already knows. Keep the unit, task and next action together.
Show the condition in words alongside its color. Let long item names wrap and
keep the action reachable when an error appears.

## Choose the right reference

- **Apparatus and checks** use [rig-checks.css](../../app/inventory/rig-checks.css)
  and [watchline-workspace.css](../../app/inventory/watchline-workspace.css).
  Check the import order in [inventory/layout.tsx](../../app/inventory/layout.tsx).
  Keep equipment and expiring stock grouped by compartment. Show both the
  quantity on hand and the required quantity where they inform a check.
- **Daily Log** uses [daily-log-contrast.css](../../app/daily-log-contrast.css)
  for officer actions. Keep the approved, blocked and disabled states distinct.
  A saved repair write-up and a successful recheck have different meanings.
- **Portal and Live Ops** have their own surfaces. Check
  [portal-contrast.css](../../app/portal-contrast.css) and the relevant board
  component. Keep station TV content readable without scrolling and verify the
  busiest state. Preserve the separate print layout.

## Apparatus palette

Reuse the scoped properties in `rig-checks.css`. The values below document the
source at `1a1efc1`. Check the rendered component for later overrides.

| Purpose | CSS property | Light | Dark |
| --- | --- | --- | --- |
| Canvas | `--crew-canvas` | #f4f6f9 | #101929 |
| Card | `--crew-card` | #ffffff | #18263a |
| Inset | `--crew-soft` | #e9f0f8 | #23364e |
| Divider | `--crew-line` | #d4dde8 | #425771 |
| Primary text | `--crew-ink` | #13253a | #f3f6fb |
| Secondary text | `--crew-muted` | #475c72 | #bacadc |
| Icons and focus | `--crew-icon` | #204d75 | #b9d9f4 |
| Primary action | `--crew-red` | #a51f34 | #ad263a |
| Action hover | `--crew-red-hover` | #861729 | #bc3446 |
| Progress | `--crew-progress` | #247551 | #7dcab0 |
| Warning text | `--crew-warning` | #784c0a | #ffdd9c |

Use the surrounding typeface. Crew titles scale from 26 to 36 px. The rig
summary puts 22 px tabular counts above 12 px labels. Each cell has 9 px
vertical and 10 px horizontal padding with a 2 px gap. A 1 px divider and
10 px outer radius separate the counts without a shadow. Workspace cards
use a 12 px radius. Standard form fields use 16 px text and an 8 px radius.
Keep actions at least 44 px tall and preserve the visible keyboard focus ring.

## Using a visual reference

1. Identify the task, screen, theme and viewport. Measure existing CSS and the
   rendered layout. For a screenshot, record its scale before comparing pixels.
   Use external references for interaction ideas while retaining Stickney's own
   branding, permissions and data model.
2. Try the change with isolated examples under `outputs/` or in a test fixture.
   Keep department screenshots, identifying details and credentials private.
   Keep examples out of production routes and operational records.
3. Compare matching viewports in both themes. Check long names, empty, loading,
   stale and failed states, keyboard focus, recovery and successful saves.
   For a visual match, record any color differences and geometry changes over
   2 CSS px. Explain intentional differences and the limits of the test.

## Decision and setup check, December 17, 2026

Use the existing screen styles as the baseline. This preserves the different
contrast needs of the crew, officer and TV views. No global theme change is
part of this decision. The optional [Design DNA skill](https://github.com/fasterv410/design-dna/tree/9dccaffa7a2ce005d53033567649ad387e9b9d90/skills/design-dna)
helps measure reference designs. The project builds independently of the skill.

An offline Chromium sample compared the isolated `.rig-check-summary` rules
with a reconstruction using the crew color properties and measured spacing.
At 320, 390, 820 and 1388 CSS px in light and dark mode, the largest relative
position or size difference was 0 px. Text and surface colors matched, with
no horizontal overflow. This covers the summary component in isolation.
Recheck the actual screen whenever its UI changes.
