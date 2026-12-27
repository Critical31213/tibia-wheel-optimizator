import { comparePulls, type PullPlan } from './pulls';
/**
 * Beam search over complete slice fills (directed unlock graph) with revelation look-ahead (incl. owned
 * Revelation Mastery gems), greedy completion with a partially filled last slice, gem placement,
 * alternatives and planner export code.
 */
import type {
  ActivatedRevelation,
  AlternativeBuild,
  CharacterStats,
  CharmAssign,
  OwnedCharm,
  Domain,
  EngineMessage,
  Element,
  GainEffect,
  GearEffects,
  GearResult,
  GearSlot,
  FightContext,
  GemModRef,
  GemRecommendation,
  ModGrade,
  OptimizerInput,
  OptimizerResult,
  OwnedGem,
  OwnedWeapon,
  Perk,
  RevelationOption,
  ReachPoints,
  RequirementPoints,
  RevelationReach,
  RotationPreset,
  RotationUsage,
  SpellUsage,
  StatLine,
  VesselAssignment,
  WheelComparison,
  ComparisonItem,
  WeaponPick,
  WeaponReshape,
  WeaponResult,
} from '../types';
import { combatMetrics, gainPct } from './combat';
import { CUSTOM_ROTATION_ID } from '../types';
import { ammoFor, shapedPerk, shapingId, shapingOptions, weaponsFor, type Ammo, type Perk as ProfPerk, type Weapon } from '../data/proficiency';
import { choosePerks, loadoutCharacter, loadoutOf, loadoutParts, ownedOptions, type Loadout } from './proficiency';
import { encodePlannerCode, gridForSliceId, plannerVesselIssues, type PlannerVessel } from '../data/wheel/plannerCode';
import { resolveCharacterStats } from '../data/character';
import { GEAR_SLOTS, getItem } from '../data/equipment';
import { gearEffects, type WornGear } from './gear';
import { assignCharms, ownedCharms, type CharmAssignment } from './charms';
import { consumableBonus } from '../data/consumables';
import { getCharm } from '../data/charms';
import { BALLISTIC_MASTERY, healingAverage, pierceDamageMod, POSITIONAL_TACTICS, TURN_SECONDS } from '../data/damage';
import { autoPresets, customPreset, getRotationPresets } from '../data/damage/rotations';
import { getStance, stanceCombos, type StanceDef } from '../data/damage/stances';
import { stanceBuilder, stanceDefense, stancedCharacter } from './stances';
import {
  activeSlots,
  assign,
  effectOf,
  fits,
  type GemEnv,
  gemParts,
  modGrades,
  modKey,
  withSharedGrades,
  NEW_GEM_GRADE,
  placedRmPoints,
  placeGems,
  placedResist,
  withGemResist,
  recommendations,
  withRoom,
  round1,
  upgrades,
  modSwaps,
  vesselAssignments,
  workshopStat,
} from './gems';
import { type EngineMessageKey, text } from './messages';
import {
  autoBase,
  buildSpellModel,
  elementMultiplier,
  damageShare,
  healShare,
  NO_STAGES,
  NO_BONUS,
  normaliseMonsters,
  planFor,
  planTotal,
  cooldownTurns,
  reducedCooldown,
  REVELATION_SPELLS,
  rotation,
  rotationTotal,
  targetsAt,
  hitRange,
  spellCooldown,
  type RotationInput,
  type RotationResult,
  type SpellModel,
  TEAM_HEALS,
  withPlan,
  type ModelExtras,
} from './spells';
import {
  add,
  augmentMods,
  augmentParts,
  avatarParts,
  type BuildFacts,
  characterFacts,
  convictionParts,
  dedicationParts,
  flatParts,
  GEM_RESIST_CAP,
  hpParts,
  incomingShares,
  isCappedResist,
  K,
  leechEhp,
  mitigationParts,
  type OffhandChoice,
  type Parts,
  parseEffects,
  RESIST_EFFECT,
  revelationIndex,
  revelationParts,
  revelationOtherOff,
  augmentOtherOff,
  supremeOtherOff,
  type SpellEffect,
  supremeCritExtra,
  supremeEffects,
  spotMonster,
  sub,
  threatOf,
  UTILITY_SPELLS,
  type ValuationContext,
  ZERO,
} from './values';
import {
  DOMAIN_ORDER,
  type EngineWheel,
  getEngineWheel,
  isAvailable,
  REVELATION_FLAT_BONUS,
  REVELATION_THRESHOLDS,
  nextVesselKey,
  RM_SLICE_POINTS,
  stageFor,
  vesselKeyOf,
  vesselSpots,
} from './wheel/build';
import { bestWheels, type ScoredWheel } from './wheel/enumerate';
import { type Cheapest, cheapestFill } from './wheel/reach';
import type { WheelSupremeMod } from '../data/wheel';

export const BEAM_WIDTH = 24;
/** Beam states greedily completed per level (best-so-far candidates). */
const COMPLETE_TOP = 8;

/** Beam width / completed states per level. Light: rotation screening, refine and alternatives (perf). */
export interface SearchOpts {
  width: number;
  complete: number;
}
export const FULL_SEARCH: SearchOpts = { width: BEAM_WIDTH, complete: COMPLETE_TOP };
export const LIGHT_SEARCH: SearchOpts = { width: 12, complete: 2 };
/** RM gem re-optimization probes. */
const PROBE_SEARCH: SearchOpts = { width: 16, complete: 2 };
const SCREEN_SEARCH: SearchOpts = { width: 8, complete: 1 };
/** Fraction of the next revelation stage credited proportionally to progress (ranking only). */
const LOOKAHEAD_WEIGHT = 0.6;
const UTIL_WEIGHT = 0.1;
const MIN_WEIGHT = 0.05;
/** D135: at priority 0 defense and utility only break ties (pure damage). */
const TIE_WEIGHT = 1e-3;
/** A damage spell counts as useful from this share (%) of total damage. */
export const USEFUL_SHARE = 3;
/** Default number of alternative builds. */
export const DEFAULT_ALTERNATIVES = 2;

export interface Weights {
  off: number;
  def: number;
  util: number;
}

/** `leech` = % EHP per +1 % damage (D29: life leech sustain), added to the offense weight. */
export function weightsFor(priority: number, leech = 0): Weights {
  const p = clampPriority(priority) / 100;
  if (p === 0) return { off: 1, def: TIE_WEIGHT, util: TIE_WEIGHT };
  const def = Math.max(MIN_WEIGHT, p);
  return { off: Math.max(MIN_WEIGHT, 1 - p) + def * leech, def, util: UTIL_WEIGHT };
}


const clampPriority = (p: number) => Math.min(100, Math.max(0, Number.isFinite(p) ? p : 50));

export const blendWith = (w: Weights) => (p: Parts) => w.off * p.off + w.def * p.def + w.util * p.util;

/** Unblended per-slice / per-stage values. */
interface PartTables {
  dedP: Parts[];
  convP: Parts[];
  aug1P: Parts[];
  aug2P: Parts[];
  revP: Parts[][];
  /** D88: value of vessel state k (`vesselKeyOf`): placed owned gems plus the slices' flat bonus. */
  vesselP: Parts[];
  /** Constant of the rotation plan vs the reference rotation (damage of its T0, EHP of its offhand). */
  baseP: Parts;
}

/** Blended scalars used by the search. */
interface Tables extends PartTables {
  ded: Float64Array;
  conv: Float64Array;
  aug1: Float64Array;
  aug2: Float64Array;
  rev: Float64Array[];
  vessel: Float64Array;
  /** D163: `vessel` without the forced-minimum penalty (search density); unset: the same as `vessel`. */
  vesselValue?: Float64Array;
}

interface State {
  alloc: Int32Array;
  used: number;
  domainPts: number[];
  rmFull: number[];
  /** Revelation points from slices per domain: domainPts + full RM slices. */
  slicesRev: number[];
  /** D88: vessel state key (`vesselKeyOf`). */
  vessels: number;
  score: number;
  path: number[];
  key: number;
}

interface Search {
  wheel: EngineWheel;
  t: Tables;
  budget: number;
  density: number;
  /** Revelation points of owned RM gems active in vessel state k: [k][domain]. */
  gemRm: number[][];
  /** Augment slice pairs (same conviction): stage II needs both copies. */
  pairs: [number, number][];
  /** complete() results by the full-slice states its greedy chain passed (beam states repeat that chain). */
  completed: Map<number, { from: State; done: State }>;
}

const isFull = (w: EngineWheel, alloc: ArrayLike<number>, i: number) => alloc[i] >= w.slices[i].capacity;
const revPts = (s: Search, st: State, d: number, vessels: number) => st.slicesRev[d] + s.gemRm[vessels][d];

/** Beam rank of st after adding `pts` to slice i, without allocating the new state. */
function rankOf(s: Search, st: State, i: number, pts: number, delta: number): number {
  const sl = s.wheel.slices[i];
  const fills = st.alloc[i] + pts >= sl.capacity;
  const vessels = fills && sl.kind === 'vessel' ? nextVesselKey(s.wheel, st.vessels) : st.vessels;
  const remaining = s.budget - st.used - pts;
  let shaping = 0;
  for (let d = 0; d < 4; d++) {
    let dp = revPts(s, st, d, vessels);
    if (d === sl.domainIdx) dp += pts + (fills && sl.kind === 'rm' ? RM_SLICE_POINTS : 0);
    const stage = stageFor(dp);
    if (stage >= REVELATION_THRESHOLDS.length) continue;
    const target = REVELATION_THRESHOLDS[stage];
    const prev = stage > 0 ? REVELATION_THRESHOLDS[stage - 1] : 0;
    if (target - dp > remaining) continue;
    const gain = s.t.rev[d][stage + 1] - s.t.rev[d][stage];
    shaping += gain * ((dp - prev) / (target - prev)) * LOOKAHEAD_WEIGHT;
  }
  // Augment stage II comes only with the second copy (stage I may be worth ~0, e.g. a cooldown the rotation cannot use).
  for (const [x, y] of s.pairs) {
    const fx = isFull(s.wheel, st.alloc, x) || (x === i && fills);
    const fy = isFull(s.wheel, st.alloc, y) || (y === i && fills);
    if (fx === fy) continue;
    const other = fx ? y : x;
    const need = s.wheel.slices[other].capacity - st.alloc[other] - (other === i ? pts : 0);
    if (need <= remaining) shaping += Math.max(0, s.t.aug2[other]) * LOOKAHEAD_WEIGHT;
  }
  return st.score + delta + shaping + remaining * s.density;
}

/** Conviction gain when slice i becomes full in state st (before the fill). */
function convGain(s: Search, st: State, i: number): number {
  const sl = s.wheel.slices[i];
  switch (sl.kind) {
    case 'augment':
      return sl.twin >= 0 && isFull(s.wheel, st.alloc, sl.twin) ? s.t.aug2[i] : s.t.aug1[i];
    case 'vessel':
      return s.t.vessel[nextVesselKey(s.wheel, st.vessels)] - s.t.vessel[st.vessels];
    case 'rm':
      return 0;
    default:
      return s.t.conv[i];
  }
}

/** Score gain of adding `pts` to slice i (no allocation). */
function gainOf(s: Search, st: State, i: number, pts: number): number {
  const sl = s.wheel.slices[i];
  const fills = st.alloc[i] + pts >= sl.capacity;
  const nextVessels = fills && sl.kind === 'vessel' ? nextVesselKey(s.wheel, st.vessels) : st.vessels;
  let rev = 0;
  for (let d = 0; d < 4; d++) {
    if (d !== sl.domainIdx && nextVessels === st.vessels) continue;
    const before = revPts(s, st, d, st.vessels);
    let after = revPts(s, st, d, nextVessels);
    if (d === sl.domainIdx) after += pts + (fills && sl.kind === 'rm' ? RM_SLICE_POINTS : 0);
    rev += s.t.rev[d][stageFor(after)] - s.t.rev[d][stageFor(before)];
  }
  return s.t.ded[i] * pts + (fills ? convGain(s, st, i) : 0) + rev;
}

function extend(s: Search, st: State, i: number, pts: number, delta = gainOf(s, st, i, pts)): State {
  const sl = s.wheel.slices[i];
  const fills = st.alloc[i] + pts >= sl.capacity;
  const alloc = st.alloc.slice();
  alloc[i] += pts;
  const domainPts = st.domainPts.slice();
  domainPts[sl.domainIdx] += pts;
  const rmFill = fills && sl.kind === 'rm';
  const rmFull = rmFill ? st.rmFull.map((x, d) => (d === sl.domainIdx ? x + 1 : x)) : st.rmFull;
  const slicesRev = st.slicesRev.slice();
  slicesRev[sl.domainIdx] += pts + (rmFill ? RM_SLICE_POINTS : 0);
  const next: State = {
    alloc,
    used: st.used + pts,
    domainPts,
    rmFull,
    slicesRev,
    vessels: fills && sl.kind === 'vessel' ? nextVesselKey(s.wheel, st.vessels) : st.vessels,
    score: 0,
    path: st.path.includes(i) ? st.path : [...st.path, i],
    key: fills ? st.key + 2 ** i : st.key,
  };
  next.score = st.score + delta;
  return next;
}

/** Greedily spends leftover points; only the last touched slice may be partial. */
function complete(s: Search, start: State): State {
  const hit = s.completed.get(start.key);
  if (hit && sameState(hit.from, start)) return hit.done;
  const chain: State[] = [];
  const done = greedyFill(s, start, chain);
  for (const st of chain) s.completed.set(st.key, { from: st, done });
  return done;
}

/** Exactly equal (score bits and fill order), so a remembered completion is the one complete() would compute. */
const sameState = (a: State, b: State) =>
  a === b || (a.score === b.score && a.path.length === b.path.length && a.path.every((x, k) => x === b.path[k]));

function greedyFill(s: Search, start: State, chain: State[]): State {
  let st = start;
  const n = s.wheel.slices.length;
  for (;;) {
    chain.push(st);
    const left = s.budget - st.used;
    if (left <= 0) return st;
    let best = -1;
    let bestPts = 0;
    let bestRatio = -Infinity;
    for (let i = 0; i < n; i++) {
      if (!isAvailable(s.wheel, st.alloc, i)) continue;
      const room = s.wheel.slices[i].capacity - st.alloc[i];
      const pts = Math.min(room, left);
      const ratio = gainOf(s, st, i, pts) / pts;
      if (ratio > bestRatio + 1e-12) {
        bestRatio = ratio;
        best = i;
        bestPts = pts;
      }
    }
    if (best < 0) return st;
    st = extend(s, st, best, bestPts);
    if (!isFull(s.wheel, st.alloc, best)) return st;
  }
}

/** Rebuilds a state from full slices (any valid order) and an optional partial one; null when not connected. */
function replay(s: Search, start: State, full: number[], partial: number, partialPts: number): State | null {
  let st = start;
  let left = full;
  while (left.length) {
    const k = left.findIndex((i) => isAvailable(s.wheel, st.alloc, i));
    if (k < 0) return null;
    const i = left[k];
    st = extend(s, st, i, s.wheel.slices[i].capacity);
    left = [...left.slice(0, k), ...left.slice(k + 1)];
  }
  if (partial < 0) return st;
  return isAvailable(s.wheel, st.alloc, partial) ? extend(s, st, partial, partialPts) : null;
}

/**
 * D59: 1-for-1 swaps of a full slice for an empty one of the same capacity (e.g. a Revelation Mastery slice whose
 * points cross no threshold vs a skill boost next to it). The beam's revelation look-ahead can miss these.
 */
function improveSwaps(s: Search, start: State, best: State): State {
  const n = s.wheel.slices.length;
  for (let round = 0; round < 4; round++) {
    const full = best.path.filter((i) => isFull(s.wheel, best.alloc, i));
    const partial = best.path.find((i) => best.alloc[i] > 0 && !isFull(s.wheel, best.alloc, i)) ?? -1;
    let found: State | null = null;
    for (const i of full) {
      if (start.alloc[i] > 0) continue;
      for (let j = 0; j < n; j++) {
        if (best.alloc[j] > 0 || s.wheel.slices[j].capacity !== s.wheel.slices[i].capacity) continue;
        const st = replay(s, start, full.filter((x) => x !== i && start.alloc[x] === 0).concat(j), partial, partial >= 0 ? best.alloc[partial] : 0);
        if (st && st.score > (found ?? best).score + 1e-9) found = st;
      }
    }
    if (!found) return best;
    best = found;
  }
  return best;
}

function makeSearch(wheel: EngineWheel, t: Tables, budget: number, gemRm: number[][]): Search {
  const n = wheel.slices.length;
  // D163: the penalty of the forced gem vessels is no slice value; in the density it would drown every other slice.
  const vessel = t.vesselValue ?? t.vessel;
  let density = 0;
  wheel.slices.forEach((sl, i) => {
    const conv =
      sl.kind === 'augment'
        ? (t.aug1[i] + t.aug2[i]) / 2
        : sl.kind === 'vessel'
          ? vessel[nextVesselKey(wheel, 0)] - vessel[0]
          : sl.kind === 'rm'
            ? 0
            : t.conv[i];
    density += Math.max(0, t.ded[i] + conv / sl.capacity);
  });
  density /= n;
  const pairs = wheel.slices.filter((sl) => sl.kind === 'augment' && sl.twin > sl.idx).map((sl): [number, number] => [sl.idx, sl.twin]);
  return { wheel, t, budget, density, gemRm, pairs, completed: new Map() };
}

function seeded(s: Search, seed: readonly number[]): State {
  let empty: State = {
    alloc: new Int32Array(s.wheel.slices.length),
    used: 0,
    domainPts: [0, 0, 0, 0],
    rmFull: [0, 0, 0, 0],
    slicesRev: [0, 0, 0, 0],
    vessels: 0,
    score: 0,
    path: [],
    key: 0,
  };
  // D21: forced augment paths are filled first.
  for (const i of seed) empty = extend(s, empty, i, s.wheel.slices[i].capacity);
  return empty;
}

function search(wheel: EngineWheel, t: Tables, budget: number, gemRm: number[][], seed: readonly number[] = [], opts = FULL_SEARCH): State {
  const n = wheel.slices.length;
  const s = makeSearch(wheel, t, budget, gemRm);
  const empty = seeded(s, seed);
  let best = complete(s, empty);
  // A full wheel has one allocation; only the fill order differs.
  if (budget >= wheel.definition.totalCapacity) return best;
  let beam = [empty];
  while (beam.length) {
    const next = new Map<number, { st: State; i: number; delta: number; rank: number; key: number }>();
    for (const st of beam) {
      const remaining = budget - st.used;
      for (let i = 0; i < n; i++) {
        const cap = wheel.slices[i].capacity;
        if (cap > remaining || !isAvailable(wheel, st.alloc, i)) continue;
        const delta = gainOf(s, st, i, cap);
        const rank = rankOf(s, st, i, cap, delta);
        const key = st.key + 2 ** i;
        const prev = next.get(key);
        if (!prev || rank > prev.rank) next.set(key, { st, i, delta, rank, key });
      }
    }
    beam = [...next.values()]
      .sort((a, b) => b.rank - a.rank || a.key - b.key)
      .slice(0, opts.width)
      .map((c) => extend(s, c.st, c.i, wheel.slices[c.i].capacity, c.delta));
    for (const st of beam.slice(0, opts.complete)) {
      const done = complete(s, st);
      if (done.score > best.score + 1e-9) best = done;
    }
  }
  return opts === FULL_SEARCH ? improveSwaps(s, empty, best) : best;
}

// ---------------------------------------------------------------------------
// Tables

function wheelEffectsFor(wheel: EngineWheel, alloc: ArrayLike<number>): Map<string, SpellEffect[]> {
  const out = new Map<string, SpellEffect[]>();
  const seen = new Set<number>();
  for (const sl of wheel.slices) {
    const a = sl.tile.conviction.augment;
    if (sl.kind !== 'augment' || !a || seen.has(sl.idx) || !isFull(wheel, alloc, sl.idx)) continue;
    seen.add(sl.idx);
    const both = sl.twin >= 0 && isFull(wheel, alloc, sl.twin);
    if (both) seen.add(sl.twin);
    const effects = [...parseEffects(a.stage1), ...(both ? parseEffects(a.stage2) : [])];
    for (const spell of a.spells) out.set(spell, [...(out.get(spell) ?? []), ...effects]);
  }
  return out;
}

function factsFor(revPoints: number[], wheelEffects: Map<string, SpellEffect[]>, stages = revPoints.map((p) => stageFor(p))): BuildFacts {
  return { revPoints, stages, wheelEffects };
}

/**
 * D88: value of every vessel state (`vesselKeyOf`; D23): the owned gems the optimal placement uses there plus the
 * Gem Vessel slices' own flat bonus (global system: one per unlocked vessel). Recommended gems are never assumed.
 */
export function vesselTable(env: GemEnv, gems: OwnedGem[]): Parts[] {
  const w = env.wheel;
  // A gem's value depends only on the vessel quality: 3 evaluations per gem for all states.
  const memo = new Map<string, Parts>();
  const partsOf = (k: number, q: OwnedGem['quality']) => {
    const key = `${k}:${q}`;
    let p = memo.get(key);
    if (!p) memo.set(key, (p = gemParts(env, gems[k], q)));
    return p;
  };
  return Array.from({ length: w.vesselStates }, (_, key) => {
    const spots = vesselSpots(w, key);
    let total = flatParts(env.v, key);
    if (!gems.length) return total;
    // +ε as in placeGems: an owned gem worth 0 still beats an empty vessel.
    const cols = assign(spots.map((vs) => gems.map((g, k) => (vs.unlocked && fits(g.quality, vs.quality) ? env.blend(partsOf(k, vs.quality)) + 1e-6 : 0))));
    cols.forEach((k, i) => {
      if (k >= 0) total = add(total, partsOf(k, spots[i].quality));
    });
    return total;
  });
}

