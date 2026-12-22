import { useT } from '../i18n';
import type { CombatMetrics } from '../types';
import { formatNumber } from '../lib/labels';

export function CombatTable({ before, after, own = false }: { before: CombatMetrics; after: CombatMetrics; own?: boolean }) {
  const t = useT();
  const rows: [string, (m: CombatMetrics) => number | null][] = [
    [t('combat.direct'), m => m.dps],
    [t('combat.charms'), m => m.charmDps],
    [t('combat.total'), m => m.dps + m.charmDps],
    [t('combat.sim'), m => m.simulation.damage / m.simulation.seconds],
    ['HP', m => m.hp],
    [t('combat.mit'), m => m.mitigation],
    ['EHP', m => m.ehp],
    ['Life Leech/s', m => m.lifePerSecond],
  ];
  const fmt = (n: number | null) => n === null ? '—' : formatNumber(Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
  return (
    <div className="text-xs">
      <div className="overflow-x-auto">
        <table className="w-full text-right tabular-nums">
          <thead className="text-parchment-300"><tr>
            <th className="text-left">{t('combat.model')}</th>
            <th className="pl-2">{t(own ? 'combat.own' : 'combat.empty')}</th>
            <th className="pl-2">{t('combat.build')}</th><th className="pl-2">Δ</th>
          </tr></thead>
          <tbody>{rows.map(([name, get]) => {
            const a = get(before);
            const b = get(after);
            const delta = a !== null && b !== null ? b - a : null;
            return <tr key={name} className="border-t border-ink-700">
              <th className="py-2 text-left font-normal">{name}</th>
              <td className="pl-2">{fmt(a)}</td><td className="pl-2">{fmt(b)}</td>
              <td className="pl-2 text-gold-300">{delta && delta >= 0.05 ? '+' : ''}{fmt(delta)}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="mt-2 text-parchment-400">{t('combat.scope')}</p>
      <details className="mt-2">
        <summary className="cursor-pointer text-gold-300">{t('combat.turns')}</summary>
        <p className="mt-1">{after.simulation.casts.map(s => s.count + ' × ' + s.name).join(' · ')}</p>
        <p>{t('combat.idle')} {after.simulation.idle}</p>
      </details>
    </div>
  );
}
