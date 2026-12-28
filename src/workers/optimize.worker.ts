/// <reference lib="webworker" />
// Runs the optimizer off the UI thread (D42); only the newest input is computed.
import { optimize } from '../engine';
import type { OptimizerInput, OptimizerResult } from '../types';
import { answer } from './answer';

export interface OptimizeRequest {
  id: number;
  input: OptimizerInput;
}
export interface OptimizeReply {
  id: number;
  result?: OptimizerResult;
  error?: string;
  /** False: a quick build, the refined one follows unless a newer request arrives. */
  final: boolean;
}

self.onmessage = answer(optimize, (reply) => self.postMessage(reply));
