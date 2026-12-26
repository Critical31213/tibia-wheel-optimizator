/**
 * D165: the best wheels of a small budget by the search tables, found by walking every legal set of full slices once.
 * Several rotation plans are scored in the same walk.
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
  /** Full slices in unlock order. */
  full: number[];
  /** Partly filled slice (-1: none) and its points. */
  partial: number;
  points: number;
}

/** Branches with less free budget than this are walked without an upper bound (computing it costs more than it saves). */
const BOUND_FROM = 100;

/** The `keep` best wheels per scoring that spend the whole budget and score above `floor`, best first. */
export function bestWheels(wheel: EngineWheel, budget: number, scorings: readonly WheelScoring[], keep: number, floor = -Infinity): ScoredWheel[][] {
  const { slices } = wheel;
  const n = slices.length;
  const cap = Int32Array.from(slices, (s) => s.capacity);
  const dom = Int32Array.from(slices, (s) => s.domainIdx);
  const isVessel = slices.map((s) => s.kind === 'vessel');
  const revPts = Int32Array.from(slices, (s) => s.capacity + (s.kind === 'rm' ? RM_SLICE_POINTS : 0));
  const unlocks: number[][] = slices.map(() => []);
  for (const s of slices) for (const j of s.unlockedBy) unlocks[j].push(s.idx);
  const maxCap = Math.max(...cap);
  const maxPoints = REVELATION_THRESHOLDS[REVELATION_THRESHOLDS.length - 1];
  const stageOf = Uint8Array.from({ length: maxPoints + 1 }, (_, x) => stageFor(x));
  const maxVessels = wheel.vesselStates - 1;

  const plans = scorings.map((t) => {
    const single = Float64Array.from(slices, (s, i) => t.ded[i] * cap[i] + (s.kind === 'augment' ? t.aug1[i] : s.kind === 'vessel' || s.kind === 'rm' ? 0 : t.conv[i]));
    /** Gain of a slice whose twin is already full: the pair counts stage I of its first slice and stage II of its second. */
    const second = Float64Array.from(slices, (s, i) => (s.kind === 'augment' && s.twin >= 0 ? t.ded[i] * cap[i] + t.aug1[Math.min(i, s.twin)] + t.aug2[Math.max(i, s.twin)] - t.aug1[s.twin] : single[i]));
    // Upper bound of a slice's value per point, whatever else is filled.
    const most = Float64Array.from(slices, (_, i) => Math.max(single[i] / cap[i], second[i] / cap[i], t.ded[i], 0));
    const dedMost = Math.max(0, ...Array.from(t.ded));
    const byDensity = slices.map((s) => s.idx).sort((a, b) => most[b] - most[a]);
    // Best revelation value per domain for at most x revelation points, with the most gem points any vessel count gives.
    const gemMost = [0, 1, 2, 3].map((d) => Math.max(...t.gemRm.map((g) => g[d])));
    // Best vessel value for at most k vessels.
    const vesselMost = Float64Array.from(t.vessel, (_, k) => Math.max(...Array.from(t.vessel).slice(0, k + 1)));
    return {
      t,
      single,
      most,
      byDensity,
      gemMost,
      vesselMost,
      second,
      dedMost,
      sum: new Float64Array(n + 1),
      best: [] as ScoredWheel[],
      cut: floor,
    };
  });

  const full = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const path: number[] = [];
  const points = [0, 0, 0, 0];
  let vessels = 0;

  type Plan = (typeof plans)[number];
  const score = (active: readonly Plan[], front: readonly number[], left: number) => {
    const depth = path.length;
    const v = Math.min(vessels, maxVessels);
    let open = false;
    if (left > 0) {
      for (const j of front) if (!full[j] && cap[j] > left) open = true;
      if (!open) return;
    }
    for (const p of active) {
      const { t } = p;
      const gem = t.gemRm[v];
      let base = p.sum[depth] + t.vessel[v];
      const stages = [0, 0, 0, 0];
      let missing = -1;
      let short = 0;
      for (let d = 0; d < 4; d++) {
        const s = (stages[d] = stageOf[Math.min(maxPoints, points[d] + gem[d])]);
        base += t.rev[d][s];
        if (s < t.minStages[d]) {
          short++;
          missing = d;
        }
      }
      // The partial slice can only raise the stage of its own domain.
      if (short > 1 || (short && !left)) continue;
      if (!left) {
        if (base > p.cut && t.sets.some((set) => set.every((i) => full[i]))) add(p, base, -1, 0);
        continue;
      }
      let checked = false;
      for (const j of front) {
        if (full[j] || cap[j] <= left) continue;
        const d = dom[j];
        const after = stageOf[Math.min(maxPoints, points[d] + gem[d] + left)];
        if (short && (d !== missing || after < t.minStages[d])) continue;
        const x = base + t.ded[j] * left + t.rev[d][after] - t.rev[d][stages[d]];
        if (x <= p.cut) continue;
        if (!checked && !t.sets.some((set) => set.every((i) => full[i]))) break;
        checked = true;
        add(p, x, j, left);
      }
    }
  };
  const add = (p: Plan, value: number, partial: number, pts: number) => {
    p.best.push({ score: value, full: path.slice(), partial, points: pts });
    if (p.best.length >= 4 * keep) trim(p);
  };
  const trim = (p: Plan) => {
    p.best.sort((a, b) => b.score - a.score);
    p.best.length = Math.min(p.best.length, keep);
    if (p.best.length === keep) p.cut = p.best[keep - 1].score;
  };

  const minVesselCap = Math.min(...slices.filter((s) => s.kind === 'vessel').map((s) => s.capacity));
  /** Fewest wheel points that give domain `d` x more revelation points: each Revelation Mastery slice adds its bonus. */
  const revCost = [0, 1, 2, 3].map((d) => {
    const rm = slices.filter((s) => s.kind === 'rm' && s.domainIdx === d).map((s) => s.capacity).sort((a, b) => a - b);
    return Int32Array.from({ length: maxPoints + 1 }, (_, x) => {
      let paid = 0;
      return Math.min(x, ...rm.map((c, k) => Math.max((paid += c), x - (k + 1) * RM_SLICE_POINTS)));
    });
  });
  /** Best total value of the revelation stages of domains `d` and up that `left` more points can reach. */
  const revBound = (p: Plan, d: number, left: number): number => {
    if (d === 4) return 0;
    const rev = p.t.rev[d];
    const have = Math.min(maxPoints, points[d] + p.gemMost[d]);
    const now = stageOf[have];
    const rest = revBound(p, d + 1, left);
    let best = -Infinity;
    // Fewer gem points than assumed can leave a lower stage.
    for (let k = 0; k <= now; k++) best = Math.max(best, rev[k] + rest);
    for (let k = now; k < REVELATION_THRESHOLDS.length; k++) {
      const cost = revCost[d][REVELATION_THRESHOLDS[k] - have];
      if (cost > left) break;
      if (rev[k + 1] + rest > best) best = Math.max(best, rev[k + 1] + revBound(p, d + 1, left - cost));
    }
    return best;
  };
  /** Slices left empty in the current branch. */
  const closed = new Uint8Array(n);
  /** Whether plan `p` can still beat its cut with `left` more points. */
  const promising = (p: Plan, left: number) => {
    let bound = p.sum[path.length] + p.vesselMost[Math.min(maxVessels, vessels + Math.floor(left / minVesselCap))] + revBound(p, 0, left);
    let room = left;
    for (const i of p.byDensity) {
      if (room <= 0 || p.most[i] <= p.dedMost) break;
      if (full[i] || closed[i]) continue;
      const take = Math.min(room, cap[i]);
      bound += p.most[i] * take;
      room -= take;
    }
    // The rest at the best dedication: the partial slice may be one the branch leaves empty.
    bound += room * p.dedMost;
    return bound > p.cut;
  };

  // `front`: available slices; those before `from` are left empty in this branch, so every set is met once.
  const walk = (plansLeft: readonly Plan[], front: number[], from: number, cost: number) => {
    const left = budget - cost;
    const active = left >= BOUND_FROM ? plansLeft.filter((p) => promising(p, left)) : plansLeft;
    if (!active.length) return;
    if (left < maxCap) score(active, front, left);
    const depth = path.length;
    for (let a = from; a < front.length; a++) {
      const i = front[a];
      if (cap[i] > left) continue;
      const twin = slices[i].twin;
      const paired = twin >= 0 && full[twin];
      for (const p of active) p.sum[depth + 1] = p.sum[depth] + (paired ? p.second[i] : p.single[i]);
      const next = front.slice();
      for (const j of unlocks[i]) if (!seen[j]) {
        seen[j] = 1;
        next.push(j);
      }
      full[i] = 1;
      path.push(i);
      points[dom[i]] += revPts[i];
      if (isVessel[i]) vessels++;
      walk(active, next, a + 1, cost + cap[i]);
      if (isVessel[i]) vessels--;
      points[dom[i]] -= revPts[i];
      path.pop();
      full[i] = 0;
      for (let k = front.length; k < next.length; k++) seen[next[k]] = 0;
      closed[i] = 1;
    }
    for (let a = from; a < front.length; a++) closed[front[a]] = 0;
  };
  const start = slices.filter((s) => s.initiallyUnlocked).map((s) => s.idx);
  for (const i of start) seen[i] = 1;
  walk(plans, start, 0, 0);
  for (const p of plans) trim(p);
  return plans.map((p) => p.best);
}
