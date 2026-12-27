import { describe, expect, it } from 'vitest';
import type { Monster, OptimizerInput } from '../types';
import { optimize } from '.';

const base = { monster: null, priority: 0, context: { mode: 'hunt' as const }, alternatives: 0, searchMode: 'deep' as const };

describe('D176: honest advice', () => {
  it('a recommended gem without a vessel says so and comes after the usable ones', () => {
    const r = optimize({ ...base, vocation: 'knight', points: 300 });
    const unlocked = new Set(r.vessels.filter((v) => v.unlocked).map((v) => v.quality));
    expect(r.gemRecommendations.length).toBeGreaterThan(0);
    for (const g of r.gemRecommendations) if (!g.needsVessel) expect(unlocked.has(g.quality)).toBe(true);
    const flags = r.gemRecommendations.map((g) => !!g.needsVessel);
    expect(flags).toEqual([...flags].sort((a, b) => Number(a) - Number(b)));
    expect(flags).toContain(true);
  });

  it('the found wheel compares as equal with itself', () => {
    for (const vocation of ['knight', 'paladin', 'sorcerer', 'druid', 'monk'] as const) for (const priority of [0, 75]) {
      const input: OptimizerInput = { ...base, vocation, priority, points: 300 };
      const c = optimize({ ...input, compareWith: optimize(input).allocation }).comparison!;
      expect(c, `${vocation} ${priority}`).toMatchObject({ verdict: 'equal', relative: 100 });
    }
  });

  it('a monster immune to everything gives zero shares, not NaN', () => {
    const immune: Monster = {
      id: 'immune', name: 'Immune', hitpoints: 5000, experience: 1, maxDamage: 500, damageTypes: ['physical'],
      elementModifiers: { physical: 0, fire: 0, earth: 0, energy: 0, ice: 0, holy: 0, death: 0 },
    } as unknown as Monster;
    const r = optimize({ ...base, vocation: 'monk', points: 500, monster: immune });
    for (const s of r.rotation!.spells) expect(Number.isFinite(s.share), s.name).toBe(true);
  });
});
