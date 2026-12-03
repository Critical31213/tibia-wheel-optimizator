import { describe, expect, it } from 'vitest';
import { optimize, requirementPoints, revelationOptions } from '.';

const BOSS = { vocation: 'paladin' as const, points: 800, monster: null, priority: 0, context: { mode: 'boss' as const }, alternatives: 0 };
const msgs = (r: ReturnType<typeof optimize>, key: string) => (r.rationaleMsgs ?? []).filter((m) => m.key === key);

describe('D152: points and gems that would meet a requirement', () => {
  it('revelation reach carries the points it needs, with and without a grade IV RM gem', () => {
    const at = (points: number) => revelationOptions({ vocation: 'paladin', points, gems: [] })[0].stages[2];
    const far = at(600);
    expect(far.status).toBe('impossible');
    if (far.status === 'ok') throw new Error('unreachable');
    // Stage III is open at 900 points and needs an RM gem at 800 (D35 test), so the threshold lies in between.
    expect(far.points).toBeGreaterThan(800);
    expect(far.points).toBeLessThanOrEqual(900);
    expect(far.gemPoints).toBeLessThanOrEqual(800);
    expect(at(far.points!).status).toBe('ok');
    expect(at(far.points! - 1).status).not.toBe('ok');
    const near = at(800);
    expect(near.status).toBe('gem');
    if (near.status === 'gem') expect(near.points).toBe(far.points);
  });

  it('a blocked forced revelation says how many points or which gem reach it', () => {
    const r = optimize({ ...BOSS, forcedRevelations: [{ name: 'Divine Grenade', stage: 3 }] });
    expect(msgs(r, 'rationale.revelationBlocked')).toHaveLength(1);
    expect(msgs(r, 'rationale.reachGem')).toHaveLength(1);
    const need = msgs(r, 'rationale.needPoints')[0];
    expect(Number(need.params?.points)).toBeGreaterThan(800);
  });

  it('an out-of-budget forced augment reports the points it needs; requirementPoints agrees', () => {
    const tiny = optimize({ ...BOSS, points: 5, forcedSpells: ['Divine Dazzle'] });
    const need = msgs(tiny, 'rationale.needPoints');
    expect(need).toHaveLength(1);
    const pts = requirementPoints({ vocation: 'paladin', forcedSpells: ['Divine Dazzle'] }).spells['Divine Dazzle'];
    expect(need[0].params?.points).toBe(pts);
    expect(msgs(optimize({ ...BOSS, points: pts, forcedSpells: ['Divine Dazzle'] }), 'rationale.forcedImpossible')).toHaveLength(0);
    expect(msgs(optimize({ ...BOSS, points: pts - 1, forcedSpells: ['Divine Dazzle'] }), 'rationale.forcedImpossible')).toHaveLength(1);
  });

  it('forced gem vessels are met at the points requirementPoints gives; short of them the note says how many', () => {
    for (const vocation of ['knight', 'paladin'] as const) {
      const v = requirementPoints({ vocation }).vessels;
      expect(v[0]).toBe(0);
      for (let k = 1; k < v.length; k++) expect(v[k]).toBeGreaterThan(v[k - 1]);
      for (const k of [3, 6, 8]) {
        const base = { vocation, monster: null, priority: 50, alternatives: 0, minVessels: k };
        const ok = optimize({ ...base, points: v[k] });
        expect(ok.vessels.filter((x) => x.unlocked).length, `${vocation} ${k}`).toBeGreaterThanOrEqual(k);
        expect(msgs(ok, 'rationale.vesselsShort')).toHaveLength(0);
        const short = msgs(optimize({ ...base, points: v[k] - 1 }), 'rationale.vesselsShort');
        expect(short).toHaveLength(1);
        expect(Number(short[0].params?.points)).toBeGreaterThanOrEqual(v[k]);
      }
    }
  });

  it('a rotation cooldown augment counts toward the vessel points (sorcerer, 3 vessels at 225 points)', () => {
    const r = optimize({ vocation: 'sorcerer', points: 225, monster: null, priority: 50, alternatives: 0, minVessels: 3 });
    const m = msgs(r, 'rationale.vesselsShort');
    expect(m).toHaveLength(1);
    expect(Number(m[0].params?.points)).toBeGreaterThan(225);
  });
});