/**
 * Build-independent value of a plan: rotation + stance (+ weapon) offense vs the reference, offhand mitigation,
 * stance defense and weapon sustain.
 */
export function baseParts(v: ValuationContext): Parts {
  const p = {
    off: v.model.baseOff,
    def: 100 * ((100 - v.mitigationRef) / Math.max(50, 100 - v.mitigation) - 1) * v.threat + (v.stanceDef ?? 0),
    util: 0,
  };
  return v.weapon ? add(p, v.weapon) : p;
}

function partTables(wheel: EngineWheel, v: ValuationContext, vesselP: Parts[]): PartTables {
  const augs = wheel.slices.map((s): [Parts, Parts] => (s.kind === 'augment' ? augmentParts(v, s.tile) : [ZERO, ZERO]));
  return {
    dedP: wheel.slices.map((s) => dedicationParts(v, s.tile)),
    convP: wheel.slices.map((s) => (s.kind === 'augment' || s.kind === 'rm' || s.kind === 'vessel' ? ZERO : convictionParts(v, s.tile))),
    aug1P: augs.map((a) => a[0]),
    aug2P: augs.map((a) => a[1]),
    revP: wheel.revelations.map((r) => [0, 1, 2, 3].map((st) => revelationParts(v, r, st))),
    vesselP,
    baseP: baseParts(v),
  };
}

function blendTables(p: PartTables, blend: (p: Parts) => number, revScale: number[] = [1, 1, 1, 1]): Tables {
  const f = (ps: Parts[]) => Float64Array.from(ps.map(blend));
  return {
    ...p,
    ded: f(p.dedP),
    conv: f(p.convP),
    aug1: f(p.aug1P),
    aug2: f(p.aug2P),
    rev: p.revP.map((r, d) => Float64Array.from(r.map((x) => blend(x) * revScale[d]))),
    vessel: f(p.vesselP),
  };
}

/** Raw (unblended) value of a build. */
function rawTotals(wheel: EngineWheel, t: PartTables, alloc: ArrayLike<number>, stages: number[], withBase = true): Parts {
  let total = add(withBase ? t.baseP : ZERO, t.vesselP[vesselKeyOf(wheel, alloc)] ?? ZERO);
  for (const sl of wheel.slices) {
    const i = sl.idx;
    if (alloc[i] <= 0) continue;
    total = add(total, t.dedP[i], alloc[i]);
    if (!isFull(wheel, alloc, i)) continue;
    if (sl.kind === 'augment') {
      const second = sl.twin >= 0 && isFull(wheel, alloc, sl.twin) && sl.twin < i;
      total = add(total, second ? t.aug2P[i] : t.aug1P[i]);
    } else if (sl.kind !== 'vessel') total = add(total, t.convP[i]);
  }
  stages.forEach((st, d) => (total = add(total, t.revP[d][st])));
  return total;
}

/** Revelation points a greater gem adds to domain `d` (Revelation Mastery supreme mod; else 0). */
function rmPointsOf(wheel: EngineWheel, gem: OwnedGem, d: number): number {
  const m = gem.quality === 'greater' && gem.supreme ? wheel.supremeMods.find((x) => x.id === gem.supreme!.modId) : undefined;
  return m?.category === 'revelationMastery' && revelationIndex(wheel.revelations, m.revelation) === d ? (m.values[gem.supreme!.grade - 1] ?? 0) : 0;
}

/** Domains with a forced revelation stage. */
const forcedDomains = (minStages: readonly number[]) => DOMAIN_ORDER.map((_, d) => d).filter((d) => minStages[d] > 0);

/**
 * Owned Revelation Mastery gems → revelation points per domain in every vessel state (unlocked greater vessels in order).
 * D164: gems of the domains in `first` (forced revelations) take the vessels before the others.
 */
function ownedRmOffsets(wheel: EngineWheel, gems: OwnedGem[], first: readonly number[] = []): number[][] {
  const rm = gems
    .filter((g) => g.quality === 'greater' && g.supreme)
    .map((g) => {
      const m = wheel.supremeMods.find((x) => x.id === g.supreme!.modId);
      if (m?.category !== 'revelationMastery') return null;
      const d = revelationIndex(wheel.revelations, m.revelation);
      return d >= 0 ? { d, pts: rmPointsOf(wheel, g, d), id: g.id } : null;
    })
    .filter((x): x is { d: number; pts: number; id: string } => !!x)
    // D59: ties by domain, not gem id, so a recommendation probe and the gem the player adds land the same way.
    .sort((a, b) => Number(first.includes(b.d)) - Number(first.includes(a.d)) || b.pts - a.pts || a.d - b.d || a.id.localeCompare(b.id));
  return Array.from({ length: wheel.vesselStates }, (_, key) => {
    const out = [0, 0, 0, 0];
    const greater = vesselSpots(wheel, key).filter((s) => s.unlocked && s.quality === 'greater').length;
    rm.forEach((g, k) => {
      if (k < greater) out[g.d] += g.pts;
    });
    return out;
  });
}

// ---------------------------------------------------------------------------
// Reporting

const fmt = (x: number, digits = 0) => (Math.round(x * 10 ** digits) / 10 ** digits).toString();

function stat(key: EngineMessageKey, value: string, category: StatLine['category'], params?: Record<string, string | number>): StatLine {
  const t = text(key, params);
  return { label: t.text, labelMsg: t.msg, value, category };
}

function statLines(wheel: EngineWheel, alloc: Int32Array, stages: number[], env: GemEnv, vessels: OptimizerResult['vessels']) {
  let hp = 0;
  let mana = 0;
  let cap = 0;
  let mit = 0;
  let life = 0;
  let manaLeech = 0;
  let skill = 0;
  let skillName = '';
  const augments = new Map<string, number>();
  const uniques: string[] = [];
  for (const sl of wheel.slices) {
    const pts = alloc[sl.idx];
    if (pts <= 0) continue;
    for (const d of sl.tile.dedication.perks) {
      if (d.id === 0) hp += d.perPoint * pts;
      else if (d.id === 1) mana += d.perPoint * pts;
      else if (d.id === 3) cap += d.perPoint * pts;
      else if (d.id === 4) mit += pts;
    }
    if (!isFull(wheel, alloc, sl.idx)) continue;
    const c = sl.tile.conviction;
    if (sl.kind === 'lifeLeech') life += c.numericValue ?? 0;
    else if (sl.kind === 'manaLeech') manaLeech += c.numericValue ?? 0;
    else if (sl.kind === 'skill') {
      skill += c.numericValue ?? 1;
      skillName = c.name.replace(/ Boost$/, '');
    } else if (sl.kind === 'augment') augments.set(c.name, (augments.get(c.name) ?? 0) + 1);
    else if (sl.kind === 'unique') uniques.push(c.name);
  }
  const flat = wheelFlat(wheel, stages, alloc);
  const lines: StatLine[] = [];
  const gemLines = gemStatLines(env, vessels);
  // D113: the character's mitigation as in the Cyclopedia (wheel and gem Mitigation Multiplier applied, truncated).
  const split = env.v.mitigationSplit;
  if (split) {
    const k = (split.multiplier ?? 1) * (1 + (mit * 0.075 + (gemLines.mitMult ?? 0)) / 100);
    const cut = (x: number) => (Math.floor(x * k * 100 + 1e-9) / 100).toFixed(2);
    lines.push(stat('stat.mitigationTotal', `${cut(split.shielding + split.offhand)}%`, 'defense', { shielding: cut(split.shielding), defense: cut(split.offhand) }));
  }
  // D82: gem Hit Points / Mana / Capacity join the wheel's lines.
  hp += gemLines.pooled['Hit Points'] ?? 0;
  mana += gemLines.pooled.Mana ?? 0;
  cap += gemLines.pooled.Capacity ?? 0;
  if (hp > 0) lines.push(stat('stat.hitPoints', `+${fmt(hp)}`, 'defense'));
  if (mana > 0) lines.push(stat('stat.mana', `+${fmt(mana)}`, 'utility'));
  if (cap > 0) lines.push(stat('stat.capacity', `+${fmt(cap)}`, 'utility'));
  if (mit > 0) lines.push(stat('stat.mitigation', `+${fmt(Math.floor(mit * 7.5) / 100, 2)}%`, 'defense'));
  if (life > 0) lines.push(stat('stat.lifeLeech', `+${fmt(life, 2)}%`, 'defense'));
  if (manaLeech > 0) lines.push(stat('stat.manaLeech', `+${fmt(manaLeech, 2)}%`, 'utility'));
  if (skill > 0) lines.push(stat('stat.skill', `+${skill}`, 'offense', { skill: skillName }));
  if (flat > 0) lines.push(stat('stat.flatBonus', `+${flat}`, 'offense'));
  for (const [name, n] of augments) lines.push(stat('stat.augment', n >= 2 ? 'I + II' : 'I', 'offense', { name }));
  for (const name of uniques) lines.push(stat('stat.unique', 'Active', 'offense', { name }));
  const unlocked = vessels.filter((x) => x.unlocked).length;
  if (unlocked) lines.push(stat('stat.vessels', `${unlocked}/${vessels.length}`, 'utility'));
  // D151: Fragment Workshop grade bonus (character-wide, not part of the wheel lines above).
  const workshop = workshopStat(env.grades);
  if (workshop > 0) lines.push(stat('stat.workshop', `+${workshop}`, 'utility'));
  lines.push(...gemLines.lines);
  // D82: grouped by category (offense, defense, utility), order kept within a group.
  const stats = lines.map((l, i) => ({ l, i })).sort((a, b) => CATEGORY_ORDER[a.l.category] - CATEGORY_ORDER[b.l.category] || a.i - b.i).map((x) => x.l);
  return { stats, hp, life, multiplier: mit * 0.075 + (gemLines.mitMult ?? 0) };
}

const CATEGORY_ORDER: Record<StatLine['category'], number> = { offense: 0, defense: 1, utility: 2 };

const POOLED = new Set(['Hit Points', 'Mana', 'Capacity']);

/** Owned gem mods active in their vessels; Hit Points / Mana / Capacity are returned as sums (`pooled`). */
function gemStatLines(env: GemEnv, vessels: OptimizerResult['vessels']): { lines: StatLine[]; pooled: Record<string, number>; mitMult?: number } {
  const lines: StatLine[] = [];
  const pooled: Record<string, number> = {};
  const sums = new Map<string, { value: number; unit: string; category: StatLine['category']; cap?: boolean }>();
  // D133: one line per supreme mod, values of equal mods summed.
  const supreme = new Map<number, { m: WheelSupremeMod; value: number }>();
  for (const vs of vessels) {
    if (vs.source !== 'owned' || !vs.gem) continue;
    for (const slot of activeSlots(vs.gem.quality, vs.quality)) {
      const ref = vs.gem[slot];
      if (!ref) continue;
      if (slot === 'supreme') {
        const m = env.wheel.supremeMods.find((x) => x.id === ref.modId);
        if (m) supreme.set(m.id, { m, value: (supreme.get(m.id)?.value ?? 0) + (m.values[ref.grade - 1] ?? 0) });
        continue;
      }
      const m = env.wheel.basicMods.find((x) => x.id === ref.modId);
      for (const e of m?.effects ?? []) {
        if (POOLED.has(e.name)) {
          pooled[e.name] = (pooled[e.name] ?? 0) + (e.values[ref.grade - 1] ?? 0);
          continue;
        }
        const unit = /resistance|mitigation/i.test(e.name) ? '%' : '';
        const el = RESIST_EFFECT[e.effectId];
        const cur = sums.get(e.name) ?? { value: 0, unit, category: unit ? 'defense' : 'utility', cap: el !== undefined && isCappedResist(el) };
        cur.value += e.values[ref.grade - 1] ?? 0;
        sums.set(e.name, cur);
      }
    }
  }
  for (const { m, value } of supreme.values()) lines.push(stat('stat.gemMod', (m.gradeValues[0] ?? '').replace(/\d+(?:\.\d+)?/, fmt(value, 2)), 'offense', { name: m.name }));
  for (const [name, s] of [...sums].sort((a, b) => a[0].localeCompare(b[0]))) {
    // D114: gem resistance per element is capped.
    const value = s.cap ? Math.min(s.value, GEM_RESIST_CAP) : s.value;
    lines.push(stat('stat.gemMod', `${value >= 0 ? '+' : ''}${fmt(value, 2)}${s.unit}`, s.category, { name }));
  }
  return { lines, pooled, mitMult: sums.get('Mitigation Multiplier')?.value };
}

function namedConvictions(wheel: EngineWheel, alloc: Int32Array, path: number[]): Perk[] {
  const count = new Map<string, number>();
  const out: Perk[] = [];
  for (const i of path) {
    const sl = wheel.slices[i];
    if (!isFull(wheel, alloc, i)) continue;
    const { id, name, description, category } = sl.slice.conviction;
    if (sl.kind === 'augment') {
      const g = (count.get(name) ?? 0) + 1;
      count.set(name, g);
      out.push({ id, name: `${name} ${g === 1 ? 'I' : 'II'}`, description, category });
    } else out.push({ id, name, description, category });
  }
  return out;
}


/** D126: `wr` = the build's rotation input (`wheelRotation`), so shares match the rotation panel. */
function spellUsages(v: ValuationContext, wr: RotationInput, wheel: EngineWheel): SpellUsage[] {
  const model = v.model;
  const stages = wr.stages;
  const rot = rotation(model, wr);
  const out: (SpellUsage & { share: number })[] = [];
  const monster = v.monster;
  for (const name of model.wheelSpells) {
    const s = model.spells.get(name);
    if (!s) continue;
    const stage = s.stageDomain >= 0 ? stages[s.stageDomain] : 0;
    let useful = true;
    let share = 0;
    let targets = s.targets;
    let r: { msg: EngineMessage; text: string };
    const needs = model.locked?.get(name);
    if (needs) {
      useful = false;
      r = text('spell.locked', { level: needs });
    } else if (model.excluded?.has(name)) {
      useful = false;
      r = text('spell.excluded');
    } else if (s.avatar) {
      useful = model.context.mode === 'boss';
      targets = 1;
      r = text(useful ? 'spell.avatarBoss' : 'spell.avatarHunt');
    } else if (s.kind === 'damage') {
      const x = rot.rates.get(name);
      share = x ? (100 * x.rate * x.perCast) / hitTotal(rot) : 0;
      const element = s.element ?? 'physical';
      const modifier = Math.round(s.elem * 100);
      if (model.context.mode === 'hunt' && s.singleTarget) {
        useful = false;
        targets = 1;
        r = text('spell.singleTargetHunt');
      } else if (s.elem <= 0 && monster) {
        useful = false;
        r = text('spell.immune', { monster: monster.name, element });
      } else if (s.revelation >= 0 && stage < 1) {
        useful = false;
        r = text('spell.revelationLocked', { revelation: wheel.revelations[s.revelation].data.name });
      } else if (!x) {
        // D20: transit slice, the spell is not cast in this rotation
        useful = false;
        r = text('spell.notInRotation');
      } else {
        useful = share >= USEFUL_SHARE;
        const params = { targets: round1(targets), element, modifier, share: Math.round(share) };
        r = text(useful ? 'spell.damage' : 'spell.lowShare', params);
      }
    } else if (s.kind === 'healing') {
      if (TEAM_HEALS.has(s.name)) {
        useful = model.context.mode === 'boss' || v.forced.has(s.name);
        r = text(useful ? 'spell.teamHealing' : 'spell.teamHealingSolo');
      } else r = text('spell.healing');
    } else if (v.forced.has(s.name)) r = text('spell.forced');
    else if (UTILITY_SPELLS.has(s.name)) {
      useful = false;
      r = text('spell.notInRotation');
    } else r = text('spell.support');
    out.push({ name: s.name, expectedTargets: round1(Math.max(1, targets)), useful, reason: r.text, reasonMsg: r.msg, share });
  }
  out.sort((a, b) => Number(b.useful) - Number(a.useful) || b.share - a.share || a.name.localeCompare(b.name));
  return out.map(({ share, ...u }) => (share > 0 && u.useful ? { ...u, share: round1(share) } : u));
}

/** D124 / D126: rotation damage without charm procs and Carnage (the shown totals and shares). */
const hitTotal = (r: { total: number; charms?: number }) => r.total - (r.charms ?? 0);

/** Casts per minute (30 combat turns). */
const PER_MINUTE = 60 / TURN_SECONDS;

/** D67: damage window shown under the rotation (s). */
const DAMAGE_WINDOW = 30;

/** D125: spell effects and extra critical damage of the placed owned gems' supreme mods. */
function gemRotationEffects(wheel: EngineWheel, vessels: readonly VesselAssignment[]) {
  const spells = new Map<string, SpellEffect[]>();
  let critExtra = 0;
  for (const vs of vessels) {
    if (vs.source !== 'owned' || !vs.gem?.supreme || !activeSlots(vs.gem.quality, vs.quality).includes('supreme')) continue;
    const { modId, grade } = vs.gem.supreme;
    const m = wheel.supremeMods.find((x) => x.id === modId);
    if (!m) continue;
    critExtra += supremeCritExtra(m, grade);
    if (m.spell) spells.set(m.spell, [...(spells.get(m.spell) ?? []), ...supremeEffects(m, grade)]);
  }
  return { spells, critExtra };
}

/** Flat damage & healing of a built wheel: revelation stages plus vessels. */
/** Revelation stages plus +1 per filled Gem Vessel slice. */
const wheelFlat = (wheel: EngineWheel, stages: readonly number[], alloc: ArrayLike<number>) =>
  stages.reduce((a, st) => a + REVELATION_FLAT_BONUS[st], 0) + wheel.vesselTiles.filter((i) => isFull(wheel, alloc, i)).length;

/**
 * Rotation bonuses of a built wheel (revelation stages, full augments, flat damage, D125: gem supreme mods). D126: the
 * one source for the rotation panel, the spell list, the charm reassignment and the weapon choice.
 */
function wheelRotation(p: Prepared, stages: number[], alloc: ArrayLike<number>, vessels: readonly VesselAssignment[]) {
  const { v, wheel } = p;
  const augments = wheel.slices.filter((s) => s.kind === 'augment' && isFull(wheel, alloc, s.idx)).map((s) => s.tile);
  const gems = gemRotationEffects(wheel, vessels);
  return { stages, mods: augmentMods(v, augments, gems.spells), flat: wheelFlat(wheel, stages, alloc), ...(gems.critExtra ? { critExtra: gems.critExtra } : {}) };
}

function rotationUsage(p: Prepared, wr: ReturnType<typeof wheelRotation>, model: SpellModel): RotationUsage {
  const { wheel } = p;
  const v = { ...p.v, model };
  const stages = wr.stages;
  const mods = wr.mods;
  const rot = rotation(v.model, wr);
  const all = hitTotal(rot);
  // Monsters immune to the whole rotation: no damage to share.
  const shareOf = (x: number) => (all > 0 ? round1((100 * x) / all) : 0);
  const turns = DAMAGE_WINDOW / TURN_SECONDS;
  const spells: RotationUsage['spells'] = [];
  for (const [name, x] of rot.rates) {
    if (x.rate <= 0) continue;
    const s = v.model.spells.get(name);
    const targets = s ? targetsAt(v.model, s, s.stageDomain >= 0 ? stages[s.stageDomain] ?? 0 : 0, mods.get(name)?.extraTargets ?? 0) : 1;
    const hits = s?.singleTarget ? 1 : targets;
    const hit = s ? hitRange(v.model, s, wr, mods.get(name)) : null;
    spells.push({
      name,
      ratio: round1(x.rate * PER_MINUTE),
      share: shareOf(x.rate * x.perCast),
      ...(s && s.revelation >= 0 ? { fromRevelation: true } : {}),
      damage: {
        casts: round1(x.rate * turns),
        targets: round1(hits),
        perCast: Math.round(x.perCast),
        total: Math.round(x.rate * turns * x.perCast),
        ...(hit ? { avgHit: Math.round(hit.avg) } : {}),
        ...(hit?.min !== undefined ? { minHit: Math.round(hit.min), maxHit: Math.round(hit.max!) } : {}),
      },
    });
  }
  if (v.context.mode === 'boss') {
    wheel.revelations.forEach((r, d) => {
      if (!r.data.isAvatar || stages[d] < 1) return;
      const off = avatarParts(v, stages[d]).off;
      const name = r.data.spells[0] ?? r.data.name;
      spells.push({ name, ratio: 0, share: round1((100 * off) / (100 + off)), fromRevelation: true });
    });
  }
  spells.sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));
  const auto = autoBase(v.model, wr);
  const autoAttack = shareOf(auto);
  const window = { seconds: DAMAGE_WINDOW, autoAttack: Math.round(auto * turns), total: Math.round(hitTotal(rot) * turns) };
  return { presetId: v.model.plan.id, auto: p.auto, spells, ...(autoAttack > 0 ? { autoAttack } : {}), window };
}

type Msg = { msg: EngineMessage; text: string };

/** D152: how a revelation stage out of reach can be reached: a (new or upgraded) RM gem, more points, or never. */
function reachMsgs(what: string, r: RevelationReach, budget: number): Msg[] {
  if (r.status === 'ok') return [];
  const out: Msg[] = [];
  if (r.status === 'gem') out.push(text('rationale.reachGem', { what, grade: ROMAN_GRADE[r.grade] }));
  if (r.status === 'upgrade') out.push(text('rationale.reachUpgrade', { what, grade: ROMAN_GRADE[r.grade] }));
  if (r.points !== undefined) out.push(text('rationale.needPoints', { what, points: r.points, budget }));
  if (r.gemPoints !== undefined) out.push(text('rationale.reachGemPoints', { what, points: r.gemPoints }));
  if (r.status === 'impossible' && r.points === undefined && r.gemPoints === undefined) out.push(text('rationale.reachNever', { what }));
  return out;
}

