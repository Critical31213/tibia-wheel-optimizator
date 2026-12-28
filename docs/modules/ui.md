# Interface

`App.tsx` builds an optimizer request from the current vocation, character, hunt, spells, equipment and gems.
`src/lib/api.ts` exposes the UI-facing engine and loads monster data on demand.

- `usePersistentInputs` reads shared links and per-vocation browser storage. Links written by this browser defer to its newer saved state.
- `usePersistentSpellPrefs` tracks rotation constraints. Clearing the hunt resets custom target counts.
- `usePerVocationStorage` isolates gems, weapons, gear and comparison codes. Reset clears one vocation.
- `useOptimizer` sends every input to the worker, which computes only the newest one (`workers/answer.ts`). A deep search is answered twice: a quick build, then the refined one (D178). `busy` stays true until the refined build is there; `stale` means the shown build belongs to an older input. Match results with their input before using them.
- `WheelChart` draws a 522-unit canvas and exposes a text alternative. The displayed wheel and export use the same allocation and vessels.
- `ComparePanel` reads allocation points from a code. The engine places the current inventory on that allocation.
- The hunt view checks a smaller pull separately. Its preview can change the export. The main summary remains labeled separately.

## Layout (D155)

- The left column holds the settings. `Panel` takes `collapse` for sections that close to a summary line; `App` owns their state, so `goTo` can open one from a link elsewhere on the page.
- The wheel panel comes first on the right. `ExportActions` copies the code of the viewed wheel; the code field appears only when copying fails.
- `Tabs` shows the details below the wheel: gems (`VesselsPanel`), calculations (`ResultsPanel`, `SpellUsagePanel`), weapon (only with owned weapons) and compare.
- Exception: custom targets and the auto-attack share are edited in the damage table of the calculations tab.
- Below the `lg` breakpoint one column shows at a time. The bottom bar switches between them and copies the code.

## Calculations and previews (D156)

- `ResultsPanel` shows conclusions first and keeps full tables in closed `Disclosure` sections.
- `AlternativesPanel` compares each alternative with the main wheel. The scenario conclusion treats a mean loss within 0.5 percentage points as a tie.
- `App` holds one `preview` state: main wheel, smaller pull, own wheel or an alternative (`alt:` plus its planner code). The chart, the vessels and the export follow the viewed wheel; so do the rotation, its stances and the spell list (D176). The other calculations always describe the main one.
- `formatNumber` and `formatFixed` use the interface language, set by `I18nProvider`. `localDecimals` converts engine texts.

## Visual rules (D156)

- The wheel is the only ornate element. Separate sections with dividers instead of nested frames.
- Gold is for actions and values. The `select` color tokens are for the selected state.
- Use sentence case for labels, and `text-xs` as the smallest size except for badges in equipment slots and the profession picker.

Keep interface text in both dictionaries under `src/i18n`. Test PL and EN, mobile widths, keyboard navigation,
profession changes during computation, an empty budget and a planner code round trip.
- **Version (footer):** `src/lib/version.ts` shows the number of the GitHub Actions run that published the page, with its time and commit (`vite.config.ts` reads them at build time). A local build says so instead.
