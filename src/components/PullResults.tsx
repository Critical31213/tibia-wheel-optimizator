import { engineText, useT } from '../i18n';
import type { BuildResult } from '../lib/api';
import { formatEffect, formatNumber } from '../lib/labels';

export function PullResults({ result }: { result: BuildResult }) {
  const t = useT();
  if (!result.pulls || !result.pullOptions) return null;
  const rows = [
    { name: t('pull.main'), summary: result.pulls, code: result.plannerCode },
    ...result.pullOptions.map(o => ({ name: engineText(t, o.labelMsg, o.label), summary: o.summary, code: o.code })),
  ].sort((a, b) => a.summary.loss - b.summary.loss);
  const close = rows.filter(r => r.summary.loss - rows[0].summary.loss <= 0.5);
  return (
    <section className="my-4 border-y border-ink-700 py-3 text-xs">
      <h3 className="font-semibold text-parchment-100">{t('pull.heading')} · {result.pulls.samples}</h3>
      <p className="mt-1 text-gold-300">{t(close.length > 1 ? 'pull.close' : 'pull.best')} — {close.map(r => r.name).join(' / ')}</p>
      <div className="overflow-x-auto">
        <table className="my-2 w-full text-right tabular-nums">
          <thead><tr className="text-parchment-300">
            <th className="text-left">{t('pull.wheel')}</th>
            <th>6–8</th><th>16–20</th><th>Ø</th><th>{t('pull.wins')}</th><th>{t('pull.ties')}</th>
          </tr></thead>
          <tbody>{rows.map(({ name, summary: s }, i) => (
            <tr key={i} className="border-t border-ink-700">
              <th className="py-2 text-left font-normal">{name}</th>
              {[s.small, s.large, s.mean].map((n, j) => <td className="pl-2" key={j}>{formatEffect(n)}</td>)}
              <td className="pl-2">{s.wins}</td><td className="pl-2">{s.ties}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="text-parchment-300">{t('pull.score')}</p>
      <details className="mt-2">
        <summary className="cursor-pointer text-gold-300">{t('pull.details')}</summary>
        <p className="my-2">{t('pull.scope')}</p>
        {rows.map(({ name, summary, code }, i) => (
          <label key={i} className="mt-2 block">{name} · {formatNumber(Math.round(summary.seconds * 10) / 10)} s
            {code && <input readOnly className="field mt-1 w-full" value={code} onFocus={e => e.currentTarget.select()} />}
          </label>
        ))}
      </details>
    </section>
  );
}
