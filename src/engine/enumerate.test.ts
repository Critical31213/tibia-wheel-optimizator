import { describe, expect, it } from 'vitest';
import { optimize } from '.';
import type { OptimizerInput } from '../types';
import { getEngineWheel, RM_SLICE_POINTS, stageFor } from './wheel/build';
import { bestWheels, type WheelScoring } from './wheel/enumerate';

const wheel = getEngineWheel('paladin');
const { slices } = wheel;

/** Made-up but fixed slice values. */
function scoring(seed: number, over: Partial<WheelScoring> = {}): WheelScoring {
  let x = seed;
  const next = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const values = (k: number) => slices.map(() => next() * k);
  return {
    ded: values(0.02), conv: values(5), aug1: values(4), aug2: values(8),
    rev: slices.slice(0, 4).map(() => [0, 3 * next(), 6 + 3 * next(), 15 + 5 * next()]),
    vessel: Array.from({ length: wheel.vesselStates }, (_, k) => k * 2 * next()),
    gemRm: Array.from({ length: wheel.vesselStates }, (_, k) => (k >= 3 ? [150, 0, 0, 0] : [0, 0, 0, 0])),
    sets: [[]], minStages: [0, 0, 0, 0],
    ...over,
  };
}

/** Best score over every legal wheel, one slice at a time without shortcuts. */
function slowBest(budget: number, t: WheelScoring): number {
  let best = -Infinity;
  const seen = new Set<number>();
  const walk = (full: ReadonlySet<number>, cost: number, key: number) => {
    if (seen.has(key)) return;
    seen.add(key);
    const open = slices.filter((s) => !full.has(s.idx) && (s.initiallyUnlocked || s.unlockedBy.some((j) => full.has(j))));
    const left = budget - cost;
    for (const partial of left ? open.filter((s) => s.capacity > left) : [null]) {
      if (!t.sets.some((set) => set.every((i) => full.has(i)))) break;
      const points = [0, 0, 0, 0];
      let vessels = 0;
      let score = 0;
      for (const i of full) {
        const s = slices[i];
        points[s.domainIdx] += s.capacity + (s.kind === 'rm' ? RM_SLICE_POINTS : 0);
        score += t.ded[i] * s.capacity;
        if (s.kind === 'vessel') vessels++;
        else if (s.kind === 'augment') score += s.twin < i && full.has(s.twin) ? t.aug2[i] : t.aug1[i];
        else if (s.kind !== 'rm') score += t.conv[i];
      }
      if (partial) {
        points[partial.domainIdx] += left;
        score += t.ded[partial.idx] * left;
      }
      const stages = points.map((x, d) => stageFor(x + t.gemRm[vessels][d]));
      if (stages.some((x, d) => x < t.minStages[d])) continue;
      best = Math.max(best, stages.reduce((a, x, d) => a + t.rev[d][x], score + t.vessel[vessels]));
    }
    for (const s of open) if (s.capacity <= left) walk(new Set([...full, s.idx]), cost + s.capacity, key + 2 ** s.idx);
  };
  walk(new Set(), 0, 0);
  return best;
}

describe('D165: every legal wheel of a small budget', () => {
  it('finds the best wheel by the tables, also with forced slices and stages, for several plans at once', () => {
    const pair = slices.find((s) => s.kind === 'augment' && s.twin > s.idx && s.capacity <= 100)!;
    const plans = [scoring(1), scoring(2), scoring(3, { sets: [[pair.idx, pair.twin]] }), scoring(4, { minStages: [1, 0, 0, 0] })];
    for (const budget of [400, 483]) {
      const slow = plans.map((t) => slowBest(budget, t));
      plans.forEach((t, k) => {
        const found = bestWheels(wheel, budget, [t], 5);
        if (slow[k] === -Infinity) expect(found).toHaveLength(0);
        else expect(found[0].score).toBeCloseTo(slow[k], 6);
      });
      const all = bestWheels(wheel, budget, plans, 5)[0];
      expect(all.score).toBeCloseTo(Math.max(...slow), 6);
      expect(slow[all.plan]).toBeCloseTo(all.score, 6);
    }
  });

  it('a floor drops only the wheels below it', () => {
    const t = scoring(5);
    const all = bestWheels(wheel, 450, [t], 20).map((x) => x.score);
    expect(bestWheels(wheel, 450, [t], 20, all[10] - 1e-9).map((x) => x.score)).toEqual(all.slice(0, 11));
  });
});

it('D165: forcing an augment the best build already has leaves the build as good', () => {
  let checked = 0;
  for (const [vocation, points] of [['knight', 783], ['sorcerer', 783], ['paladin', 1400], ['monk', 1400]] as const) {
    const base: OptimizerInput = { vocation, points, monster: null, priority: 0, context: { mode: 'hunt' }, alternatives: 0, searchMode: 'deep' };
    const free = optimize(base);
    const all = getEngineWheel(vocation).slices;
    const full = (i: number) => free.allocation[all[i].slice.id] === all[i].capacity;
    const pair = all.find((s) => s.kind === 'augment' && s.twin > s.idx && full(s.idx) && full(s.twin));
    if (!pair) continue;
    checked++;
    const spell = pair.tile.conviction.augment!.spells[0];
    const forced = optimize({ ...base, forcedSpells: [spell], forcedStage2: [spell] });
    expect(forced.offenseScore, `${vocation} ${points} ${spell}`).toBeGreaterThanOrEqual(free.offenseScore - 1);
  }
  expect(checked).toBeGreaterThan(1);
});

it('D177: the deep search stays quick', () => {
  const inputs = (['knight', 'sorcerer', 'druid'] as const).map(
    (vocation): OptimizerInput => ({ vocation, points: 1000, monster: null, priority: 0, context: { mode: 'hunt' }, searchMode: 'deep' }),
  );
  for (const x of inputs) optimize(x);
  const times = inputs.map((x) => {
    let ms = Infinity;
    for (let k = 0; k < 2; k++) {
      const t = performance.now();
      optimize(x);
      ms = Math.min(ms, performance.now() - t);
    }
    return ms;
  });
  // About 60 to 200 ms alone; parallel test workers and shared CI runners are several times slower.
  expect(Math.max(...times)).toBeLessThan(import.meta.env.CI ? 2500 : 800);
}, 30000);
