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
    const r = optimize({ vocation: 'sorcerer', points: 225, monster: null, priority: 50, alternatives: 0, minVessels: 3, rotationId: 'ms-gfw-echo' });
    const m = msgs(r, 'rationale.vesselsShort');
    expect(m).toHaveLength(1);
    expect(Number(m[0].params?.points)).toBeGreaterThan(225);
  });

  it('D153: a forced revelation stage is checked together with the forced augments', () => {
    const input = { vocation: 'sorcerer' as const, monster: null, priority: 0, alternatives: 0, character: { level: 1000 }, forcedSpells: ['Energy Wave', 'Death Echo'], forcedStage2: ['Energy Wave', 'Death Echo'] };
    const bm = (points: number) => revelationOptions({ ...input, points, gems: [] })[0].stages[1];
    expect(revelationOptions({ vocation: 'sorcerer', points: 874, gems: [] })[0].stages[1].status).toBe('ok');
    const r = bm(874);
    // D162: the exact cost leaves it one Revelation Mastery gem short.
    expect(r).toMatchObject({ status: 'gem' });
    const need = r.status === 'ok' ? 0 : r.points!;
    expect(bm(need).status).toBe('ok');
    const forced = { ...input, forcedRevelations: [{ name: 'Beam Mastery', stage: 2 as const }] };
    const short = optimize({ ...forced, points: need - 1 });
    expect(msgs(short, 'rationale.revelationBlocked')).toHaveLength(1);
    expect(msgs(short, 'rationale.needPoints')[0].params?.points).toBe(need);
    const ok = optimize({ ...forced, points: need });
    expect(ok.revelations.find((x) => x.perk.name === 'Beam Mastery')!.stage).toBeGreaterThanOrEqual(2);
    expect(msgs(ok, 'rationale.revelationMissed')).toHaveLength(0);
  });
  it('D154: a slice on the path of a forced augment can be swapped (Revelation Mastery that reaches no stage vs a gem vessel)', () => {
    const greater = { id: 'g3', quality: 'greater' as const, basic1: { modId: 31, grade: 4 as const }, basic2: { modId: 9, grade: 1 as const }, supreme: { modId: 29, grade: 1 as const } };
    const lesser = { id: 'g1', quality: 'lesser' as const, basic1: { modId: 31, grade: 4 as const }, basic2: null, supreme: null };
    const regular = { id: 'g2', quality: 'regular' as const, basic1: { modId: 31, grade: 4 as const }, basic2: { modId: 14, grade: 1 as const }, supreme: null };
    const r = optimize({
      vocation: 'paladin', points: 849, monster: null, priority: 0, context: { mode: 'hunt' }, alternatives: 0,
      character: { level: 899, mainSkill: 123, shielding: 108, magicLevel: 36 },
      gems: [lesser, regular, greater],
      forcedSpells: ['Divine Dazzle'], forcedStage2: ['Divine Dazzle'], excludedSpells: ['Divine Empowerment', 'Divine Grenade'],
    });
    // Divine Dazzle II is reached through QBL1 (Revelation Mastery) or QBL3 (gem vessel), both 75 points; the domain is past stage II without the mastery.
    expect(r.allocation.QBL3).toBe(75);
    expect(r.allocation.QBL1 ?? 0).toBe(0);
    expect(r.revelations.find((x) => x.perk.name === 'Divine Empowerment')!.stage).toBe(2);
  });
});
