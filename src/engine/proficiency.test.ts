import { describe, expect, it } from 'vitest';
import { MONSTERS } from '../data';
import { getWeapon, type Perk } from '../data/proficiency';
import type { OptimizerInput } from '../types';
import { runOptimizer } from './optimizer';
import { applyLoadout, choosePerks, levelOptions, loadoutCharacter, loadoutParts, type Loadout } from './proficiency';
import { buildSpellModel, castDamage, elementMultiplier, NO_BONUS, NO_MODS, rotationTotal } from './spells';

const dragonLord = MONSTERS.find((m) => m.id === 'dragon-lord')!;
const epee = getWeapon('stellar-moonsilver-epee')!;
const char = { level: 1000, mainSkill: 130, magicLevel: 12, shielding: 120 };
const lo = (perks: Perk[], weapon = epee): Loadout => ({ weapon, perks });
const knight = (mode: 'hunt' | 'boss') => buildSpellModel('knight', { mode }, mode === 'hunt' ? dragonLord : null, char);
const groundshaker = (perks: Perk[], mode: 'hunt' | 'boss' = 'hunt') => {
  const m = applyLoadout(knight(mode), lo(perks));
  return castDamage(m, m.spells.get('Groundshaker')!, NO_BONUS);
};

const input = (extra: Partial<OptimizerInput> = {}): OptimizerInput =>
  ({ vocation: 'knight', level: 1000, points: 4000, priority: 50, context: { mode: 'boss' }, monster: null, ...extra }) as OptimizerInput;

describe('weapon proficiency model (D45)', () => {
  it('adds the skill of the weapon type and shielding', () => {
    const c = loadoutCharacter({ ...char, level: 1000 }, 'knight', lo([{ kind: 'skill', value: 2, skill: 'sword' }, { kind: 'skill', value: 1, skill: 'axe' }, { kind: 'skill', value: 2, skill: 'shielding' }]));
    // specials +6 sword, perk +2 sword; the axe perk does not apply to a sword.
    expect(c.mainSkill).toBe(138);
    expect(c.shielding).toBe(122);
  });

  it('values augments, crit and damage multipliers', () => {
    const base = groundshaker([]);
    expect(groundshaker([{ kind: 'augment', value: 0.18, spell: 'Groundshaker', augment: 'baseDamage' }])).toBeGreaterThan(base * 1.1);
    expect(groundshaker([{ kind: 'augment', value: 0.09, spell: 'Groundshaker', augment: 'critChance' }])).toBeGreaterThan(base);
    expect(groundshaker([{ kind: 'critDamage', value: 0.12 }])).toBeGreaterThan(base);
    expect(groundshaker([{ kind: 'augment', value: 0.18, spell: 'Front Sweep', augment: 'baseDamage' }])).toBeCloseTo(base);
  });

  it('applies bestiary perks only while hunting the class, boss perks only in boss mode', () => {
    expect(groundshaker([{ kind: 'bestiary', value: 0.05, bestiary: 'Dragon' }])).toBeCloseTo(groundshaker([]) * 1.05);
    expect(groundshaker([{ kind: 'bestiary', value: 0.05, bestiary: 'Human' }])).toBeCloseTo(groundshaker([]));
    expect(groundshaker([{ kind: 'boss', value: 0.05 }])).toBeCloseTo(groundshaker([]));
    expect(groundshaker([{ kind: 'boss', value: 0.05 }], 'boss')).toBeCloseTo(groundshaker([], 'boss') * 1.05);
  });

  it('drops the imbuement crit on Rending Inferniarch weapons', () => {
    const rending = getWeapon('rending-inferniarch-greataxe')!;
    const plain = { ...rending, id: 'inferniarch-greataxe' };
    const dmg = (weapon: typeof rending) => {
      const m = applyLoadout(knight('boss'), lo([], weapon));
      return castDamage(m, m.spells.get('Groundshaker')!, NO_BONUS);
    };
    // Powerful Strike: 10 % × 50 % extra → ×1.05; D94: without it the character keeps its own 5 % × 10 %.
    expect(dmg(plain) / dmg(rending)).toBeCloseTo(1.05 / 1.005, 4);
  });

  it('drops the leech imbuement of Draining (life) and Siphoning (mana) weapons', () => {
    const v = { model: knight('boss'), vocation: 'knight', threat: 1, leech: 1 } as unknown as Parameters<typeof loadoutParts>[0];
    const diff = (id: string) => {
      const w = getWeapon(id)!;
      const a = loadoutParts(v, lo([], w));
      const b = loadoutParts(v, lo([], { ...w, id: 'plain' }));
      return { off: a.off - b.off, def: a.def - b.def };
    };
    // Life: one of two Powerful Vampirism items (25 pp) × leechPoint 2 (leech 1, threat 1, 50 pp assumed).
    expect(diff('draining-inferniarch-blade')).toEqual({ off: 0, def: -50 });
    const d = diff('siphoning-inferniarch-blade');
    expect(d.off).toBeCloseTo(-0.8);
    expect(d.def).toBeCloseTo(-0.4);
  });

  it('raises the rotation with flat spell damage and auto-attack perks', () => {
    const t = (perks: Perk[]) => rotationTotal(applyLoadout(knight('boss'), lo(perks)), NO_BONUS);
    expect(t([{ kind: 'spellSkillScaling', value: 0.1, skill: 'sword' }])).toBeGreaterThan(t([]));
    expect(t([{ kind: 'autoCritChance', value: 0.1 }])).toBeGreaterThan(t([]));
    expect(t([{ kind: 'autoSkillScaling', value: 0.05, skill: 'fishing' }])).toBeCloseTo(t([]));
  });

  it('scales the flat spell damage with the base-damage % like the spell (D79)', () => {
    const flat = [{ kind: 'spellSkillScaling', value: 0.1, skill: 'sword' }] as Perk[];
    const gain = (pct: number) => {
      const cast = (perks: Perk[]) => {
        const m = applyLoadout(knight('boss'), lo(perks));
        return castDamage(m, m.spells.get('Groundshaker')!, NO_BONUS, { ...NO_MODS, pct });
      };
      return cast(flat) - cast([]);
    };
    expect(gain(50) / gain(0)).toBeCloseTo(1.5, 1);
  });

  it('unlocks levels and replaces shaped slots', () => {
    const opts = levelOptions({ level: 3, shaped: [{ level: 2, replaces: 1, option: 'alphaStrike' }] }, epee);
    expect(opts.length).toBe(3);
    expect(opts[1][1]).toMatchObject({ kind: 'alphaStrike', value: 0.1 });
    expect(levelOptions({ level: 99 }, epee).length).toBe(epee.levels.length);
  });

  it('keeps manual perk choices', () => {
    const options = [[0, 5], [1, 2, 9]].map((l) => l.map((value) => ({ kind: 'attack' as const, value })));
    const score = (ch: number[]) => ch.reduce((a, c, i) => a + options[i][c].value, 0);
    expect(choosePerks(options, [], score)).toEqual([1, 2]);
    expect(choosePerks(options, [null, 0], score)).toEqual([1, 0]);
  });
});

