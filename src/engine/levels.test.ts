import { describe, expect, it } from 'vitest';
import { VOCATIONS, type OptimizerInput, type Vocation } from '../types';
import { getDamageSpell, revelationSpell } from '../data/damage';
import { getRotationPresets } from '../data/damage/rotations';
import { SPELL_LEVELS } from '../data/damage/spell-levels';
import { optimize } from './index';
import { valuationFor } from './optimizer';
import { buildSpellModel, castDamage, NO_BONUS, planFor, rotation, turnScheduler } from './spells';
import { resistParts } from './values';

const input = (vocation: Vocation, level: number, more: Partial<OptimizerInput> = {}): OptimizerInput => ({
  vocation,
  points: Math.max(0, level - 50),
  character: { level },
  monster: null,
  priority: 20,
  context: { mode: 'hunt' },
  alternatives: 0,
  ...more,
});

describe('D170: casts on whole turns', () => {
  it('a 2-turn and a 3-turn spell do not fill 5/6 of the turns', () => {
    const next = turnScheduler([{ rate: 1 / 2, turns: 2, group: 'a', spender: false }, { rate: 1 / 3, turns: 3, group: 'b', spender: false }], 0);
    const casts = [0, 0];
    for (let t = 0; t < 600; t++) {
      const i = next(t);
      if (i >= 0) casts[i]++;
    }
    expect(casts[0] + casts[1]).toBeLessThan((600 * 5) / 6);
    expect(casts[0] + casts[1]).toBeGreaterThan(600 * 0.7);
  });

  it.each(VOCATIONS)('%s: every preset keeps to its turns and cooldowns', (vocation) => {
    const plain = buildSpellModel(vocation, { mode: 'hunt' }, null, { level: 600 });
    for (const preset of getRotationPresets(vocation)) {
      const model = { ...plain, plan: planFor(plain, preset) };
      const { rates } = rotation(model, NO_BONUS);
      const busy = [...rates.values()].reduce((a, x) => a + x.rate, 0);
      expect(busy, preset.id).toBeLessThanOrEqual(1 + 1e-9);
      for (const [name, x] of rates) expect(x.rate, `${preset.id} ${name}`).toBeLessThanOrEqual(1 / x.turns! + 1 / 720);
    }
  });
});

describe('D170: fillers', () => {
  it('a preset with empty turns casts other preset spells, a custom rotation does not', () => {
    const plain = buildSpellModel('druid', { mode: 'hunt' }, null, { level: 600 });
    const forks = getRotationPresets('druid').find((p) => p.id === 'ed-forks')!;
    const busy = (preset: typeof forks) => rotation({ ...plain, plan: planFor(plain, preset) }, NO_BONUS).rates;
    const filled = busy(forks);
    expect([...filled].filter(([, x]) => x.filler).map(([n]) => n)).toEqual([expect.stringMatching(/Wave$/)]);
    const own = busy({ ...forks, id: 'custom' });
    expect([...own.keys()].sort()).toEqual([...filled].filter(([, x]) => !x.filler).map(([n]) => n).sort());
    const sum = (m: typeof own) => [...m.values()].reduce((a, x) => a + x.rate, 0);
    expect(sum(filled)).toBeGreaterThan(sum(own) + 0.2);
  });

  it('never fills with a shield spell for a knight without a shield', () => {
    const r = optimize(input('knight', 60, { rotationId: 'ek-mas' }));
    expect(r.rotation!.spells.map((s) => s.name)).not.toContain('Shield Slam');
  });
});

describe('D171: spell levels', () => {
  it('names known spells only', () => {
    for (const name of Object.keys(SPELL_LEVELS)) if (getDamageSpell(name)) expect(getDamageSpell(name)!.name).toBe(name);
    for (const v of VOCATIONS) for (const p of getRotationPresets(v)) for (const s of p.spells) if (!revelationSpell(s.name)) expect(SPELL_LEVELS[s.name], s.name).toBeGreaterThan(0);
  });

  it.each(VOCATIONS)('%s casts only spells of the level', (vocation) => {
    for (const mode of ['hunt', 'boss'] as const)
      for (const level of [60, 85, 110, 150]) {
        const r = optimize(input(vocation, level, { context: { mode } }));
        expect(r.rotation!.spells.length, `${mode} ${level}`).toBeGreaterThan(0);
        for (const s of r.rotation!.spells) if (!s.fromRevelation) expect(SPELL_LEVELS[s.name] ?? 0, `${mode} ${level} ${s.name}`).toBeLessThanOrEqual(level);
      }
  });

  it('low-level presets stop when the main spells unlock', () => {
    for (const [vocation, id, last] of [['knight', 'ek-low', 89], ['monk', 'em-low', 119]] as const) {
      const low = optimize(input(vocation, last, { rotationId: id, priority: 0 }));
      expect(optimize(input(vocation, last, { priority: 0 })).combat!.built.dps).toBeGreaterThanOrEqual(low.combat!.built.dps - 0.01);
      for (const level of [last + 1, last + 50, 400]) expect(optimize(input(vocation, level)).rotation!.presetId).not.toBe(id);
    }
  });

  it('a chosen rotation says which spells are too high', () => {
    const r = optimize(input('sorcerer', 100, { rotationId: 'ms-gfw-echo' }));
    expect(r.rotation!.spells.map((s) => s.name)).not.toContain('Death Echo');
    expect(r.rationaleMsgs!.find((m) => m.key === 'rationale.rotationLocked')?.params?.spells).toBe('Death Echo');
    expect(r.rationaleMsgs!.some((m) => m.key === 'rationale.excluded')).toBe(false);
    const m = buildSpellModel('sorcerer', { mode: 'hunt' }, null, { level: 100 });
    expect(m.locked!.get('Death Echo')).toBe(120);
    expect(castDamage(m, m.spells.get('Great Fire Wave')!, NO_BONUS)).toBeGreaterThan(0);
  });
});

describe('D172: mana drain', () => {
  it('protection from it adds no survivability and does not dilute the other elements', () => {
    const v = valuationFor(input('knight', 300));
    expect(resistParts({ ...v, incoming: { fire: 0.5, manaDrain: 0.5 } }, 'manaDrain', 10).def).toBe(0);
    expect(resistParts({ ...v, incoming: { fire: 0.5, manaDrain: 0.5 } }, 'fire', 10).def).toBeCloseTo(resistParts({ ...v, incoming: { fire: 1 } }, 'fire', 10).def);
  });
});

describe('D173: the gain compares with the best rotation without a wheel', () => {
  it('a druid baseline is no weaker than any preset without a wheel', () => {
    const r = optimize(input('druid', 200));
    for (const p of getRotationPresets('druid')) {
      const bare = optimize(input('druid', 200, { points: 0, rotationId: p.id, stances: r.stances }));
      expect(r.combat!.empty.dps, p.id).toBeGreaterThanOrEqual(bare.combat!.built.dps - 0.01);
    }
  });
});
