import { describe, expect, it } from 'vitest';
import { getMonsterById } from '../data';
import { optimize } from './index';
import { valuationFor } from './optimizer';
import { clearTime, comparePulls, profile } from './pulls';
import { NO_BONUS, rotation } from './spells';
import type { OptimizerInput } from '../types';

const input: OptimizerInput = { vocation: 'paladin', monster: getMonsterById('dragolisk')!, points: 850, priority: 50, context: { mode: 'hunt' } };
const model = valuationFor(input).model;
const plan = { model, rot: rotation(model, NO_BONUS), wr: NO_BONUS, ehp: 10000 };

describe('pull scenarios', () => {
  it('discards overkill and limits secondary hits to living targets', () => {
    const p = { ...profile(plan), auto: 4000, autoTargets: 4, charm: 0, schedule: () => ({ casts: [], next: () => undefined }) };
    expect(clearTime(p, 5, 100, 1, 2, 0)).toBe(4);
    expect(clearTime(p, 5, 100, 0.5, 2, 0)).toBe(6);
    expect(clearTime({ ...p, auto: 0 }, 5, 100, 1, 2, 0)).toBe(Infinity);
  });
  it('credits ties to both and respects defense priority', () => {
    const tie = comparePulls([plan, plan], 50, 2000);
    expect(tie).toHaveLength(2);
    expect(tie[0]).toMatchObject({ samples: 135, wins: 0, ties: 135, loss: 0 });
    expect(tie[0]).toEqual(tie[1]);
    expect(comparePulls([plan, { ...plan, ehp: 11000 }], 100, 2000)[1].wins).toBe(135);
  });
  it('compares actual alternatives only in deep hunts with monster data', () => {
    const deep = optimize({ ...input, searchMode: 'deep', alternatives: 3 });
    expect(deep.pulls?.samples).toBe(135);
    expect(deep.pullOptions?.map(o => o.code).sort()).toEqual(deep.alternatives?.map(a => a.result.plannerCode).sort());
    expect(optimize(input).pulls).toBeUndefined();
    expect(comparePulls([{ ...plan, model: { ...model, monsters: [] } }, plan], 50, 2000)).toEqual([]);
  });
});
