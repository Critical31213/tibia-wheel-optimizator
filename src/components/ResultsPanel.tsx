import type { ReactNode } from 'react';
import { AlternativesPanel, ScenarioTable } from './AlternativesPanel';
import { CombatTable } from './CombatTable';
import { Disclosure } from './Disclosure';
import type { OptimizerResult, PerkCategory } from '../types';
import { engineText, useT } from '../i18n';
import { cx, formatEffect, formatFixed, formatNumber, localDecimals } from '../lib/labels';
import { groupConvictions } from '../lib/vessels';

const CATEGORY_TEXT: Record<PerkCategory, string> = {
  offense: 'text-offense',
  defense: 'text-defense',
  utility: 'text-utility',
};

interface ResultsPanelProps {
  result: OptimizerResult;
  /** Planner code of the alternative drawn on the wheel, if any. */
  viewed?: string;
  onView: (code: string | null) => void;
  /** Rotation the build is valued with, between the conclusions and the details. */
  rotation?: ReactNode;
}

/** Conclusions about the optimized build first; the full tables stay closed until opened. */
export function ResultsPanel({ result, viewed, onView, rotation }: ResultsPanelProps) {
  const t = useT();

  return (
    <div>
      {result.wheelEffect && (
        <p className="text-sm text-parchment-100">
          {t('results.effect', { dmg: formatEffect(result.wheelEffect.dmg), ehp: formatEffect(result.wheelEffect.ehp) })}
        </p>
      )}
      {(result.wheelEffect?.other ?? 0) > 0 && (
        <p className="mt-1 text-xs text-parchment-300">{t('results.otherOffense', { n: formatFixed(result.wheelEffect!.other!, 1) })}</p>
      )}
      <p className="mt-1 text-xs text-parchment-300">
        {t('results.pointsUsed', { used: formatNumber(result.pointsUsed), total: formatNumber(result.pointsTotal) })}
      </p>

      <AlternativesPanel result={result} viewed={viewed} onView={onView} />
      {rotation && <div className="border-t border-ink-700 py-3">{rotation}</div>}

      {result.combat && (
        <Disclosure title={t('results.versusEmpty')}>
          <CombatTable before={result.combat.empty} after={result.combat.built} />
        </Disclosure>
      )}
      <ScenarioTable result={result} />
      {(result.convictions.length > 0 || result.stats.length > 0) && (
        <Disclosure title={t('results.perksAndStats')}>
          {result.convictions.length > 0 && (
            <ul className="mb-3 flex flex-wrap gap-1.5" aria-label={t('results.convictions')}>
              {groupConvictions(result.convictions).map(({ perk: p, count }) => (
                <li
                  key={p.id}
                  title={p.description}
                  className={cx('rounded-full border border-ink-600 px-2 py-0.5 text-xs', CATEGORY_TEXT[p.category])}
                >
                  {count > 1 && <span className="text-parchment-300">{count} × </span>}
                  {p.name}
                </li>
              ))}
            </ul>
          )}
          <dl className="divide-y divide-ink-700">
            {result.stats.map((s, i) => (
              <div key={`${i}-${s.label}`} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                <dt className="text-parchment-200">
                  {localDecimals(engineText(t, s.labelMsg, s.label))}
                  <span className={cx('ml-2 text-xs', CATEGORY_TEXT[s.category])}>{t(`category.${s.category}`)}</span>
                </dt>
                <dd className="tabular-nums text-parchment-50">{s.value === 'Active' ? t('common.active') : localDecimals(s.value)}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      )}
    </div>
  );
}
