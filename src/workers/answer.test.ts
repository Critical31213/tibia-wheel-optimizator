import { describe, expect, it } from 'vitest';
import type { OptimizerInput, OptimizerResult } from '../types';
import { answer } from './answer';
import type { OptimizeReply } from './optimize.worker';

const input = (points: number, searchMode?: OptimizerInput['searchMode']): OptimizerInput => ({ vocation: 'knight', points, monster: null, priority: 0, searchMode });
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The handler with a fake optimizer that records what it was asked. */
function setup(fail = false) {
  const calls: string[] = [];
  const replies: OptimizeReply[] = [];
  const handle = answer(
    (x) => {
      calls.push(`${x.points} ${x.searchMode}`);
      if (fail) throw new Error('broken');
      return {} as OptimizerResult;
    },
    (r) => replies.push(r),
  );
  return { calls, replies, send: (id: number, x: OptimizerInput) => void handle({ data: { id, input: x } }) };
}

describe('D177: quick answer first', () => {
  it('answers a deep search with a quick build, then the refined one', async () => {
    const { calls, replies, send } = setup();
    send(1, input(500, 'deep'));
    await settle();
    expect(calls).toEqual(['500 accurate', '500 deep']);
    expect(replies.map((r) => [r.id, r.final])).toEqual([[1, false], [1, true]]);
  });

  it('a newer input skips the refinement and the inputs in between', async () => {
    const { calls, replies, send } = setup();
    send(1, input(500, 'deep'));
    send(2, input(600, 'deep'));
    send(3, input(700, 'deep'));
    await settle();
    expect(calls).toEqual(['500 accurate', '700 accurate', '700 deep']);
    expect(replies.at(-1)).toMatchObject({ id: 3, final: true });
  });

  it('other search modes are answered once; an error ends the request', async () => {
    const once = setup();
    once.send(1, input(500));
    await settle();
    expect(once.replies.map((r) => r.final)).toEqual([true]);
    const broken = setup(true);
    broken.send(1, input(500, 'deep'));
    await settle();
    expect(broken.replies).toEqual([{ id: 1, final: true, error: 'broken' }]);
  });
});