const ROMAN_GRADE = ['', 'I', 'II', 'III', 'IV'];

const UNIQUE_REASON: Partial<Record<string, EngineMessageKey>> = {
  'Positional Tactics': 'rationale.uniquePositional',
  'Battle Instinct': 'rationale.uniqueBattleInstinct',
  'Battle Healing': 'rationale.uniqueBattleHealing',
  'Runic Mastery': 'rationale.uniqueRunic',
  'Focus Mastery': 'rationale.uniqueFocus',
  'Healing Link': 'rationale.uniqueHealingLink',
  Sanctuary: 'rationale.uniqueSanctuary',
};

/** Spell name, with II when its stage II is meant. */
const withStage = (spell: string, stage2: readonly string[] = []) => (stage2.includes(spell) ? `${spell} II` : spell);

/**
 * D166: notes shown under the rotation: a cooldown augment it needs is out of budget, or a forced attack augment helps
 * no spell it casts.
 */
function rotationWarnings(p: Prepared, usage: RotationUsage): Msg[] {
  const out: Msg[] = [];
  const r = p.forced.rotation;
  if (r?.missing.length) {
    out.push(text('rationale.rotationCooldownMissing', { spells: r.missing.map((x) => withStage(x, r.stage2)).join(', ') }));
    for (const s of r.missing) out.push(text('rationale.needPoints', { what: withStage(s, r.stage2), points: r.need[s], budget: p.budget }));
  }
  const cast = new Set(usage.spells.map((s) => s.name));
  const unused = p.forced.taken.filter((name) => {
    if (p.v.model.spells.get(name)?.kind !== 'damage') return false;
    // One augment can serve several spells (Hell's Core and Rage of the Skies).
    const served = p.wheel.slices.flatMap((s) => (s.kind === 'augment' && s.tile.conviction.augment?.spells.includes(name) ? s.tile.conviction.augment.spells : []));
    return !served.some((x) => cast.has(x));
  });
  if (unused.length) out.push(text('rationale.forcedUnused', { spells: unused.join(', ') }));
  return out;
}

function rationale(p: Prepared, best: State, stages: number[], revPoints: number[], vessels: readonly VesselAssignment[], vesselSlices: number, warnings: readonly Msg[]): Msg[] {
  const { input, wheel, v } = p;
  const ctx = v.context;
  const model = v.model;
  const out: Msg[] = [];
  const pr = Math.round(clampPriority(input.priority));
  out.push(text('rationale.priority', { priority: pr, offense: 100 - pr, defense: pr }));
  out.push(
    text('rationale.character', { level: v.level, hp: Math.round(v.hp), mitigation: round1(v.mitigation) }),
  );

  const damage = [...model.spells.values()].filter((s) => s.kind === 'damage' && !s.avatar && model.wheelSpells.includes(s.name));
  if (ctx.mode === 'boss') {
    out.push(text('rationale.boss'));
    if (input.vocation === 'druid') out.push(text('rationale.bossHealer'));
  }
  else {
    const area = damage.filter((s) => !s.singleTarget);
    const avg = area.length ? area.reduce((a, s) => a + s.targets, 0) / area.length : 1;
    out.push(text('rationale.hunt', { targets: round1(avg) }));
    const single = damage.filter((s) => s.singleTarget).map((s) => s.name).sort();
    if (single.length) out.push(text('rationale.singleTarget', { spells: single.join(', ') }));
    const avatar = wheel.revelations.find((r) => r.data.isAvatar);
    if (avatar) out.push(text('rationale.avatarIgnored', { avatar: avatar.data.name }));
  }
  const plan = model.plan;
  const rotName = plan.preset?.name ?? plan.id;
  out.push(text(p.auto ? 'rationale.rotationAuto' : 'rationale.rotationManual', { rotation: rotName }));
  if (!p.auto && plan.requires && !planValid(p, stages)) {
    out.push(text('rationale.rotationRequires', { revelation: plan.requires }));
    const d = revelationIndex(wheel.revelations, plan.requires);
    const r = d >= 0 ? revelationOptions(input)[d]?.stages[0] : undefined;
    if (r) out.push(...reachMsgs(`${plan.requires} I`, r, p.budget));
  }
  out.push(model.stances?.length ? text('rationale.stances', { stances: model.stances.join(' + ') }) : text('rationale.noStance'));
  const picks = p.input.charmPicks ?? [];
  if (picks.length) {
    const name = (id: string) => model.monsters.find((m) => m.monster.id === id)?.monster.name ?? id;
    out.push(text('rationale.charms', { charms: picks.map((c) => `${name(c.monsterId)}: ${getCharm(c.id)?.name ?? c.id} ${'I'.repeat(c.stage)}`).join(', ') }));
  }
  if (plan.locked) out.push(text('rationale.rotationLocked', { spells: plan.locked.join(', ') }));
  const excluded = [...(model.excluded ?? [])].filter((s) => !model.locked?.has(s)).sort();
  if (excluded.length) out.push(text('rationale.excluded', { spells: excluded.join(', ') }));
  const f = p.forced;
  if (f.taken.length) out.push(text('rationale.forced', { spells: f.taken.join(', ') }));
  // D166: a stage II out of budget is named, the rotation may still take stage I.
  const forcedStage = (s: string) => withStage(s, input.forcedStage2);
  if (f.impossible.length) out.push(text('rationale.forcedImpossible', { spells: f.impossible.map(forcedStage).join(', ') }));
  for (const s of f.impossible) {
    const n = f.need?.[s];
    if (n !== undefined) out.push(text('rationale.needPoints', { what: forcedStage(s), points: n, budget: p.budget }));
  }
  const r = f.rotation;
  // Not repeated when the user forced the same stage.
  const added = r?.taken.filter((x) => !f.taken.includes(x) || (r.stage2.includes(x) && !input.forcedStage2?.includes(x))) ?? [];
  if (r && added.length) out.push(text('rationale.rotationCooldown', { spells: added.map((x) => withStage(x, r.stage2)).join(', ') }));
  out.push(...warnings);
  if (r?.tooLong.length) out.push(text('rationale.rotationCooldownTooLong', { spells: r.tooLong.join(', ') }));
  const extra = f.taken.filter((s) => !p.input.forcedStage2?.includes(s) && !(r?.taken.includes(s) && r.stage2.includes(s)) && wheel.slices.some((sl) => sl.kind === 'augment' && sl.twin > sl.idx && sl.tile.conviction.augment?.spells.includes(s) && isFull(wheel, best.alloc, sl.idx) && isFull(wheel, best.alloc, sl.twin)));
  if (extra.length) out.push(text('rationale.forcedExtra', { spells: extra.join(', ') }));
  if (p.revBlocked.length) {
    out.push(text('rationale.revelationBlocked', { revelations: p.revBlocked.map((b) => `${b.name} ${ROMAN_STAGE[b.stage]}`).join(', ') }));
    for (const b of p.revBlocked) out.push(...reachMsgs(`${b.name} ${ROMAN_STAGE[b.stage]}`, b.reach, p.budget));
  }
  // D153: a forced stage the build misses although it counted as reachable is still reported.
  const missed = (input.forcedRevelations ?? []).filter((f) => {
    const d = revelationIndex(wheel.revelations, f.name);
    return d >= 0 && stages[d] < f.stage && !p.revBlocked.some((b) => b.name === f.name);
  });
  if (missed.length) out.push(text('rationale.revelationMissed', { revelations: missed.map((f) => `${f.name} ${ROMAN_STAGE[f.stage]}`).join(', ') }));
  // D152: forced gem vessels the points do not unlock.
  const unlocked = vessels.filter((x) => x.unlocked).length;
  if (p.minVessels && unlocked < p.minVessels.min) {
    const pts = forcedFill(p, p.minVessels.min).cost;
    if (Number.isFinite(pts)) out.push(text('rationale.vesselsShort', { min: p.minVessels.min, unlocked, points: pts, budget: p.budget }));
  }
  if (f.noAugment.length) out.push(text('rationale.forcedNoAugment', { spells: f.noAugment.join(', ') }));

  if (model.monsters.length > 1) {
    const list = [...model.monsters]
      .sort((a, b) => b.weight - a.weight || a.monster.name.localeCompare(b.monster.name))
      .map((m) => `${m.monster.name} ${Math.round(m.weight * 100)}%`)
      .join(', ');
    out.push(text('rationale.spot', { list }));
  }
  const m = v.monster;
  if (m) {
    const elements = [...new Set(damage.map((s) => s.element).filter((e): e is Element => !!e))];
    const mod = (e: Element) => m.elementModifiers[e] ?? 100;
    const byShare = (es: Element[]) =>
      damage
        .filter((s) => s.element && es.includes(s.element) && s.usable)
        .sort((a, b) => b.targets - a.targets || a.name.localeCompare(b.name))
        .slice(0, 3)
        .map((s) => s.name)
        .join(', ');
    const weak = elements.filter((e) => mod(e) > 100).sort((a, b) => mod(b) - mod(a) || a.localeCompare(b));
    const immune = elements.filter((e) => mod(e) <= 0);
    const resisted = elements.filter((e) => mod(e) > 0 && mod(e) < 100);
    if (weak.length) {
      out.push(text('rationale.weak', { monster: m.name, list: weak.map((e) => `${mod(e)}% ${e}`).join(', '), spells: byShare(weak) || '-' }));
    } else out.push(text('rationale.noWeakness', { monster: m.name }));
    if (immune.length) out.push(text('rationale.immune', { monster: m.name, list: immune.join(', '), spells: byShare(immune) || '-' }));
    if (resisted.length) {
      out.push(text('rationale.resists', { monster: m.name, list: resisted.map((e) => `${e} (${mod(e)}%)`).join(', ') }));
    }
    if (m.damageTypes.length || m.maxDamage) {
      out.push(
        text(m.maxDamage ? 'rationale.threatMax' : 'rationale.threat', {
          monster: m.name,
          types: m.damageTypes.length ? m.damageTypes.join('/') : 'unknown',
          ...(m.maxDamage ? { max: m.maxDamage } : {}),
          threat: threatOf(m).toFixed(2),
        }),
      );
    }
  } else out.push(text('rationale.noMonster'));

  const hp = hpParts(v, 1).def;
  const mit = mitigationParts(v, 0.075).def;
  const hpPerPoint = wheel.slices.find((s) => s.tile.dedication.perks.length === 1 && s.tile.dedication.perks[0].id === 0)?.tile.dedication.perks[0].perPoint ?? 1;
  const ratio = mit > 0 ? (hp * hpPerPoint) / mit : 99;
  out.push(
    ratio >= 1
      ? text('rationale.hpOverMitigation', { ratio: round1(ratio) })
      : text('rationale.mitigationOverHp', { ratio: round1(1 / ratio) }),
  );

  // D61: why each chosen unique conviction (Ballistic Mastery, Positional Tactics, …) is in the build.
  const signed = (x: number) => `${x >= 0 ? '+' : '−'}${round1(Math.abs(x))}%`;
  for (const i of best.path) {
    const sl = wheel.slices[i];
    if (sl.kind !== 'unique' || !isFull(wheel, best.alloc, i)) continue;
    const perk = sl.tile.conviction.name;
    const e = effectOf(v, p.parts.convP[i]);
    if (Math.abs(e.dmg) < 0.05 && Math.abs(e.ehp) < 0.05) {
      out.push(text('rationale.uniquePath', { perk }));
      continue;
    }
    const key: EngineMessageKey =
      perk === 'Ballistic Mastery' ? (ctx.mode === 'boss' ? 'rationale.uniqueBallisticBoss' : 'rationale.uniqueBallisticHunt') : (UNIQUE_REASON[perk] ?? 'rationale.uniqueOther');
    const gain = [Math.abs(e.dmg) >= 0.05 ? `${signed(e.dmg)} damage` : '', Math.abs(e.ehp) >= 0.05 ? `${signed(e.ehp)} EHP` : ''].filter(Boolean).join(', ');
    out.push(text(key, { perk, gain }));
  }

  const revs = wheel.revelations
    .map((r, d) => ({ name: r.data.name, st: stages[d], pts: revPoints[d] }))
    .filter((x) => x.st > 0)
    .map((x) => `${x.name} stage ${x.st} (${x.pts} pts)`);
  if (revs.length) out.push(text('rationale.revelations', { list: revs.join(', ') }));
  else if (best.used < 250) out.push(text('rationale.noRevelation'));
  if (vesselSlices > 0)
    out.push(text('rationale.vessels', { filled: vesselSlices, unlocked: vessels.filter((x) => x.unlocked).length, total: vessels.length }));

  const total = wheel.definition.totalCapacity;
  const partial = best.path.find((i) => !isFull(wheel, best.alloc, i));
  if (input.points > total) out.push(text('rationale.surplus', { capacity: total, surplus: Math.floor(input.points) - total }));
  else if (partial !== undefined) {
    const sl = wheel.slices[partial];
    out.push(text('rationale.partial', { slice: sl.slice.id, points: best.alloc[partial], capacity: sl.capacity }));
  }
  return out;
}

// ---------------------------------------------------------------------------

const pointsOf = (input: Pick<OptimizerInput, 'points'>) =>
  Math.max(0, Math.floor(Number.isFinite(input.points) ? input.points : 0));

type ValuationInput = Pick<OptimizerInput, 'vocation' | 'points' | 'monster' | 'context' | 'character' | 'monsters' | 'equipment' | 'equipmentTwoHanded' | 'wornPieces' | 'weapons' | 'gear' | 'consumables' | 'meleeSkill'> &
  Partial<Pick<OptimizerInput, 'rotationId' | 'forcedSpells' | 'customRotation' | 'excludedSpells' | 'charmPicks' | 'spellTargets'>>;

const extrasOf = (input: Pick<OptimizerInput, 'excludedSpells' | 'charmPicks' | 'spellTargets' | 'autoAttackPct'>): ModelExtras => ({ excluded: input.excludedSpells, charms: input.charmPicks, targets: input.spellTargets, autoAttackPct: input.autoAttackPct });

/** Level used for valuation: `character.level`, else points + 50. */
export function levelFor(input: Pick<OptimizerInput, 'points' | 'character'>): number {
  const l = input.character?.level;
  return Math.round(Math.max(8, Number.isFinite(l) && l! > 0 ? l! : Math.max(60, pointsOf(input) + 50)));
}

/** Rotation preset of the vocation with this id, else null. */
export function presetById(vocation: OptimizerInput['vocation'], id: string | undefined, custom?: OptimizerInput['customRotation']): RotationPreset | null {
  if (id === CUSTOM_ROTATION_ID) return customPreset(vocation, custom);
  return id ? (getRotationPresets(vocation).find((p) => p.id === id) ?? null) : null;
}

/** D103: the presets auto mode evaluates for this spot (holy-immune exception, see autoPresets) and character level (D171). */
function autoPresetsFor({ model, monsters, level }: Pick<ReturnType<typeof modelInputs>, 'model' | 'monsters' | 'level'>): RotationPreset[] {
  const total = monsters.reduce((a, m) => a + m.weight, 0);
  const immune = monsters.reduce((a, m) => a + (elementMultiplier(m.monster, 'holy') <= 0 ? m.weight : 0), 0);
  return autoPresets(model.vocation, total > 0 ? immune / total : 0).filter((p) => level <= (p.requires?.maxLevel ?? Infinity));
}

/** Plans auto mode searches: the spot's presets, plus the greedy schedule in boss mode or without presets. */
function autoPlansFor(mi: Parameters<typeof autoPresetsFor>[0]): (RotationPreset | null)[] {
  const all = autoPresetsFor(mi);
  return [...all, ...(mi.model.context.mode === 'boss' || !all.length ? [null] : [])];
}

/** Context (hunt style ignored, D20), character with estimated gaps, normalised spot and the plain spell model. */
function modelInputs(input: ValuationInput) {
  const context: FightContext = { mode: input.context?.mode === 'boss' ? 'boss' : 'hunt' };
  const level = levelFor(input);
  const clean = (x: number | undefined) => (Number.isFinite(x) && x! >= 0 ? x : undefined);
  // D74: equipment skills are added to the entered (base) skills; empty fields keep the typical values (with gear).
  const gear = input.equipment?.skills;
  const plus = (x: number | undefined, bonus = 0) => (x === undefined ? undefined : x + bonus);
  const resolved = resolveCharacterStats(input.vocation, {
    level,
    mainSkill: plus(clean(input.character?.mainSkill), gear?.main),
    magicLevel: plus(clean(input.character?.magicLevel), gear?.magic),
    shielding: plus(clean(input.character?.shielding), gear?.shielding),
  });
  // D136: food and potions on top (also on estimated skills).
  const food = consumableBonus(input.consumables, input.vocation, input.meleeSkill);
  const character = {
    ...resolved,
    mainSkill: resolved.mainSkill + food.main,
    magicLevel: resolved.magicLevel + food.magic,
    shielding: Math.max(0, resolved.shielding + food.shielding),
  };
  const monsters = normaliseMonsters(input.monsters, input.monster ?? null);
  const model = buildSpellModel(input.vocation, context, monsters, character, {}, undefined, input.equipment, extrasOf(input));
  return { context, level, character, monsters, model };
}

/**
 * Offhand for mitigation (D19, D74): the user's offhand, else the vocation default; a shield rotation needs a shield
 * (the user's when worn, else a typical one).
 */
function offhandOf(input: Pick<OptimizerInput, 'equipment'>, shieldPlan: boolean): OffhandChoice {
  const worn = input.equipment?.offhand;
  if (shieldPlan) return worn?.kind === 'shield' ? { offhand: 'shield', defense: worn.defense } : { offhand: 'shield' };
  return worn ? { offhand: worn.kind, defense: worn.defense } : {};
}

const armoryCache = new WeakMap<object, Map<string, GearEffects>>();

/**
 * D78 / D81: equipment with a loadout's weapon: a two-handed weapon takes the shield / spellbook off (its defense,
 * bonuses and imbuements); an owned weapon brings its own forge tier and imbuements (else `gear.weapon`).
 */
function equipmentWith(input: Pick<OptimizerInput, 'vocation' | 'meleeSkill' | 'equipment' | 'equipmentTwoHanded' | 'wornPieces' | 'weapons' | 'gear'>, lo: Loadout): GearEffects | undefined {
  const two = lo.weapon.hands === 2;
  const own = input.weapons?.find((w) => w.weaponId === lo.weapon.id)?.gear;
  const pieces = input.wornPieces;
  if (!pieces || !own) return two && input.equipmentTwoHanded ? input.equipmentTwoHanded : input.equipment;
  let cache = armoryCache.get(pieces);
  if (!cache) armoryCache.set(pieces, (cache = new Map()));
  const key = `${lo.weapon.id}|${two}`;
  let fx = cache.get(key);
  if (!fx) {
    const kept = { ...pieces };
    const oh = kept.offhand && getItem(kept.offhand.itemId);
    if (two && oh && oh.slot !== 'quiver') delete kept.offhand;
    fx = gearEffects({ pieces: kept, weapon: own }, input.vocation, input.meleeSkill);
    cache.set(key, fx);
  }
  return fx;
}

function armedWith<T extends ValuationInput>(input: T, loadout: Loadout | undefined): T {
  if (!loadout) return input;
  const equipment = equipmentWith(input, loadout);
  return equipment === input.equipment ? input : { ...input, equipment };
}

// ---------------------------------------------------------------------------
// Equipment (D74)

const GEAR_PASSES = 3;

/**
 * Wheel-independent value of worn equipment (blend units): damage of the best plan vs the plain character,
 * mitigation (shielding, off-hand), resistances against the spot's incoming damage, life leech and Ruse as dodge.
 */
function gearScorer(input: OptimizerInput): (fx: GearEffects) => number {
  const chosen = presetById(input.vocation, input.rotationId, input.customRotation);
  const base = modelInputs({ ...input, equipment: undefined });
  const plans: (RotationPreset | null)[] = chosen ? [chosen] : [...autoPresetsFor(base), null];
  const best = (m: SpellModel) => Math.max(1, ...plans.map((x) => planTotal(m, x)));
  const ref = best(base.model);
  const threat = threatOf(spotMonster(base.monsters));
  const incoming = incomingShares(base.monsters);
  const blend = blendWith(weightsFor(input.priority, leechEhp(base.model, threat)));
  const mitRef = characterFacts(input.vocation, base.level, base.character.shielding).mitigation;
  return (fx) => {
    const mi = modelInputs({ ...input, equipment: fx });
    const off = 100 * (best(mi.model) / ref - 1);
    const mit = characterFacts(input.vocation, mi.level, mi.character.shielding, offhandOf({ equipment: fx }, false)).mitigation;
    let taken = 0;
    let hurt = 0;
    for (const [e, s] of Object.entries(incoming) as [Element, number][]) {
      if (e === 'manaDrain') continue; // D172
      hurt += s;
      taken += s * Math.max(0.05, 1 - (fx.resist[e] ?? 0) / 100);
    }
    taken = hurt > 0 ? taken / hurt : 1;
    const ruse = Math.min(50, fx.ruse) / 100;
    const ehp = ((100 - mitRef) / Math.max(50, 100 - mit)) / Math.max(0.05, taken) / (1 - ruse);
    const def = 100 * (ehp - 1) * threat + 100 * leechEhp(mi.model, threat, fx.lifeLeech ?? K.LIFE_LEECH_IMBUE[input.vocation]);
    const aug = augmentSustain(mi.model, threat, fx.augments);
    return blend({ off: off + aug.off, def: def + aug.def, util: 0 });
  };
}

