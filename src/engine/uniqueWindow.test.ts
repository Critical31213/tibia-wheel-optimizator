import { describe, expect, it } from 'vitest';
import type { Monster } from '../types';
import { optimize } from './index';
import { valuationFor } from './optimizer';

const bashmu: Monster = { id: 'bashmu', name: 'Bashmu', elementModifiers: { physical: 95, holy: 110, earth: 80 }, damageTypes: ['physical'], maxDamage: 1695 };
const input = { vocation: 'paladin', points: 834, character: { level: 884, mainSkill: 123, magicLevel: 36 }, monster: bashmu, priority: 0, alternatives: 0, rotationId: 'rp-barrages' } as const;

describe('D149: unique convictions in the rotation damage window', () => {
  it('Ballistic Mastery: bow pierce on physical and holy hits (hunt), crossbow crit extra (boss)', () => {
    const v = valuationFor({ ...input, context: { mode: 'hunt' } });
    const { model, critExtra } = v.uniqueModel!(0, new Set(['Ballistic Mastery']));
    expect(critExtra).toBe(0);
    for (const n of ['Divine Barrage', 'Ethereal Barrage']) expect(model.spells.get(n)!.elem).toBeGreaterThan(v.model.spells.get(n)!.elem);
    expect(model.base).toBeGreaterThan(v.model.base);
    const boss = valuationFor({ ...input, context: { mode: 'boss' } });
    expect(boss.uniqueModel!(0, new Set(['Ballistic Mastery'])).critExtra).toBe(10);
  });

  it('a built Ballistic Mastery is in the table, not in `other`', () => {
    const r = optimize({ ...input, context: { mode: 'hunt' } });
    expect(r.stats.some((s) => s.label === 'Ballistic Mastery')).toBe(true);
    // `other` keeps only the rest (mana leech, …); Ballistic Mastery alone is worth ≈ 3–4 % here.
    expect(r.wheelEffect?.other ?? 0).toBeLessThan(2);
    expect(r.wheelEffect!.dmg).toBeGreaterThan(5);
  });
});
