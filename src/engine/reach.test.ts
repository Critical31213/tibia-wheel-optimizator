import { describe, expect, it } from 'vitest';
import { optimize, requirementPoints, revelationOptions } from '.';
import { getEngineWheel, RM_SLICE_POINTS } from './wheel/build';
import { cheapestFill } from './wheel/reach';

const wheel = getEngineWheel('knight');

/** Calls `visit` for every legal set of full slices up to `limit` points. */
function everyFill(limit: number, visit: (full: readonly boolean[], cost: number) => void) {
  const { slices } = wheel;
  const full = slices.map(() => false);
  const walk = (cost: number, closed: ReadonlySet<number>) => {
    visit(full, cost);
    const skip = new Set(closed);
    for (const s of slices) {
      if (full[s.idx] || skip.has(s.idx) || cost + s.capacity > limit || !(s.initiallyUnlocked || s.unlockedBy.some((j) => full[j]))) continue;
      full[s.idx] = true;
      walk(cost + s.capacity, skip);
      full[s.idx] = false;
      skip.add(s.idx);
    }
  };
  walk(0, new Set());
}

describe('D162: exact fewest points', () => {
  it('matches the cheapest of all legal wheels up to 650 points', () => {
    const LIMIT = 650;
    const augs = wheel.slices.filter((s) => s.kind === 'augment' && s.twin > s.idx);
    const queries = augs.flatMap((a, k) =>
      [0, 2, 3].map((vessels) => ({ slices: k % 2 ? [a.idx, a.twin] : [a.idx], vessels, domain: k % 4, need: [0, 250, 500][(k + vessels) % 3], min: Infinity })),
    );
    everyFill(LIMIT, (full, cost) => {
      const points = [0, 0, 0, 0];
      const room = [0, 0, 0, 0];
      let vessels = 0;
      for (const s of wheel.slices) {
        if (full[s.idx]) {
          points[s.domainIdx] += s.capacity + (s.kind === 'rm' ? RM_SLICE_POINTS : 0);
          if (s.kind === 'vessel') vessels++;
        } else if (s.initiallyUnlocked || s.unlockedBy.some((j) => full[j])) room[s.domainIdx] = Math.max(room[s.domainIdx], s.capacity);
      }
      for (const q of queries) {
        if (vessels < q.vessels || !q.slices.every((i) => full[i])) continue;
        const missing = Math.max(0, q.need - points[q.domain]);
        if (missing <= room[q.domain] || missing === 0) q.min = Math.min(q.min, cost + missing);
      }
    });
    let checked = 0;
    for (const q of queries) {
      const { cost } = cheapestFill(wheel, [q.slices], { vessels: q.vessels, points: () => [0, 1, 2, 3].map((d) => (d === q.domain ? q.need : 0)) });
      if (q.min <= LIMIT) checked++;
      if (q.min <= LIMIT || cost <= LIMIT) expect(cost, JSON.stringify(q)).toBe(q.min);
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('routes are legal and cost the stated points', () => {
    const x = cheapestFill(wheel, [[]], { vessels: 3 });
    expect(x.routes.length).toBeGreaterThan(0);
    for (const route of x.routes) {
      expect(route.reduce((a, i) => a + wheel.slices[i].capacity, 0)).toBe(x.cost);
      route.forEach((i, k) => {
        const s = wheel.slices[i];
        expect(s.initiallyUnlocked || s.unlockedBy.some((j) => route.slice(0, k).includes(j))).toBe(true);
      });
    }
  });

  it('two forced augments share their way: Fierce Berserk II with Groundshaker II needs 800 points', () => {
    const both = ['Fierce Berserk', 'Groundshaker'];
    const input = { vocation: 'knight' as const, forcedSpells: both, forcedStage2: both };
    expect(Math.max(...Object.values(requirementPoints(input).spells))).toBe(800);
    const r = optimize({ ...input, points: 800, monster: null, priority: 0, alternatives: 0 });
    expect(r.rationaleMsgs!.some((m) => m.key === 'rationale.forcedImpossible')).toBe(false);
  });
});

it('D163: forcing the number of gem vessels the build already has does not cost damage', () => {
  const base = { vocation: 'knight' as const, points: 1400, monster: null, priority: 0, context: { mode: 'boss' as const }, alternatives: 0 };
  const free = optimize(base);
  const minVessels = free.vessels.filter((v) => v.unlocked).length;
  expect(minVessels).toBeGreaterThan(0);
  expect(optimize({ ...base, minVessels }).offenseScore).toBeGreaterThan(free.offenseScore * 0.97);
});

it('D164: a Revelation Mastery gem the forced stage depends on keeps its gem vessel', () => {
  for (const vocation of ['knight', 'paladin', 'sorcerer', 'druid', 'monk'] as const) {
    const w = getEngineWheel(vocation);
    const mods = w.supremeMods.filter((m) => m.category === 'augDamage' || m.category === 'augCrit').slice(0, 4);
    const greater = (id: string, modId: number) => ({ id, quality: 'greater' as const, basic1: null, basic2: null, supreme: { modId, grade: 4 as const } });
    for (const rev of w.revelations) {
      const rm = w.supremeMods.find((m) => m.category === 'revelationMastery' && m.revelation === rev.data.name)!;
      const gems = [greater('rm', rm.id), ...mods.map((m, k) => greater(`x${k}`, m.id))];
      const input = { vocation, points: 900, monster: null, priority: 0, alternatives: 0, gems };
      if (revelationOptions(input)[rev.domainIdx].stages[1].status !== 'ok') continue;
      const r = optimize({ ...input, forcedRevelations: [{ name: rev.data.name, stage: 2 }] });
      expect(r.revelations.find((x) => x.perk.name === rev.data.name)!.stage, `${vocation} ${rev.data.name}`).toBeGreaterThanOrEqual(2);
    }
  }
});
