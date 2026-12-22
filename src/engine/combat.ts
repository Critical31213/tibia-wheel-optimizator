import { TURN_SECONDS } from '../data/damage';
import type { CombatMetrics, Element } from '../types';
import { AUTO_ATTACK_TARGETS, autoBase, cooldownTurns, HARMONY_BUILDERS, HARMONY_SPENDERS, reducedCooldown, SHARED_COOLDOWN, spellCooldown, targetsAt, type RotationInput, type RotationResult, type SpellModel } from './spells';
import { GEM_RESIST_CAP, isCappedResist, lifeLeechOf, type ValuationContext } from './values';

/** A fixed damage mix, with no healing, avoidance or armor rolls. Mana drain does not cost HP. */
export function damageFraction(v: ValuationContext, mitigation: number): number {
  let total = 0;
  let received = 0;
  for (const [element, weight] of Object.entries(v.incoming) as [Element, number][]) {
    if (element === 'manaDrain' || element === 'healing' || weight <= 0) continue;
    const gems = Math.min(isCappedResist(element) ? GEM_RESIST_CAP : 100, v.gemResist?.[element] ?? 0);
    const reduction = element === 'lifeDrain' ? 0 : mitigation;
    received += weight * (1 - reduction / 100) * (1 - gems / 100) * (1 - (v.resist?.[element] ?? 0) / 100);
    total += weight;
  }
  return total ? received / total : 1 - mitigation / 100;
}

export const gainPct = (after: number, before: number) => before > 0 ? Math.round((after / before - 1) * 10000) / 100 || 0 : 0;

/** Schedule the plan's expected cast shares on discrete turns, starting with all cooldowns ready.
 * Averages for hits and crits are deterministic. No assumption about monster respawns or movement. */
export function simulateTurns(model: SpellModel, wr: RotationInput, rot: RotationResult, seconds = 300) {
  const turns = Math.floor(seconds / TURN_SECONDS);
  const { casts, next } = castSchedule(model, wr, rot);
  let damage = turns * autoBase(model, wr);
  let idle = 0;
  for (let turn = 0; turn < turns; turn++) {
    const pick = next(turn);
    if (pick) damage += pick.perCast;
    else idle++;
  }
  return { seconds: turns * TURN_SECONDS, damage, idle, casts: casts.map(({ name, count }) => ({ name, count })) };
}

/** `extraLife`: life leech (pp) of the wheel and gems on every hit; `spellLife`: augment life leech (pp) of single spells. */
export function combatMetrics(v: ValuationContext, model: SpellModel, wr: RotationInput, rot: RotationResult,
  hp: number, multiplier: number, extraLife: number, spellLife?: ReadonlyMap<string, number>): CombatMetrics {
  const mitigation = v.mitigation * (1 + multiplier / 100);
  const fraction = damageFraction(v, mitigation);
  const leechFactor = (n: number) => 0.1 + 0.9 / Math.max(1, n);
  const autoTargets = model.autoTargets ?? (model.context.mode === 'boss' ? 1 : AUTO_ATTACK_TARGETS[model.vocation]);
  const life = lifeLeechOf(model) + extraLife;
  let leeched = autoBase(model, wr) * leechFactor(autoTargets) * life;
  for (const [name, x] of rot.rates) {
    const s = model.spells.get(name)!;
    const targets = targetsAt(model, s, wr.stages[s.stageDomain] ?? 0, wr.mods?.get(name)?.extraTargets);
    leeched += x.rate * x.perCast * leechFactor(targets) * (life + (spellLife?.get(name) ?? 0));
  }
  return {
    hp, mitigation, ehp: fraction > 0 ? hp / fraction : null,
    dps: (rot.total - (rot.charms ?? 0)) / TURN_SECONDS,
    charmDps: (rot.charms ?? 0) / TURN_SECONDS,
    lifePerSecond: leeched / 100 / TURN_SECONDS,
    simulation: simulateTurns(model, wr, rot),
  };
}

/** Cooldowns follow wall time, cast shares follow active turns. */
export function castSchedule(model: SpellModel, wr: RotationInput, rot: RotationResult) {
  const casts = [...rot.rates].map(([name, x]) => {
    const s = model.spells.get(name)!;
    const stage = wr.stages[s.stageDomain] ?? 0;
    const cd = reducedCooldown(spellCooldown(name, stage), (wr.mods?.get(name)?.cd ?? 0) + (s.cd ?? 0));
    const group = SHARED_COOLDOWN.find(g => g.includes(name))?.[0] ?? name;
    return { name, ...x, group, cooldown: cooldownTurns(cd), count: 0, spender: HARMONY_SPENDERS.has(name) };
  });
  const ready = new Map<string, number>();

  let builders = 0;
  const need = model.harmonyBuilders ?? HARMONY_BUILDERS;
  let active = 0;
  function next(turn: number) {
    active++;
    let pick: typeof casts[number] | undefined;
    let deficit = 0;
    for (const spell of casts) {
      if ((ready.get(spell.group) ?? 0) > turn || (spell.spender && builders < need)) continue;
      const due = active * spell.rate - spell.count;
      if (due > deficit + 1e-9) {
        pick = spell;
        deficit = due;
      }
    }
    if (!pick) return undefined;
    pick.count++;
    ready.set(pick.group, turn + pick.cooldown);

    builders = pick.spender ? 0 : builders + 1;
    return pick;
  }
  return { casts, next };
}