/** D97: item augments outside the damage model: per-spell life / mana leech and base healing. */
function augmentSustain(model: SpellModel, threat: number, augments: GearEffects['augments']): Parts {
  let life = 0;
  let mana = 0;
  let heal = 0;
  for (const a of augments ?? []) {
    if (a.kind === 'lifeLeech' || a.kind === 'manaLeech') {
      const share = damageShare(model, a.spell) / 100;
      if (a.kind === 'lifeLeech') life += 100 * a.value * share;
      else mana += 100 * a.value * share;
    } else if (a.kind === 'baseHealing' && model.spells.get(a.spell)?.kind === 'healing') heal += 100 * a.value * healShare(model, a.spell);
  }
  return { off: mana * K.MANA_LEECH_OFF, def: (life ? 100 * leechEhp(model, threat, life) : 0) + heal * K.HEAL_EHP * threat, util: 0 };
}

/**
 * D74: the owned items worn on this spot. Per slot the item with the best `gearScorer` value with the other slots
 * fixed, repeated until nothing changes. Items above the character level are skipped.
 */
export function wearBest(input: OptimizerInput): { gear: GearResult; wornPieces: WornGear['pieces']; twoHanded?: GearEffects } | undefined {
  const g = input.gear;
  if (!g) return undefined;
  const level = levelFor(input);
  const options = GEAR_SLOTS.map((s) =>
    (g.pieces[s] ?? []).map((_, i) => i).filter((i) => (getItem(g.pieces[s]![i].itemId)?.minLevel ?? Infinity) <= level),
  );
  const effectsOf = (w: readonly (number | undefined)[]) => {
    const pieces: WornGear['pieces'] = {};
    GEAR_SLOTS.forEach((s, k) => {
      if (w[k] !== undefined) pieces[s] = g.pieces[s]![w[k]];
    });
    return gearEffects({ pieces, weapon: g.weapon }, input.vocation, input.meleeSkill);
  };
  // D142: a trinket is worn only when it adds value (no trinket by default; ties keep none).
  const optional = GEAR_SLOTS.map((s) => s === 'trinket');
  let worn: (number | undefined)[] = options.map((o, k) => (optional[k] ? undefined : o[0]));
  if (options.some((o, k) => o.length > 1 || (optional[k] && o.length))) {
    const score = gearScorer(input);
    let top = score(effectsOf(worn));
    for (let pass = 0; pass < GEAR_PASSES; pass++) {
      let changed = false;
      options.forEach((opts, k) => {
        for (const i of opts) {
          if (i === worn[k]) continue;
          const trial = worn.map((x, j) => (j === k ? i : x));
          const s = score(effectsOf(trial));
          if (s > top + 1e-9) [worn, top, changed] = [trial, s, true];
        }
      });
      if (!changed) break;
    }
  }
  const out: Partial<Record<GearSlot, number>> = {};
  const wornIds: Partial<Record<GearSlot, string>> = {};
  GEAR_SLOTS.forEach((s, k) => {
    if (worn[k] !== undefined) [out[s], wornIds[s]] = [worn[k], g.pieces[s]![worn[k]!].itemId];
  });
  const oh = GEAR_SLOTS.indexOf('offhand');
  const ohItem = worn[oh] !== undefined ? getItem(g.pieces.offhand![worn[oh]!].itemId) : undefined;
  const twoHanded = ohItem && ohItem.slot !== 'quiver' ? effectsOf(worn.map((x, k) => (k === oh ? undefined : x))) : undefined;
  const wornPieces: WornGear['pieces'] = {};
  GEAR_SLOTS.forEach((s, k) => {
    if (worn[k] !== undefined) wornPieces[s] = g.pieces[s]![worn[k]!];
  });
  return { gear: { worn: out, wornIds, effects: effectsOf(worn) }, wornPieces, ...(twoHanded ? { twoHanded } : {}) };
}

/**
 * D21: Positional Tactics (+3 distance 70 % of the time, else +3 holy & healing magic level) and Ballistic Mastery
 * (hunt/bow: +4 % physical & holy pierce; boss/crossbow: +10 % critical extra damage) as exact rotation deltas.
 */
function paladinUniques(
  mi: ReturnType<typeof modelInputs>,
  model: SpellModel,
  preset: RotationPreset | null,
  threat: number,
  at: (c: Required<CharacterStats>) => SpellModel,
): Partial<Record<string, Parts>> {
  const { context, monsters, character } = mi;
  const t0 = planTotal(mi.model, preset);
  const norm = (t: number) => (100 * (t - t0)) / model.total;
  const pt = POSITIONAL_TACTICS;
  const skill = planTotal(at({ ...character, mainSkill: character.mainSkill + pt.skillBonus }), preset);
  const ml = at({ ...character, magicLevel: character.magicLevel + pt.magicLevelBonus });
  const holySpells = new Map([...mi.model.spells].map(([n, s]) => [n, s.element === 'holy' ? ml.spells.get(n) ?? s : s]));
  const holy = planTotal({ ...mi.model, spells: holySpells }, preset);
  let heal = 0;
  for (const s of model.spells.values()) {
    if (s.kind !== 'healing') continue;
    const h0 = healingAverage(s.name, character, { vocation: 'paladin' });
    const h1 = healingAverage(s.name, character, { vocation: 'paladin', magicLevelBonus: pt.magicLevelBonus });
    if (h0 > 0) heal += (100 * (h1 / h0 - 1)) * healShare(model, s.name) * K.HEAL_EHP;
  }
  const positional: Parts = {
    off: pt.skillUptime * norm(skill) + (1 - pt.skillUptime) * norm(holy),
    def: (1 - pt.skillUptime) * heal * threat,
    util: 0,
  };
  let ballistic: number;
  if (context.mode === 'hunt') {
    const bm = BALLISTIC_MASTERY.bow;
    const pierced = (e: Element | null) => {
      if (!e || !(bm.elements as readonly Element[]).includes(e)) return null;
      if (!monsters.length) return pierceDamageMod(1, bm.piercePct);
      return monsters.reduce((a, m) => a + m.weight * pierceDamageMod(elementMultiplier(m.monster, e), bm.piercePct), 0);
    };
    const spells = new Map([...mi.model.spells].map(([n, s]) => {
      const e = s.kind === 'damage' ? pierced(s.element) : null;
      return [n, e === null ? s : { ...s, elem: e }];
    }));
    const phys = mi.model.spells.size ? pierced('physical')! : 1;
    const physNow = monsters.length ? monsters.reduce((a, m) => a + m.weight * elementMultiplier(m.monster, 'physical'), 0) : 1;
    const base = physNow > 0 ? (mi.model.base * phys) / physNow : mi.model.base;
    ballistic = norm(planTotal({ ...mi.model, spells, base }, preset));
  } else {
    const m = { ...mi.model, plan: withPlan(mi.model, preset).plan };
    ballistic = norm(rotationTotal(m, { stages: NO_STAGES, critExtra: BALLISTIC_MASTERY.crossbow.critExtraDamagePct }));
  }
  return { 'Positional Tactics': positional, 'Ballistic Mastery': { off: ballistic, def: 0, util: 0 } };
}

/** D149: unique convictions built into the shown rotation model (the rest stays in `GainEffect.other`). */
const MODELLED_UNIQUES = new Set(['Positional Tactics', 'Ballistic Mastery']);

/** Spot multiplier of an element with `pct` % pierce. */
const piercedSpot = (model: SpellModel, e: Element, pct: number) =>
  model.monsters.length ? model.monsters.reduce((a, m) => a + m.weight * pierceDamageMod(elementMultiplier(m.monster, e), pct), 0) : pierceDamageMod(1, pct);

/**
 * D149: a paladin's model with main skill + n and the given unique convictions: Positional Tactics as its average
 * (+3 distance 70 % of the time, +3 magic level for holy spells otherwise), Ballistic Mastery's bow pierce on
 * physical and holy damage (on top of the stances' pierce) or its crossbow critical extra damage (boss).
 */
function paladinUniqueModel(build: (c: Required<CharacterStats>) => SpellModel, character: Required<CharacterStats>, context: FightContext) {
  return (n: number, names: ReadonlySet<string>) => {
    const pt = names.has('Positional Tactics') ? POSITIONAL_TACTICS : null;
    const skill = { ...character, mainSkill: character.mainSkill + n + (pt ? pt.skillUptime * pt.skillBonus : 0) };
    let model = build(skill);
    if (pt) {
      const ml = build({ ...skill, magicLevel: skill.magicLevel + (1 - pt.skillUptime) * pt.magicLevelBonus });
      model = { ...model, spells: new Map([...model.spells].map(([k, s]) => [k, s.element === 'holy' ? (ml.spells.get(k) ?? s) : s])) };
    }
    let critExtra = 0;
    if (names.has('Ballistic Mastery')) {
      if (context.mode === 'boss') critExtra = BALLISTIC_MASTERY.crossbow.critExtraDamagePct;
      else {
        const m = model;
        const own = m.pierce ?? 0;
        const gain = (e: Element) => ((BALLISTIC_MASTERY.bow.elements as readonly Element[]).includes(e) ? piercedSpot(m, e, own + BALLISTIC_MASTERY.bow.piercePct) / Math.max(1e-9, piercedSpot(m, e, own)) : 1);
        model = {
          ...m,
          spells: new Map([...m.spells].map(([k, s]) => [k, s.kind === 'damage' && s.element ? { ...s, elem: s.elem * gain(s.element) } : s])),
          base: m.base * gain('physical'),
        };
      }
    }
    return { model, critExtra };
  };
}

/**
 * Valuation context for an input and rotation preset (default: `input.rotationId`, else greedy).
 * `reference` = common T0 so values of different presets are comparable (default: the preset's own T0).
 */
export function valuationFor(
  input: ValuationInput,
  preset: RotationPreset | null = presetById(input.vocation, input.rotationId, input.customRotation),
  reference?: number,
  stances: readonly StanceDef[] = [],
  loadout?: Loadout,
  preCd?: ReadonlyMap<string, number>,
): ValuationContext {
  const plain = input;
  input = armedWith(input, loadout);
  const mi0 = modelInputs(input);
  const { context, level, monsters } = mi0;
  const build = stanceBuilder(input.vocation, context, monsters, stances, preset, loadout, preCd, input.equipment, extrasOf(input));
  const armed = loadout ? loadoutCharacter(mi0.character, input.vocation, loadout) : mi0.character;
  const character = stancedCharacter(armed, stances);
  const mi = stances.length || loadout || preCd ? { ...mi0, character, model: build(character) } : mi0;
  const model = withPlan(mi.model, preset, reference);
  const t0 = planTotal(mi.model, preset);
  const mage = input.vocation === 'sorcerer' || input.vocation === 'druid';
  const boosted = mage ? { ...character, magicLevel: character.magicLevel + 1 } : { ...character, mainSkill: character.mainSkill + 1 };
  const skillOff = (100 * (planTotal(build(boosted), preset) - t0)) / model.total;
  const monster = spotMonster(monsters);
  const threat = threatOf(monster);
  const facts = characterFacts(input.vocation, level, character.shielding, offhandOf(input, model.plan.shield));
  // EHP reference without stances and weapon, so Protector's (and the weapon's) shielding counts.
  // The reference keeps the worn off-hand, so a two-handed weapon's loss of it counts (D78).
  const ref = plain === input ? mi0 : modelInputs(plain);
  facts.mitigationRef = characterFacts(input.vocation, level, ref.character.shielding, {}, offhandOf(plain, false)).mitigationRef;
  const v: ValuationContext = {
    vocation: input.vocation,
    context,
    monster,
    model,
    level,
    threat,
    ...facts,
    leech: leechEhp(model, threat),
    stanceDef: stanceDefense(model, armed, stances, K.HEAL_EHP) * threat,
    incoming: incomingShares(monsters),
    ...(input.equipment ? { resist: input.equipment.resist } : {}),
    skillOff: Math.max(0, skillOff),
    boosted: (n) => withPlan(build(mage ? { ...character, magicLevel: character.magicLevel + n } : { ...character, mainSkill: character.mainSkill + n }), preset, reference),
    forced: new Set(input.forcedSpells ?? []),
    ...(preCd ? { preCd } : {}),
    unique: input.vocation === 'paladin' ? paladinUniques(mi, model, preset, threat, build) : {},
  };
  if (input.vocation === 'paladin') {
    const um = paladinUniqueModel(build, character, context);
    v.uniqueModel = (n, names) => {
      const r = um(n, names);
      return { ...r, model: withPlan(r.model, preset, reference) };
    };
  }
  if (loadout) v.weapon = loadoutParts(v, loadout);
  return v;
}

// ---------------------------------------------------------------------------
// Forced spells (D21)

interface ForcedInfo {
  /** Slices to fill first (unlock order): the first of `routes`. */
  seed: number[];
  /** D161: every equally cheap way to the forced augments; the search picks one by the value of the build. */
  routes: number[][];
  /** D162: alternative sets of augment slices that meet the forced augments (`routes` are their cheapest fills). */
  sets: number[][];
  taken: string[];
  impossible: string[];
  noAugment: string[];
  /** D152: points the forced augments need (cumulative, in the order taken; also for the impossible ones). */
  need?: Record<string, number>;
  /** D65: augments the preset's ratio needs (shorter cooldown): taken, out of budget (with the points `need`ed), or none reaches it. */
  rotation?: { taken: string[]; missing: string[]; tooLong: string[]; stage2: string[]; cut: ReadonlyMap<string, number>; need: Record<string, number> };
}

/**
 * D65: cooldown augments a preset needs. A spell with ratio r in a preset of ratio sum R is cast every R/r
 * turns, so its cooldown (on the 2 s grid, after proficiency) must fit; else the cheapest augment stage that fits.
 */
export function presetCooldownNeeds(wheel: EngineWheel, model: SpellModel, entries: readonly { name: string; ratio: number }[], preCd?: ReadonlyMap<string, number>) {
  const sum = entries.reduce((a, e) => a + e.ratio, 0);
  const out = { stage1: [] as string[], stage2: [] as string[], tooLong: [] as string[], cut: new Map<string, number>() };
  for (const e of entries) {
    if (e.ratio <= 0 || REVELATION_SPELLS[e.name]) continue;
    const base = spellCooldown(e.name);
    const own = (model.spells.get(e.name)?.cd ?? 0) - (preCd?.get(e.name) ?? 0);
    const fits = (red: number) => cooldownTurns(reducedCooldown(base, own + red)) <= sum / e.ratio + 1e-9;
    if (fits(0)) continue;
    const tile = wheel.slices.find((sl) => sl.kind === 'augment' && sl.tile.conviction.augment?.spells.includes(e.name))?.tile.conviction.augment;
    const cd = (t: string) => parseEffects(t).reduce((a, x) => a + (x.kind === 'cd' ? x.amount : 0), 0);
    const one = tile ? cd(tile.stage1) : 0;
    if (tile && one > 0 && fits(one)) {
      out.stage1.push(e.name);
      out.cut.set(e.name, one);
    } else if (tile && fits(one + cd(tile.stage2))) {
      out.stage2.push(e.name);
      out.cut.set(e.name, one + cd(tile.stage2));
    } else out.tooLong.push(e.name);
  }
  return out;
}

/**
 * D65: forced augments of a plan: the user's plus those its preset's cooldowns need. D166: an augment can be both. The
 * user's request is judged at its own stage, and the rotation takes the stage it needs whenever the points allow it.
 */
function planForced(wheel: EngineWheel, input: OptimizerInput, budget: number, model?: SpellModel, preCd?: ReadonlyMap<string, number>): ForcedInfo {
  const user = input.forcedSpells ?? [];
  const userStage2 = input.forcedStage2 ?? [];
  // D171: a preset that lost spells to the level has no fixed rhythm to keep.
  const needs = model?.plan.preset && !model.plan.locked ? presetCooldownNeeds(wheel, model, model.plan.entries, preCd) : null;
  if (!needs) return forcedSeed(wheel, user, budget, userStage2);
  const own = forcedSeed(wheel, user, budget, userStage2);
  const rotation = { taken: [] as string[], missing: [] as string[], tooLong: needs.tooLong, stage2: needs.stage2, cut: needs.cut, need: {} as Record<string, number> };
  let f = own;
  let stage2 = userStage2.filter((x) => own.taken.includes(x));
  for (const spell of [...needs.stage1, ...needs.stage2]) {
    const spells = [...new Set([...f.taken, spell])];
    const stages = needs.stage2.includes(spell) ? [...new Set([...stage2, spell])] : stage2;
    const next = forcedSeed(wheel, spells, budget, stages);
    if (next.impossible.length) {
      rotation.missing.push(spell);
      // Costs are cumulative, so the last spell carries the points for all of them.
      rotation.need[spell] = Math.max(...Object.values(forcedSeed(wheel, spells, Infinity, stages).need ?? {}));
    } else {
      rotation.taken.push(spell);
      f = next;
      stage2 = stages;
    }
  }
  return { ...f, taken: own.taken, impossible: own.impossible, noAugment: own.noAugment, need: own.need, rotation };
}

/** D69: cooldown cuts of the rotation augments a plan always takes; its valuation starts from them. */
function preCdOf(f: ForcedInfo): Map<string, number> | undefined {
  const r = f.rotation;
  if (!r?.taken.length) return undefined;
  return new Map(r.taken.map((x) => [x, r.cut.get(x) ?? 0]));
}

const sameCd = (a?: ReadonlyMap<string, number>, b?: ReadonlyMap<string, number>) =>
  (a?.size ?? 0) === (b?.size ?? 0) && [...(a ?? [])].every(([k, x]) => b?.get(k) === x);

/** D162: every cheapest fill with an augment slice of each forced spell (D35: both slices of a pair for stage II), taken in order while the budget lasts. */
function forcedSeed(wheel: EngineWheel, spells: readonly string[], budget: number, stage2: readonly string[] = []): ForcedInfo {
  const out: ForcedInfo = { seed: [], routes: [[]], sets: [[]], taken: [], impossible: [], noAugment: [], need: {} };
  const need = out.need!;
  for (const spell of [...new Set(spells)]) {
    const augs = wheel.slices.filter((s) => s.kind === 'augment' && s.tile.conviction.augment?.spells.includes(spell));
    if (!augs.length) {
      out.noAugment.push(spell);
      continue;
    }
    const choices = stage2.includes(spell) ? augs.filter((s) => s.twin > s.idx).map((s) => [s.idx, s.twin]) : augs.map((s) => [s.idx]);
    const sets = new Map(out.sets.flatMap((a) => choices.map((b) => [...new Set([...a, ...b])].sort((x, y) => x - y))).map((x) => [x.join(), x]));
    const next = cheapestFill(wheel, [...sets.values()]);
    if (next.cost > budget || !next.routes.length) {
      out.impossible.push(spell);
      continue;
    }
    out.sets = [...sets.values()];
    out.routes = next.routes;
    out.taken.push(spell);
    need[spell] = next.cost;
  }
  out.seed = out.routes[0];
  // D152: what the augments out of budget would need.
  if (out.impossible.length && Number.isFinite(budget)) out.need = forcedSeed(wheel, spells, Infinity, stage2).need;
  return out;
}

/** D152: fewest points for the forced augments and for k unlocked gem vessels. */
export function requirementPoints(input: Pick<OptimizerInput, 'vocation' | 'forcedSpells' | 'forcedStage2'>): RequirementPoints {
  const wheel = getEngineWheel(input.vocation);
  const f = forcedSeed(wheel, input.forcedSpells ?? [], Infinity, input.forcedStage2);
  return { spells: f.need ?? {}, vessels: Array.from({ length: wheel.vesselTiles.length + 1 }, (_, k) => cheapestFill(wheel, f.sets, { vessels: k }).cost) };
}

/** Seed: the cheapest fill with `base` and both slices of an augment pair; null when over budget. */
function pairSeed(wheel: EngineWheel, base: readonly number[], pair: readonly [number, number], budget: number): number[] | null {
  const x = cheapestFill(wheel, [[...base, ...pair]]);
  return x.cost <= budget ? x.routes[0] : null;
}

/** Revelation points the slices of domain `d` must give for threshold `t`, next to the owned Revelation Mastery gems. */
const domainNeed = (d: number, t: number, offsets: readonly (readonly number[])[]) => (vessels: number) => DOMAIN_ORDER.map((_, x) => (x === d ? Math.max(0, t - offsets[vessels][d]) : 0));

