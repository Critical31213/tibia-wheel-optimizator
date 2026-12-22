import { useId, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useT } from '../i18n';
import { cx } from '../lib/labels';
import { Help } from './Panel';

export interface TabItem<T extends string> {
  id: T;
  label: string;
  help?: string;
  content: ReactNode;
}

/** Panel with one visible tab (roving tabindex, arrows / Home / End). */
export function Tabs<T extends string>({ items, value, onChange, label }: { items: TabItem<T>[]; value: T; onChange: (v: T) => void; label: string }) {
  const t = useT();
  const id = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  // A tab can disappear with the result (weapon): the first one takes over.
  const index = Math.max(0, items.findIndex((x) => x.id === value));
  const active = items[index];

  const onKeyDown = (e: KeyboardEvent) => {
    const n = items.length;
    const next = { ArrowRight: (index + 1) % n, ArrowLeft: (index - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChange(items[next].id);
    refs.current[next]?.focus();
  };

  return (
    <section className="panel" aria-label={label}>
      <div className="relative mb-4 flex items-center justify-between gap-3 border-b border-ink-600">
        <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex min-w-0 gap-1 overflow-x-auto">
          {items.map((x, i) => (
            <button
              key={x.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${x.id}`}
              aria-selected={i === index}
              aria-controls={`${id}-panel`}
              tabIndex={i === index ? 0 : -1}
              onClick={() => onChange(x.id)}
              className={cx(
                'shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium -outline-offset-2',
                i === index ? 'border-select-400 text-select-200' : 'border-transparent text-parchment-300 hover:text-parchment-50',
              )}
            >
              {x.label}
            </button>
          ))}
        </div>
        {active.help && <Help label={t('help.label', { title: active.label })} text={active.help} />}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${active.id}`}>
        {active.content}
      </div>
    </section>
  );
}
