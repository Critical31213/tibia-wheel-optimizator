import { useEffect, useMemo, useRef, useState } from 'react';
import { optimize } from '../lib/api';
import type { OptimizerInput, OptimizerResult } from '../types';
import type { OptimizeReply, OptimizeRequest } from '../workers/optimize.worker';

interface Finished {
  result: OptimizerResult;
  input: OptimizerInput;
  /** False: a quick build shown until the deep search is done. */
  final: boolean;
}
export interface Optimized {
  /** Newest finished result and the input that produced it. */
  result: OptimizerResult | null;
  input: OptimizerInput | null;
  /** A newer input is being computed, or the shown build is still being refined. */
  busy: boolean;
  /** The shown build belongs to an older input. */
  stale: boolean;
}

/**
 * D42: optimizes in a Web Worker so typing and sliders stay responsive. D178: the worker answers a deep search twice, with a
 * quick build and then the refined one, and drops the refinement when a newer input arrives. Without Worker support, or
 * after a worker failure, it computes on the main thread.
 */
export function useOptimizer(input: OptimizerInput | null): Optimized {
  const [fallback, setFallback] = useState(() => typeof Worker === 'undefined');
  const [finished, setFinished] = useState<Finished | null>(null);
  const worker = useRef<Worker | null>(null);
  /** Requests that can still be answered, oldest first. */
  const sent = useRef<OptimizeRequest[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    if (fallback) return;
    const w = new Worker(new URL('../workers/optimize.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onmessage = (e: MessageEvent<OptimizeReply>) => {
      const { id, result, final } = e.data;
      const done = sent.current.find((r) => r.id === id);
      if (!done) return;
      sent.current = sent.current.filter((r) => r.id >= id);
      // An error is rethrown on the main thread (same behaviour as before the worker).
      setFinished({ result: result ?? optimize(done.input), input: done.input, final });
    };
    w.onerror = () => setFallback(true);
    return () => {
      w.terminate();
      worker.current = null;
      sent.current = [];
    };
  }, [fallback]);

  useEffect(() => {
    const w = worker.current;
    if (!input || !w) return;
    const req = { id: ++seq.current, input };
    sent.current.push(req);
    w.postMessage(req);
  }, [input, fallback]);

  const direct = useMemo(() => (fallback && input ? { result: optimize(input), input } : null), [fallback, input]);
  if (direct) return { ...direct, busy: false, stale: false };
  if (!input) return { result: null, input: null, busy: false, stale: false };
  const stale = finished?.input !== input;
  return { result: finished?.result ?? null, input: finished?.input ?? null, busy: stale || !finished?.final, stale };
}