/** D35: reach of every revelation stage for the input's budget and owned gems. */
export function revelationOptions(
  input: Pick<OptimizerInput, 'vocation' | 'points' | 'gems' | 'character'> & Partial<Pick<OptimizerInput, 'forcedSpells' | 'forcedStage2'>>,
): RevelationOption[] {
  const wheel = getEngineWheel(input.vocation);
  const budget = Math.min(wheel.definition.totalCapacity, pointsOf(input as OptimizerInput));
  const owned = input.gems ?? [];
  // D153: with forced augments the stage must fit next to them.
  const { sets } = forcedSeed(wheel, input.forcedSpells ?? [], Infinity, input.forcedStage2);
  return wheel.revelations.map((r) => {
    const d = r.domainIdx;
    const mod = wheel.supremeMods.find((m) => m.category === 'revelationMastery' && m.revelation === r.data.name);
    const gem = owned.find((g) => g.quality === 'greater' && g.supreme?.modId === mod?.id);
    // D162: exact fewest points for the stage; an RM gem counts only in an unlocked greater vessel, whose slices are paid for.
    const needOf = (gems: OwnedGem[], t: number) => cheapestFill(wheel, sets, { points: domainNeed(d, t, ownedRmOffsets(wheel, gems, [d])) }).cost;
    const cap = (x: number) => (x <= wheel.definition.totalCapacity ? Math.ceil(x) : undefined);
    const others = owned.filter((g) => g !== gem);
    const withGrade = (g: number): OwnedGem[] => [...others, { id: 'reach-probe', quality: 'greater', basic1: null, basic2: null, supreme: { modId: mod!.id, grade: g as ModGrade } }];
    const stages = REVELATION_THRESHOLDS.map((t): RevelationReach => {
      const now = needOf(owned, t);
      if (now <= budget) return { status: 'ok' };
      const pts: ReachPoints = {};
      const points = cap(now);
      if (points !== undefined) pts.points = points;
      const gemPoints = mod && (gem?.supreme?.grade ?? 0) < 4 ? cap(needOf(withGrade(4), t)) : undefined;
      if (gemPoints !== undefined && (points === undefined || gemPoints < points)) pts.gemPoints = gemPoints;
      if (mod) {
        for (let g = gem ? gem.supreme!.grade + 1 : 1; g <= 4; g++) {
          if (needOf(withGrade(g), t) <= budget) return { status: gem ? 'upgrade' : 'gem', grade: g as 1 | 2 | 3 | 4, ...pts };
        }
      }
      return { status: 'impossible', ...pts };
    });
    return { name: r.data.name, stages };
  });
}

/** D35: minimum stage per domain from the forced revelations reachable now; the rest are reported. */
function forcedStages(input: OptimizerInput, wheel: EngineWheel): { min: number[]; blocked: BlockedRevelation[] } {
  const min = [0, 0, 0, 0];
  const blocked: BlockedRevelation[] = [];
  const forced = input.forcedRevelations ?? [];
  if (!forced.length) return { min, blocked };
  const reach = revelationOptions(input);
  for (const f of forced) {
    const d = revelationIndex(wheel.revelations, f.name);
    if (d < 0) continue;
    if (reach[d]?.stages[f.stage - 1]?.status === 'ok') min[d] = Math.max(min[d], f.stage);
    else blocked.push({ name: f.name, stage: f.stage, reach: reach[d].stages[f.stage - 1] });
  }
  return { min, blocked };
}

const ROMAN_STAGE = ['', 'I', 'II', 'III'];

/** D152: a forced revelation stage out of reach and how it could be reached. */
interface BlockedRevelation {
  name: string;
  stage: number;
  reach: RevelationReach;
}
/** D35: revelation value below a forced stage. */
const FORCED_PENALTY = 1e4;

/** D116: forced minimum of unlocked gem vessels; `counts` = unlocked vessels per vessel state. */
interface VesselForce {
  min: number;
  counts: number[];
}

function vesselForce(input: OptimizerInput, wheel: EngineWheel): VesselForce | undefined {
  const min = Math.min(wheel.definition.vessels.length, Math.max(0, Math.floor(input.minVessels ?? 0)));
  if (!min) return undefined;
  return { min, counts: Array.from({ length: wheel.vesselStates }, (_, k) => vesselSpots(wheel, k).filter((s) => s.unlocked).length) };
}

/**
 * D35: tables with a penalty on revelation stages below the forced ones, graded per missing stage (D38) so the search
 * sees progress. D116: the same per missing gem vessel.
 */
function forceTables(t: Tables, min: readonly number[], mv?: VesselForce): Tables {
  const revOk = min.every((x) => x === 0);
  if (revOk && !mv) return t;
  return {
    ...t,
    rev: revOk ? t.rev : t.rev.map((r, d) => Float64Array.from(r, (x, k) => (k < min[d] ? x - FORCED_PENALTY * (min[d] - k) : x))),
    vessel: mv ? Float64Array.from(t.vessel, (x, k) => (mv.counts[k] < mv.min ? x - FORCED_PENALTY * (mv.min - mv.counts[k]) : x)) : t.vessel,
    vesselValue: mv ? t.vessel : undefined,
  };
}

interface Prepared {
  input: OptimizerInput;
  wheel: EngineWheel;
  v: ValuationContext;
  budget: number;
  gems: OwnedGem[];
  gemRm: number[][];
  parts: PartTables;
  blend: (p: Parts) => number;
  tables: Tables;
  forced: ForcedInfo;
  /** Rotation picked by the engine (no manual preset). */
  auto: boolean;
  /** D35: forced minimum revelation stage per domain; forced stages out of reach. */
  minStages: number[];
  revBlocked: BlockedRevelation[];
  /** D116: forced minimum of unlocked gem vessels. */
  minVessels?: VesselForce;
  /** D45: the plan this was prepared from (weapon re-choice). */
  spec?: PlanSpec;
  weapon?: WeaponChoice;
}

interface PlanSpec {
  preset: RotationPreset | null;
  /** D24: stances of this plan. */
  stances: StanceDef[];
  /** Valuation already built while picking the stances. */
  v?: ValuationContext;
  reference: number;
  auto: boolean;
  forced: ForcedInfo;
  /** D69: cooldown cuts (s) of the plan's rotation augments, already in its valuation. */
  preCd?: ReadonlyMap<string, number>;
  /** D45: weapon and perks of this plan. */
  weapon?: WeaponChoice;
}

function prepare(input: OptimizerInput, priority = input.priority, base?: Prepared, spec?: PlanSpec): Prepared {
  const wheel = getEngineWheel(input.vocation);
  const v = base?.v ?? spec?.v ?? valuationFor(input, spec?.preset ?? null, spec?.reference, spec?.stances, spec?.weapon && choiceLoadout(spec.weapon), spec?.preCd);
  const budget = Math.min(wheel.definition.totalCapacity, pointsOf(input));
  const gems = input.gems ?? [];
  const blend = blendWith(weightsFor(priority, v.leech));
  // Pre-search owned-gem estimate (D23: no recommended gems): revelation spells at the stage ~60 % of the budget reaches; RM gems are handled by gemRm.
  const assumed = stageFor(Math.min(1000, Math.round(budget * 0.6)));
  const preEnv: GemEnv = { v, wheel, blend, facts: factsFor([1e9, 1e9, 1e9, 1e9], new Map(), [assumed, assumed, assumed, assumed]) };
  const vesselP = vesselTable(preEnv, gems);
  const parts = base ? { ...base.parts, vesselP } : partTables(wheel, v, vesselP);
  const fs = base ? { min: base.minStages, blocked: base.revBlocked } : forcedStages(input, wheel);
  const mv = base ? base.minVessels : vesselForce(input, wheel);
  return {
    input,
    wheel,
    v,
    budget,
    gems,
    gemRm: base?.gemRm ?? ownedRmOffsets(wheel, gems, forcedDomains(fs.min)),
    parts,
    blend,
    tables: forceTables(blendTables(parts, blend), fs.min, mv),
    forced: base?.forced ?? spec?.forced ?? forcedSeed(wheel, input.forcedSpells ?? [], budget, input.forcedStage2),
    auto: base?.auto ?? spec?.auto ?? false,
    minStages: fs.min,
    revBlocked: fs.blocked,
    minVessels: mv,
    spec: base?.spec ?? spec,
    weapon: base?.weapon ?? spec?.weapon,
  };
}

const gridStages = (p: Prepared, st: State) => DOMAIN_ORDER.map((_, d) => stageFor(st.domainPts[d] + RM_SLICE_POINTS * st.rmFull[d] + p.gemRm[st.vessels][d]));

/** Objective of a state under the main build's valuation. */
const objectiveParts = (p: Prepared, st: State) => rawTotals(p.wheel, p.parts, st.alloc, gridStages(p, st));
/** D116 / D152: gem vessels missing to the forced minimum; the same penalty as in the search tables applies to every comparison. */
const vesselShort = (p: Prepared, st: State) => (p.minVessels ? Math.max(0, p.minVessels.min - p.minVessels.counts[st.vessels]) : 0);
const objective = (p: Prepared, st: State) => p.blend(objectiveParts(p, st)) - FORCED_PENALTY * vesselShort(p, st);

/** D20: a preset requiring a revelation is valid only when the build reaches it. */
function planValid(p: Prepared, stages: number[]): boolean {
  if (stages.some((s, d) => s < p.minStages[d])) return false;
  const req = p.v.model.plan.requires;
  if (!req) return true;
  const d = revelationIndex(p.wheel.revelations, req);
  return d >= 0 && stages[d] >= 1;
}

/**
 * 1 = valid, 0 = invalid. A plan whose cooldown augment is out of budget (D65) competes like any other: since D170 its
 * damage counts only the casts that fit.
 */
const planRank = (p: Prepared, st: State) => (planValid(p, gridStages(p, st)) ? 1 : 0);

/** D161: one search per vessel state among the forced routes (from its best route by the tables); the best build wins. */
function runSearch(p: Prepared, tables = p.tables, opts = FULL_SEARCH): State {
  const { wheel, budget, gemRm } = p;
  const { routes } = p.forced;
  if (routes.length === 1) return search(wheel, tables, budget, gemRm, routes[0], opts);
  const s = makeSearch(wheel, tables, budget, gemRm);
  const starts = new Map<number, { route: number[]; score: number }>();
  for (const route of routes) {
    const { vessels, score } = seeded(s, route);
    const prev = starts.get(vessels);
    if (!prev || score > prev.score + 1e-9) starts.set(vessels, { route, score });
  }
  // The light searches (screening, probes) take only the best start.
  const ranked = [...starts.values()].sort((a, b) => b.score - a.score);
  return (opts.width < FULL_SEARCH.width ? ranked.slice(0, 1) : ranked)
    .map(({ route }) => search(wheel, tables, budget, gemRm, route, opts))
    .reduce((a, b) => (b.score > a.score + 1e-9 ? b : a));
}

/** `p` with a single fixed seed. */
const withSeed = (p: Prepared, seed: number[]): Prepared => ({ ...p, forced: { ...p.forced, seed, routes: [seed] } });

const GATED_BOOST = 10;

/**
 * Search for one rotation plan, plus seeded searches for stage-II augment pairs (D34); the best valid state wins.
 */
function searchPlan(p: Prepared, opts = FULL_SEARCH): State {
  let st = searchGated(p, opts);
  let obj = planValid(p, gridStages(p, st)) ? objective(p, st) : -Infinity;
  // D152 / D162: forced gem vessels or revelations the beam missed although the points allow them: retry from the cheapest fills that have them.
  const mv = p.minVessels;
  if ((mv && mv.counts[st.vessels] < mv.min) || gridStages(p, st).some((x, d) => x < p.minStages[d])) {
    for (const seed of forcedSeeds(p)) {
      const alt = searchGated(withSeed(p, seed), opts);
      const o = planValid(p, gridStages(p, alt)) ? objective(p, alt) : -Infinity;
      if (o > obj + 1e-9) {
        st = alt;
        obj = o;
      }
    }
  }
  // D161: on top of the route the search took.
  const route = p.forced.routes.find((r) => r.every((i) => isFull(p.wheel, st.alloc, i))) ?? p.forced.seed;
  for (const pair of pairTries(p, st)) {
    const seed = pairSeed(p.wheel, route, pair, p.budget);
    if (!seed) continue;
    const alt = searchGated(withSeed(p, seed), opts);
    const o = planValid(p, gridStages(p, alt)) ? objective(p, alt) : -Infinity;
    if (o > obj + 1e-9) {
      st = alt;
      obj = o;
    }
  }
  return st;
}

/** D161: seeds searched when the plain search misses the forced vessels or revelations. */
const MAX_FORCED_SEEDS = 8;

/** D162: cheapest fill with the forced augments, `k` gem vessels and the forced revelation stages. */
function forcedFill(p: Prepared, k: number, minStages = p.minStages): Cheapest {
  const points = (vessels: number) => minStages.map((stage, d) => (stage > 0 ? REVELATION_THRESHOLDS[stage - 1] - p.gemRm[vessels][d] : 0));
  return cheapestFill(p.wheel, p.forced.sets, { vessels: k, points: minStages.some((x) => x > 0) ? points : undefined });
}

/** D152: seeds with everything forced; fewer vessels, then no revelations, when the budget is short. */
function forcedSeeds(p: Prepared): number[][] {
  for (const stages of [p.minStages, [0, 0, 0, 0]]) {
    for (let k = p.minVessels?.min ?? 0; k >= 0; k--) {
      const x = forcedFill(p, k, stages);
      if (x.cost <= p.budget) return x.routes.slice(0, MAX_FORCED_SEEDS);
    }
  }
  return [];
}

/** D34: tries per plan for augment pairs whose value is mostly in stage II. */
const PAIR_TRIES = 2;

/**
 * D34: augment pairs worth more as a pair than as two singles (stage II ≫ stage I), not both in `st`. The beam
 * values the first slice by stage I only, so it rarely walks to two far slices; these get a seeded search.
 */
function pairTries(p: Prepared, st: State): [number, number][] {
  const { wheel, tables: t } = p;
  return wheel.slices
    .filter((sl) => sl.kind === 'augment' && sl.twin > sl.idx && !(isFull(wheel, st.alloc, sl.idx) && isFull(wheel, st.alloc, sl.twin)))
    .filter((sl) => t.aug2[sl.twin] > Math.max(0, t.aug1[sl.idx]))
    .sort((a, b) => t.aug2[b.twin] - t.aug2[a.twin])
    .slice(0, PAIR_TRIES)
    .map((sl): [number, number] => [sl.idx, sl.twin]);
}

/**
 * A plan gated on a revelation (D20) whose search misses that revelation gets a second (full) run with the
 * revelation boosted, so it is judged on a valid build.
 */
function searchGated(p: Prepared, opts: SearchOpts): State {
  const st = runSearch(p, p.tables, opts);
  const d = revelationIndex(p.wheel.revelations, p.v.model.plan.requires);
  if (d < 0 || planValid(p, gridStages(p, st))) return st;
  const boosted = runSearch(p, forceTables(blendTables(p.parts, p.blend, [0, 1, 2, 3].map((x) => (x === d ? GATED_BOOST : 1))), p.minStages, p.minVessels), FULL_SEARCH);
  return planValid(p, gridStages(p, boosted)) ? boosted : st;
}

type BuildResult = Omit<OptimizerResult, 'alternatives'>;

/**
 * D164: owned Revelation Mastery gems a forced revelation stage depends on, given the revelation points of the slices:
 * the best single gem that reaches the stage, else the strongest ones together. None when the stage stays out of reach.
 */
function requiredRmGems(p: Prepared, env: GemEnv, gridRev: readonly number[]): Set<OwnedGem> {
  const out = new Set<OwnedGem>();
  for (const d of forcedDomains(p.minStages)) {
    const missing = REVELATION_THRESHOLDS[p.minStages[d] - 1] - gridRev[d];
    if (missing <= 0) continue;
    const rm = p.gems
      .map((gem) => ({ gem, pts: rmPointsOf(p.wheel, gem, d), value: p.blend(gemParts(env, gem, 'greater')) }))
      .filter((x) => x.pts > 0)
      .sort((a, b) => b.pts - a.pts || b.value - a.value || a.gem.id.localeCompare(b.gem.id));
    const single = rm.filter((x) => x.pts >= missing).sort((a, b) => b.value - a.value)[0];
    const picked = single ? [single] : rm.filter((_, k) => rm.slice(0, k).reduce((a, x) => a + x.pts, 0) < missing);
    if (picked.reduce((a, x) => a + x.pts, 0) >= missing) for (const x of picked) out.add(x.gem);
  }
  return out;
}

/** D126: the owned gems placed in a state's vessels and the final revelation points (grid + placed Revelation Mastery). */
function placedBuild(p: Prepared, st: State) {
  const { wheel, v, blend, gems } = p;
  const spots = vesselSpots(wheel, vesselKeyOf(wheel, st.alloc));
  const gridRev = DOMAIN_ORDER.map((_, d) => st.domainPts[d] + RM_SLICE_POINTS * st.rmFull[d]);
  const wheelEffects = wheelEffectsFor(wheel, st.alloc);
  let env: GemEnv = { v, wheel, blend, facts: factsFor(gridRev, wheelEffects), grades: modGrades(gems) };
  const placed = placeGems(env, gems, spots, requiredRmGems(p, env, gridRev));
  env = withGemResist(env, placedResist(env, spots, placed));
  let vessels = vesselAssignments(env, spots, placed);
  const rmGem = placedRmPoints(env, vessels);
  const finalRev = gridRev.map((x, d) => x + rmGem[d]);
  if (rmGem.some((x) => x > 0)) {
    env = { ...env, facts: factsFor(finalRev, wheelEffects) };
    vessels = vesselAssignments(env, spots, placed);
  }
  return { env, vessels, finalRev, stages: env.facts.stages };
}

/** D130: main skill / magic level of the build's full skill boost slices. */
const skillBoost = (wheel: EngineWheel, alloc: ArrayLike<number>) =>
  wheel.slices.reduce((a, sl) => a + (sl.kind === 'skill' && isFull(wheel, alloc, sl.idx) ? (sl.tile.conviction.numericValue ?? 1) : 0), 0);

/** D130: offense of the build outside the rotation table (% equivalent, as the build value counts it). */
function otherOff(p: Prepared, alloc: ArrayLike<number>, env: GemEnv, vessels: readonly VesselAssignment[]): number {
  const { wheel, v } = p;
  let off = 0;
  for (const sl of wheel.slices) {
    if (!isFull(wheel, alloc, sl.idx)) continue;
    if (sl.kind === 'manaLeech' || sl.kind === 'unique') off += p.parts.convP[sl.idx].off;
    else if (sl.kind === 'augment' && !(sl.twin >= 0 && isFull(wheel, alloc, sl.twin) && sl.twin < sl.idx)) {
      off += augmentOtherOff(v, sl.tile, sl.twin >= 0 && isFull(wheel, alloc, sl.twin));
    }
  }
  wheel.revelations.forEach((r, d) => (off += revelationOtherOff(v, r, env.facts.stages[d])));
  for (const vs of vessels) {
    if (vs.source !== 'owned' || !vs.gem?.supreme || !activeSlots(vs.gem.quality, vs.quality).includes('supreme')) continue;
    const m = wheel.supremeMods.find((x) => x.id === vs.gem!.supreme!.modId);
    if (m) off += supremeOtherOff(v, wheel.revelations, env.facts, m, vs.gem.supreme.grade);
  }
  return off;
}

// A plan may assume a wheel cooldown cut while screening. Only actual tiles grant it in a finished build.
function withoutAssumedCuts(model: SpellModel, cuts: ValuationContext['preCd']): SpellModel {
  if (!cuts?.size) return model;
  const spells = new Map(model.spells);
  for (const [name, cut] of cuts) {
    const spell = spells.get(name);
    if (spell) spells.set(name, { ...spell, cd: Math.max(0, (spell.cd ?? 0) - cut) });
  }
  return { ...model, spells };
}

function evaluateRotation(p: Prepared, best: State) {
  const { wheel, v } = p;
  const { env, vessels, finalRev, stages } = placedBuild(p, best);
  const built = wheelRotation(v.preCd ? { ...p, v: { ...v, preCd: undefined } } : p, stages, best.alloc, vessels);
  // D130: the table and the build's damage % use the same model (skill boost included) and rotation.
  const boost = skillBoost(wheel, best.alloc);
  // D149: with the modelled unique convictions (Ballistic Mastery's pierce, …) in the hits; their value leaves `other`.
  const uniques = wheel.slices.filter((s) => s.kind === 'unique' && MODELLED_UNIQUES.has(s.tile.conviction.name) && isFull(wheel, best.alloc, s.idx));
  const shown = uniques.length && v.uniqueModel ? v.uniqueModel(boost, new Set(uniques.map((s) => s.tile.conviction.name))) : null;
  const tableModel = withoutAssumedCuts(shown?.model ?? (boost && v.boosted ? v.boosted(boost) : v.model), v.preCd);
  const wr = shown?.critExtra ? { ...built, critExtra: (built.critExtra ?? 0) + shown.critExtra } : built;
  const other = otherOff(p, best.alloc, env, vessels) - (shown ? uniques.reduce((a, s) => a + p.parts.convP[s.idx].off, 0) : 0);
  return { env, vessels, finalRev, stages, tableModel, wr, other, rot: rotation(tableModel, wr) };
}

/** D160: life leech (pp) of the placed owned gems' supreme mods. */
function gemLifeLeech(wheel: EngineWheel, vessels: readonly VesselAssignment[]): number {
  return vessels.reduce((total, vs) => {
    const ref = vs.source === 'owned' && vs.gem && activeSlots(vs.gem.quality, vs.quality).includes('supreme') ? vs.gem.supreme : null;
    const m = ref && wheel.supremeMods.find((x) => x.id === ref.modId);
    return m && m.category === 'effect' && /life leech/i.test(m.name) ? total + (m.values[ref.grade - 1] ?? 0) : total;
  }, 0);
}

/** D160: life leech (pp) the wheel's augments add to single spells. */
function augmentLifeLeech(wheel: EngineWheel, alloc: ArrayLike<number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [spell, effects] of wheelEffectsFor(wheel, alloc)) {
    const pct = effects.reduce((a, e) => a + (e.kind === 'leech' ? e.amount : 0), 0);
    if (pct > 0) out.set(spell, pct);
  }
  return out;
}

/**
 * D173: a wheel the engine did not build for this plan (none, or the player's own) is played with the rotation that
 * deals the most on it: any preset its revelations, stance and off-hand allow. A manual rotation stays.
 */
