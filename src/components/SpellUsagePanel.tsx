import type { BuildResult } from '../lib/api';
import { engineText, useT } from '../i18n';
import { formatNumber } from '../lib/labels';
import { Disclosure } from './Disclosure';

/** How the spells of the build count in this fight. */
export function SpellUsagePanel({ spells }: { spells: BuildResult['spells'] }) {
  const t = useT();
  if (!spells.length) return null;
  return (
    <Disclosure title={`${t('spells.title')} (${spells.length})`}>
      <ul className="divide-y divide-ink-700">
        {spells.map((s) => (
        <li key={s.name} className="py-1.5 text-sm">
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className={s.useful ? 'text-weak' : 'text-resist'}>
              {s.useful ? '✓' : '✗'}
            </span>
            <span className="sr-only">{s.useful ? t('spells.useful') : t('spells.notUseful')}:</span>
            <span className="min-w-0 flex-1 truncate text-parchment-100">{s.name}</span>
            {s.share !== undefined && s.share > 0 && (
              <span className="shrink-0 text-xs tabular-nums text-parchment-50">{t('spells.share', { share: formatNumber(Math.round(s.share)) })}</span>
            )}
            <span className="shrink-0 text-xs tabular-nums text-parchment-300">
              {t('spells.targets', { n: formatNumber(Math.round(s.expectedTargets * 10) / 10) })}
            </span>
          </div>
          {s.reason && <p className="mt-0.5 pl-5 text-xs text-parchment-400">{engineText(t, s.reasonMsg, s.reason)}</p>}
        </li>
      ))}
      </ul>
    </Disclosure>
  );
}
