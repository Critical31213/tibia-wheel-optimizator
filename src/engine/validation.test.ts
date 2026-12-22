import { describe, expect, it } from 'vitest';
import { getMonsterById, loadMonsterData } from '../lib/api';
import { VOCATIONS, type OptimizerInput, type OwnedGem } from '../types';
import { optimize } from './index';
import { getEngineWheel } from './wheel/build';

const base: OptimizerInput = { vocation: 'knight', monster: null, points: 600, priority: 0, context: { mode: 'hunt' } };

describe('D158: alternatives never weaken the main build', () => {
  it.each(VOCATIONS.flatMap((v) => [150, 450, 750, 950].map((points) => [v, points] as const)))('%s, %i points: main damage at priority 0', async (vocation, points) => {
    await loadMonsterData();
    const monster = getMonsterById('demon')!;
    const input: OptimizerInput = { ...base, vocation, points, character: { level: points + 50 }, monster };
    const alone = optimize({ ...input, alternatives: 0 });
    const main = optimize({ ...input, alternatives: 3 });
    const damage = (r: typeof alone) => r.combat!.built.dps * (1 + (r.wheelEffect!.other ?? 0) / 100);
    expect(damage(main)).toBeGreaterThanOrEqual(damage(alone) * 0.999);
    for (const a of main.alternatives!) expect(a.relativeScore).toBeLessThanOrEqual(100);
  });
});

describe('D159: Harmony in the boss rotation', () => {
  const spenders = ['Sweeping Takedown', 'Spiritual Outburst', 'Devastating Knockout', 'Greater Tiger Clash', 'Forceful Uppercut'];
  it.each([150, 450, 950, 1250])('%i points: enough builders for every spender, and the turn simulation agrees', (points) => {
    for (const [stance, need] of [['Virtue of Justice', 5], ['Virtue of Harmony', 4]] as const) {
      const r = optimize({ ...base, vocation: 'monk', points, context: { mode: 'boss' }, alternatives: 0, stances: [stance] });
      const spells = r.rotation!.spells.filter((s) => s.damage);
      const sum = (on: boolean) => spells.filter((s) => spenders.includes(s.name) === on).reduce((a, s) => a + s.ratio, 0);
      expect(sum(true)).toBeGreaterThan(0);
      expect(sum(true) * need).toBeLessThanOrEqual(sum(false) + 0.5);
      const { simulation, dps } = r.combat!.built;
      expect(simulation.damage / simulation.seconds / dps).toBeGreaterThan(0.85);
    }
  });
});

describe('D160: life leech per second', () => {
  const leech = getEngineWheel('knight').supremeMods.find((m) => m.name === 'Life Leech')!;
  const dodge = getEngineWheel('knight').supremeMods.find((m) => m.name === 'Dodge')!;
  const withGem = (modId: number) => {
    const gems: OwnedGem[] = [{ id: 'a', quality: 'greater', basic1: null, basic2: null, supreme: { modId, grade: 4 } }];
    return optimize({ ...base, points: 4000, character: { level: 1500 }, gems, alternatives: 0 }).combat!.built;
  };
  it('counts a placed Life Leech gem', () => {
    const plain = withGem(dodge.id);
    const built = withGem(leech.id);
    expect(built.dps).toBeCloseTo(plain.dps, 6);
    // Knight on a full wheel: 50 % imbuements + the wheel's leech slices, then +3 pp from the gem.
    const wheelLeech = getEngineWheel('knight').slices.reduce((a, s) => a + (s.kind === 'lifeLeech' ? (s.tile.conviction.numericValue ?? 0) : 0), 0);
    expect(built.lifePerSecond / plain.lifePerSecond).toBeCloseTo((50 + wheelLeech + leech.values[3]!) / (50 + wheelLeech), 3);
  });
  it('counts an augment that adds life leech to its spell', () => {
    const input: OptimizerInput = { ...base, vocation: 'paladin', points: 4000, character: { level: 1500 }, alternatives: 0, rotationId: 'rp-caldera-ethereal' };
    const { lifePerSecond, dps } = optimize(input).combat!.built;
    const other = optimize({ ...input, excludedSpells: ['Ethereal Barrage'] }).combat!.built;
    expect(lifePerSecond / dps).toBeGreaterThan(other.lifePerSecond / other.dps);
  });
});
