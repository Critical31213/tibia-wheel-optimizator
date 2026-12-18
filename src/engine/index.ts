/**
 * Engine public API. Signatures `getWheel`, `optimize`, `pointsForLevel` are
 * the contract the UI relies on. See docs/modules/engine.md.
 */
import type { OptimizerInput, OptimizerResult, Vocation, WheelDefinition } from '../types';
import { runOptimizer } from './optimizer';
export { requirementPoints, revelationOptions } from './optimizer';
import { getEngineWheel } from './wheel/build';

/** Wheel definition for a vocation (cached; treat as read-only). */
export function getWheel(vocation: Vocation): WheelDefinition {
  return getEngineWheel(vocation).definition;
}

export function optimize(input: OptimizerInput): OptimizerResult {
  return runOptimizer(input);
}

export { pointsForLevel, MAX_EXTRA_POINTS, MIN_LEVEL_FOR_POINTS } from './points';

export { ENGINE_MESSAGES, renderMessage, type EngineMessageKey } from './messages';
export { DEFAULT_CONTEXT, huntTargetsDefault } from './spells';
export { getEngineWheel, isAvailable } from './wheel/build';
