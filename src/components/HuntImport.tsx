import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { searchMonsters } from '../lib/api';
import { parseHunt } from '../lib/huntAnalyzer';
import { formatFixed } from '../lib/labels';
import type { MonsterEntry } from '../lib/inputState';

export function HuntImport({ onApply }: { onApply: (entries: MonsterEntry[]) => void }) {
  const t = useT();
  const [minutes, setMinutes] = useState('');
  const [text, setText] = useState('');
  const report = useMemo(() => parseHunt(text, name =>
    searchMonsters(name).find(m => m.name.toLowerCase() === name.toLowerCase())?.id), [text]);
  const active = Number(minutes) * 60;
  const valid = active > 0 && report?.seconds && active <= report.seconds;
  const adjusted = (n: number | null) => valid && n !== null ? n * report.seconds! / active : null;
  const fmt = (n: number | null) => n === null ? '—' : formatFixed(n, 1);
  return (
    <details className="mb-3 text-xs text-parchment-200">
      <summary className="cursor-pointer text-gold-300">Hunt Analyzer</summary>
      <label className="mt-2 block">{t('hunt.paste')}
        <textarea className="field mt-1" rows={4} maxLength={100000} value={text}
          onChange={e => { setText(e.target.value); setMinutes(''); }} placeholder="Session data: From …" />
      </label>
      <div aria-live="polite" className="space-y-2">
        {text && !report && <p>{t('hunt.invalid')}</p>}
        {report && <>
          <p>{report.entries.map(e => e.weight + '× ' + e.id.replaceAll('-', ' ')).join(', ')}</p>
          {!!report.skipped.length && <p className="break-words text-amber-300">{t('hunt.skipped')} {report.skipped.join(', ')}</p>}
          {report.tooLarge && <p>{t('hunt.limit')}</p>}
          {report.seconds && <label className="block">{t('hunt.active')}
            <input type="number" step="any" min={0} max={report.seconds / 60} value={minutes}
              className="field mt-1" onChange={e => setMinutes(e.target.value)} />
          </label>}
          {minutes && !valid && <p role="alert">{t('hunt.timeError')}</p>}
          <table className="w-full text-right tabular-nums">
            <thead><tr><th></th><th>DPS</th><th>Healing/s</th></tr></thead>
            <tbody>
              <tr><th className="text-left">{t('hunt.session')} {report.seconds ? report.seconds + ' s' : ''}</th><td>{report.dps !== null && report.rounded.has('Damage') && '≈'}{fmt(report.dps)}</td><td>{report.healing !== null && report.rounded.has('Healing') && '≈'}{fmt(report.healing)}</td></tr>
              <tr><th className="text-left">{t('hunt.hourly')}</th><td>{report.hourlyDps !== null && report.rounded.has('Damage/h') && '≈'}{fmt(report.hourlyDps)}</td><td>{report.hourlyHealing !== null && report.rounded.has('Healing/h') && '≈'}{fmt(report.hourlyHealing)}</td></tr>
              {valid && <tr><th className="text-left">{t('hunt.adjusted')}</th><td>{report.dps !== null && report.rounded.has('Damage') && '≈'}{fmt(adjusted(report.dps))}</td><td>{report.healing !== null && report.rounded.has('Healing') && '≈'}{fmt(adjusted(report.healing))}</td></tr>}
            </tbody>
          </table>
          {report.rateMinutes !== null && <p>{t('hunt.rateTime')} ≈ {formatFixed(report.rateMinutes, 1)} min</p>}
          <p>{t('hunt.scope')}</p>
          {!!report.entries.length && <button type="button" className="field text-gold-300 disabled:opacity-50" disabled={!report.entries.length || report.tooLarge}
            onClick={() => onApply(report.entries)}>{t('hunt.apply')}</button>}
        </>}
      </div>
    </details>
  );
}
