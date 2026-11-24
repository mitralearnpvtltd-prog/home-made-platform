/**
 * Waiting-time priority derived from order created_at vs server "now".
 * Not persisted — recomputed on each admin list/detail response.
 *
 * Rules (inclusive lower bounds):
 * - High:   waiting >= 2 hours
 * - Medium: waiting >= 1 hour and < 2 hours
 * - Low:    waiting < 1 hour
 *
 * Completed / cancelled orders have no delivery priority (null → UI "—").
 */

export type AdminOrderPriority = 'high' | 'medium' | 'low';

const HOUR_MS = 60 * 60 * 1000;

export function computeOrderPriority(
  createdAt: string,
  status: string,
  nowMs: number = Date.now(),
): AdminOrderPriority | null {
  if (status === 'completed' || status === 'cancelled') {
    return null;
  }
  const createdMs = Date.parse(createdAt);
  if (Number.isNaN(createdMs)) {
    return null;
  }
  const waitingMs = nowMs - createdMs;
  if (waitingMs >= 2 * HOUR_MS) return 'high';
  if (waitingMs >= 1 * HOUR_MS) return 'medium';
  return 'low';
}

/**
 * Rank for High→Low: high=0, medium=1, low=2, terminal/null=3 (always last).
 */
export function priorityRankHighToLow(
  priority: AdminOrderPriority | null,
): number {
  if (priority === 'high') return 0;
  if (priority === 'medium') return 1;
  if (priority === 'low') return 2;
  return 3;
}

/**
 * Rank for Low→High: low=0, medium=1, high=2, terminal/null=3 (always last).
 */
export function priorityRankLowToHigh(
  priority: AdminOrderPriority | null,
): number {
  if (priority === 'low') return 0;
  if (priority === 'medium') return 1;
  if (priority === 'high') return 2;
  return 3;
}

/**
 * Rank for Medium first: medium=0, high=1, low=2, terminal/null=3.
 */
export function priorityRankMediumFirst(
  priority: AdminOrderPriority | null,
): number {
  if (priority === 'medium') return 0;
  if (priority === 'high') return 1;
  if (priority === 'low') return 2;
  return 3;
}

export type PrioritySortMode = 'high_to_low' | 'low_to_high' | 'medium_first';

export function compareByPriorityThenOldest(
  a: { priority: AdminOrderPriority | null; createdAt: string },
  b: { priority: AdminOrderPriority | null; createdAt: string },
  mode: PrioritySortMode | 'desc' | 'asc',
): number {
  // desc = High→Low, asc = Low→High (legacy list query order param).
  const normalized: PrioritySortMode =
    mode === 'desc'
      ? 'high_to_low'
      : mode === 'asc'
        ? 'low_to_high'
        : mode;
  const rankA =
    normalized === 'high_to_low'
      ? priorityRankHighToLow(a.priority)
      : normalized === 'low_to_high'
        ? priorityRankLowToHigh(a.priority)
        : priorityRankMediumFirst(a.priority);
  const rankB =
    normalized === 'high_to_low'
      ? priorityRankHighToLow(b.priority)
      : normalized === 'low_to_high'
        ? priorityRankLowToHigh(b.priority)
        : priorityRankMediumFirst(b.priority);
  if (rankA !== rankB) return rankA - rankB;
  // Same priority band: oldest first (created_at ascending).
  return a.createdAt.localeCompare(b.createdAt);
}