function withBestPlan(p: Prepared, model: SpellModel, wr: RotationInput): { model: SpellModel; rot: RotationResult } {
  let best = { model, rot: rotation(model, wr) };
  if (!p.auto) return best;
  for (const preset of autoPlansFor({ model: p.v.model, monsters: p.v.model.monsters, level: p.v.level })) {
    const d = revelationIndex(p.wheel.revelations, preset?.requires?.revelation ?? null);
    if (preset?.requires?.revelation && !(wr.stages[d] >= 1)) continue;
    if (!!preset?.requires?.shield !== model.plan.shield) continue;
    if (preset?.stance && !model.stances?.includes(preset.stance)) continue;
    const m = { ...model, plan: planFor(model, preset) };
    const rot = rotation(m, wr);
    if (rot.total > best.rot.total + 1e-9) best = { model: m, rot };
  }
  return best;
}

/** `replan`: the wheel is not the one built for this plan (D173). */
function evaluateBuild(p: Prepared, state: State, replan = false) {
  const planned = evaluateRotation(p, state);
  const played = replan ? withBestPlan(p, planned.tableModel, planned.wr) : null;
  const result = played ? { ...planned, tableModel: played.model, rot: played.rot } : planned;
  const { env, vessels, tableModel, wr, rot, stages, other } = result;
  const { stats, hp, life, multiplier } = statLines(p.wheel, state.alloc, stages, env, vessels);
  const baseHp = p.v.hp + workshopStat(env.grades);
  const plain = withBestPlan(p, withoutAssumedCuts(p.v.model, p.v.preCd), NO_BONUS);
  const empty = combatMetrics(p.v, plain.model, NO_BONUS, plain.rot, baseHp, 0, 0);
  const built = combatMetrics(env.v, tableModel, wr, rot, baseHp + hp, multiplier, life + gemLifeLeech(p.wheel, vessels), augmentLifeLeech(p.wheel, state.alloc));
  const wheelEffect: GainEffect = {
    dmg: gainPct(built.dps, empty.dps),
    ehp: gainPct(built.ehp ?? 0, empty.ehp ?? 0),
    ...(other > 0 ? { other: Math.round(other * 100) / 100 } : {}),
  };
  return { ...result, stats, combat: { empty, built }, wheelEffect };
}

/** D170: a gem recommended in place of an owned one must win that vessel from it in the placement. */
function replacementPlaced(p: Prepared, st: State, rec: GemRecommendation): boolean {
  const basics = rec.mods.filter((m) => m.kind === 'basic');
  const ref = (m: GemRecommendation['mods'][number] | undefined): GemModRef | null => (m ? { modId: m.modId, grade: m.grade } : null);
  const gem: OwnedGem = { id: RM_PROBE_ID, quality: rec.quality, basic1: ref(basics[0]), basic2: ref(basics[1]), supreme: ref(rec.mods.find((m) => m.kind === 'supreme')) };
  return vesselsAt({ ...p, gems: [...p.gems, gem] }, st).vessels.some((v) => v.gem?.id === RM_PROBE_ID);
}

function assemble(p: Prepared, best: State): BuildResult {
  const { input, wheel, v } = p;
  const vesselSlices = wheel.vesselTiles.filter((i) => isFull(wheel, best.alloc, i)).length;
  const { env, vessels, finalRev, stages, wr, tableModel, stats, combat, wheelEffect } = evaluateBuild(p, best);

  const allocation: Record<string, number> = {};
  wheel.slices.forEach((s, i) => {
    if (best.alloc[i] > 0) allocation[s.slice.id] = best.alloc[i];
  });
  const domainPoints = {} as Record<Domain, number>;
  DOMAIN_ORDER.forEach((d, i) => (domainPoints[d] = best.domainPts[i]));
  const revelations: ActivatedRevelation[] = wheel.revelations.map((r, d) => ({ perk: r.perk, stage: stages[d], domainPoints: finalRev[d] }));

  const got = rawTotals(wheel, p.parts, best.alloc, stages, false);
  const max = rawTotals(wheel, p.parts, wheel.slices.map((s) => s.capacity), [3, 3, 3, 3], false);
  const norm = (a: number, b: number) => (b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : 0);
  const usage = rotationUsage(p, wr, tableModel);
  const warnings = rotationWarnings(p, usage);
  const why = rationale(p, best, stages, finalRev, vessels, vesselSlices, warnings);

  return {
    allocation,
    path: best.path.map((i) => wheel.slices[i].slice.id),
    pointsUsed: best.used,
    pointsTotal: pointsOf(input),
    domainPoints,
    revelations,
    convictions: namedConvictions(wheel, best.alloc, best.path),
    stats,
    combat,
    offenseScore: norm(got.off, max.off),
    defenseScore: norm(got.def, max.def),
    wheelEffect,
    rationale: why.map((x) => x.text),
    rationaleMsgs: why.map((x) => x.msg),
    vessels,
    gemRecommendations: withRoom(env, vessels, recommendations(env)).filter((r) => !r.replaces || replacementPlaced(p, best, r)),
    // Fragment Workshop upgrades only once every unlocked vessel holds a gem.
    upgradeRecommendations: vessels.every((vs) => !vs.unlocked || vs.gem) ? upgrades(env, vessels) : [],
    modSwaps: modSwaps(env, vessels),
    spells: spellUsages({ ...v, model: tableModel }, wr, wheel),
    plannerCode: plannerCodeFor(input.vocation, allocation, vessels),
    rotation: warnings.length ? { ...usage, warnings: warnings.map((x) => ({ text: x.text, msg: x.msg })) } : usage,
    stances: v.model.stances ?? [],
  };
}

// ---------------------------------------------------------------------------
// Planner export

/** Gem as the planner stores it: exactly the slots of the vessel quality (else the planner drops it). */
function plannerVessel(v: VesselAssignment): PlannerVessel | null {
  const g = v.gem;
  if (!v.unlocked || !g) return null;
  const slots = activeSlots(v.quality, v.quality);
  if (slots.some((s) => !g[s])) return null;
  const pv: PlannerVessel = { vesselId: v.vesselId };
  for (const s of slots) pv[s] = g[s]!.modId;
  return pv;
}

export function plannerCodeFor(
  vocation: OptimizerInput['vocation'],
  allocation: Record<string, number>,
  vessels: VesselAssignment[],
): string {
  const points: Record<number, number> = {};
  for (const [id, pts] of Object.entries(allocation)) points[gridForSliceId(id, vocation)] = pts;
  const pv = vessels.map(plannerVessel).filter((x): x is PlannerVessel => !!x && plannerVesselIssues(vocation, [x]).length === 0);
  return encodePlannerCode({ vocation, points, vessels: pv });
}

// ---------------------------------------------------------------------------
// Alternatives

interface AltCandidate {
  kind: 'revelationFocus' | 'avatarFocus' | 'defensive' | 'offensive';
  priority: number;
  revScale: number[];
}

function topDomain(stages: number[], pts: number[], exclude: number[] = []): number {
  let best = -1;
  for (let d = 0; d < 4; d++) {
    if (exclude.includes(d) || stages[d] < 1) continue;
    if (best < 0 || stages[d] > stages[best] || (stages[d] === stages[best] && pts[d] > pts[best])) best = d;
  }
  return best;
}

function allocDistance(a: Int32Array, b: Int32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / 2;
}

const signed = (x: number) => (x > 0 ? `+${x}` : `${x}`);

/** Best valid rotation plan for a state (auto mode: every prepared plan; manual: the chosen one). */
function bestPlan(plans: Prepared[], st: State): { p: Prepared; obj: number } {
  let best: { p: Prepared; obj: number; rank: number } | null = null;
  for (const q of plans) {
    const rank = plans.length > 1 ? planRank(q, st) : 1;
    if (!rank) continue;
    const obj = objective(q, st);
    if (!best || rank > best.rank || (rank === best.rank && obj > best.obj + 1e-9)) best = { p: q, obj, rank };
  }
  return best ?? { p: plans[0], obj: objective(plans[0], st) };
}

/**
 * Alternatives to `main`. A candidate that beats the main build on the main objective (the beam is heuristic)
 * is promoted to main in place; alternatives too close to the new main are dropped. D158: compared by the exact
 * objective, as `refine` and `exactSwaps` chose the main build; the additive one could demote it to a weaker wheel.
 * Returns the final plan and state with the result.
 */
function alternatives(p: Prepared, plans: Prepared[], main: State, count: number): { p: Prepared; main: State; result: OptimizerResult } {
  if (count <= 0 || p.budget < 100) return { p, main, result: { ...assemble(p, main), alternatives: [] } };
  const prio = clampPriority(p.input.priority);
  const stages = gridStages(p, main);
  const pts = DOMAIN_ORDER.map((_, d) => main.domainPts[d]);
  const top = topDomain(stages, pts);
  const second = top >= 0 ? topDomain(stages, pts, [top]) : -1;
  const scale = (ds: number[], k: number) => [0, 1, 2, 3].map((d) => (ds.includes(d) ? k : 1));
  const shift: AltCandidate = prio <= 65
    ? { kind: 'defensive', priority: Math.min(100, prio + 35), revScale: [1, 1, 1, 1] }
    : { kind: 'offensive', priority: Math.max(0, prio - 35), revScale: [1, 1, 1, 1] };
  const cands: AltCandidate[] = [];
  const avatar = p.wheel.revelations.findIndex((r) => r.data.isAvatar);
  if (p.v.context.mode === 'boss' && avatar >= 0 && stages[avatar] < 3) cands.push({ kind: 'avatarFocus', priority: prio, revScale: scale([avatar], 8) });
  if (top >= 0) cands.push({ kind: 'revelationFocus', priority: prio, revScale: scale([top], 0) });
  cands.push(shift);
  if (top >= 0 && second >= 0) cands.push({ kind: 'revelationFocus', priority: prio, revScale: scale([top, second], 0) });
  cands.push(shift.kind === 'defensive'
    ? { kind: 'offensive', priority: Math.max(0, prio - 35), revScale: [1, 1, 1, 1] }
    : { kind: 'defensive', priority: Math.min(100, prio + 35), revScale: [1, 1, 1, 1] });
  // fallbacks: push each other revelation that is not maxed
  for (let d = 0; d < 4; d++) if (d !== top && d !== avatar && stages[d] < 3) cands.push({ kind: 'revelationFocus', priority: prio, revScale: scale([d], 4) });

  const minDiff = Math.max(50, Math.round(0.1 * p.budget));
  const base = p;
  let mainObj = exactObjective(p, main);
  let found: { c: AltCandidate; st: State; plan: { p: Prepared; obj: number } }[] = [];
  for (const c of cands) {
    if (found.length >= count) break;
    const q = c.priority === prio ? base : prepare(base.input, c.priority, base);
    const st = runSearch(base, c.revScale.every((x) => x === 1) ? q.tables : forceTables(blendTables(q.parts, q.blend, c.revScale), q.minStages, q.minVessels), LIGHT_SEARCH);
    const q0 = bestPlan(plans, st).p;
    const plan = { p: q0, obj: exactObjective(q0, st) };
    if (plan.obj > mainObj + 1e-9 && planRank(plan.p, st) >= planRank(p, main)) {
      main = st;
      p = plan.p;
      mainObj = plan.obj;
      found = found.filter((f) => allocDistance(f.st.alloc, st.alloc) >= minDiff);
      continue;
    }
    if (allocDistance(main.alloc, st.alloc) < minDiff || found.some((f) => allocDistance(f.st.alloc, st.alloc) < minDiff)) continue;
    found.push({ c, st, plan });
  }
  const mainResult = assemble(p, main);
  const out: AlternativeBuild[] = [];
  const deep = p.input.searchMode === 'deep' && p.v.model.context.mode === 'hunt';
  const profiles = new Map<BuildResult, PullPlan>();
  function track(build: BuildResult, q: Prepared, state: State) {
    if (!deep || !build.combat?.built.ehp) return;
    const { tableModel, wr, rot } = evaluateRotation(q, state);
    profiles.set(build, { model: tableModel, wr, rot, ehp: build.combat.built.ehp });
  }
  track(mainResult, p, main);
  const revNameOf = (stages: number[], st: State, all: boolean) => {
    const altTop = topDomain(stages, DOMAIN_ORDER.map((_, d) => st.domainPts[d]));
    if (altTop < 0) return '';
    const ds = DOMAIN_ORDER.map((_, d) => d).filter((d) => (all ? stages[d] > 0 : stages[d] === stages[altTop]));
    return ds.sort((a, b) => stages[b] - stages[a] || a - b).map((d) => p.wheel.revelations[d].data.name).join(' + ');
  };
  // All revelations at the alternative's highest stage, so e.g. 'A + B focus' and 'B focus' stay distinguishable;
  // when two focus alternatives would share that name, every active revelation is listed.
  const shortNames = found.map(({ st }) => revNameOf(gridStages(p, st), st, false));
  for (const [k, { c, st, plan }] of found.entries()) {
    const qa = c.priority === prio ? plan.p : prepare(p.input, c.priority, plan.p);
    const result = assemble(qa, st);
    track(result, qa, st);
    const clash = shortNames.some((n, j) => j !== k && n === shortNames[k] && found[j].c.kind === 'revelationFocus');
    const revName = clash ? revNameOf(gridStages(p, st), st, true) : shortNames[k];
    const label =
      c.kind === 'avatarFocus'
        ? text('alt.avatarFocus', { revelation: p.wheel.revelations[avatar].data.name })
        : c.kind === 'revelationFocus'
          ? revName ? text('alt.revelationFocus', { revelation: revName }) : text('alt.noRevelation')
          : text(c.kind === 'defensive' ? 'alt.defensive' : 'alt.offensive');
    const relativeScore = mainObj > 0 ? Math.min(100, Math.round((1000 * plan.obj) / mainObj) / 10) : 100;
    const revList = result.revelations.filter((r) => r.stage > 0).map((r) => `${r.perk.name} ${r.stage}`).join(', ') || '-';
    const tradeoff = text('alt.tradeoff', {
      offense: signed(result.offenseScore - mainResult.offenseScore),
      defense: signed(result.defenseScore - mainResult.defenseScore),
      score: relativeScore,
      revelations: revList,
    });
    out.push({ label: label.text, labelMsg: label.msg, tradeoff: tradeoff.text, tradeoffMsg: tradeoff.msg, relativeScore, result });
  }
  if (out.length && profiles.size === out.length + 1) {
    const rows = comparePulls([...profiles.values()], clampPriority(p.input.priority), mainResult.combat!.empty.dps);
    if (rows.length) {
      mainResult.pulls = rows[0];
      mainResult.pullOptions = out.map(({ label, labelMsg, result }, i) => ({
        label, labelMsg, code: result.plannerCode, summary: rows[i + 1],
      }));
    }
  }
  return { p, main, result: { ...mainResult, alternatives: out.sort((a, b) => b.relativeScore - a.relativeScore) } };
}

/**
 * The beam commits to revelation thresholds early; re-searching with one reached
 * domain damped lets other revelation mixes compete. Kept only if the exact objective improves
 * and the rotation stays valid.
 */
type BuiltRotation = { stages: number[]; total: number; other: number };
const rotationMemo = new WeakMap<Prepared, Map<string, BuiltRotation>>();
/** Damage of a model without wheel bonuses. */
const plainTotals = new WeakMap<SpellModel, number>();

/**
 * D178: `evaluateRotation` for `exactObjective`, shared by wheels that differ only in slices the rotation does not see
 * (life leech, dedication, and where the revelation points and gem vessels come from).
 */
function rotationOf(p: Prepared, st: State): BuiltRotation {
  let memo = rotationMemo.get(p);
  if (!memo) rotationMemo.set(p, (memo = new Map()));
  const points = DOMAIN_ORDER.map((_, d) => st.domainPts[d] + RM_SLICE_POINTS * st.rmFull[d]);
  // Revelation Mastery gems depend on the points themselves, everything else on the stages.
  const rm = p.gemRm[p.gemRm.length - 1].some((x) => x > 0);
  let slices = 0;
  for (const sl of p.wheel.slices) if (sl.kind !== 'lifeLeech' && sl.kind !== 'vessel' && sl.kind !== 'rm' && isFull(p.wheel, st.alloc, sl.idx)) slices += 2 ** sl.idx;
  const key = `${slices}|${vesselKeyOf(p.wheel, st.alloc)}|${(rm ? points : points.map((x) => stageFor(x))).join()}`;
  let out = memo.get(key);
  if (!out) {
    const { stages, rot, other } = evaluateRotation(p, st);
    memo.set(key, (out = { stages, total: rot.total, other }));
  }
  return out;
}

/**
 * D131: objective of a finished state with the exact rotation damage of the built wheel (placed gems, skill boost)
 * instead of the additive parts; the other offense and the defense stay as the parts value them.
 */
function exactObjective(p: Prepared, st: State): number {
  const { stages, total, other } = rotationOf(p, st);
  const parts = rawTotals(p.wheel, p.parts, st.alloc, stages);
  let plain = plainTotals.get(p.v.model);
  if (plain === undefined) plainTotals.set(p.v.model, (plain = rotation(p.v.model, NO_BONUS).total));
  const gain = (100 * (total - plain)) / Math.max(1, p.v.model.total);
  return p.blend({ ...parts, off: p.parts.baseP.off + gain + other }) - FORCED_PENALTY * vesselShort(p, st);
}

function refine(p: Prepared, best: State): State {
  if (p.budget >= p.wheel.definition.totalCapacity) return best;
  // D131: candidates compared by the exact rotation damage (the search ranks with additive parts).
  let bestObj = exactObjective(p, best);
  const stages = gridStages(p, best);
  for (let d = 0; d < 4; d++) {
    if (stages[d] < 1 || stages[d] > 2) continue;
    const st = runSearch(p, forceTables(blendTables(p.parts, p.blend, [0, 1, 2, 3].map((x) => (x === d ? 0.2 : 1))), p.minStages, p.minVessels), LIGHT_SEARCH);
    const obj = exactObjective(p, st);
    if (obj > bestObj + 1e-9 && (!p.auto || planValid(p, gridStages(p, st)))) {
      best = st;
      bestObj = obj;
    }
  }
  return best;
}

/**
 * D131: the additive parts value a revelation spell by itself and miss the turns it takes from the other (augmented)
 * spells. For each reached, not forced revelation spell, a build searched without that spell is compared with the
 * exact objective.
 */
/** D135: swap candidates per round given to the exact objective (best additive scores first). */
const EXACT_SWAPS = 24;

/**
 * D135: final local search. 1-for-1 swaps of a full slice for an empty one of the same capacity, ranked by the
 * additive tables; the best EXACT_SWAPS per round are compared with the exact objective (rotation of the built wheel,
 * placed gems), the plan must stay valid.
 */
function exactSwaps(p: Prepared, best: State): State {
  if (p.budget >= p.wheel.definition.totalCapacity) return best;
  const s = makeSearch(p.wheel, p.tables, p.budget, p.gemRm);
  const start = seeded(s, []);
  const n = p.wheel.slices.length;
  // D154: the seeded augment slices (forced or rotation cooldown) stay; the other slices of their path may be swapped.
  const forcedAug = new Set(p.forced.routes.flat().filter((i) => p.wheel.slices[i].kind === 'augment'));
  let bestObj = exactObjective(p, best);
  for (let round = 0; round < 3; round++) {
    const full = best.path.filter((i) => isFull(p.wheel, best.alloc, i));
    const partial = best.path.find((i) => best.alloc[i] > 0 && !isFull(p.wheel, best.alloc, i)) ?? -1;
    const cands: State[] = [];
    for (const i of full) {
      if (forcedAug.has(i)) continue;
      for (let j = 0; j < n; j++) {
        if (best.alloc[j] > 0 || p.wheel.slices[j].capacity !== p.wheel.slices[i].capacity) continue;
        const st = replay(s, start, full.filter((x) => x !== i).concat(j), partial, partial >= 0 ? best.alloc[partial] : 0);
        if (st) cands.push(st);
      }
    }
    let found: State | null = null;
    const vesselsBefore = p.minVessels?.counts[best.vessels] ?? 0;
    for (const st of cands.sort((a, b) => b.score - a.score).slice(0, EXACT_SWAPS)) {
      const stages = gridStages(p, st);
      // forced revelation stages and vessels stay
      if (!planValid(p, stages) || stages.some((x, d) => x < p.minStages[d]) || (p.minVessels && p.minVessels.counts[st.vessels] < Math.min(p.minVessels.min, vesselsBefore))) continue;
      const obj = exactObjective(p, st);
      if (obj > bestObj + 1e-9) {
        found = st;
        bestObj = obj;
      }
    }
    if (!found) return best;
    best = found;
  }
  return best;
}

/**
 * D135: at priority 0 the additive tables can rank a build first that deals less in the exact rotation; builds
 * searched with a little defense weight (priority 5 and 15) compete by the exact objective.
 */
function pureDamageCheck(p: Prepared, best: State): State {
  if (clampPriority(p.input.priority) > 0 || p.budget >= p.wheel.definition.totalCapacity) return best;
  let bestObj = exactObjective(p, best);
  for (const prio of [5, 15]) {
    const q = prepare(p.input, prio, p);
    const st = runSearch(p, q.tables);
    const obj = exactObjective(p, st);
    if (obj > bestObj + 1e-9 && planValid(p, gridStages(p, st))) {
      best = st;
      bestObj = obj;
    }
  }
  return best;
}

function withoutRevelationSpells(p: Prepared, best: State): State {
  if (!p.spec || p.budget >= p.wheel.definition.totalCapacity) return best;
  const stages = gridStages(p, best);
  const required = revelationIndex(p.wheel.revelations, p.v.model.plan.requires);
  let bestObj = exactObjective(p, best);
  p.wheel.revelations.forEach((r, d) => {
    if (stages[d] < 1 || p.minStages[d] > 0 || d === required) return;
    const spells = r.data.spells.filter((n) => p.v.model.spells.get(n)?.usable);
    if (!spells.length) return;
    const input = { ...p.input, excludedSpells: [...(p.input.excludedSpells ?? []), ...spells] };
    const q = prepare(input, input.priority, undefined, { ...p.spec!, v: undefined });
    const st = pureDamageCheck(q, searchPlan(q));
    const obj = exactObjective(p, st);
    if (obj > bestObj + 1e-9 && planValid(p, gridStages(p, st))) {
      best = st;
      bestObj = obj;
    }
  });
  return best;
}

