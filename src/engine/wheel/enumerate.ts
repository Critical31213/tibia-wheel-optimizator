/**
 * D165 / D177: the best legal wheels of a budget by the search tables, exact.
 *
 * A wheel is one filling per domain. The tables add up over the domains, apart from the number of gem vessels and the
 * augment pairs that lie in two domains. So the fillings are combined domain by domain, and a table of the best value
 * the remaining domains can add (per points and vessels left) skips every combination that cannot reach the list.
 * That bound ignores only the unlocking across domain borders, which is checked on the finished wheel.
 */
import { type EngineWheel, REVELATION_THRESHOLDS, RM_SLICE_POINTS, stageFor } from './build';

export interface WheelScoring {
  /** Value per point and value of a full slice (0 for augments, vessels and Revelation Mastery slices). */
  ded: ArrayLike<number>;
  conv: ArrayLike<number>;
  /** First and second slice of an augment pair. */
  aug1: ArrayLike<number>;
  aug2: ArrayLike<number>;
  /** Value of every revelation stage per domain. */
  rev: readonly ArrayLike<number>[];
  /** Value and Revelation Mastery gem points per domain of every vessel count. */
  vessel: ArrayLike<number>;
  gemRm: readonly (readonly number[])[];
  /** One of these slice sets must be full. */
  sets: readonly (readonly number[])[];
  /** Lowest revelation stage per domain. */
  minStages: readonly number[];
}

export interface ScoredWheel {
  score: number;
  /** Index of the scoring. */
  plan: number;
  /** Full slices. */
  full: number[];
  /** Partly filled slice (-1: none) and its points. */
  partial: number;
  points: number;
}

/** First distance below the upper bound that is searched, its growth, and the distance that ends the steps. */
const FIRST_STEP = 0.5;
const STEP_GROWTH = 1.6;
const MAX_STEP = 1e6;

const DOMAINS = 4;
/** Every slice capacity is a multiple of this. */
const UNIT = 25;
const MAX_POINTS = REVELATION_THRESHOLDS[REVELATION_THRESHOLDS.length - 1];
const STAGE = Uint8Array.from({ length: MAX_POINTS + 1 }, (_, x) => stageFor(x));
const stageAt = (points: number) => STAGE[Math.min(MAX_POINTS, points)];

/** Full slices of one domain, legal when every slice outside is unlocked. */
interface Filling {
  slices: number[];
  /** Cost in units. */
  cost: number;
  vessels: number;
  revPoints: number;
  /** Slices that may be open next to it. */
  open: number[];
  /** Full border slices (2 bits each) towards the previous and the next domain. */
  toPrev: number;
  toNext: number;
  /** Bit `prev | next << 2`: legal when these border slices of the neighbours are full. */
  legal: number;
  /** Bits of the full slices, 18 per number. */
  low: number;
  high: number;
}

const HALF = 18;
const lowBits = (list: readonly number[]) => list.reduce((a, i) => (i < HALF ? a | (1 << i) : a), 0);
const highBits = (list: readonly number[]) => list.reduce((a, i) => (i >= HALF ? a | (1 << (i - HALF)) : a), 0);

/** `legal` bits for a known next (previous) neighbour and any other one. */
const ANY_PREV = [0, 1, 2, 3].map((next) => 15 << (next << 2));
const ANY_NEXT = [0, 1, 2, 3].map((prev) => 0x1111 << prev);

const fillingsCache = new WeakMap<EngineWheel, Filling[][]>();

