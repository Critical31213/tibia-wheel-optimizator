import { useState } from 'react';
import { useT } from '../i18n';
import { cx } from '../lib/labels';
import { copyText, plannerUrl } from '../lib/planner';

/** Copies the planner code of the viewed wheel and opens it in the official planner. */
export function ExportActions({ code, busy, compact }: { code: string | undefined; busy: boolean; compact?: boolean }) {
  const t = useT();
  // The status belongs to the code it was shown for.
  const [status, setStatus] = useState<{ code: string; ok: boolean } | null>(null);
  const shown = status && status.code === code ? status : null;
  const ready = !!code && !busy;
  const copy = async () => {
    if (code) setStatus({ code, ok: await copyText(code) });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={!ready} onClick={() => void copy()} className={cx('action-primary', !compact && 'max-lg:hidden')}>
        {t(shown?.ok ? 'export.copiedShort' : 'export.copyCode')}
      </button>
      {!compact && ready && (
        <a href={plannerUrl(code)} target="_blank" rel="noreferrer" className="action-secondary">
          {t('export.open')}
        </a>
      )}
      <span role="status" className="sr-only">{shown?.ok ? t('export.copied') : ''}</span>
      {shown && !shown.ok && (
        <label className="w-full text-xs text-amber-200">
          {t('export.copyFailed')}
          <input type="text" readOnly value={shown.code} onFocus={(e) => e.target.select()} className="field mt-1 font-mono text-xs" />
        </label>
      )}
    </div>
  );
}
