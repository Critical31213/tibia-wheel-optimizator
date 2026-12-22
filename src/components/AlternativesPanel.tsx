import { engineText, useT } from '../i18n';
import type { AlternativeBuild, CombatMetrics, OptimizerResult } from '../types';
import { cx, formatEffect, formatNumber } from '../lib/labels';
import { Disclosure } from './Disclosure';

interface AlternativesPanelProps {
  result: OptimizerResult;
  /** Planner code of the alternative drawn on the wheel, if any. */
  viewed?: string;
  onView: (code: string | null) => void;
}

const percent = (value: number | null, base: number | null) => (value !== null && base ? (value / base - 1) * 100 : null);
const dps = (m: CombatMetrics) => m.dps + m.charmDps;

/** What an alternative gains and loses against the main wheel. */
function Tradeoff({ main, other }: { main: CombatMetrics; other: CombatMetrics }) {
  const t = useT();
  const dmg = percent(dps(other), dps(main));
  const ehp = percent(other.ehp, main.ehp);
  return (
    <span className="flex gap-3 text-sm tabular-nums">
      {dmg !== null && <span className={dmg < 0 ? 'text-resist' : 'text-offense'}>{t('gain.dmg', { v: formatEffect(dmg).slice(0, -1) })}</span>}
      {ehp !== null && <span className={ehp < 0 ? 'text-resist' : 'text-defense'}>{t('gain.ehp', { v: formatEffect(ehp).slice(0, -1) })}</span>}
    </span>
  );
}

/** Other good wheels: the conclusion of the combat scenarios, the trade-off of each wheel and a preview. */
export function AlternativesPanel({ result, viewed, onView }: AlternativesPanelProps) {
  const t = useT();
  const alternatives = result.alternatives ?? [];
  if (!alternatives.length) return null;
  const nameOf = (a: AlternativeBuild) => engineText(t, a.labelMsg, a.label);
  return (
    <section className="py-3">
      <h3 className="text-sm font-semibold text-parchment-50">{t('alternatives.title')}</h3>
      <Conclusion result={result} />
      <ul className="mt-2 divide-y divide-ink-700">
        {alternatives.map((a) => {
          const code = a.result.plannerCode;
          const on = !!code && code === viewed;
          return (
            <li key={code ?? a.label} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <span className="min-w-0 flex-1 basis-full text-sm text-parchment-100 sm:basis-0">{nameOf(a)}</span>
              {result.combat && a.result.combat && <Tradeoff main={result.combat.built} other={a.result.combat.built} />}
              {code && (
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onView(on ? null : code)}
                  className={cx('ml-auto rounded-md border px-2 py-0.5 text-xs font-medium', on ? 'border-select-400 bg-select-700 text-select-200' : 'border-gold-600 text-gold-300 hover:bg-gold-700/30')}
                >
                  {t(on ? 'alternatives.shown' : 'alternatives.show')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function scenarioRows(result: OptimizerResult, main: string, label: (o: NonNullable<OptimizerResult['pullOptions']>[number]) => string) {
  if (!result.pulls || !result.pullOptions) return null;
  return [
    { name: main, main: true, summary: result.pulls, code: result.plannerCode },
    ...result.pullOptions.map((o) => ({ name: label(o), main: false, summary: o.summary, code: o.code })),
  ].sort((a, b) => a.summary.loss - b.summary.loss);
}

/** Mean loss difference that counts as a tie (percentage points). */
const TIE = 0.5;

function Conclusion({ result }: { result: OptimizerResult }) {
  const t = useT();
  const rows = scenarioRows(result, t('pull.main'), (o) => engineText(t, o.labelMsg, o.label));
  if (!rows) return null;
  const close = rows.filter((r) => r.summary.loss - rows[0].summary.loss <= TIE);
  const others = close.filter((r) => !r.main);
  const best = rows[0];
  return (
    <p className="mt-1 max-w-prose text-sm text-parchment-200">
      {!close.some((r) => r.main)
        ? t('alternatives.otherBest', { name: best.name, change: formatEffect(best.summary.mean), wins: best.summary.wins, samples: best.summary.samples })
        : others.length
          ? t('alternatives.tie', { names: others.map((r) => r.name).join(', ') })
          : t('alternatives.mainBest')}
    </p>
  );
}

/** All combat scenarios as a table, with the assumptions and the planner codes. */
export function ScenarioTable({ result }: { result: OptimizerResult }) {
  const t = useT();
  const rows = scenarioRows(result, t('pull.main'), (o) => engineText(t, o.labelMsg, o.label));
  if (!rows) return null;
  return (
    <Disclosure title={`${t('pull.heading')} (${rows[0].summary.samples})`}>
      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right tabular-nums">
          <thead>
            <tr className="text-parchment-300">
              <th className="text-left font-normal">{t('pull.wheel')}</th>
              {['6–8', '16–20', 'Ø', t('pull.wins'), t('pull.ties')].map((h) => (
                <th key={h} className="pl-2 font-normal sm:pl-3">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, summary: s }, i) => (
              <tr key={i} className="border-t border-ink-700">
                <th className="py-2 text-left font-normal">{name}</th>
                {[s.small, s.large, s.mean].map((n, j) => <td className="pl-2 sm:pl-3" key={j}>{formatEffect(n)}</td>)}
                <td className="pl-2 sm:pl-3">{s.wins}</td>
                <td className="pl-2 sm:pl-3">{s.ties}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 max-w-prose text-xs text-parchment-300">{t('pull.score')}</p>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-gold-300">{t('pull.details')}</summary>
        <p className="my-2 max-w-prose">{t('pull.scope')}</p>
        {rows.map(({ name, summary, code }, i) => (
          <label key={i} className="mt-2 block">
            {name}, {formatNumber(Math.round(summary.seconds * 10) / 10)} s
            {code && <input readOnly className="field mt-1 w-full" value={code} onFocus={(e) => e.currentTarget.select()} />}
          </label>
        ))}
      </details>
    </Disclosure>
  );
}
