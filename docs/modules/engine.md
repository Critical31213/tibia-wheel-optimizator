# Engine module (`src/engine`): wheel model, valuation, optimizer, gems

Every number comes from the official test-server planner data in
`src/data/wheel` (see [`wheel-data.md`](wheel-data.md)); the engine contains no hand-written wheel tables.

## Public API (`src/engine/index.ts`)

| Export | Purpose |
|---|---|
| `optimize(input): OptimizerResult` | The best allocation, path, revelations, convictions, stats, vessels, gem and upgrade recommendations, and spells. Also `plannerCode` and `alternatives`. Deterministic; ~58 ms worst case without weapons (2500 points), ~90 ms with weapons in boss mode; test budget 150 ms (parallel test workers), including RM re-optimization and D34 pair tries. |
| `getWheel(vocation): WheelDefinition` | Contract view: 36 slices, 4 revelations, 8 `vessels`, and `mods` (basic and supreme). |
| `pointsForLevel`, `MIN_LEVEL_FOR_POINTS`, `MAX_SCROLL_POINTS` | Unchanged. |
| `ENGINE_MESSAGES`, `renderMessage`, `EngineMessageKey` | i18n templates for `rationaleMsgs`, `reasonMsg` and `labelMsg`. |
| `DEFAULT_CONTEXT` | `{ mode: 'hunt', huntStyle: 'solo' }`, used when `input.context` is missing. |
| `getEngineWheel`, `isAvailable` | Internal model and unlock rule (for tests and the UI). |

```
src/engine/
  index.ts        public API
  wheel/build.ts  getWheelData -> EngineWheel (slices, unlock graph, twins, revelations, mods) + WheelDefinition
  wheel/reach.ts  exact fewest points for forced slices, gem vessels and revelation stages
  wheel/enumerate.ts  every legal wheel of a small budget, scored by the search tables
  spells.ts       context-aware spell model (targets, element, damage shares, cooldowns)
  values.ts       Parts {off, def, util} for dedication, convictions, augments, revelations, avatar, mods
  gems.ts         gem valuation, Hungarian placement, recommendations, upgrades
  optimizer.ts    tables, beam search, result assembly, stats, rationale
  messages.ts     ENGINE_MESSAGES key -> English template
  *.test.ts       model, spells, gems, optimizer, iteration3
```

## 1. Data model

- **Slices.** The engine index is the planner `gridId` (row-major 6×6). The slice id is the planner `tileName` (`QTL0`…`QBR8`).
  - Ring, capacity and domain come from the planner: rings hold 4×50, 8×75, 12×100, 8×150 and 4×200 points, which is 4000 in total and 1000 per domain.
  - `indexInRing` sorts each ring by angle, clockwise from 12 o'clock. The domains run in this order: `topRight`, `bottomRight`, `bottomLeft`, `topLeft`.
- **Unlock rule.** This is the planner's directed graph, `WHEEL_DATA.unlockGraph`.
  - Slices 14, 15, 20 and 21 start unlocked.
  - Any other slice is available only when at least one slice with an edge into it is **completely full**.
  - `slice.adjacent` in the contract is the undirected version of this graph, used for drawing.
  - The graph is asymmetric (corner slices, for example), so the engine always uses `unlockedBy`.
- **Dedication.** Planner perks per point: HP, mana, capacity, and mitigation at 0.075 % per point.
- **Convictions.** Each conviction applies only when its slice is full.
  - Augment slices come in pairs (`twin`). The first full copy gives stage I and the second gives stage II, in either order.
  - The other kinds are RM (+125 points to the revelation of its own domain), Gem Vessel, life leech, mana leech, skill, and vocation-unique perks.
- **Revelations.**
  - Stage thresholds are 250, 500 and 1000 revelation points. Revelation points are domain grid points plus 125 for each full RM slice in that domain.
  - Revelation-points gems (supreme mods for Revelation Mastery, 150/165/180/225 by grade) count toward thresholds only, and only when placed in an unlocked greater vessel.
  - Flat damage and healing bonus = Σ over domains of [0, 4, 9, 20][stage], plus 1 per full Gem Vessel slice.
- **Vessels.** There are 8 vessels, numbered with a **0-based** `vesselId` in planner order (lesser, regular, greater, lesser, greater, regular, greater, greater). Vessel *n* (0-based) unlocks when *n + 1* Gem Vessel slices are full, in any domain.
- **Gems and slots.** A lesser gem has `basic1`. A regular gem has `basic1` and `basic2`. A greater gem has both basics and `supreme`.
  - D28: a gem fits only a vessel of its own quality (lesser → lesser, regular → regular, greater → greater); then all its slots are active (`fits`, `activeSlots`). Placement gives mismatched pairs weight 0.
  - D35: `input.forcedStage2` (both slices, `forcedSeed` → `pairPath`), `input.forcedRevelations` (`forcedStages`, `forceTables`, `planValid`), `revelationOptions` (reach per stage via `domainCost`; D38: plus the vessel fill an RM gem needs, `vesselFills`). D38: `forceTables` penalty is graded per missing stage. D43: RM recommendations go through `withRoom` on the re-optimized wheel (`vesselsAt`), must beat the current objective and be placed; `withRoom` values placed RM gems by `placedValue`. Duplicate supreme mod names get an effect suffix (`distinctNames` in wheel/build.ts).
  - D34: `searchPlan` adds seeded searches (`pairTries`, `pairSeed`, `cheapestPath`) for the top 2 augment pairs with stage II > stage I that the plain search did not fill.
  - D31: life leech (nodes, augments, supreme mods) per +1 pp = `leech / threat × 100 / LIFE_LEECH_IMBUE[vocation]` (`leechPoint`).
  - D32: `input.stances` (names, `[]` = none) replaces the automatic stance pick in `pickStances`.
  - D30: `withRoom`: with every unlocked vessel of a quality filled, a recommendation of that quality becomes a replacement of the weakest placed gem (`replaces`, gain = difference) or is dropped. Qualities without an unlocked vessel keep their recommendations.
