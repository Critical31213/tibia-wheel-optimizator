import { describe, expect, it } from 'vitest';
import { optimize, requirementPoints, revelationOptions } from '.';

const g1 = { grade: 1 as const };
const KNIGHT = {
  vocation: 'knight' as const, points: 783, monster: null, priority: 0, context: { mode: 'hunt' as const }, alternatives: 0,
  character: { level: 833, mainSkill: 120, shielding: 120 }, meleeSkill: 'sword' as const,
  gems: [
    { id: 'lesser', quality: 'lesser' as const, basic1: { modId: 31, ...g1 }, basic2: null, supreme: null },
    { id: 'regular', quality: 'regular' as const, basic1: { modId: 39, ...g1 }, basic2: { modId: 2, ...g1 }, supreme: null },
    // Augmented Fierce Berserk: +5 % base damage
    { id: 'greater', quality: 'greater' as const, basic1: { modId: 31, ...g1 }, basic2: { modId: 0, ...g1 }, supreme: { modId: 10, ...g1 } },
  ],
  forcedSpells: ['Fierce Berserk'], forcedStage2: ['Fierce Berserk'],
  forcedRevelations: [{ name: "Executioner's Throw", stage: 1 as const }],
};

describe('D161: every equally cheap route to a forced augment', () => {
  it('takes the route through gem vessels when the owned gems make it better', () => {
    for (const searchMode of ['accurate', 'deep'] as const) {
      const r = optimize({ ...KNIGHT, searchMode });
      expect(r.convictions.filter((c) => c.name.startsWith('Augmented Fierce Berserk'))).toHaveLength(2);
      expect(r.revelations.find((x) => x.perk.name === "Executioner's Throw")!.stage).toBeGreaterThanOrEqual(1);
      expect(r.vessels.filter((v) => v.unlocked).map((v) => v.gem?.id)).toEqual(['lesser', 'regular', 'greater']);
    }
  });

  it('forced vessels: counts the cheapest route and the forced revelation', () => {
    const short = (points: number, minVessels: number) =>
      optimize({ ...KNIGHT, points, minVessels }).rationaleMsgs!.filter((m) => m.key === 'rationale.vesselsShort');
    expect(requirementPoints(KNIGHT).vessels[3]).toBe(675);
    expect(short(750, 3)).toHaveLength(0);
    expect(short(783, 4)[0].params?.points).toBe(800);
    expect(short(800, 4)).toHaveLength(0);
  });

  it('forced vessels leave the best rotation in play, not only one whose cooldown augment lies on the way', () => {
    const r = optimize({ ...KNIGHT, forcedRevelations: [], minVessels: 3 });
    expect(r.vessels.filter((v) => v.unlocked)).toHaveLength(3);
    expect(r.rotation!.spells.map((s) => s.name)).toEqual(expect.arrayContaining(['Fierce Berserk', 'Front Sweep', 'Berserk']));
  });

  it('a forced stage II is met at the points it asks for', () => {
    const need = requirementPoints(KNIGHT).spells['Fierce Berserk'];
    expect(need).toBe(625);
    const at = (points: number) => optimize({ ...KNIGHT, forcedRevelations: [], points }).convictions.filter((c) => c.name.startsWith('Augmented Fierce Berserk')).length;
    expect(at(need)).toBe(2);
    expect(revelationOptions({ ...KNIGHT, points: 750 })[0].stages[0].status).toBe('ok');
  });
});
