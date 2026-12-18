# Interface

`App.tsx` builds an optimizer request from the current vocation, character, hunt, spells, equipment and gems.
`src/lib/api.ts` exposes the UI-facing engine and loads monster data on demand.

- `usePersistentInputs` reads shared links and per-vocation browser storage. Links written by this browser defer to its newer saved state.
- `usePersistentSpellPrefs` tracks rotation constraints. Clearing the hunt resets custom target counts.
- `usePerVocationStorage` isolates gems, weapons, gear and comparison codes. Reset clears one vocation.
- `useOptimizer` keeps the newest queued request while the worker runs. Match results with their input before using them.
- `WheelChart` draws a 522-unit canvas and exposes a text alternative. The displayed wheel and export use the same allocation and vessels.
- `ComparePanel` reads allocation points from a code. The engine places the current inventory on that allocation.
- The hunt view checks a smaller pull separately. Its preview can change the export. The main summary remains labeled separately.

Keep interface text in both dictionaries under `src/i18n`. Test PL and EN, mobile widths, keyboard navigation,
profession changes during computation, an empty budget and a planner code round trip.
