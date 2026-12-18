# Architecture

The static React app sends a typed request to a module worker. The engine is deterministic and also runs
directly when workers are unavailable. Shared contracts live in `src/types/index.ts`.

| Stage | Code | Guide |
| --- | --- | --- |
| Inputs, persistence, rendering | `src/App.tsx`, `src/hooks`, `src/lib` | [UI](docs/modules/ui.md) |
| Allocation and ranking | `src/engine/optimizer.ts` | [Engine](docs/modules/engine.md) |
| Rotation and character stats | `src/engine/spells.ts`, `src/data/character` | [Damage](docs/modules/damage-model.md), [character](docs/modules/character-formulas.md) |
| Monsters and hunting spots | `src/data/index.ts`, `src/data/spots.ts` | [Monster data](docs/modules/data.md) |
| Item effects and weapons | `src/engine/gear.ts`, `src/engine/proficiency.ts` | [Equipment](docs/modules/equipment.md), [proficiency](docs/modules/proficiency.md) |
| Planner and gems | `src/data/wheel`, `src/engine/gems.ts` | [Wheel](docs/modules/wheel-data.md), [codes](docs/modules/planner-code.md), [gem import](docs/modules/gem-import.md) |

## Verification

Run the [development checks](README.md#development). Unit tests sit beside the implementation.
`src/integration.test.ts` exercises the public engine across vocations and scenarios.
Three optional compatibility suites require the official planner loader in `scripts/.cache/wod/skillgrid.cjs`
and any WASM file it references. A skipped suite leaves that compatibility unverified.
The extraction script also requires `SkillwheelStringsJsonLibrary.json` and
`scripts/.cache/hunt-data/wheelTemplatesData.json`. Keep cached inputs out of Git.

[Historical decisions](docs/history/decisions.md) explain D-numbers in code.
The archived HTML preview is a snapshot. Build from source to test current behavior.
