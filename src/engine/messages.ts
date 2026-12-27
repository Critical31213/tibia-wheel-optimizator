/**
 * Translatable engine messages. The UI looks up `engine.<key>` and fills `{param}` placeholders;
 * the English templates below are the source of truth and the plain-string fallback.
 * Params are numbers, proper names (monsters, spells, revelations) or ids: elements
 * (`physical`, `fire`, …, `unknown`) and gem qualities.
 */
import type { EngineMessage } from '../types';

export const ENGINE_MESSAGES = {
  // Rationale
  'rationale.priority': 'Priority {priority}/100: offense weighted {offense}%, survivability {defense}%.',
  'rationale.character': 'Character level {level}: {hp} base HP, base mitigation ≈ {mitigation}%; spell damage uses your level and skills.',
  'rationale.singleTarget': 'Hunt mode: single-target spells are not valued ({spells}).',
  'rationale.spot': 'Hunting spot: {list}; element and damage-type modifiers are weighted.',
  'rationale.hpOverMitigation': 'At your level one Hit Points dedication point adds ~{ratio}× more effective HP than a Mitigation point.',
  'rationale.mitigationOverHp': 'At your level one Mitigation point adds ~{ratio}× more effective HP than a Hit Points point.',
  'rationale.hunt': 'Hunt: area spells are valued for about {targets} targets each (community averages); single-target spells are ignored.',
  'rationale.rotationAuto': 'Damage is based on the rotation {rotation} (picked as the best for this build and spot).',
  'rationale.rotationManual': 'Damage is based on your rotation {rotation}.',
  'rationale.rotationRequires': 'Your rotation needs the {revelation} revelation, which this build does not reach.',
  'rationale.stances': 'Stance: {stances} (picked by its damage / survivability value at your priority).',
  'rationale.noStance': 'No stance: none adds value at your priority.',
  'rationale.forced': 'Augments taken because you forced them: {spells}.',
  'rationale.charms': 'Charms: {charms}.',
  'rationale.excluded': 'Not cast (excluded by you): {spells}; their augments and revelation effects are not valued.',
  'rationale.rotationLocked': 'Left out of the rotation, your level is too low: {spells}.',
  'rationale.forcedImpossible': 'Not enough points to reach the augment of {spells}.',
  'rationale.forcedNoAugment': '{spells}: no wheel augment; only gem mods can boost it.',
  'rationale.rotationCooldown': 'Augments taken because the rotation needs their shorter cooldown: {spells}.',
  'rationale.rotationCooldownMissing': 'Not enough points for the cooldown augment this rotation needs: {spells}; cast less often than the rotation says.',
  'rationale.rotationCooldownTooLong': '{spells}: cooldown too long for this rotation (casts every 2 s); cast on cooldown, less often than the rotation says.',
  'rationale.forcedUnused': '{spells}: you forced this augment, but the rotation does not cast the spell, so the augment adds no damage. Pick a rotation that casts it.',
  'rationale.forcedExtra': '{spells}: stage II was taken too, because it pays off.',
  'rationale.needPoints': '{what} needs {points} wheel points (you have {budget}).',
  'rationale.reachGem': '{what} is reachable with these points with a Revelation Mastery gem of grade {grade}.',
  'rationale.reachUpgrade': '{what} is reachable with these points after upgrading your Revelation Mastery gem to grade {grade}.',
  'rationale.reachGemPoints': '{what} with a grade IV Revelation Mastery gem: from {points} points.',
  'rationale.reachNever': '{what} is out of reach even with a full wheel.',
  'rationale.vesselsShort': 'Forced {min} gem vessels: these points unlock {unlocked}; {min} need {points} points together with the augments and revelations the build must take (you have {budget}).',
  'rationale.revelationMissed': 'Forced revelation stage not reached by this build although the points should allow it: {revelations}. Try a few more points or fewer forced augments.',
  'rationale.revelationBlocked': 'Forced revelation stage out of reach with these points and gems: {revelations}.',
  'rationale.boss': 'Boss fight: every spell counts ~1 target, so single-target damage and Avatar matter most.',
  'rationale.bossHealer': "Druid in a boss fight: healing the team (Heal Friend, Mass Healing, Nature's Embrace), its gems and Blessing of the Grove are valued on the defense side.",
  'rationale.avatarIgnored': '{avatar} is ignored while hunting (valued in boss mode only).',
  'rationale.weak': '{monster} takes {list} damage, so {spells} were favoured.',
  'rationale.noWeakness': '{monster} has no weakness to this vocation\'s elements; element-neutral perks were preferred.',
  'rationale.resists': '{monster} resists {list}: spells of those elements were de-prioritised.',
  'rationale.immune': '{monster} is immune to {list}: {spells} are useless here.',
  'rationale.threat': '{monster} deals {types} damage: defense value scaled ×{threat}.',
  'rationale.threatMax': '{monster} deals {types} damage (up to ~{max}/turn): defense value scaled ×{threat}.',
  'rationale.noMonster': 'No monster selected: generic build without elemental tailoring.',
  'rationale.revelations': 'Revelations reached: {list}.',
  'rationale.noRevelation': 'Not enough points for a revelation (250 in one domain); points go into the best inner slices.',
  'rationale.vessels': '{filled} Gem Vessel slices filled: {unlocked} of {total} gem vessels unlocked.',
  'rationale.surplus': 'Only {capacity} points fit in the wheel; {surplus} are surplus.',
  'unit.damage': 'damage',
  'rationale.uniqueBallisticHunt': "{perk}: +4% physical and holy pierce with a bow (worth more against monsters resisting those elements) ≈ {gain} here.",
  'rationale.uniqueBallisticBoss': "{perk}: +10% critical extra damage with a crossbow ≈ {gain} here.",
  'rationale.uniquePositional': "{perk}: +3 distance while no monster is adjacent (assumed 70% of the time), otherwise +3 holy and healing magic level ≈ {gain} here.",
  'rationale.uniqueBattleInstinct': "{perk}: shielding and melee skill with 5+ adjacent creatures (assumed 30% of the time on a hunt, 10% on a boss) ≈ {gain} here.",
  'rationale.uniqueBattleHealing': "{perk}: +10% healing of healing spells (doubled with a shield) ≈ {gain} here.",
  'rationale.uniqueRunic': "{perk}: 25% chance of +10–20% magic level when using runes (flat estimate) ≈ {gain} here.",
  'rationale.uniqueFocus': "{perk}: +35% damage of the next spell after a focus spell and −2 s focus cooldown (flat estimate) ≈ {gain} here.",
  'rationale.uniqueHealingLink': "{perk}: heals you for 25% of the healing you give others ≈ {gain} here.",
  'rationale.uniqueSanctuary': "{perk}: +10% damage and healing against adjacent targets ≈ {gain} here.",
  'rationale.uniqueOther': "{perk} ≈ {gain} here.",
  'rationale.uniquePath': "{perk} adds almost nothing here; its slice is filled for the dedication points or as a step to outer slices.",
  'rationale.partial': 'Last slice {slice} is partially filled ({points}/{capacity}) with the leftover points.',

  // Spells
  'spell.avatarHunt': 'Avatar: valued only in boss mode.',
  'spell.singleTargetHunt': 'Single-target spell: not valued while hunting (boss mode only).',
  'spell.avatarBoss': 'Avatar: burst window for the boss fight.',
  'spell.immune': '{monster} is immune to {element}.',
  'spell.damage': '~{targets} targets, {element} {modifier}%: {share}% of your damage.',
  'spell.lowShare': '~{targets} targets, {element} {modifier}%: only {share}% of your damage in this context.',
  'spell.revelationLocked': 'Granted by the {revelation} revelation (not reached in this build).',
  'spell.healing': 'Healing spell: valued on the defense side.',
  'spell.teamHealing': 'Group healing: valuable in team hunts.',
  'spell.teamHealingSolo': 'Group healing: little value when hunting solo.',
  'spell.support': 'Support spell: valued for its effect and cooldown.',
  'spell.notInRotation': 'Not in the used rotation: its augments have no value here.',
  'spell.forced': 'Forced by you: augment taken for its utility.',
  'spell.locked': 'Needs level {level}: not cast yet, its augments have no value.',
  'spell.excluded': 'Excluded by you: not cast, its augments have no value.',

  // Gems
  'gem.spell': 'Boosts {spell} (~{targets} targets, {share}% of your damage).',
  'gem.singleTargetHunt': 'Boosts {spell}, a single-target spell (useful in boss fights only).',
  'gem.locked': 'Boosts {spell}, which needs level {level}: no value yet.',
  'gem.excluded': 'Boosts {spell}, which you excluded (not cast): no value.',
  'gem.healing': 'Boosts {spell} healing.',
  'gem.cooldown': 'Shorter {spell} cooldown (Momentum from grade II).',
  'gem.avatar': 'Shorter {spell} cooldown: more Avatar windows in boss fights.',
  'gem.rmStage': 'Pushes {revelation} to stage {stage}.',
  'gem.rmNoStage': 'Adds points to {revelation} (no new stage with this build).',
  'gem.idle': 'No value in this build.',
  'gem.idleResist': 'No value: the spot deals no damage of this element.',
  'gem.idleRm': 'No value: {revelation} has {points} points with this gem, stage {stage} needs {next}.',
  'gem.idleRmMax': 'No value: {revelation} is at its last stage without this gem.',
  'gem.idleAvatar': 'No value while hunting: {spell} is an avatar (boss only).',
  'gem.idleSpell': 'No value: {spell} gains nothing in this rotation.',
  'gem.rmReoptFree': 'Re-optimize the wheel after getting it: {revelation} keeps its stage with fewer points, the rest goes to other slices.',
  'gem.rmReopt': 'Re-optimize the wheel after getting it: {revelation} reaches stage {stage} (freed points go to other slices).',
  'gem.resistMonster': 'Protects against {monster}\'s {element} damage.',
  'gem.resist': 'Elemental protection ({element}).',
  'gem.survival': 'Raw survivability: {mod}.',
  'gem.effect': 'General bonus: {mod}.',
  'gem.utility': 'Utility: {mod}.',

  // Stat lines
  'stat.hitPoints': 'Hit points',
  'stat.mana': 'Mana',
  'stat.capacity': 'Capacity',
  'stat.mitigation': 'Mitigation multiplier',
  'stat.mitigationTotal': 'Mitigation (shielding {shielding}% + defense {defense}%)',
  'stat.lifeLeech': 'Life leech',
  'stat.manaLeech': 'Mana leech',
  'stat.skill': '{skill}',
  'stat.flatBonus': 'Damage & healing (revelations + vessels)',
  'stat.augment': '{name}',
  'stat.unique': '{name}',
  'stat.vessels': 'Gem vessels unlocked',
  'stat.workshop': 'Fragment Workshop grades (hit points, mana, capacity each)',
  'stat.gemMod': '{name} (gems)',

  // Alternatives
  'alt.revelationFocus': '{revelation} focus',
  'alt.noRevelation': 'No revelation',
  'alt.avatarFocus': 'Avatar focus ({revelation})',
  'alt.defensive': 'More defensive',
  'alt.offensive': 'More offensive',
  'compare.equal': 'Your wheel is as good as the optimal one ({relative}% of its value).',
  'compare.close': "Your wheel reaches {relative}% of the optimal wheel's value; the differences are small.",
  'compare.worse': "Your wheel reaches {relative}% of the optimal wheel's value.",
  'compare.better': 'Your wheel scores higher than the found build ({relative}%); the search is heuristic, so keep yours.',
  'compare.invalid': 'Slices that are not unlocked or over capacity are ignored: {slices}.',
  'compare.points': 'Your wheel uses {own} points, the optimal one {best} (of {budget} available).',
  'compare.gains': 'The optimal wheel gains most from: {list}.',
  'compare.losses': 'Your wheel is ahead on: {list}.',
  'compare.same': 'Both wheels are valued with the same stances and equipment, your gems placed optimally and the rotation that deals the most on each.',
  'alt.tradeoff': 'Offense {offense}, defense {defense} vs the best build ({score}% of its value); revelations: {revelations}.',
} as const;

export type EngineMessageKey = keyof typeof ENGINE_MESSAGES;

export function msg(key: EngineMessageKey, params?: Record<string, string | number>): EngineMessage {
  return params ? { key, params } : { key };
}

export function renderMessage(m: EngineMessage): string {
  const template: string = ENGINE_MESSAGES[m.key as EngineMessageKey] ?? m.key;
  return template.replace(/\{(\w+)\}/g, (all, name: string) =>
    m.params && name in m.params ? String(m.params[name]) : all,
  );
}

/** Message + its English rendering. */
export function text(key: EngineMessageKey, params?: Record<string, string | number>): { msg: EngineMessage; text: string } {
  const m = msg(key, params);
  return { msg: m, text: renderMessage(m) };
}