/**
 * Rotation plans to evaluate: the chosen preset, or (auto) every preset of the vocation plus the greedy
 * schedule in boss mode. All share one reference T0 (best plan without a revelation requirement).
 */
export function planSpecs(input: OptimizerInput): PlanSpec[] {
  const chosen = presetById(input.vocation, input.rotationId, input.customRotation);
  const mi = modelInputs(input);
  const autoPlans = autoPlansFor(mi);
  const presets = chosen ? [chosen] : autoPlans;
  const base = mi.model;
  // Same reference in manual and auto mode, so offense values stay comparable.
  const reference = Math.max(1, ...autoPlans.filter((x) => !x?.requires?.revelation).map((x) => planTotal(base, x)));
  const wheel = getEngineWheel(input.vocation);
  const budget = Math.min(wheel.definition.totalCapacity, pointsOf(input));
  const blend = blendWith(weightsFor(input.priority, leechEhp(base, threatOf(spotMonster(mi.monsters)))));
  const owned = ownedChoices(input);
  const specs = presets.map((preset): PlanSpec | null => {
    const plain0 = pickStances(input, preset, reference, blend);
    const forced = planForced(wheel, input, budget, plain0.v?.model);
    const preCd = preCdOf(forced);
    const plain = preCd ? pickStances(input, preset, reference, blend, undefined, preCd) : plain0;
    const spec: PlanSpec = { preset, stances: plain.stances, v: plain.v, reference, auto: !chosen, forced, ...(preCd ? { preCd } : {}) };
    const fit = owned.filter((w) => fitsPlan(w.weapon, preset));
    // A shield plan without a one-handed weapon: dropped in auto mode, weaponless when chosen by the user.
    if (owned.length && !fit.length) return chosen ? spec : null;
    if (!fit.length || !plain.v) return spec;
    // D45: weapons ranked with this plan's stances; the best two get their own stance pick.
    const ranked = rankWeapons(fit, loadoutScorer(input, spec, blend, plain.v), mi.level).slice(0, WEAPON_FINALISTS);
    let best = { spec, score: -Infinity };
    for (const weapon of ranked) {
      const lo = choiceLoadout(weapon);
      let pick = pickStances(input, preset, reference, blend, lo, preCd);
      // The weapon's own cooldown perks may change which rotation augments are needed.
      const wf = planForced(wheel, input, budget, pick.v?.model, preCd);
      const wcd = preCdOf(wf);
      if (!sameCd(wcd, preCd)) pick = pickStances(input, preset, reference, blend, lo, wcd);
      const { stances, v } = pick;
      const score = v ? blend(baseParts(v)) : -Infinity;
      if (score > best.score + 1e-9) best = { spec: { ...spec, stances, v, weapon, forced: wf, preCd: wcd }, score };
    }
    return best.spec;
  });
  return specs.filter((s): s is PlanSpec => !!s);
}

/**
 * D24: stances per plan, picked by their build-independent value (damage vs the reference, EHP) at the
 * user's priority; a preset may name its stance (monk virtues).
 */
export function pickStances(input: OptimizerInput, preset: RotationPreset | null, reference: number, blend: (p: Parts) => number, loadout?: Loadout, preCd?: ReadonlyMap<string, number>) {
  const fixed = preset?.stance ? getStance(preset.stance) : undefined;
  const manual = input.stances?.map(getStance).filter((s): s is StanceDef => !!s);
  const combos = manual ? [manual] : fixed ? [[fixed]] : stanceCombos(input.vocation);
  let best = { stances: [] as StanceDef[], v: null as ValuationContext | null, score: -Infinity };
  for (const stances of combos) {
    const v = valuationFor(input, preset, reference, stances, loadout, preCd);
    const score = blend(baseParts(v));
    if (score > best.score + 1e-9) best = { stances, v, score };
  }
  return { stances: best.stances, v: best.v ?? undefined };
}

/** D93: first guess of the charms, assigned on the plain model (no wheel) of the chosen (else the best) rotation. */
function charmsFor(input: OptimizerInput, owned: readonly OwnedCharm[]): CharmAssignment | null {
  if (!owned.length) return null;
  const { charmPicks: _p, ...plain } = input;
  const mi = modelInputs(plain);
  const chosen = presetById(input.vocation, input.rotationId, input.customRotation);
  const plans = chosen ? [chosen] : autoPlansFor(mi);
  const preset = plans.reduce((a, b) => (planTotal(mi.model, b) > planTotal(mi.model, a) ? b : a));
  return assignCharms({ ...mi.model, plan: planFor(mi.model, preset) }, owned);
}

/** D95: re-assignment passes on the built wheel (the wheel is rebuilt when the charms change). */
const CHARM_PASSES = 2;

interface Solved {
  input: OptimizerInput;
  p: Prepared;
  main: State;
  result: OptimizerResult;
}

function solve(dressed: OptimizerInput, picks: readonly CharmAssign[]): Solved {
  const charmed = picks.length ? { ...dressed, charmPicks: [...picks] } : dressed;
  const input = charmed.gems?.length ? { ...charmed, gems: withSharedGrades(charmed.gems) } : charmed;
  const build = bestBuild(input);
  const n = Math.max(0, Math.min(5, Math.floor(input.alternatives ?? DEFAULT_ALTERNATIVES)));
  const count = Number.isFinite(n) ? n : DEFAULT_ALTERNATIVES;
  // D158: a promoted alternative brings its own plan; everything below values that build.
  const { p, main, result } = alternatives(build.p, build.plans, build.main, count);
  result.gemRecommendations = withRmReoptimized(input, p, main, result.gemRecommendations);
  if (input.compareWith) result.comparison = compareWheel(p, result, input.compareWith);
  const weapon = weaponResult(p, main);
  if (weapon) result.weapon = weapon;
  return { input, p, main, result };
}

/** D95: charms assigned on the built wheel of a solved build. */
function charmsOnWheel(s: Solved, owned: readonly OwnedCharm[]): CharmAssignment {
  const r = wheelRotation(s.p, s.result.revelations.map((x) => x.stage), s.main.alloc, s.result.vessels);
  return assignCharms(s.p.v.model, owned, r);
}

const pickKey = (picks: readonly CharmAssign[]) => picks.map((c) => `${c.monsterId}:${c.id}:${c.stage}`).sort().join(',');

export function runOptimizer(raw: OptimizerInput): OptimizerResult {
  const worn = wearBest(raw);
  const dressed = worn ? { ...raw, equipment: worn.gear.effects, wornPieces: worn.wornPieces, ...(worn.twoHanded ? { equipmentTwoHanded: worn.twoHanded } : {}) } : raw;
  const owned = ownedCharms(dressed.charms);
  const first = charmsFor(dressed, owned);
  let s = solve(dressed, first?.picks ?? []);
  let charms: CharmAssignment | null = null;
  if (first) {
    // D95: the wheel changes what charms are worth (crit charms scale with its damage, flat charm hits do not):
    // assign on the built wheel and rebuild it while the assignment changes.
    for (let pass = 0; ; pass++) {
      charms = charmsOnWheel(s, owned);
      if (pickKey(charms.picks) === pickKey(s.input.charmPicks ?? []) || pass >= CHARM_PASSES) break;
      s = solve(dressed, charms.picks);
    }
  }
  const { input, p, result } = s;
  if (worn) {
    const off = !!worn.twoHanded && p.weapon?.weapon.hands === 2;
    const lo = p.weapon && choiceLoadout(p.weapon);
    const effects = (lo && equipmentWith(input, lo)) ?? worn.gear.effects;
    result.gear = { ...worn.gear, effects, ...(off ? { offhandOff: true } : {}) };
  }
  if (charms) {
    // The charms the build uses, with their gain on the built wheel.
    const name = (id: string) => p.v.model.monsters.find((m) => m.monster.id === id)?.monster.name ?? id;
    const gainOf = charms.gainOf;
    result.charms = (input.charmPicks ?? [])
      .map((c) => ({ ...c, monsterName: name(c.monsterId), gain: Math.round(gainOf(c) * 100) / 100 }))
      .sort((a, b) => b.gain - a.gain);
  }
  return result;
}

// ---------------------------------------------------------------------------
// D89: comparison with the player's own wheel

/** State of a fixed allocation (fill order = unlock order); points on slices that are not unlocked are dropped. */
function stateOf(wheel: EngineWheel, points: Readonly<Record<string, number>>): { st: State; invalid: string[] } {
  const n = wheel.slices.length;
  const want = wheel.slices.map((s) => Math.max(0, Math.floor(points[s.slice.id] ?? 0)));
  const invalid = wheel.slices.filter((s) => want[s.idx] > s.capacity).map((s) => s.slice.id);
  const alloc = new Int32Array(n);
  const path: number[] = [];
  // Full slices first so they unlock their neighbours; a slice is placed once a completely filled neighbour is.
  const order = [...wheel.slices].sort((a, b) => Number(want[b.idx] >= b.capacity) - Number(want[a.idx] >= a.capacity));
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of order) {
      if (alloc[s.idx] || !want[s.idx] || invalid.includes(s.slice.id)) continue;
      if (!s.initiallyUnlocked && !s.unlockedBy.some((j) => isFull(wheel, alloc, j))) continue;
      alloc[s.idx] = want[s.idx];
      path.push(s.idx);
      changed = true;
    }
  }
  for (const s of wheel.slices) if (want[s.idx] && !alloc[s.idx] && !invalid.includes(s.slice.id)) invalid.push(s.slice.id);
  const domainPts = [0, 0, 0, 0];
  const rmFull = [0, 0, 0, 0];
  let key = 0;
  for (const s of wheel.slices) {
    domainPts[s.domainIdx] += alloc[s.idx];
    if (!isFull(wheel, alloc, s.idx)) continue;
    key += 2 ** s.idx;
    if (s.kind === 'rm') rmFull[s.domainIdx]++;
  }
  const used = domainPts.reduce((a, b) => a + b, 0);
  const slicesRev = domainPts.map((x, d) => x + RM_SLICE_POINTS * rmFull[d]);
  return { st: { alloc, used, domainPts, rmFull, slicesRev, vessels: vesselKeyOf(wheel, alloc), score: 0, path, key }, invalid };
}

/** Value of slice i in a build (dedication + its conviction when full; vessels and revelations are counted apart). */
function sliceParts(wheel: EngineWheel, t: PartTables, alloc: ArrayLike<number>, i: number): Parts {
  const sl = wheel.slices[i];
  let p = add(ZERO, t.dedP[i], alloc[i]);
  if (!isFull(wheel, alloc, i)) return p;
  if (sl.kind === 'augment') {
    const second = sl.twin >= 0 && isFull(wheel, alloc, sl.twin) && sl.twin < i;
    p = add(p, second ? t.aug2P[i] : t.aug1P[i]);
  } else if (sl.kind !== 'vessel') p = add(p, t.convP[i]);
  return p;
}

/** Verdict bands: difference in % of the optimal wheel's value. */
const COMPARE_EQUAL = 0.5;
const COMPARE_CLOSE = 5;

/** The player's wheel valued with the build's stances, gear and owned gems (placed optimally) and its best rotation (D173). */
function compareWheel(p: Prepared, best: BuildResult, own: Readonly<Record<string, number>>): WheelComparison {
  const { wheel, parts, blend, v } = p;
  const b = stateOf(wheel, best.allocation).st;
  const { st: o, invalid } = stateOf(wheel, own);
  // D129: stages with the placed Revelation Mastery gems, as the main result shows them.
  const stB = best.revelations.map((r) => r.stage);
  const { stages: stO, finalRev, vessels, combat: { built: ownCombat }, wheelEffect } = evaluateBuild(p, o, true);
  // D173 / D177: the found build is played with its best rotation too, so equal wheels compare as equal.
  const { combat: { built: bestCombat }, wheelEffect: bestEffect } = evaluateBuild(p, b, true);
  const wB = rawTotals(wheel, parts, b.alloc, stB, false);
  const wO = rawTotals(wheel, parts, o.alloc, stO, false);
  // Rank with the same direct damage plus indirect utility on both sides.
  wB.off = bestEffect.dmg + (bestEffect.other ?? 0);
  wO.off = wheelEffect.dmg + (wheelEffect.other ?? 0);
  const diff = sub(wB, wO);
  const score = blend(diff);
  const relative = Math.round((100 * blend(wO)) / Math.max(1e-9, blend(wB)));
  const share = (100 * score) / Math.max(1e-9, Math.abs(blend(wB)));
  const verdict: WheelComparison['verdict'] =
    share < -COMPARE_EQUAL ? 'better' : share <= COMPARE_EQUAL ? 'equal' : share <= COMPARE_CLOSE ? 'close' : 'worse';
  const item = (kind: ComparisonItem['kind'], id: string, name: string, own: number, bestN: number, d: Parts): ComparisonItem => ({
    kind,
    id,
    name,
    own,
    best: bestN,
    score: blend(d),
    effect: effectOf(v, d),
  });

  const items: ComparisonItem[] = [];
  for (const sl of wheel.slices) {
    const i = sl.idx;
    if (b.alloc[i] === o.alloc[i]) continue;
    items.push(item('slice', sl.slice.id, sl.slice.conviction.name, o.alloc[i], b.alloc[i], sub(sliceParts(wheel, parts, b.alloc, i), sliceParts(wheel, parts, o.alloc, i))));
  }
  wheel.revelations.forEach((r, d) => {
    if (stB[d] !== stO[d]) items.push(item('revelation', r.data.name, r.data.name, stO[d], stB[d], sub(parts.revP[d][stB[d]], parts.revP[d][stO[d]])));
  });
  const vesselCount = (st: State) => vesselSpots(wheel, st.vessels).filter((s) => s.unlocked).length;
  if (b.vessels !== o.vessels) {
    const d = sub(parts.vesselP[b.vessels] ?? ZERO, parts.vesselP[o.vessels] ?? ZERO);
    items.push(item('vessels', '', 'Gem Vessels', vesselCount(o), vesselCount(b), d));
  }
  items.sort((x, y) => Math.abs(y.score) - Math.abs(x.score));

  const out: Msg[] = [text(`compare.${verdict}`, { relative })];
  if (invalid.length) out.push(text('compare.invalid', { slices: invalid.join(', ') }));
  if (o.used !== b.used) out.push(text('compare.points', { own: o.used, best: b.used, budget: p.budget }));
  const named = (xs: ComparisonItem[]) =>
    xs
      .slice(0, 3)
      .map((x) =>
        x.kind === 'revelation'
          ? `${x.name} (${ROMAN_STAGE[x.own] || 0} → ${ROMAN_STAGE[x.best] || 0})`
          : x.kind === 'vessels'
            ? `${x.name} (${x.own} → ${x.best})`
            : x.name,
      )
      .join(', ');
  const gains = items.filter((x) => x.score > 1e-6);
  const losses = items.filter((x) => x.score < -1e-6);
  if (gains.length) out.push(text('compare.gains', { list: named(gains) }));
  if (losses.length) out.push(text('compare.losses', { list: named(losses) }));
  out.push(text('compare.same'));

  const allocation: Record<string, number> = {};
  wheel.slices.forEach((s, i) => {
    if (o.alloc[i] > 0) allocation[s.slice.id] = o.alloc[i];
  });
  return {
    vessels,
    plannerCode: plannerCodeFor(p.input.vocation, allocation, vessels),
    allocation,
    pointsUsed: o.used,
    revelations: wheel.revelations.map((r, d) => ({ perk: r.perk, stage: stO[d], domainPoints: finalRev[d] })),
    score,
    combat: ownCombat,
    effect: {
      dmg: gainPct(bestCombat.dps, ownCombat.dps),
      ehp: gainPct(bestCombat.ehp ?? 0, ownCombat.ehp ?? 0),
    },
    relative,
    verdict,
    items,
    invalid,
    reasons: out.map((x) => x.text),
    reasonMsgs: out.map((x) => x.msg),
  };
}

const RM_PROBE_ID = 'rm-probe';


/** D43: vessels of state `st` holding the owned gems of `p` (as in `assemble`, without the RM re-placement). */
function vesselsAt(p: Prepared, st: State): { env: GemEnv; vessels: VesselAssignment[] } {
  const { wheel, v, blend, gems } = p;
  const spots = vesselSpots(wheel, vesselKeyOf(wheel, st.alloc));
  const gridRev = DOMAIN_ORDER.map((_, d) => st.domainPts[d] + RM_SLICE_POINTS * st.rmFull[d]);
  const effects = wheelEffectsFor(wheel, st.alloc);
  const env0: GemEnv = { v, wheel, blend, facts: factsFor(gridRev, effects), grades: modGrades(gems) };
  const placed = placeGems(env0, gems, spots, requiredRmGems(p, env0, gridRev));
  const env = withGemResist(env0, placedResist(env0, spots, placed));
  const vessels = vesselAssignments(env, spots, placed);
  // Same facts as the shown build: placed RM gems' points included (placedValue subtracts them per gem).
  const rm = placedRmPoints(env, vessels);
  return { env: { ...env, facts: factsFor(gridRev.map((x, d) => x + rm[d]), effects) }, vessels };
}

/**
 * Revelation Mastery gems are valued by re-optimizing the wheel with the gem owned (grade I, in a greater
 * vessel): the gain covers a new stage as well as points freed for other slices. Light searches keep it cheap;
 * their bias cancels in the with/without difference.
 */
function withRmReoptimized(input: OptimizerInput, p: Prepared, main: State, recs: GemRecommendation[]): GemRecommendation[] {
  // A full wheel has no points to move: the static stage valuation is exact.
  if (p.budget >= p.wheel.definition.totalCapacity) return recs;
  const greater = recs.find((r) => r.quality === 'greater');
  const basic = (k: number) => {
    const m = greater?.mods.filter((x) => x.kind === 'basic')[k];
    return m ? { modId: m.modId, grade: m.grade } : null;
  };
  const rest = recs.filter((r) => !r.mods.some((m) => m.kind === 'supreme' && p.wheel.supremeMods.find((s) => s.id === m.modId)?.category === 'revelationMastery'));
  const out = [...rest];
  const grades = modGrades(p.gems);
  const probe = (supreme: GemModRef | null) => {
    const gem: OwnedGem = { id: RM_PROBE_ID, quality: 'greater', basic1: basic(0), basic2: basic(1), supreme };
    const gems = [...p.gems, gem];
    // Same rotation plan and valuation; only the owned gems (vessel values, RM offsets) change.
    const q: Prepared = { ...prepare({ ...input, gems }, input.priority, p), gemRm: ownedRmOffsets(p.wheel, gems, forcedDomains(p.minStages)) };
    return { p: q, main: searchPlan(q, PROBE_SEARCH) };
  };
  const regular = recs.find((r) => r.quality === 'regular');
  const basicsGain = regular?.gain ?? 0;
  const plain = probe(null);
  const plainObj = objective(plain.p, plain.main);
  const mainObj = objective(p, main);
  const before = gridStages(p, main);
  for (const m of p.wheel.supremeMods) {
    if (m.category !== 'revelationMastery') continue;
    const d = revelationIndex(p.wheel.revelations, m.revelation);
    // Avatars are not recommended for hunting.
    if (d < 0 || (p.wheel.revelations[d].data.isAvatar && p.v.context.mode !== 'boss')) continue;
    const grade = Math.max(NEW_GEM_GRADE, grades.get(modKey('supreme', m.id)) ?? 0) as ModGrade;
    const hypo = probe({ modId: m.id, grade });
    const obj = objective(hypo.p, hypo.main);
    // RM value = the same greater gem with vs without the mod (both re-optimized); basics as valued statically.
    const rmGain = obj - plainObj;
    const rmEffect = effectOf(p.v, sub(objectiveParts(hypo.p, hypo.main), objectiveParts(plain.p, plain.main)));
    // D43: the re-optimized wheel with the gem must also beat the build the player has now.
    if (rmGain <= 0.05 || obj <= mainObj + 0.05) continue;
    const gain = basicsGain + rmGain;
    const stage = gridStages(hypo.p, hypo.main)[d];
    const revelation = m.revelation ?? '';
    const msg = stage > before[d] ? text('gem.rmReopt', { revelation, stage }) : text('gem.rmReoptFree', { revelation });
    // D43: the D30 room rule, checked on the re-optimized wheel (it may unlock a new greater vessel for the gem).
    let st = hypo.main;
    const unlockedGreater = (vs: VesselAssignment[]) => vs.filter((x) => x.unlocked && x.quality === 'greater').length;
    if (unlockedGreater(vesselsAt(p, st).vessels) > unlockedGreater(vesselsAt(p, main).vessels)) {
      // Room only from a vessel the light probe unlocked: confirm with a full search.
      st = searchPlan(hypo.p);
      if (objective(hypo.p, st) <= mainObj + 0.05) continue;
    }
    // Gem placement must actually put the new gem in a vessel (else it would sit unused).
    if (!vesselsAt(hypo.p, st).vessels.some((x) => x.gem?.id === RM_PROBE_ID)) continue;
    const room = vesselsAt(p, st);
    out.push(...withRoom(room.env, room.vessels, [{
      quality: 'greater',
      mods: [
        ...(greater?.mods.filter((x) => x.kind === 'basic') ?? []),
        { kind: 'supreme', modId: m.id, name: m.name, grade },
      ],
      gain: round1(gain),
      effect: { dmg: round1((regular?.effect?.dmg ?? 0) + rmEffect.dmg), ehp: round1((regular?.effect?.ehp ?? 0) + rmEffect.ehp) },
      reason: msg.text,
      reasonMsg: msg.msg,
      similar: [],
    }]));
  }
  // D177: gems with a vessel to go into come first.
  return out.sort((a, b) => Number(!!a.needsVessel) - Number(!!b.needsVessel) || b.gain - a.gain);
}

