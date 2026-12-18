import { TURN_SECONDS } from '../data/damage';
import type { PullSummary } from '../types';
import { castSchedule } from './combat';
import { AUTO_ATTACK_TARGETS, autoBase, targetsAt, type RotationInput, type RotationResult, type SpellModel } from './spells';

export interface PullPlan {
  model: SpellModel;
  wr: RotationInput;
  rot: RotationResult;
  ehp: number;
}

export function profile({ model, wr, rot, ehp }: PullPlan) {
  const targets = new Map<string, number>();
  for (const name of rot.rates.keys()) {
    const spell = model.spells.get(name)!;
    targets.set(name, targetsAt(model, spell, wr.stages[spell.stageDomain] ?? 0, wr.mods?.get(name)?.extraTargets));
  }
  return {
    ehp,
    schedule: () => castSchedule(model, wr, rot),
    targets,
    auto: autoBase(model, wr),
    autoTargets: model.autoTargets ?? AUTO_ATTACK_TARGETS[model.vocation],
    charm: rot.charms ?? 0,
  };
}

type Profile = ReturnType<typeof profile>;

/** Three successive pulls. Each target has the spot's weighted mean HP.
 * Rotate secondary targets, focus the first living creature, discard excess damage. */
export function clearTime(p: Profile, size: number, hp: number, coverage: number, gap: number, allyPerTurn: number) {
  const { next } = p.schedule();
  let turn = 0;
  let fighting = 0;
  for (let pull = 0; pull < 3; pull++) {
    const mobs = Array<number>(size).fill(hp);
    const pending = new Map<number, [number, number]>();
    let elapsed = 0;
    function hit(total: number, targets: number) {
      if (!mobs.length || targets <= 0 || total <= 0) return;
      const count = Math.min(targets, Math.max(1, mobs.length * coverage));
      for (let i = 0; i < count; i++) {
        const index = i === 0 ? 0 : 1 + (elapsed + i - 1) % (mobs.length - 1);
        mobs[index] -= total / targets * Math.min(1, count - i);
      }
      for (let i = mobs.length - 1; i >= 0; i--) if (mobs[i] <= 0) mobs.splice(i, 1);
    }
    while (mobs.length) {
      if (elapsed >= 300) return Infinity;
      const delayed = pending.get(turn);
      if (delayed) hit(...delayed);
      if (!mobs.length) break;
      const spell = next(turn);
      const alive = mobs.length;
      hit(p.auto, p.autoTargets);
      if (spell) {
        const n = p.targets.get(spell.name) ?? 1;
        if (spell.name === 'Divine Grenade') pending.set(turn + Math.ceil(3 / TURN_SECONDS), [spell.perCast, n]);
        else hit(spell.perCast, n);
      }
      // Procs and allies are expected aggregate damage, scaled down as the pack thins.
      hit((p.charm + allyPerTurn) * alive / size, alive);
      elapsed++;
      turn++;
    }
    fighting += elapsed;
    turn += gap / TURN_SECONDS;
  }
  return fighting * TURN_SECONDS / 3;
}

export function comparePulls(plans: PullPlan[], priority: number, referenceDps: number): PullSummary[] {
  const monsters = plans[0].model.monsters;
  if (!monsters.length || monsters.some(m => !(m.monster.hitpoints! > 0))) return [];
  const hp = monsters.reduce((sum, m) => sum + m.weight * m.monster.hitpoints!, 0);
  const profiles = plans.map(profile);
  const defense = priority / 100;
  const rows = profiles.map(() => ({ samples: 0, wins: 0, ties: 0, seconds: 0, small: 0, large: 0, mean: 0, loss: 0 }));
  let small = 0;
  let large = 0;
  for (const size of [6, 8, 12, 16, 20]) for (const coverage of [0.5, 0.75, 1])
    for (const gap of [2, 6, 10]) for (const allies of [0, 1, 3]) {
      const times = profiles.map(p => clearTime(p, size, hp, coverage, gap, allies * referenceDps * TURN_SECONDS));
      if (!times.every(Number.isFinite)) continue;
      const scores = times.map((t, i) => (1 - defense) * times[0] / t + defense * profiles[i].ehp / profiles[0].ehp);
      const best = Math.max(...scores);
      const top = scores.filter(s => s >= best * 0.995).length;
      if (size <= 8) small++;
      if (size >= 16) large++;
      rows.forEach((row, i) => {
        row.samples++;
        row.seconds += times[i];
        const gain = 100 * (scores[i] - 1);
        row.mean += gain;
        if (size <= 8) row.small += gain;
        if (size >= 16) row.large += gain;
        row.loss += 100 * (1 - scores[i] / best);
        if (scores[i] >= best * 0.995) {
          if (top === 1) row.wins++;
          else row.ties++;
        }
      });
    }
  if (!small || !large) return [];
  for (const row of rows) {
    row.seconds /= row.samples;
    row.mean /= row.samples;
    row.loss /= row.samples;
    row.small /= small;
    row.large /= large;
  }
  return rows;
}
