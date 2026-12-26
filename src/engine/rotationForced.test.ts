import { describe, expect, it } from 'vitest';
import { optimize } from '.';

const HUNT = { monster: null, priority: 0, context: { mode: 'hunt' as const }, alternatives: 0 };
type Result = ReturnType<typeof optimize>;
const augs = (r: Result, name: string) => r.convictions.filter((c) => c.name.startsWith(`Augmented ${name}`)).length;
const keys = (r: Result) => (r.rationaleMsgs ?? []).map((m) => m.key);
const warned = (r: Result) => (r.rotation?.warnings ?? []).map((w) => w.msg.key);
const spellsOf = (r: Result, key: string) => r.rationaleMsgs?.find((m) => m.key === key)?.params?.spells;

describe('D166: an augment that is both forced and needed by the rotation', () => {
  it.each([
    ['knight', 'ek-mas', 'Groundshaker', 400],
    ['sorcerer', 'ms-gfw-echo', 'Death Echo', 400],
    ['druid', 'ed-forks', 'Forked Glacier', 700],
  ] as const)('%s %s: forcing %s at the stage the rotation takes anyway changes nothing', (vocation, rotationId, spell, points) => {
    const plain = optimize({ vocation, points, rotationId, ...HUNT });
    const forced = optimize({ vocation, points, rotationId, ...HUNT, forcedSpells: [spell] });
    expect(forced.allocation).toEqual(plain.allocation);
    expect(forced.combat!.built.dps).toBe(plain.combat!.built.dps);
  });

  it('a forced stage I is taken when only the stage II of the rotation is out of budget', () => {
    const r = optimize({ vocation: 'monk', points: 150, rotationId: 'em-tfb', ...HUNT, forcedSpells: ['Thousand Fist Blows'] });
    expect(augs(r, 'Thousand Fist Blows')).toBe(1);
    expect(keys(r)).not.toContain('rationale.forcedImpossible');
    expect(warned(r)).toContain('rationale.rotationCooldownMissing');
    expect(spellsOf(r, 'rationale.rotationCooldownMissing')).toBe('Thousand Fist Blows II');
  });

  it('a forced stage II out of budget keeps the stage I the rotation needs', () => {
    const input = { vocation: 'knight' as const, points: 300, rotationId: 'ek-mas', ...HUNT };
    const r = optimize({ ...input, forcedSpells: ['Groundshaker'], forcedStage2: ['Groundshaker'] });
    expect(augs(r, 'Groundshaker')).toBe(1);
    expect(spellsOf(r, 'rationale.forcedImpossible')).toBe('Groundshaker II');
    expect(warned(r)).toEqual([]);
    expect(r.allocation).toEqual(optimize(input).allocation);
  });

  it('the auto pick does not take a rotation whose cooldown augment is out of budget', () => {
    const r = optimize({ vocation: 'monk', points: 300, ...HUNT, forcedSpells: ['Thousand Fist Blows'] });
    expect(augs(r, 'Thousand Fist Blows')).toBeGreaterThanOrEqual(1);
    expect(warned(r)).not.toContain('rationale.rotationCooldownMissing');
  });
});

describe('D166: a forced augment the rotation has no use for', () => {
  const knight = { vocation: 'knight' as const, points: 783, ...HUNT, forcedSpells: ['Groundshaker'] };

  it('is reported when the rotation does not cast the spell', () => {
    expect(warned(optimize({ ...knight, rotationId: 'ek-min' }))).toEqual(['rationale.forcedUnused']);
    expect(warned(optimize({ ...knight, rotationId: 'ek-mas' }))).toEqual([]);
  });

  it('is not reported for utility and healing spells, or when a spell of the same augment is cast', () => {
    expect(warned(optimize({ ...knight, rotationId: 'ek-min', forcedSpells: ['Intense Wound Cleansing'] }))).toEqual([]);
    expect(warned(optimize({ vocation: 'paladin', points: 783, ...HUNT, forcedSpells: ['Divine Dazzle'] }))).toEqual([]);
    expect(warned(optimize({ vocation: 'sorcerer', points: 1000, rotationId: 'ms-gfw-echo', ...HUNT, forcedSpells: ['Rage of the Skies'] }))).toEqual([]);
  });
});