function domainFillings(wheel: EngineWheel): Filling[][] {
  let out = fillingsCache.get(wheel);
  if (out) return out;
  const { slices } = wheel;
  out = Array.from({ length: DOMAINS }, (_, d) => {
    const own = slices.filter((s) => s.domainIdx === d);
    // Border slices open from the neighbour domain: two per border, paired by capacity.
    const border = (other: number) =>
      own.filter((s) => s.unlockedBy.some((k) => slices[k].domainIdx === other)).sort((a, b) => a.capacity - b.capacity || a.idx - b.idx).map((s) => s.idx);
    const prev = border((d + DOMAINS - 1) % DOMAINS);
    const next = border((d + 1) % DOMAINS);
    const doors = (from: number) => own.filter((s) => s.initiallyUnlocked || prev.some((i, k) => i === s.idx && from & (1 << k)) || next.some((i, k) => i === s.idx && from & (4 << k))).map((s) => s.idx);
    const allDoors = doors(15);
    const filled = (full: ReadonlySet<number>, list: readonly number[]) => list.reduce((a, i, k) => (full.has(i) ? a | (1 << k) : a), 0);
    const list: Filling[] = [];
    for (let bits = 0; bits < 1 << own.length; bits++) {
      const full = own.filter((_, k) => bits & (1 << k)).map((s) => s.idx);
      const inSet = new Set(full);
      let legal = 0;
      for (let from = 0; from < 16; from++) {
        const reached = new Set<number>();
        const todo = doors(from).filter((i) => inSet.has(i));
        while (todo.length) {
          const i = todo.pop()!;
          if (reached.has(i)) continue;
          reached.add(i);
          for (const j of full) if (!reached.has(j) && slices[j].unlockedBy.includes(i)) todo.push(j);
        }
        if (reached.size === full.length) legal |= 1 << from;
      }
      if (!legal) continue;
      list.push({
        slices: full,
        cost: full.reduce((a, i) => a + slices[i].capacity, 0) / UNIT,
        vessels: full.filter((i) => slices[i].kind === 'vessel').length,
        revPoints: full.reduce((a, i) => a + slices[i].capacity + (slices[i].kind === 'rm' ? RM_SLICE_POINTS : 0), 0),
        open: own.filter((s) => !inSet.has(s.idx) && (allDoors.includes(s.idx) || s.unlockedBy.some((j) => inSet.has(j)))).map((s) => s.idx),
        toPrev: filled(inSet, prev),
        toNext: filled(inSet, next),
        legal,
        low: lowBits(full),
        high: highBits(full),
      });
    }
    return list;
  });
  fillingsCache.set(wheel, out);
  return out;
}

/** Options of a domain with the same cost, vessels and use of the partial slice, best value first. */
interface Bucket {
  cost: number;
  vessels: number;
  partial: number;
  value: Float64Array;
  filling: Filling[];
  /** Points of the partial slice (0: none here). */
  points: Int32Array;
}