describe('weapon choice in the optimizer (D45)', () => {
  it('leaves the build unchanged without weapons', () => {
    const a = runOptimizer(input());
    const b = runOptimizer(input({ weapons: [] }));
    expect(b.allocation).toEqual(a.allocation);
    expect(b.weapon).toBeUndefined();
  });

  it('ranks owned weapons and keeps manual perks', () => {
    const r = runOptimizer(input({
      weapons: [
        { weaponId: 'stellar-moonsilver-epee', level: 7, perks: [null, 2] },
        { weaponId: 'sanguine-cudgel', level: 7 },
        { weaponId: 'spike-sword', level: 7 },
      ].filter((w) => getWeapon(w.weaponId)),
    }));
    const w = r.weapon!;
    expect(w.ranking[0]).toBe(w.best);
    expect(w.ranking.slice(1).every((x) => x.delta <= 0.05)).toBe(true);
    if (w.best.weaponId === 'stellar-moonsilver-epee') expect(w.best.perks[1]).toBe(2);
    expect(w.reshapes.length).toBeLessThanOrEqual(3);
    expect(new Set(w.reshapes.map((x) => x.option)).size).toBe(w.reshapes.length);
  });

  it('offers no reshape when two slots are shaped, and suggests stronger unowned weapons', () => {
    const shaped = [{ level: 1, replaces: 0, option: 'alphaStrike' }, { level: 2, replaces: 0, option: 'omegaStrike' }];
    const r = runOptimizer(input({ weapons: [{ weaponId: 'sanguine-cudgel', level: 7, shaped }], suggestWeapons: true }));
    expect(r.weapon!.reshapes).toEqual([]);
    for (const s of r.weapon!.suggestions ?? []) {
      expect(s.weaponId).not.toBe('sanguine-cudgel');
      expect(s.delta).toBeGreaterThan(0);
    }
  });

  it('skips owned weapons above the character level (D150)', () => {
    const w = runOptimizer({ vocation: 'paladin', points: 834, character: { level: 884 }, priority: 0, context: { mode: 'hunt' }, monster: null, alternatives: 0, weapons: [{ weaponId: 'moonsilver-bow', level: 7 }, { weaponId: 'sanguine-bow', level: 7 }] }).weapon!;
    expect(getWeapon('moonsilver-bow')!.minLevel).toBeGreaterThan(884);
    expect(w.ranking.map((x) => x.weaponId)).toEqual(['sanguine-bow']);
  });

  it('suggests the engine perks when manual picks are worse (D56)', () => {
    const auto = runOptimizer(input({ weapons: [{ weaponId: 'sanguine-cudgel', level: 7 }] })).weapon!;
    expect(auto.better).toBeUndefined();
    const levels = getWeapon('sanguine-cudgel')!.levels;
    const perks = auto.best.perks.map((k, i) => (levels[i].length > 1 ? (k + 1) % levels[i].length : null));
    const w = runOptimizer(input({ weapons: [{ weaponId: 'sanguine-cudgel', level: 7, perks }] })).weapon!;
    expect(w.better).toBeDefined();
    expect(w.better!.delta).toBeGreaterThan(0);
    expect(w.better!.perks).not.toEqual(w.best.perks);
  });

  it('splits gains into % damage and % EHP (D55)', () => {
    const r = runOptimizer(input({ weapons: [{ weaponId: 'sanguine-cudgel', level: 7 }], suggestWeapons: true }));
    const all = [...r.gemRecommendations, ...r.upgradeRecommendations, ...r.weapon!.reshapes, ...(r.weapon!.suggestions ?? [])];
    expect(all.length).toBeGreaterThan(0);
    for (const g of all) expect(g.effect && Number.isFinite(g.effect.dmg) && Number.isFinite(g.effect.ehp)).toBe(true);
    // A gain that improves the score improves damage or EHP.
    for (const g of r.weapon!.suggestions ?? []) expect(Math.max(g.effect!.dmg, g.effect!.ehp)).toBeGreaterThan(0);
  });

  it('does not pair a two-handed weapon with the shield rotation', () => {
    const r = runOptimizer(input({ weapons: [{ weaponId: 'grand-sanguine-battleaxe', level: 7 }] }));
    expect(r.rotation?.spells.some((s) => s.name === 'Shield Slam')).toBe(false);
  });

  it('picks ammunition: storm arrows vs physical immunity, crossbow with spectral bolts vs bosses (D51)', () => {
    const weapons = ['grand-sanguine-bow', 'grand-sanguine-crossbow'].map((weaponId) => ({ weaponId, level: 7 }));
    const run = (mode: 'hunt' | 'boss', id?: string) =>
      runOptimizer(input({ vocation: 'paladin', context: { mode }, monster: id ? MONSTERS.find((m) => m.id === id)! : null, weapons })).weapon!.best;
    expect(run('hunt', 'dragon-lord')).toMatchObject({ weaponId: 'grand-sanguine-bow', ammo: 'diamond-arrow' });
    expect(run('hunt', 'burster-spectre')).toMatchObject({ weaponId: 'grand-sanguine-bow', ammo: 'firestorm-arrow' });
    expect(run('boss')).toMatchObject({ weaponId: 'grand-sanguine-crossbow', ammo: 'spectral-bolt' });
  });

  it('skips knight weapons of another melee skill and reports the auto-attack share (D51)', () => {
    const r = runOptimizer(input({ meleeSkill: 'axe', weapons: [{ weaponId: 'stellar-moonsilver-epee', level: 7 }, { weaponId: 'grand-sanguine-battleaxe', level: 7 }] }));
    expect(r.weapon!.ranking.map((x) => x.weaponId)).toEqual(['grand-sanguine-battleaxe']);
    expect(r.rotation!.autoAttack).toBeGreaterThan(0);
  });

  it('stays fast', () => {
    const t = performance.now();
    runOptimizer(input({
      context: { mode: 'hunt' },
      monster: dragonLord,
      weapons: ['stellar-moonsilver-epee', 'grand-sanguine-blade', 'grand-sanguine-battleaxe', 'sanguine-cudgel'].map((weaponId) => ({ weaponId, level: 7 })),
      suggestWeapons: true,
    }));
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('D62: weapon element in weapon spells', () => {
  it('splits knight weapon spells by the physical and elemental attack shares', () => {
    const fire = getWeapon('impaler-of-the-igniter')!;
    const base = knight('hunt');
    const phys = base.spells.get('Groundshaker')!.elem;
    const m = applyLoadout(base, lo([], fire));
    // dragon lords are immune to fire: only the physical share (25 of 51 attack) hits
    expect(m.spells.get('Groundshaker')!.elem).toBeCloseTo((phys * 25) / 51, 2);
    expect(applyLoadout(base, lo([], getWeapon('blacksteel-sword')!)).spells.get('Groundshaker')!.elem).toBeCloseTo(phys);
  });

  it('uses the monk elemental bond for weapon spells and auto attacks', () => {
    const monk = buildSpellModel('monk', { mode: 'hunt' }, dragonLord, char);
    const m = applyLoadout(monk, lo([], getWeapon('inferniarch-claws')!));
    const energy = elementMultiplier(dragonLord, 'energy');
    expect(energy).not.toBeCloseTo(elementMultiplier(dragonLord, 'physical'));
    expect(m.spells.get('Flurry of Blows')!.elem).toBeCloseTo(energy, 3);
  });
});