- D29 life leech: `leechEhp(model, threat)` (values.ts) = leech HP/s / (leech HP/s + main heal per turn) × HEAL_EHP × threat, with leech per cast = leech% × damage × (0.1n + 0.9) / n . `weightsFor(priority, v.leech)` adds defense weight × leech to the offense weight. Gift of Life is ×0.5 while hunting.
- **Momentum.** Supreme cooldown mods add 0, 0.33, 0.66 or 1 % momentum by grade.

## 2. Valuation (`spells.ts`, `values.ts`)

Every source yields `Parts = { off, def, util }`. They are blended as `score = wOff·off + wDef·def + 0.1·util`, where:
- `p = priority / 100`;
- `wOff = max(0.05, 1 − p)`;
- `wDef = max(0.05, p)`.
- D135: priority 0 is pure damage: `wOff = 1`, `wDef = wUtil = 0.001` (defense and utility only break ties).

**Character** (`valuationFor`).
- The engine uses `input.character`. Missing skills are estimated with `defaultCharacterStats` (`src/data/character`).
- With no character, `level = points + 50`.
- Level and skills drive HP, base mitigation (`mitigationPercent` with the D19 offhand defaults; the knight uses a shield only when the rotation `requires.shield`) and every spell hit (`src/data/damage` formulas).

### Damage model (`spells.ts`)

`buildSpellModel(vocation, context, monsters, character)` is cached (100 entries). Its spell set is the wheel spells plus the vocation's damage spells; runes are excluded.

- **Per cast:** `perCast = hit(stage) × targets × weighted element × crit EV × passive multipliers`.
  - **Hit precompute.** `hit` is stored per revelation stage 0..3 as `{base, boost, bf}`.
    - `boost` is the extra hit from +100 % base damage; the level term is excluded.
    - `bf` multiplies the flat Damage & Healing bonus.
  - **Revelation extras:**
    - Executioner's Throw: the extra replaces the main hit.
    - Bursts: average of main and extra.
    - Spiritual Outburst: the extra is added.
    - Beams: side hits land on the outer targets, and the central hit gets +10/12/14 % per target, capped at 30/36/42 %.
  - **Passives.** Combat Mastery and Ascetic (harmony spenders) multiply the spells they affect (D131: Ascetic's points add to the stance's Harmony base bonus, `SpellModel.harmonyMult`, not on top of it; Ascetic also adds 100/200/300 % of the gear mantra to each auto-attack hit, `mantraShare` in `autoBase`, crit like the hit, not doubled by Serene); Lord of Destruction boosts the damage type of the elemental stance (D24, `LORD_OF_DESTRUCTION`).
