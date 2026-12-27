import type { OptimizerInput, OptimizerResult } from '../types';
import type { OptimizeReply, OptimizeRequest } from './optimize.worker';

/** Lets messages that arrived during a computation be handled. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * D178: message handler of the optimizer worker. A deep search is answered twice, first with a quick build. A newer
 * request replaces a waiting one and skips the refinement of the running one.
 */
export function answer(optimize: (input: OptimizerInput) => OptimizerResult, post: (reply: OptimizeReply) => void) {
  let next: OptimizeRequest | null = null;
  let active = false;
  const reply = ({ id, input }: OptimizeRequest, final: boolean) => {
    try {
      post({ id, final, result: optimize(final ? input : { ...input, searchMode: 'accurate' }) });
      return true;
    } catch (err) {
      post({ id, final: true, error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  };
  return async (e: { data: OptimizeRequest }) => {
    next = e.data;
    if (active) return;
    active = true;
    while (next) {
      const req: OptimizeRequest = next;
      next = null;
      if (req.input.searchMode === 'deep') {
        if (!reply(req, false)) continue;
        await pause();
        if (next) continue;
      }
      reply(req, true);
      await pause();
    }
    active = false;
  };
}