/** The `keep` best wheels over all scorings that spend the whole budget and score above `floor`, best first. */
export function bestWheels(wheel: EngineWheel, budget: number, scorings: readonly WheelScoring[], keep: number, floor = -Infinity): ScoredWheel[] {
  const { slices } = wheel;
  const fillings = domainFillings(wheel);
  const units = Math.floor(budget / UNIT);
  const rest = budget % UNIT;
  const maxCap = Math.max(...slices.map((s) => s.capacity));
  const maxVessels = wheel.vesselStates - 1;
  const width = units + 1;
  let best: ScoredWheel[] = [];
  let cut = floor;
  const searches: { bound: number; run: () => void }[] = [];
  const trim = () => {
    best.sort((a, b) => b.score - a.score);
    best = best.slice(0, keep);
    if (best.length === keep) cut = best[keep - 1].score;
  };

  scorings.forEach((t, plan) => {
    // Slices in every alternative set must be full; the sets themselves are checked on the finished wheel.
    const always = t.sets.length ? t.sets[0].filter((i) => t.sets.every((x) => x.includes(i))) : [];
    const sets = t.sets.map((x) => ({ low: lowBits(x), high: highBits(x) }));
    /** Extra value of a pair of augments in two domains, per slice; half counts for each, so one alone is overrated. */
    const half = Float64Array.from(slices, (s, i) => (s.twin >= 0 && slices[s.twin].domainIdx !== s.domainIdx ? Math.max(0, t.aug2[Math.max(i, s.twin)] - t.aug1[Math.max(i, s.twin)]) / 2 : 0));
    const single = Float64Array.from(slices, (s, i) => t.ded[i] * s.capacity + (s.kind === 'augment' ? t.aug1[i] : s.kind === 'vessel' || s.kind === 'rm' ? 0 : t.conv[i]));
    const values = fillings.map((list) =>
      list.map((f) => f.slices.reduce((a, i) => a + single[i] + half[i] + (slices[i].twin >= 0 && slices[i].twin < i && f.slices.includes(slices[i].twin) ? t.aug2[i] - t.aug1[i] : 0), 0)),
    );
    // Vessel counts with the same gem points per domain share their tables.
    const groups = new Map<string, number[]>();
    for (let v = 0; v <= maxVessels; v++) {
      const key = t.gemRm[v].join();
      groups.set(key, [...(groups.get(key) ?? []), v]);
    }
    for (const counts of groups.values()) {
      const gem = t.gemRm[counts[0]];
      const buckets = fillings.map((list, d) => {
        const need = always.filter((i) => slices[i].domainIdx === d);
        const map = new Map<number, { value: number; filling: Filling; points: number }[]>();
        list.forEach((filling, k) => {
          if (filling.cost > units || !need.every((i) => filling.slices.includes(i))) return;
          const add = (partial: number, points: number, extra: number) => {
            const stage = stageAt(filling.revPoints + gem[d] + points);
            if (stage < t.minStages[d]) return;
            const cost = filling.cost + Math.floor(points / UNIT);
            if (cost > units) return;
            const key = (cost * 16 + filling.vessels) * 2 + partial;
            const x = { value: values[d][k] + extra + t.rev[d][stage], filling, points };
            const at = map.get(key);
            if (at) at.push(x);
            else map.set(key, [x]);
          };
          add(0, 0, 0);
          for (let points = rest || UNIT; points < maxCap; points += UNIT) {
            let ded = -Infinity;
            for (const j of filling.open) if (slices[j].capacity > points) ded = Math.max(ded, t.ded[j]);
            if (ded > -Infinity) add(1, points, ded * points);
          }
        });
        return [...map].map(([key, xs]): Bucket => {
          xs.sort((a, b) => b.value - a.value);
          return {
            partial: key & 1,
            vessels: (key >> 1) & 15,
            cost: key >> 5,
            value: Float64Array.from(xs, (x) => x.value),
            filling: xs.map((x) => x.filling),
            points: Int32Array.from(xs, (x) => x.points),
          };
        });
      });
      // left[d][at(partial, vessels, cost)]: the most domains `d` and up can add from there, with the vessels' value.
      const at = (partial: number, vessels: number, cost: number) => (partial * (maxVessels + 1) + vessels) * width + cost;
      const size = 2 * (maxVessels + 1) * width;
      const left = Array.from({ length: DOMAINS + 1 }, () => new Float64Array(size).fill(-Infinity));
      for (const v of counts) {
        left[DOMAINS][at(1, v, units)] = t.vessel[v];
        if (!rest) left[DOMAINS][at(0, v, units)] = t.vessel[v];
      }
      for (let d = DOMAINS - 1; d >= 0; d--) {
        const next = left[d + 1];
        const mine = left[d];
        for (const b of buckets[d]) {
          for (let partial = 0; partial + b.partial < 2; partial++) for (let v = 0; v <= maxVessels; v++) {
            const from = at(partial, v, 0);
            const to = at(partial + b.partial, Math.min(maxVessels, v + b.vessels), b.cost);
            for (let c = 0; c + b.cost <= units; c++) {
              const x = b.value[0] + next[to + c];
              if (x > mine[from + c]) mine[from + c] = x;
            }
          }
        }
      }
      if (left[0][0] <= floor) continue;

      const chosen: Filling[] = [];
      const full = new Uint8Array(slices.length);
      const finish = (points: number, inDomain: number, vessels: number) => {
        const path: number[] = [];
        for (const f of chosen) for (const i of f.slices) path.push(i);
        full.fill(0);
        for (const i of path) full[i] = 1;
        if (!connected(path)) return;
        let score = t.vessel[vessels];
        for (const i of path) score += single[i] + (slices[i].twin >= 0 && slices[i].twin < i && full[slices[i].twin] ? t.aug2[i] - t.aug1[i] : 0);
        chosen.forEach((f, d) => (score += t.rev[d][stageAt(f.revPoints + gem[d] + (d === inDomain ? points : 0))]));
        const add = (partial: number, value: number) => {
          if (value <= cut) return;
          best.push({ score: value, plan, full: path, partial, points });
          if (best.length >= 2 * keep) trim();
        };
        if (!points) add(-1, score);
        else for (const j of chosen[inDomain].open) {
          const s = slices[j];
          if (s.capacity > points && (s.initiallyUnlocked || s.unlockedBy.some((i) => full[i]))) add(j, score + t.ded[j] * points);
        }
      };
      const reached = new Uint8Array(slices.length);
      const connected = (path: readonly number[]) => {
        reached.fill(0);
        let count = 0;
        for (let more = true; more; ) {
          more = false;
          for (const i of path) {
            if (reached[i]) continue;
            const s = slices[i];
            if (!s.initiallyUnlocked && !s.unlockedBy.some((j) => reached[j])) continue;
            reached[i] = 1;
            count++;
            more = true;
          }
        }
        return count === path.length;
      };
      const combine = (d: number, partial: number, vessels: number, cost: number, value: number, points: number, inDomain: number) => {
        if (d === DOMAINS) {
          finish(points, inDomain, vessels);
          return;
        }
        const next = left[d + 1];
        for (const b of buckets[d]) {
          if (partial + b.partial > 1 || cost + b.cost > units) continue;
          const v = Math.min(maxVessels, vessels + b.vessels);
          const more = value + next[at(partial + b.partial, v, cost + b.cost)];
          for (let k = 0; k < b.value.length && b.value[k] + more > cut; k++) {
            const f = b.filling[k];
            // The neighbours must open what the fillings need. Circular openings are left to `connected`.
            if (d > 0) {
              const before = chosen[d - 1];
              const inner = d > 1 ? 1 << (chosen[d - 2].toNext | (f.toPrev << 2)) : ANY_PREV[f.toPrev];
              if (!(before.legal & inner)) continue;
              if (d < DOMAINS - 1) {
                if (!(f.legal & ANY_NEXT[before.toNext])) continue;
              } else {
                const first = chosen[0];
                if (!(f.legal & (1 << (before.toNext | (first.toPrev << 2)))) || !(first.legal & (1 << (f.toNext | (chosen[1].toPrev << 2))))) continue;
                const low = first.low | chosen[1].low | before.low | f.low;
                const high = first.high | chosen[1].high | before.high | f.high;
                if (!sets.some((x) => (x.low & ~low) === 0 && (x.high & ~high) === 0)) continue;
              }
            }
            chosen[d] = f;
            combine(d + 1, partial + b.partial, v, cost + b.cost, value + b.value[k], b.partial ? b.points[k] : points, b.partial ? d : inDomain);
          }
        }
      };
      searches.push({
        bound: left[0][0],
        run: () => {
          if (left[0][0] > cut) combine(0, 0, 0, 0, 0, 0, -1);
        },
      });
    }
  });
  if (!searches.length) return best;
  searches.sort((a, b) => b.bound - a.bound);
  // From the top down in growing steps until the list is full: a low first cut would walk many wheels that drop out later.
  const top = searches[0].bound;
  for (let step = FIRST_STEP; ; step *= STEP_GROWTH) {
    const from = step > MAX_STEP ? floor : Math.max(floor, top - step);
    best = [];
    cut = from;
    for (const s of searches) s.run();
    trim();
    if (best.length === keep || from === floor) return best;
  }
}
