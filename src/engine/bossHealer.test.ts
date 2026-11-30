import { describe, expect, it } from 'vitest';
import type { FightContext } from '../types';
import { optimize } from './index';
import { valuationFor } from './optimizer';
import { augmentParts, supremeModParts } from './values';
import { getEngineWheel } from './wheel/build';

const ctx = (mode: FightContext['mode']): FightContext => ({ mode });
const druid = getEngineWheel('druid');
const tile = (name: string) => druid.slices.find((s) => s.tile.conviction.name === name)!.tile;
const facts = { stages: [1, 1, 1, 1], revPoints: [300, 300, 300, 300], wheelEffects: new Map() };

describe('D146: a druid in a boss fight is valued as the team healer', () => {
  it('team heal augments and healing gems count only in boss mode', () => {
    const hunt = valuationFor({ vocation: 'druid', points: 850, monster: null, context: ctx('hunt') });
    const boss = valuationFor({ vocation: 'druid', points: 850, monster: null, context: ctx('boss') });
    for (const n of ['Augmented Heal Friend', 'Augmented Mass Healing']) {
      expect(augmentParts(boss, tile(n))[0].def).toBeGreaterThan(5 * augmentParts(hunt, tile(n))[0].def);
    }
    const gem = druid.supremeMods.find((m) => m.name === 'Augmented Heal Friend')!;
    expect(supremeModParts(hunt, druid.revelations, facts, gem, 4).def).toBe(0);
    expect(supremeModParts(boss, druid.revelations, facts, gem, 4).def).toBeGreaterThan(5);
  });

  it('the boss build takes the team heal augments; pure damage priority and other vocations are unchanged', () => {
    const names = (r: ReturnType<typeof optimize>) =>
      Object.keys(r.allocation).map((k) => druid.slices.find((s) => s.tile.tileName === k)!.tile.conviction.name);
    const boss = names(optimize({ vocation: 'druid', points: 850, monster: null, priority: 50, context: ctx('boss') }));
    expect(boss.filter((n) => n === 'Augmented Mass Healing')).toHaveLength(2);
    expect(boss).toContain('Augmented Heal Friend');
    const dmg = names(optimize({ vocation: 'druid', points: 850, monster: null, priority: 0, context: ctx('boss') }));
    expect(dmg).not.toContain('Augmented Heal Friend');
    const ms = valuationFor({ vocation: 'sorcerer', points: 850, monster: null, context: ctx('boss') });
    const msGem = getEngineWheel('sorcerer').supremeMods.find((m) => m.category === 'augHealing');
    if (msGem) expect(supremeModParts(ms, getEngineWheel('sorcerer').revelations, facts, msGem, 4).def).toBe(0);
  });
});
