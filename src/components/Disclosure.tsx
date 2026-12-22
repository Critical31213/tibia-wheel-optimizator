import type { ReactNode } from 'react';

/** Arrow of a section that opens: points down inside an open `Disclosure` or when `open` is set. */
export function Chevron({ open }: { open?: boolean }) {
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true" className={`size-3 shrink-0 text-gold-400 transition-transform group-open/disclosure:rotate-90 ${open ? 'rotate-90' : ''}`}>
      <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** Closed-by-default details below the conclusions. */
export function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group/disclosure border-t border-ink-700 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-parchment-100 hover:text-gold-300">
        <Chevron />
        {title}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}