/** D165: up to this many points every legal wheel is compared (about 1.8 million of them at the limit). */
export const EVERY_WHEEL_POINTS = 1000;
/** D165: wheels over all plans valued with the exact objective (best by the tables first). */
const EVERY_WHEEL_EXACT = 2000;
/** D165: wheels this far below the search's build by the tables are not listed (in 200 checks no better one was more than 1.1 below). */
const EVERY_WHEEL_MARGIN = 2;

/** Score of a state by the search tables of `p`. */
function tableScore(p: Prepared, st: State): number {
  const { wheel, tables: t } = p;
  let sum = t.vessel[st.vessels];
  for (const sl of wheel.slices) {
    const i = sl.idx;
    sum += t.ded[i] * st.alloc[i];
    if (!isFull(wheel, st.alloc, i)) continue;
    if (sl.kind === 'augment') sum += sl.twin >= 0 && sl.twin < i && isFull(wheel, st.alloc, sl.twin) ? t.aug2[i] : t.aug1[i];
    else if (sl.kind !== 'vessel' && sl.kind !== 'rm') sum += t.conv[i];
  }
  gridStages(p, st).forEach((stage, d) => (sum += t.rev[d][stage]));
  return sum;
}

/** State of a listed wheel for the objective functions (no score; slices in list order). */
function stateFrom(wheel: EngineWheel, x: ScoredWheel): State {
  const alloc = new Int32Array(wheel.slices.length);
  const domainPts = [0, 0, 0, 0];
  const rmFull = [0, 0, 0, 0];
  let vessels = 0;
  let key = 0;
  for (const i of x.full) {
    const sl = wheel.slices[i];
    alloc[i] = sl.capacity;
    domainPts[sl.domainIdx] += sl.capacity;
    if (sl.kind === 'rm') rmFull[sl.domainIdx]++;
    else if (sl.kind === 'vessel') vessels = nextVesselKey(wheel, vessels);
    key += 2 ** i;
  }
  if (x.partial >= 0) {
    alloc[x.partial] = x.points;
    domainPts[wheel.slices[x.partial].domainIdx] += x.points;
  }
  const path = x.partial >= 0 ? [...x.full, x.partial] : x.full;
  return { alloc, used: domainPts.reduce((a, b) => a + b, 0), domainPts, rmFull, slicesRev: domainPts.map((n, d) => n + RM_SLICE_POINTS * rmFull[d]), vessels, score: x.score, path, key };
}

/** D165: the best build of all legal wheels and plans when the budget is small enough to list them; `main` unless beaten. */
function everyWheel(p: Prepared, main: State, plans: readonly Prepared[]): { p: Prepared; main: State } {
  const required = (q: Prepared) => {
    const d = revelationIndex(q.wheel.revelations, q.v.model.plan.requires);
    return q.minStages.map((x, i) => (i === d ? Math.max(1, x) : x));
  };
  const top = bestWheels(p.wheel, p.budget, plans.map((q) => ({ ...q.tables, gemRm: q.gemRm, sets: q.forced.sets, minStages: required(q) })), EVERY_WHEEL_EXACT, tableScore(p, main) - EVERY_WHEEL_MARGIN);
  let bestObj = exactObjective(p, main);
  let found: ScoredWheel | null = null;
  for (const x of top) {
    const q = plans[x.plan];
    const st = stateFrom(q.wheel, x);
    const rank = planRank(q, st);
    const mine = planRank(p, main);
    const short = vesselShort(q, st) - vesselShort(p, main);
    if (!rank || rank < mine || short > 0) continue;
    const obj = exactObjective(q, st);
    if (obj > bestObj + 1e-9 || (rank > mine && short <= 0)) {
      p = q;
      main = st;
      found = x;
      bestObj = obj;
    }
  }
  if (found) {
    const s = makeSearch(p.wheel, p.tables, p.budget, p.gemRm);
    main = replay(s, seeded(s, []), found.full, found.partial, found.points) ?? main;
  }
  return { p, main };
}

/** D165: detours that get a full search. */
const DETOURS = 4;
const DETOUR_SEARCH = { width: 6, complete: 2 };

/**
 * D165: above `EVERY_WHEEL_POINTS`, more starts: with forced options the build without them (kept when its wheel meets
 * them anyway, so forcing what the build already has costs nothing), and ways to the forced augments (or from the
 * centre) through every other slice, not only the cheapest ones.
 */
function otherWays(p: Prepared, main: State, plans: readonly Prepared[], opts: typeof FULL_SEARCH): { p: Prepared; main: State } {
  if (p.budget >= p.wheel.definition.totalCapacity) return { p, main };
  let bestObj = exactObjective(p, main);
  const consider = (q: Prepared, st: State) => {
    const rank = planRank(q, st);
    if (!rank || rank < planRank(p, main) || vesselShort(q, st) > vesselShort(p, main)) return;
    if (!q.forced.sets.some((set) => set.every((i) => isFull(q.wheel, st.alloc, i)))) return;
    const obj = exactObjective(q, st);
    if (obj > bestObj + 1e-9) {
      p = q;
      main = st;
      bestObj = obj;
    }
  };
  const { input } = p;
  if (input.forcedSpells?.length || input.forcedRevelations?.length || input.minVessels) {
    const free = bestBuild({ ...input, forcedSpells: [], forcedStage2: [], forcedRevelations: [], minVessels: 0 });
    const same = plans.find((q) => q.v.model.plan.id === free.p.v.model.plan.id);
    if (same) consider(same, free.main);
  } else for (const q of plans) {
    if (!q.forced.seed.length) continue;
    const free: Prepared = { ...withSeed(q, []), tables: blendTables(q.parts, q.blend), minVessels: undefined, minStages: [0, 0, 0, 0] };
    consider(q, exactSwaps(free, refine(free, searchPlan(free, opts))));
  }
  const q = p;
  const seeds = new Map<string, number[]>();
  for (const sl of q.wheel.slices) {
    const x = cheapestFill(q.wheel, q.forced.sets.map((set) => [...set, sl.idx]));
    if (x.cost <= q.budget) seeds.set([...x.routes[0]].sort((a, b) => a - b).join(), x.routes[0]);
  }
  const tried = [...seeds.values()]
    .map((seed) => ({ seed, score: runSearch(withSeed(q, seed), q.tables, DETOUR_SEARCH).score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, DETOURS);
  for (const { seed } of tried) {
    const from = withSeed(q, seed);
    consider(q, exactSwaps(from, refine(from, searchPlan(from))));
  }
  return { p, main };
}

/** Best build (plan + allocation) for an input, without alternatives. */
function bestBuild(input: OptimizerInput): { p: Prepared; plans: Prepared[]; main: State } {
  const plans = planSpecs(input).map((spec) => prepare(input, input.priority, undefined, spec));
  // D20: the rotation is chosen jointly with the build: a light search per plan screens them, the best (and a
  // runner-up within 2 %) get a full search; the best valid objective wins.
  let p = plans[0];
  let best: State | null = null;
  let bestObj = -Infinity;
  let bestRank = 0;
  let bestShort = Infinity;
  // D152: the forced gem vessels come first, before a plan's cooldown augments (D65).
  const consider = (q: Prepared, st: State) => {
    const rank = plans.length > 1 ? planRank(q, st) : 1;
    if (!rank) return;
    const short = vesselShort(q, st);
    const obj = objective(q, st);
    if (short < bestShort || (short === bestShort && (rank > bestRank || (rank === bestRank && obj > bestObj + 1e-9)))) {
      p = q;
      best = st;
      bestObj = obj;
      bestRank = rank;
      bestShort = short;
    }
  };
  let finalists = plans;
  if (plans.length > 2) {
    const screened = plans.map((q) => {
      const st = searchPlan(q, SCREEN_SEARCH);
      consider(q, st);
      const rank = planRank(q, st);
      return { q, rank, short: vesselShort(q, st), obj: rank ? objective(q, st) : -Infinity };
    });
    screened.sort((a, b) => a.short - b.short || b.rank - a.rank || b.obj - a.obj);
    const top = screened[0];
    finalists = screened.filter((x, i) => i === 0 || (i === 1 && x.rank === top.rank && x.short === top.short && x.obj >= top.obj - 0.02 * Math.abs(top.obj))).map((x) => x.q);
  }
  if (input.searchMode === 'fast') {
    for (const q of finalists) consider(q, searchPlan(q, LIGHT_SEARCH));
    return { p, plans, main: best ?? runSearch(p, p.tables, LIGHT_SEARCH) };
  }
  for (const q of finalists) consider(q, searchPlan(q));
  let main = exactSwaps(p, withoutRevelationSpells(p, pureDamageCheck(p, refine(p, best ?? runSearch(p)))));
  if (input.searchMode === 'deep') {
    // Keep the normal winner. Test all rotations with a wider beam and refine each independently.
    const deep = { width: BEAM_WIDTH * 3, complete: COMPLETE_TOP * 2 };
    // D178: a budget small enough to compare every wheel does not need it.
    if (p.budget > EVERY_WHEEL_POINTS) for (const q of plans) {
      const candidate = exactSwaps(q, refine(q, searchPlan(q, deep)));
      const rank = planRank(q, candidate);
      if (!rank || rank < planRank(p, main) || vesselShort(q, candidate) > vesselShort(p, main)) continue;
      if (exactObjective(q, candidate) > exactObjective(p, main) + 1e-9) {
        p = q;
        main = candidate;
      }
    }
    ({ p, main } = p.budget <= EVERY_WHEEL_POINTS ? everyWheel(p, main, plans) : otherWays(p, main, plans, deep));
  }
  // D45: perks and weapon re-chosen with the build's rotation (stages, augments); kept when the re-searched build is better.
  const again = rechooseWeapon(p, main, plans.length > 1);
  if (again) {
    ({ p, main } = again);
    if (input.searchMode === 'deep' && p.budget <= EVERY_WHEEL_POINTS) ({ p, main } = everyWheel(p, main, [p]));
  }
  return { p, plans, main };
}

// ---------------------------------------------------------------------------
// D45 weapon proficiency

interface WeaponChoice {
  owned: OwnedWeapon;
  weapon: Weapon;
  options: ProfPerk[][];
  /** Option index per unlocked level. */
  choice: number[];
  /** D51: ammunition picked for bows / crossbows. */
  ammo?: Ammo;
}

/** Weapons ranked with their own stance pick per plan. */
const WEAPON_FINALISTS = 2;
/** At most two reshaped slots per weapon; reshapes are offered from this proficiency level. */
const MAX_SHAPED = 2;
const RESHAPE_MIN_LEVEL = 3;
const MIN_WEAPON_GAIN = 0.05;
/** Unowned weapons scored with all perks at their first option before the perk choice. */
const SUGGEST_PRESCREEN = 10;

/** Weapons that break on use (not suggested). */
const NOT_SUGGESTED = new Set(['ice-rapier']);

const choiceLoadout = (w: WeaponChoice): Loadout => loadoutOf(w.weapon, w.options, w.choice, w.ammo);

/** D51: a knight's weapons of another melee skill than the trained one are skipped. */
const skillFits = (input: OptimizerInput, w: Weapon) => input.vocation !== 'knight' || !input.meleeSkill || w.type === input.meleeSkill;

/** Two-handed weapons leave no hand for the shield a plan requires. */
const fitsPlan = (w: Weapon, preset: RotationPreset | null | undefined) => !(preset?.requires?.shield && w.hands === 2);

function ownedChoices(input: OptimizerInput, preset?: RotationPreset | null): Omit<WeaponChoice, 'choice'>[] {
  const out: Omit<WeaponChoice, 'choice'>[] = [];
  // D150: like equipment (D74), weapons above the character level are skipped.
  const level = levelFor(input);
  for (const owned of input.weapons ?? []) {
    const r = ownedOptions(owned);
    if (r && r.weapon.vocations.includes(input.vocation) && (r.weapon.minLevel ?? 0) <= level && skillFits(input, r.weapon) && fitsPlan(r.weapon, preset)) out.push({ owned, ...r });
  }
  return out;
}

/**
 * Cheap score of a loadout under a plan (blend units): rotation damage vs the reference (with `ri`, e.g. the
 * build's stages and augments), shielding mitigation and weapon sustain. Differences between loadouts match
 * `baseParts` up to the plan-constant terms.
 */
function loadoutScorer(input: OptimizerInput, spec: Pick<PlanSpec, 'preset' | 'reference' | 'stances' | 'preCd'>, blend: (p: Parts) => number, v0: ValuationContext, ri: RotationInput = NO_BONUS) {
  const val = loadoutValuer(input, spec, v0, ri);
  return (lo: Loadout): number => blend(val(lo));
}

/** Unblended `loadoutScorer`. */
function loadoutValuer(input: OptimizerInput, spec: Pick<PlanSpec, 'preset' | 'reference' | 'stances' | 'preCd'>, v0: ValuationContext, ri: RotationInput = NO_BONUS) {
  const setups = new Map<GearEffects | undefined, { inp: OptimizerInput; mi: ReturnType<typeof modelInputs>; offhand: OffhandChoice }>();
  const setup = (lo: Loadout) => {
    const equipment = equipmentWith(input, lo);
    let s = setups.get(equipment);
    if (!s) {
      const inp = equipment === input.equipment ? input : { ...input, equipment };
      setups.set(equipment, (s = { inp, mi: modelInputs(inp), offhand: offhandOf(inp, v0.model.plan.shield) }));
    }
    return s;
  };
  const { preset, reference, stances, preCd } = spec;
  return (lo: Loadout): Parts => {
    const { inp, mi, offhand } = setup(lo);
    const c = stancedCharacter(loadoutCharacter(mi.character, inp.vocation, lo), stances);
    const m0 = stanceBuilder(inp.vocation, mi.context, mi.monsters, stances, preset, lo, preCd, inp.equipment, extrasOf(inp))(c);
    const model: SpellModel = { ...m0, plan: planFor(m0, preset), total: reference };
    const off = (100 * (rotationTotal(model, ri) - reference)) / reference;
    const mitigation = characterFacts(input.vocation, mi.level, c.shielding, offhand).mitigation;
    const def = 100 * ((100 - v0.mitigationRef) / Math.max(50, 100 - mitigation) - 1) * v0.threat;
    return add({ off, def, util: 0 }, loadoutParts({ ...v0, model }, lo));
  };
}

type Candidate = Omit<WeaponChoice, 'choice' | 'ammo'>;

/** D51: the best ammunition of a bow / crossbow at the character level for these perks (undefined otherwise). */
function bestAmmo(c: Candidate, choice: readonly number[], score: (lo: Loadout) => number, level: number): Ammo | undefined {
  let best: Ammo | undefined;
  let top = -Infinity;
  for (const a of ammoFor(c.weapon, level)) {
    const s = score(loadoutOf(c.weapon, c.options, choice, a));
    if (s > top + 1e-9) [best, top] = [a, s];
  }
  return best;
}

/** Weapons with their best perks (manual choices kept) and ammunition, best first. */
function rankWeapons(cands: Candidate[], score: (lo: Loadout) => number, level: number): (WeaponChoice & { score: number })[] {
  return cands
    .map((c) => {
      const first = bestAmmo(c, (c.owned.perks ?? []).map((x) => x ?? 0), score, level);
      const choice = choosePerks(c.options, c.owned.perks ?? [], (ch) => score(loadoutOf(c.weapon, c.options, ch, first)));
      const ammo = bestAmmo(c, choice, score, level);
      return { ...c, choice, ammo, score: score(loadoutOf(c.weapon, c.options, choice, ammo)) };
    })
    .sort((a, b) => b.score - a.score || a.weapon.id.localeCompare(b.weapon.id));
}

/** The build's rotation input (D126: as the rotation panel shows it, gems placed). */
function buildRotation(p: Prepared, st: State): RotationInput {
  const b = placedBuild(p, st);
  return wheelRotation(p, b.stages, st.alloc, b.vessels);
}

const weaponValuer = (p: Prepared, st: State) => loadoutValuer(p.input, p.spec!, p.v, buildRotation(p, st));
const weaponScorer = (p: Prepared, st: State) => loadoutScorer(p.input, p.spec!, p.blend, p.v, buildRotation(p, st));

const sameChoice = (a: WeaponChoice, b: WeaponChoice) => a.weapon.id === b.weapon.id && a.choice.join() === b.choice.join() && a.ammo?.id === b.ammo?.id;

function rechooseWeapon(p: Prepared, main: State, checkPlan: boolean): { p: Prepared; main: State } | null {
  if (!p.weapon || !p.spec) return null;
  const top = rankWeapons(ownedChoices(p.input, p.spec.preset), weaponScorer(p, main), p.v.level)[0];
  if (!top || sameChoice(top, p.weapon)) return null;
  const q = prepare(p.input, p.input.priority, undefined, { ...p.spec, v: undefined, weapon: top });
  const st = refine(q, searchPlan(q));
  if (checkPlan && !planValid(q, gridStages(q, st))) return null;
  return exactObjective(q, st) > exactObjective(p, main) + 1e-9 ? { p: q, main: st } : null;
}

/** Loadout value vs the chosen weapon as a D55 effect. */
type Effect = (lo: Loadout) => GainEffect;

const pick = (w: WeaponChoice, delta: number, effect?: GainEffect): WeaponPick => ({
  weaponId: w.weapon.id,
  perks: [...w.choice],
  delta: round1(delta),
  ...(effect ? { effect } : {}),
  ...(w.ammo ? { ammo: w.ammo.id } : {}),
});

function weaponResult(p: Prepared, main: State): WeaponResult | undefined {
  const chosen = p.weapon;
  if (!chosen || !p.spec) return undefined;
  const val = weaponValuer(p, main);
  const score = (lo: Loadout) => p.blend(val(lo));
  const baseP = val(choiceLoadout(chosen));
  const base = p.blend(baseP);
  const effect: Effect = (lo) => effectOf(p.v, sub(val(lo), baseP));
  const others = rankWeapons(ownedChoices(p.input, p.spec.preset).filter((c) => c.owned !== chosen.owned), score, p.v.level);
  const best = pick(chosen, 0);
  // D56: the same weapon with every perk left to the engine.
  const better = chosen.owned.perks?.some((x) => x != null)
    ? rankWeapons([{ owned: { ...chosen.owned, perks: undefined }, weapon: chosen.weapon, options: chosen.options }], score, p.v.level)[0]
    : undefined;
  return {
    best,
    ...(better && better.score > base + MIN_WEAPON_GAIN ? { better: pick(better, better.score - base, effect(choiceLoadout(better))) } : {}),
    ranking: [best, ...others.map((w) => pick(w, w.score - base, effect(choiceLoadout(w))))],
    reshapes: reshapes(p, chosen, score, base, effect),
    ...(p.input.suggestWeapons ? { suggestions: suggestions(p, score, base, effect) } : {}),
  };
}

/** Best dust reshapes of the chosen weapon: one shaping option (rank 10) taken at a level without a reshape; best level per option. */
function reshapes(p: Prepared, w: WeaponChoice, score: (lo: Loadout) => number, base: number, effect: Effect): WeaponReshape[] {
  const shaped = w.owned.shaped ?? [];
  if (shaped.length >= MAX_SHAPED || w.owned.level < RESHAPE_MIN_LEVEL) return [];
  const out: WeaponReshape[] = [];
  const opts = shapingOptions(p.input.vocation);
  w.options.forEach((level, L) => {
    if (shaped.some((s) => s.level === L + 1)) return;
    // The shaped perk is taken; it replaces an option not chosen now (the only one on single-option levels).
    const replaces = level.length > 1 ? (w.choice[L] === 0 ? 1 : 0) : 0;
    const choice = w.choice.map((c, i) => (i === L ? 0 : c));
    for (const o of opts) {
      const options = w.options.map((x, i) => (i === L ? [shapedPerk(o)] : x));
      const lo = loadoutOf(w.weapon, options, choice, w.ammo);
      const gain = score(lo) - base;
      if (gain > MIN_WEAPON_GAIN) out.push({ level: L + 1, replaces, option: shapingId(o), gain: round1(gain), effect: effect(lo) });
    }
  });
  out.sort((a, b) => b.gain - a.gain || a.level - b.level);
  return out.filter((r, i) => out.findIndex((x) => x.option === r.option) === i).slice(0, 3);
}

/** Unowned weapons for the character's level (all proficiency levels), better than the chosen one. */
function suggestions(p: Prepared, score: (lo: Loadout) => number, base: number, effect: Effect): WeaponPick[] {
  const owned = new Set((p.input.weapons ?? []).map((w) => w.weaponId));
  const cands = weaponsFor(p.input.vocation, p.v.level)
    .filter((w) => !owned.has(w.id) && !NOT_SUGGESTED.has(w.id) && skillFits(p.input, w) && fitsPlan(w, p.spec?.preset))
    .map((weapon) => ({ owned: { weaponId: weapon.id, level: weapon.levels.length }, weapon, options: weapon.levels }));
  const screened = cands
    .map((c) => ({ c, s: score(loadoutOf(c.weapon, c.options, [], bestAmmo(c, [], score, p.v.level))) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, SUGGEST_PRESCREEN)
    .map((x) => x.c);
  return rankWeapons(screened, score, p.v.level)
    .filter((w) => w.score > base + MIN_WEAPON_GAIN)
    .slice(0, 3)
    .map((w) => pick(w, w.score - base, effect(choiceLoadout(w))));
}
