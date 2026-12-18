/** Level from which promotion points are earned (1 per level above 50). */
export const MIN_LEVEL_FOR_POINTS = 50;
/** D54: extra points (promotion scrolls, weekly tasks, bounties, gem upgrades…); the total is still capped by the wheel. */
export const MAX_EXTRA_POINTS = 1000;

/**
 * Promotion points at a given level: max(0, level − 50), plus optional points
 * from scrolls and other sources (0–1000). Premium/promotion are assumed.
 */
export function pointsForLevel(level: number, scrollPoints = 0): number {
  const base = Math.max(0, Math.floor(Number.isFinite(level) ? level : 0) - MIN_LEVEL_FOR_POINTS);
  const scrolls = Math.max(0, Math.min(MAX_EXTRA_POINTS, Math.floor(Number.isFinite(scrollPoints) ? scrollPoints : 0)));
  return base > 0 ? base + scrolls : 0;
}
