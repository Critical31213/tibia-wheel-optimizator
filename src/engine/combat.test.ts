import { describe, expect, it } from 'vitest';
import { VOCATIONS, type OptimizerInput } from '../types';
import { optimize } from './index';
import { damageFraction, simulateTurns } from './combat';
import { valuationFor } from './optimizer';
import { NO_BONUS, rotation } from './spells';

const base: OptimizerInput = { vocation: 'paladin', monster: null, points: 600, character: { level: 650 }, priority: 50, context: { mode: 'hunt' }, alternatives: 0 };

describe('whole build evaluation', () => {
  it.each(VOCATIONS)('%s uses the same empty wheel, damage and EHP baselines', vocation => {
    const r = optimize({ ...base, vocation, compareWith: {} });
    expect(r.comparison!.effect).toEqual({ dmg: r.wheelEffect!.dmg, ehp: r.wheelEffect!.ehp });
    expect(r.comparison!.combat).toEqual(r.combat!.empty);
    expect(r.combat!.built.dps * 30).toBeCloseTo(r.rotation!.window!.total, 0);
    const sim = r.combat!.built.simulation;
    expect(sim.idle + sim.casts.reduce((n, c) => n + c.count, 0)).toBe(150);
    expect(Number.isFinite(sim.damage)).toBe(true);
    expect(sim.damage).toBeGreaterThan(0);
  });
  it('compares against the actual nonempty baseline', () => {
    const own = optimize({ ...base, points: 250 });
    const r = optimize({ ...base, compareWith: own.allocation });
    const c = r.comparison!;
    expect(c.effect.dmg).toBeCloseTo(100 * (r.combat!.built.dps / c.combat.dps - 1), 2);
    expect(c.effect.ehp).toBeCloseTo(100 * (r.combat!.built.ehp! / c.combat.ehp! - 1), 2);
  });
  it('stacks equipment and capped gems, excluding mana drain', () => {
    const v = valuationFor(base);
    expect(damageFraction({ ...v, incoming: { fire: 0.5, manaDrain: 0.5 }, resist: { fire: 20 }, gemResist: { fire: 40 } }, 10)).toBeCloseTo(0.8 * 0.7 * 0.9);
  });
  it('does not roll an auto-attack charm on skipped attacks', () => {
    const { model } = valuationFor(base);
    const test = { ...model, spells: new Map(), charms: { perHit: 100, carnage: 0, critChance: 0, critExtra: 0 } };
    expect(rotation({ ...test, autoShare: 0 }, NO_BONUS).charms).toBe(0);
    expect(rotation({ ...test, autoShare: 0.5 }, NO_BONUS).charms).toBeCloseTo(50);
  });
  it('honors shared cooldowns even for competing requested casts', () => {
    const { model } = valuationFor({ ...base, vocation: 'sorcerer' });
    const rates = new Map(["Hell's Core", 'Rage of the Skies'].map(name => [name, { perCast: 100, rate: 1 }]));
    const sim = simulateTurns(model, NO_BONUS, { rates, total: 0 }, 4);
    expect(sim.idle).toBe(1);
  });
  it.each(['fast', 'accurate', 'deep'] as const)('keeps the budget and required vessels in %s search', searchMode => {
    const r = optimize({ ...base, searchMode, minVessels: 2 });
    expect(r.pointsUsed).toBe(600);
    expect(r.vessels.filter(v => v.unlocked).length).toBeGreaterThanOrEqual(2);
  });
});