- **Rotation (D20):** one attack slot per 2 s turn. A *plan* is a preset from `getRotationPresets(vocation)` or the greedy plan (`GREEDY_PLAN_ID = 'boss'`).
  - Plan selection: `input.rotationId` (manual), else auto = every preset (plus the greedy plan in boss mode), each searched jointly with the build; the best valid plan wins. `requires.revelation` is valid only when the build reaches that revelation; `requires.shield` switches the knight to a shield (base mitigation).
  - `planFor` resolves `or` alternatives by per-cast damage vs the spot at stage 3, drops revelation-granted spells and merges duplicates.
  - Preset rotation: active revelation spells (Divine Grenade, Executioner's Throw, bursts, Spiritual Outburst…) are cast first, on cooldown. The remaining turns are water-filled over the preset ratios, each spell capped at 1 / ceil(cooldown / 2 s) (casts land on the 2 s turn grid, D65). Shared cooldown groups keep only their best spell. D170: these shares are targets; `onTurnGrid` plays them turn by turn (`turnScheduler`, 120 turns to settle, 720 measured, cached) and `rotation` uses the casts that fit, because cooldowns block each other (a 2-turn and a 3-turn spell cannot fill 1/2 + 1/3 of the turns). `castSchedule` (turn simulation) uses the same scheduler. A turn no preset spell is ready for goes to a filler (`RotationPlan.fillers`, `fillerSpells`): the ready spell with the most damage from the vocation's other presets without a revelation; a custom rotation has none.
  - Spell levels (D171): `SPELL_LEVELS` (`src/data/damage/spell-levels.ts`). Spells above the character's level go to `SpellModel.locked` and are treated as excluded (no revelation spells). `RotationPlan.locked` names the preset spells left out (`rationale.rotationLocked`); such a preset forces no cooldown augments. Auto mode uses presets with `requires.maxLevel` only up to that level. Messages: `spell.locked`, `gem.locked`.
  - Damage window (D67, `rotationUsage`): `window` = rotation total × 15 turns (30 s); per spell average casts, targets (`targetsAt`), damage per cast and total. D126: one rotation input for the built wheel, `wheelRotation` (stages incl. placed Revelation Mastery gems via `placedBuild`, augment mods, flat bonus `wheelFlat`, the placed gems' supreme spell mods and extra critical damage, D125; D127: that crit also applies to the auto-attack hits, `autoBase` with `SpellModel.autoCrit` = crit chance / extra of the hits in `base` and their share of it, kept by the proficiency loadout and `withCharmPicks` via `withAutoCrit`); the rotation panel, the spell list shares (`spellUsages`), the charm reassignment and the weapon choice (`buildRotation`) all use it. Totals and shares leave out charm procs and Carnage (`hitTotal`, D124). D105: `avgHit` / `minHit` / `maxHit` = the spell's own (main) hit on one target with all bonuses, element and passives, without crit and revelation extra hits (`hitRange`); min / max scale it by the formula's min/avg and max/avg ratios (`spellHitSpread`), absent when the spell has no min/max formulas (shown as "—").
  - Harmony (D68): with spender and builder entries, the spender slot gets at most builders' rate / `HARMONY_BUILDERS` (5; D120: 4 in Virtue of Harmony, `StanceDef.harmonyBuilders` → `SpellModel.harmonyBuilders`); builders are water-filled over the rest, so turns freed by a builder's cooldown stay with builders.
  - Slot spells (D66): a preset entry may list `slot` spells sharing its turns (cap = sum of caps), filled best per cast first. Harmony spenders among revelation spells (Spiritual Outburst) are cast only through a slot, never first on cooldown.
  - Plan baseline (D69): the cooldown cuts of a plan's taken rotation augments (`preCd`) are applied to its model (`stanceBuilder`), and `augmentParts` / `augmentMods` drop those augments' cooldown effects, so freed turns are not counted twice.
  - Custom rotation (D70): `presetById(vocation, 'custom', customRotation)` builds a preset from the user's spells and casts per cycle (`customPreset`, sanitized against `getCustomRotationSpells`); Spiritual Outburst is a slot alternative of Sweeping Takedown; an empty list means auto.
  - Preset cooldown needs (D65, `presetCooldownNeeds`): a spell with ratio r of ratio sum R must have cooldown turns ≤ R/r. Otherwise the cheapest augment stage that fits is added to the plan's forced seed (`planForced`). Out of budget: reported; the plan competes with its real casts (D170; it used to rank below fully playable plans). No augment fits: reported, cast on cooldown. D166: an augment the user also forces stays one of the rotation's needs (taken, missing and `preCd`), at the stage the rotation needs; `RotationUsage.warnings` carries the notes the page shows under the rotation.
  - Greedy plan: each turn the ready spell with the most damage per cast (D170); Avatars count only in boss mode. D159: a Harmony spender needs 5 builder casts before it (4 in Virtue of Harmony), as in the presets.
  - Auto-attack fills the remaining turns. Weapon vocations use g(L) + 0.5·0.085·skill·attack; mages use g(L). Paladin auto-attack hits 6 targets in hunt (bow, diamond arrows; storm arrows 5.3, D59) and 1 in boss (crossbow). D122: the auto-attack damage is × the share of turns with an auto-attack (`AUTO_ATTACK_UPTIME`: knight 60 %, paladin 100 %, monk 40 %, sorcerer / druid 10 %; `input.autoAttackPct` overrides it), also in the weapon loadout (`SpellModel.autoShare`).
  - `result.rotation` = `{presetId, auto, spells[{name, ratio (casts/min), share %, fromRevelation}]}` for the main build and each alternative.
- **`off` unit:** `100 · ΔT / Tref`. Tref is shared by every plan (the best preset without a revelation requirement, no wheel bonuses), so plans are comparable; `model.baseOff` is each plan's own T0 offset vs Tref.
- **Charms (D93):** `input.charms` (unlocked offensive charms + stage, `src/data/charms.ts`) → `charmsFor` (optimizer.ts) assigns them on the plain model of the chosen (else best) rotation: value of a charm on a creature = ΔT of that pick alone (`assignCharms`, engine/charms.ts), best total by a DP over creatures × used charms (each charm once, one per creature, no slot limit). The picks go to `input.charmPicks` → `ModelExtras.charms` → `SpellModel.charms` (`charmModel`, weighted by the spot): Low Blow / Savage Blow add crit chance / extra to every hit (also every target of area ammunition); elemental charms deal 5 % of the creature's max HP (cap 2 × level, then its element modifier), Overpower / Overflux 5 % max HP / 2.5 % max mana (cap 8 % of the creature's HP, neutral), per hit with their chance; Carnage scales all damage by kills ∝ damage / max HP × 15 % HP (cap 6 × level) × `CARNAGE_NEIGHBOURS` (hunt only). `withCharms` adds them in `rotation`: hits per turn = 1 (auto attack, main target only) + Σ rate × targets. D95: `runOptimizer` takes that as a first guess, then `charmsOnWheel` reassigns on the built wheel (`wheelRotation`: stages, augment mods, flat; D125: plus the placed owned gems' supreme spell mods and extra critical damage, `gemRotationEffects`, so the rotation damage table matches the build value) and `solve` rebuilds while the picks change (`CHARM_PASSES` = 2); the proficiency auto attack includes the charm crit. Result: `OptimizerResult.charms` (the used picks, gain % on the built wheel), `rationale.charms`; D124: the rotation damage window leaves out charm procs and Carnage (crit charms stay in the hits). Creatures without known HP get no % HP charm damage.
- **Own average targets (D107):** `input.spellTargets` → `ModelExtras.targets` (part of the model cache key): in hunt mode it replaces the community average (`SpellEval.avgHits`, used by `expectedTargets` and `targetsAt`); the area augment gap still applies, so the community value equals no override. `huntTargetsDefault(name)` gives the default and the cap for the UI.
- **Excluded spells (D92):** `input.excludedSpells` → `SpellModel.excluded` (`buildSpellModel`, `stanceBuilder`): the spell is not `usable`, `planFor` skips it (an `or` alternative takes its place), `spellBundleParts` gives 0 (augments, gem mods), `revelationParts` keeps only the flat bonus of a revelation whose spell is excluded (Divine Empowerment, avatars), heals are left out of `flatHealPerPoint`. Messages: `rationale.excluded`, `spell.excluded`, `gem.excluded`.
- **Transit slices:** augments and gem mods of spells outside the rotation are worth 0 (`spell.notInRotation`) unless the spell is forced or a heal. Utility spells (Divine Dazzle) count only when forced (`spell.forced`). Augment damage deltas are clamped at ≥ 0.
  - All damage perks are valued as a rotation delta (`deltaOff`): augments, crit, cooldown (through rotation share), flat bonus, revelation stages and supreme mods.
- **Targets:**

  | Spell or context | Targets |
  |---|---|
  | single-target spell, hunt (D16) | **unusable**: its share, augments and gem mods are 0 |
  | single-target spell, boss | 1 |
  | area spell, boss mode | `min(maxTargets, 1.2)` (adds) |
  | area spell, hunt | `min(maxTargets, avgHitsHunt)` (community averages; `huntStyle` is ignored) |
  | beam outer tiles, hunt / boss | `avgHitsHuntOuter` / 0 |

- **Monsters:**
  - `input.monsters` takes precedence over `input.monster`. Weights are normalised and non-positive weights are dropped.
  - The element multiplier is the weighted average over the spot. Immune (0) makes a spell useless.
  - With no monster, the multiplier is 1.
- **Healing** (`healPerCast`, `healShare`):
  - Healing spells use the healing formulas and are valued on the defense side.
  - Team heals count ×0.5 in hunt and fully in boss mode.

### Defense (`values.ts`)

`def` is **% effective HP** (D18):

| Source | Value |
|---|---|
| +x max HP | `100 · x / HP` |
| +pp mitigation or dodge | `100 · pp / (100 − m)` (m = current mitigation) |
| Mitigation Multiplier | multiplies the real base mitigation, then valued as above |
| resistance | the same × `incomingShare(element)` (spot damage types; physical when unknown; D172: mana drain takes no hit points, so it is left out and its resistance is worth 0); D114: gem resistance per element counts up to 30 % (`GEM_RESIST_CAP`, drains excluded) |
| capacity, max mana | 0 |
| healing | healed HP × `HEAL_EHP` (0.5), as % of HP |
| team healing (druid, boss, D146) | +1 % output × `BOSS_TEAM_HEAL_SHARE` (Heal Friend 0.35, Mass Healing 0.35, Nature's Embrace 0.3) × `TEAM_HEAL_EHP` (2), on top of the own-sustain value; a larger Mass Healing area = +10 % output; healing gems of these spells are valued (D21 exclusion lifted); Blessing of the Grove ×1.5 |
| Avatar damage reduction (boss) | `100 · uptime · r / (1 − r)` |
| life / mana leech | strongly devalued |

One uniform `threat = clamp(maxDamage / 1000, 0.6, 1.6)` scales all defense; there is no spike factor. HP beats Mitigation Multiplier per dedication point and per gem for every vocation (tested at levels 200–1500).

The rationale reports the ratio (`rationale.hpOverMitigation` / `rationale.mitigationOverHp`).

**Paladin uniques.** Ballistic Mastery: hunt (bow) +4 % pierce via `pierceDamageMod` against the spot's resistances; boss (crossbow) +10 % crit extra damage. Positional Tactics: 70 % of the time +3 distance, otherwise +3 holy and healing magic level. Both are exact rotation deltas. D149: when built, both are also part of the shown rotation model (`v.uniqueModel`, `paladinUniqueModel`): Positional Tactics as its average (+2.1 distance, +0.9 magic level on holy spells), Ballistic Mastery's bow pierce on the physical and holy spell element multipliers and the auto-attack (stacked on the stances' pierce), or +10 % critical extra damage in the rotation input (boss).

**Avatar.** Worth 0 in hunt mode. In boss mode its uptime-scaled damage boost and damage reduction are valued, including its supreme mods and momentum.

**Revelations.** The value of stage s is the sum of:
- the rotation Δ with only that domain at stage s;
- passive effects (Gift of Life, Combat Mastery, Divine Empowerment, Blessing of the Grove);
  - D135: Divine Empowerment = +8/10/12 % × uptime; the 5 s field covers 3 turns of 2 s (6 s), cast at 80 % of the rate its cooldown allows (32/28/24 s minus gem and item cooldown cuts, at least 5 s): `uptime = min(1, 6 / (cooldown / 0.8))`. The Augmented Divine Empowerment gem is valued as the uptime it adds (`divineEmpowermentOff`).
- the flat Damage & Healing bonus.

**Revelation Mastery** (slice or supreme gem) is valued with look-ahead: `rev(stage(points + x)) − rev(stage(points))`.
- It is worth 0 unless it reaches the next stage.
- Owned RM gems count in the search. They are assigned to greater vessels (largest first), and their points are added to the domain as soon as the vessel unlocks.

**Gem Vessel slices** (D23) are valued as the slice's own +1 flat bonus plus the Hungarian placement gain of *owned* gems that the newly unlocked vessel lets the placement use. Recommended (hypothetical) gems are never assumed, so without owned gems a vessel slice is worth only its flat bonus.

### Stances (`stances.ts`, D24)

- Data: `src/data/damage/stances.ts` (`STANCES`, `stanceCombos`, `SERENE_UPTIME` 1 (D134), `NON_ADJACENT_SHARE` 0.3).
- Character: skill +% (Blood Rage 25, Sharpshooter 32, Virtue of Justice 8 × serene), shielding +30 % (Protector, via mitigation; EHP reference keeps the unstanced shielding).
- Spell model: element magic level (Divine Defiance 6 % distance → holy/healing, Elemental Synthesis 10 % ML → ice/earth), elemental stance bonus on natural spells (+4 % base fire, +4 % crit chance energy, +30 % crit extra death) and conversion (other spells take the element's sensitivity for min(1, element casts / other casts)), Exposed Weakness 8 % pierce, Harmony spenders ×(1 + 0.0478 × base pp) (D134: per pp of the Harmony base bonus at 5 Harmony, official calculator probe; Virtue of Harmony serene +6 pp, Ascetic +1/2/3 pp, summed), Protector damage ×0.85.
- Defense (`stanceDefense`, × threat, in `baseParts`): damage taken (Blood Rage +15 %, Protector −15 %, Sapped Strength −10 %), dodge 12 % × 30 %, healing (+10 % self / Sustain +35 % all × serene, healing ML) × heal share × K.HEAL_EHP.
- Pick (`pickStances`): per plan, the stance set with the highest blended `baseParts`; a preset's `stance` is fixed.

### Weapon proficiency (`proficiency.ts`, D46)

Optional `input.weapons`: the loadout enters `stanceBuilder` (attack, element magic level, perks after the
stances) and `valuationFor` (weapon skills before stance percentages; `v.weapon` sustain in `baseParts`).
Plans carry their weapon; the choice, re-choice and `result.weapon` are described in
[`proficiency.md`](proficiency.md#engine-d46).

### Equipment (D74)

Optional `input.gear` (owned items per slot, D75): `wearBest` picks the set for the spot and sets `input.equipment`
(`GearEffects`): skills added to entered skills, element magic levels, crit / Onslaught / conversion in the spell model
(`model.gear`; D94: crit = own 5 % / +10 % (`INTRINSIC_CRIT`) + Strike 5 / 5, 5 / 15, 5 / 40; Rending Inferniarch drops only the Strike part), leech, resistances and off-hand. `result.gear` = the worn set. See [`equipment.md`](equipment.md).

## 3. Optimizer (`optimizer.ts`)

0. **Plans and forced spells.** One prepared valuation per plan (see Rotation). Forced spells (`input.forcedSpells`, D21) are seeded with a Dijkstra over slice capacities to their cheapest stage I augment, and every search starts from that seed. Messages: `rationale.forced`, `rationale.forcedImpossible`, `rationale.forcedNoAugment`.
1. **Tables.** Parts for each dedication point, conviction, augment I/II, revelation[domain][stage] and vessel[k], blended by priority. `blendTables` can rescale revelations for alternatives.
2. **Beam search.** `FULL_SEARCH` = width 24 with 8 completions; `LIGHT_SEARCH` = 12 with 2. With more than 2 plans, every plan is screened with the light search, then the best plan (and a runner-up within 2 %) gets the full search. A plan gated on a revelation whose search misses it gets a second full search with that revelation boosted ×10, so it is compared on a valid build (no bias: the choice uses the shared objective). Manual and auto mode share the offense reference. Screening uses width 8 / 1 completion. Refine and alternatives use the light search. Fills are full slices, deduplicated by allocation key.
   - Candidates are ranked without allocating (`rankOf` with a precomputed delta). Only the top 24 are materialised, and only the top 8 are greedily completed per level. A completion is remembered for every full state its greedy chain passed: a beam state equal to one of them (key, score, fill order) reuses it (D64).
   - Rank = score + revelation-stage look-ahead + greedy-completion estimate. A partial last slice uses the remainder.
   - A budget ≥ total capacity has only one allocation, so the search returns the full wheel and no alternatives.
3. **Refine.** For each domain at stage 1–2, damp it (×0.2) and re-run the search. The result replaces the main build only if its objective under the main valuation is higher (and, in auto mode, the plan stays valid).
   - D131: `exactObjective` compares these candidates: the rotation damage of the built wheel (`placedBuild`, `wheelRotation`, skill boost model) instead of the additive offense parts; other offense (`otherOff`) and defense stay as parts. The weapon re-choice (D45) uses it too.
   - D131: `withoutRevelationSpells`: for each reached revelation spell (not forced, not required by the plan), the plan is re-prepared with that spell excluded and searched; its build wins if its exact objective under the main valuation is higher. The additive parts value a revelation spell by itself and miss the turns it takes from the other, augmented spells.
   - D135: at priority 0, `pureDamageCheck` also searches with priority 5 and 15 tables and keeps a build with a higher exact objective (the additive tables can rank a build first that deals less in the exact rotation); `withoutRevelationSpells` applies it to its searches too.
   - D135: `exactSwaps` (last step): 1-for-1 swaps of a full slice for an empty one of the same capacity, ranked by the additive score; the best 24 per round (up to 3 rounds) are compared with the exact objective. Forced seeds, forced revelation stages and forced vessels stay; the plan must stay valid. D154: only the seeded augment slices are fixed; the other slices of a seeded path can be swapped (e.g. a Revelation Mastery slice on the way to a forced augment for a gem vessel of the same capacity).
   - D165: deep mode then compares other wheels with the exact objective. Up to `EVERY_WHEEL_POINTS` (1000), `everyWheel` takes the best `EVERY_WHEEL_EXACT` wheels of all plans by the tables (`bestWheels`, `wheel/enumerate.ts`), at most `EVERY_WHEEL_MARGIN` below the search's build. Above the limit, `otherWays` tries the build without the forced options (kept when its wheel meets them anyway) and starts through every slice (`DETOURS` of them in full).
   - D178: `bestWheels` combines one filling per domain. `left[d]` holds the most the domains from `d` on can add for the points and vessels left, so only combinations that can enter the list are walked. The list is filled from the top down in growing steps. Unlocking across domain borders is checked on neighbouring fillings, then on the finished wheel. `rotationOf` caches the rotation per plan by the slices it depends on.
4. **Final pass.** Recompute stages, RM, vessels, stats, recommendations, spells and `plannerCode`.
5. **Alternatives.** The count is `input.alternatives ?? 2`, clamped to 0..5; none are produced below 100 points. Candidates, in order:
   - Avatar focus (boss mode; avatar revelation ×8);
   - top revelation off (×0);
   - priority shift ±35 (more defensive or more offensive);
   - top two revelations off;
   - the opposite shift;
   - push each other non-maxed revelation (×4).

   Acceptance and scoring:
   - An alternative is accepted only if it differs by at least `max(50, 0.1 · budget)` points (Σ|Δ| / 2) from the main build and from every alternative already accepted.
   - Each alternative picks its own best plan. `rationale.rotationAuto`, `rotationManual` and `rotationRequires` explain the rotation.
   - `relativeScore = 100 · exactObjective(alt) / exactObjective(main)` (D158), capped at 100. If any candidate search beats the main build on the exact objective with a rotation at least as playable (`planRank`), it is promoted to main in the same pass (alternatives too close to it are dropped), so `relativeScore ≤ 100`. Alternatives are sorted by `relativeScore` (desc).
   - The `alt.revelationFocus` label names every revelation at the alternative's highest stage (`A + B focus`); if two focus alternatives would still share a label, each lists all its active revelations (highest stage first).
   - `tradeoffMsg` (`alt.tradeoff`) lists the offense and defense deltas and the revelations.
6. **Planner code.** `encodePlannerCode` (strict) of the allocation (`gridForSliceId`) plus the owned vessel gems (D23).
   - Only slots matching the vessel quality are exported; vessels with `plannerVesselIssues` are skipped.
   - Tests decode the code, replay `path` against the unlock graph, and load it in the official planner WASM.
7. **Scores.** Offense and defense are normalised to the full wheel at stage 3 (0–100).

**Measured runtime** (warm, single thread, alternatives included):

| Budget | Time |
|---|---|
| 600 points | 9–15 ms |
| 3200 points, paladin hunt | 34 ms (21 ms without alternatives, 12 ms with a manual rotation) |
| worst case (perf test, 3200 points) | ~45 ms |
| full wheel | 3 ms |

- **Augment pair look-ahead.** While exactly one copy of an augment is full and the other is affordable, the rank adds stage II × `LOOKAHEAD_WEIGHT` (stage I can be worth 0, e.g. an unusable cooldown).

### Comparison with the player's wheel (D89)

`OptimizerInput.compareWith` (points per slice id, e.g. from a planner code) adds `OptimizerResult.comparison`. D129: both sides use the revelation stages with the placed Revelation Mastery gems (the main result's stages; `placedBuild` for the player's wheel).
The own wheel is turned into a search state (`stateOf`: slices placed in unlock order; points on slices that are
not unlocked or over capacity are dropped and listed in `invalid`) and valued with the build's plan: the same
rotation, stances, gear and owned gems placed optimally. Wheel values exclude the rotation base
(`rawTotals(..., false)`): `relative` = own / suggested in %, `score` = suggested − own. The displayed damage and EHP gains use the own build as the denominator. Verdict: `equal`
(within 0.5 %), `close` (within 5 %), `worse`, or `better` (the beam missed it). `items` are the differences:
slices (dedication + conviction), revelation stages and the vessel state, each with its gain, largest first;
`reasons` name the top gains and losses and a points mismatch.

### Deep hunt scenarios

`pulls.ts` compares candidate rotations over three consecutive packs per scenario.
The grid crosses pack size (6/8/12/16/20), area coverage (50/75/100%), travel (2/6/10 s)
and allied damage (0/1/3 times the main empty-wheel DPS). All scenarios have equal weight.
Travel advances cooldowns without adding cast demand. Divine Grenade lands on the first
turn boundary at or after three seconds. A pending blast cannot follow the player to a new pack.

Each monster uses the spot's weighted mean HP and each attack uses the rotation's
average damage per target. Secondary targets rotate. Excess damage is discarded.
Ally and charm damage scale with the surviving share of the pack and coverage.
The simulation does not reproduce positioning, individual resists or random crit streaks.

The priority slider blends main time / candidate time with candidate EHP / main EHP.
Builds within 0.5% of the best score share a tie. The table ranks by mean percentage
shortfall from each scenario leader and groups results within 0.5 percentage points.
Times exclude travel. A trial exceeding 300 turns per pack for any candidate is omitted for all.

## 4. Gems (`gems.ts`)

- **Vessel states.** 8 vessels unlocked by the count of filled Gem Vessel slices (+1 damage & healing each). The
  search tracks the unlocked count (0..8) via `nextVesselKey` / `vesselKeyOf`; `vesselTable` holds the gem value per
  state and `vesselSpots` turns a count into the vessels. The old wheel's Vessel Resonance (D88) was removed (D143).

- **Placement rule.** Maximise Σ blend(gem value in vessel) over a one-to-one assignment (Hungarian algorithm), using only each vessel's active slots.
  - Because active slots follow `min(gem, vessel)` quality, strong supreme gems end up in greater vessels and basic-only gems fill the lower vessels.
  - D23: a vessel holds only a gem the player owns. Unlocked vessels without an owned gem have `gem: null` and `source: 'empty'`; the engine never emits `source: 'recommended'`.
  - Locked vessels have `unlocked: false`, `gem: null` and `source: 'empty'`.
- **`gemRecommendations`.**
  - Per quality, at grade I (D26: a newly revealed gem): the best `basic1` (HP or Mitigation Multiplier only), the best distinct `basic2`, and the top-2 supreme variants for greater gems. Only mods with positive value are listed. Healing supreme gems (healing spell augments and cooldowns) are 0 for sorcerer and druid, and valued as EHP for the others.
  - Revelation Mastery (D26): `withRmReoptimized` re-runs the search (main plan, beam width 16) with a hypothetical greater grade-I gem owned, once without a supreme mod and once per RM mod. Gain = basics (static) + objective(with RM) − objective(without). Reason `gem.rmReopt` (new stage) or `gem.rmReoptFree` (same stage, freed points). Avatar RM skipped outside boss mode; skipped when the wheel is full.
  - D128: supreme cooldown mods are never suggested (players do not use them), neither as new gems, swaps nor upgrades; owned ones are still placed and valued.
  - Advice only (D23): computed for all three qualities (with or without owned gems) and never placed into a vessel or used by the search.
  - Each has `reason` and `reasonMsg` from the dominant mod (spell share, avatar in boss, RM stage gained, resistance vs monster, and so on), sorted by gain.
- **`upgradeRecommendations`.**
  - Only owned gems, only active slots, and only +1 grade (D128: not for cooldown mods); empty (D26) while an unlocked vessel has no gem.
  - D151: every grade step also adds +5 hit points to the gain (Fragment Workshop bonus; mana and capacity have no value). The stats list the total bonus, 5 × Σ (grade − 1) over the character's mods, as one line.
  - D27: one entry per mod (`kind`, `modId`, `gems` = owned gems with it); grades are shared by the character (`withSharedGrades` normalizes input gems to the highest grade per mod), so the gain sums over every placed gem with the mod. Recommended gems carry the character's grade for a mod (`GemEnv.grades`).
  - Supreme spell mods are valued with the build's wheel effects on the other spells in both sides of the delta (`spellBundleParts(..., others)`): a cooldown cut is worth nothing when the preset rotation is ratio-bound.
  - `gain = blend(grade + 1) − blend(grade)`, with momentum included for cooldown mods, sorted descending.
  - `gainToMax = blend(IV) − blend(grade)`.
- **Chain mods (D73).** `augChain` supreme mods add chain targets (`jumps` effect → `extraTargets` in hunt; support spells count as utility); `targetsAt` caps chain spells at `MAX_CHAIN_TARGETS` (12, `spells.ts`). Shield Slam / Shield Bash use the weapon's elements (`weaponElement`).
- **Forced gem vessels (D116).** `input.minVessels` (0 = auto, at most the wheel's vessels): the search tables take `FORCED_PENALTY` per vessel missing in a vessel state (`forceTables`, like forced revelation stages), so the build unlocks the forced number or, without enough points, as many as it can. Not part of plan validity. D152: the same penalty is part of `objective` and `exactObjective`, `bestBuild` ranks plans by missing forced vessels first, and `searchPlan` retries from `forcedSeeds` (the cheapest fills with everything forced, at most `MAX_FORCED_SEEDS`) when the beam misses the vessels or a forced revelation stage. D163: the penalty is left out of the search density (`Tables.vesselValue`).
- **Combined reach (D153).** `revelationOptions` takes `forcedSpells` / `forcedStage2`: the stage must fit next to the forced augments. A forced stage missed by the build although reachable is reported (`rationale.revelationMissed`).
- **Requirement points (D152).** `requirementPoints(input)`: `spells` = cumulative points per forced augment (`forcedSeed(…, Infinity)`.need), `vessels[k]` = points for k vessels together with them. `revelationOptions` stages carry `points` / `gemPoints` when not reachable now. Rationale: `needPoints`, `reachGem`, `reachUpgrade`, `reachGemPoints`, `reachNever`, `vesselsShort` follow `forcedImpossible`, `rotationCooldownMissing`, `rotationRequires` and `revelationBlocked`.
- **Forced routes (D161).** `forcedSeed` returns `routes`: every equally cheap way to the forced augments (at most `MAX_ROUTES`; `seed` is the first). `runSearch` scores each route with the tables, searches from the best one per vessel state and keeps the best build. The light searches (screening, probes) start only from the best route. The `vesselsShort` note adds the forced revelation stages (`forcedFill`).
- **Exact costs (D162).** `cheapestFill(wheel, anyOf, { vessels, points })` (`wheel/reach.ts`) returns the fewest points, and the equally cheap fills, for one of several slice sets plus a number of vessels and revelation points per domain. The domains form a ring and touch only through two slice pairs per border, so each domain filling is reduced to which border slices it reaches; the domains are joined on that. `ForcedInfo.sets` holds the alternative slice sets of the forced augments. The revelation points depend on the unlocked vessels, because an RM gem counts only in an unlocked greater vessel.
- **Gems for forced revelations (D164).** `ownedRmOffsets(…, first)` gives the RM gems of forced domains the vessels first. `requiredRmGems` picks the gems the forced stage depends on for the built wheel (none when the slices reach it), and `placeGems(…, required)` places them before the others.
- **Gem resistance cap (D114).** The placed gems' resistance against one element counts up to 30 % (equipment not included). `v.gemResist` holds the other gems' resistance: `placeGems` re-places on top of it when the first assignment passes the cap, and recommendations, swaps, upgrades and idle mods value a resistance only within the room left. The stats show the capped total. The search tables ignore the cap (it needs about five same-element gems).
- **`VesselAssignment.idle` (D72).** Active mods of a placed owned gem worth ~0 in the build, with a reason: an RM below the next stage (points with the gem vs threshold), an RM already at the last stage, a resistance the spot does not deal, an avatar augment while hunting, a spell augment the rotation does not gain from.
- **`modSwaps` (D71).**
  - Per active basic slot of each placed owned gem (D72: supreme mods are not swapped; a better supreme comes as a replacement gem in `gemRecommendations`): the best other mod for that slot (same slot rules as new gems, never the gem's other basic mod), at the character's grade on it (`GemEnv.grades`, else I).
  - `gain = blend(gem with the swap) − blend(gem)`; an RM supreme is valued without its own points on both sides (`withoutOwnRm`, as in D43). No swap cost is judged; only gains > 0 are listed, best first.

## 5. i18n

- `rationaleMsgs`, `SpellUsage.reasonMsg`, `GemRecommendation.reasonMsg` and `StatLine.labelMsg` carry `{ key, params }`.
- Keys are `rationale.*`, `spell.*`, `gem.*` and `stat.*`, and are listed in `ENGINE_MESSAGES` (English templates with `{param}` placeholders).
- The plain `rationale`, `reason` and `label` strings stay in English.
- The UI translates `engine.<key>` (PL and EN in `src/i18n/`) and the id params (elements) through `engineText()`.
- `rationale.threat` and `rationale.threatMax` are separate keys, so no English fragment ends up in a param.
- `renderMessage` fills placeholders and leaves unknown ones as they are.

## 6. Assumptions

- The rotation is a single-slot model (presets with ratios, or greedy in boss mode), with no mana limits and no movement.
- The Avatar's boss window is 120 s per 30 min.
- Hunt targets (community averages), `maxTargets` and monk elements are approximate.
- Single-target spells are ignored in hunt mode (D16).
- 1 % effective HP is weighted like 1 % damage; `HEAL_EHP`, threat and leech factors are heuristics. Base mitigation comes from `src/data/character`.
- Momentum is valued as a cooldown proxy.

## 7. Tests

| File | Covers |
|---|---|
| `model.test.ts` | Geometry, the directed unlock graph matches `WHEEL_DATA`, twins, vessels and mods, thresholds, messages. |
| `spells.test.ts` | Targets (community averages, hunt > boss), D16 (single-target unusable in hunt, boss targets ≤ 1.2, no Augmented Annihilation in hunt), immune → useless, Avatar, cooldown floor, momentum, effect parsing, augments. |
| `gems.test.ts` | Hungarian vs brute force, active slots, placement, recommendations, upgrades, Mitigation Multiplier scaling with real base mitigation. |
| `gemSteps.test.ts` | D26: upgrades only with every unlocked vessel filled; RM gem re-optimization (owning the gem reaches the predicted stage), no avatar RM in hunt. D71: mod swaps (best mod, character grade, never the other basic mod). D72: idle RM mod reason, no supreme swaps. D151: Fragment Workshop bonus line and upgrade gain. |
| `optimizer.test.ts` | Path validity on random inputs, RM, vessel unlock order, augments, determinism, edge budgets, priority, perf < 50 ms (best of 3 per input), planner reference builds. |
| `iteration3.test.ts` | Character level and skills, HP > mitigation (RP 400), HP still beats Mitigation Multiplier for EK 1500 at priority 100 (D18), leech devalued, RM look-ahead and owned RM gem, multi-monster weighting, distinct alternatives, planner code decode and unlock path, official planner WASM round-trip (`skipIf` when `scripts/.cache/wod/skillgrid.cjs` is missing). |
| `iteration5.test.ts` | D23: no `recommended` vessel source (main + alternatives, planner code carries only owned gems), recommendations without owned gems, vessel slice = flat bonus without gems, owned-gem vessel valuation matches the placement, owned gems placed in the build; distinct focus labels. |
| `iteration4.test.ts` | D18 (RP 600 lesser = HP, no capacity/mana gems, HP > mitigation for all vocations 200–1500, no healing gems for mages); D20 (non-beam rotation for a low-level sorcerer, beams with and without Beam Mastery (D175), Wrath of Nature vs an earth-weak spot, Divine Grenade in the rotation iff active, manual rotation); transit augments = 0; forced augment taken or reported impossible. |

## Gain effects (D55)

Gem recommendations, upgrades (`effect`, `effectToMax`), weapon picks and reshapes carry `effect: GainEffect`
(`effectOf` in `gems.ts`): `dmg` = the unblended `Parts.off` (% damage per turn), `ehp` = `Parts.def / threat` (weighted defense including sustain).
The blended `gain` / `delta` stays the ranking value. Replacement gems subtract the weakest placed gem's effect;
re-optimized Revelation Mastery gems add the regular basics' effect to the with/without wheel difference
(`objectiveParts`). Weapons use `loadoutValuer` (unblended `loadoutScorer`).

The build, empty wheel and comparison use the same rotation evaluator. Each applies its own
skill boosts, unique convictions, revelation stages and earned cooldown reductions.
`wheelEffect` reports relative changes in direct damage and EHP against the empty wheel. D173: in auto mode the empty wheel
and the player's own wheel are played with the preset that deals the most on them (`withBestPlan`), not with the
build's rotation; a manual rotation stays.
`combat.ts` reports charm damage separately and estimates life leech before overhealing:
imbuements, wheel slices, placed Life Leech gems and augment life leech of single spells (D160).
EHP divides HP by the remaining damage fraction for the selected damage mix. It excludes
healing and dodge. Search rankings still include indirect benefits and sustain.

The 300-second simulation schedules spells in two-second turns with cooldowns and expected
critical damage. Its damage excludes charm procs. It cannot infer movement or pull timing
from a Hunt Analyzer report. Compare measured damage over elapsed time separately from the
client's hourly rate and any manually estimated active time.

D60: after a full beam search, `improveSwaps` tries 1-for-1 swaps of a full slice for an empty slice of the same
capacity (rebuilt with `replay`, must stay connected) and keeps strict improvements (up to 4 rounds). Fixes e.g. a
Revelation Mastery slice whose points cross no threshold chosen over the skill boost next to it.

D61: `rationale()` adds a `rationale.unique*` line for every full unique slice on the path: a per-perk description and
`gain` = `effectOf(v, convP[i])` (non-zero parts only, e.g. "+3% damage, +0.3% EHP"; the UI translates "damage").
Below 0.05 in both parts it emits `rationale.uniquePath` (filled for dedication points / as a step outwards).
