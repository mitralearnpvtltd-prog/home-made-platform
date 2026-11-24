import {
  compareByPriorityThenOldest,
  computeOrderPriority,
  priorityRankHighToLow,
  priorityRankLowToHigh,
  priorityRankMediumFirst,
} from './admin-order-priority';

describe('computeOrderPriority', () => {
  const now = Date.parse('2026-11-23T12:00:00.000Z');

  it('returns low when waiting under 1 hour', () => {
    expect(
      computeOrderPriority('2026-11-23T11:30:00.000Z', 'placed', now),
    ).toBe('low');
  });

  it('returns medium at the 1-hour boundary (inclusive)', () => {
    expect(
      computeOrderPriority('2026-11-23T11:00:00.000Z', 'confirmed', now),
    ).toBe('medium');
  });

  it('returns medium just under 2 hours', () => {
    expect(
      computeOrderPriority('2026-11-23T10:00:00.001Z', 'preparing', now),
    ).toBe('medium');
  });

  it('returns high at the 2-hour boundary (inclusive)', () => {
    expect(
      computeOrderPriority('2026-11-23T10:00:00.000Z', 'placed', now),
    ).toBe('high');
  });

  it('returns high when waiting more than 2 hours', () => {
    expect(
      computeOrderPriority('2026-11-23T08:00:00.000Z', 'ready_for_pickup', now),
    ).toBe('high');
  });

  it('returns null for completed and cancelled', () => {
    expect(
      computeOrderPriority('2026-11-23T08:00:00.000Z', 'completed', now),
    ).toBeNull();
    expect(
      computeOrderPriority('2026-11-23T08:00:00.000Z', 'cancelled', now),
    ).toBeNull();
  });

  it('returns null for invalid created_at', () => {
    expect(computeOrderPriority('not-a-date', 'placed', now)).toBeNull();
  });
});

describe('priority sort ranks', () => {
  it('orders high → medium → low → null for High-to-Low', () => {
    expect(priorityRankHighToLow('high')).toBe(0);
    expect(priorityRankHighToLow('medium')).toBe(1);
    expect(priorityRankHighToLow('low')).toBe(2);
    expect(priorityRankHighToLow(null)).toBe(3);
  });

  it('orders low → medium → high → null for Low-to-High', () => {
    expect(priorityRankLowToHigh('low')).toBe(0);
    expect(priorityRankLowToHigh('medium')).toBe(1);
    expect(priorityRankLowToHigh('high')).toBe(2);
    expect(priorityRankLowToHigh(null)).toBe(3);
  });

  it('ranks Medium first then High then Low', () => {
    expect(priorityRankMediumFirst('medium')).toBe(0);
    expect(priorityRankMediumFirst('high')).toBe(1);
    expect(priorityRankMediumFirst('low')).toBe(2);
    expect(priorityRankMediumFirst(null)).toBe(3);
  });
});

describe('compareByPriorityThenOldest', () => {
  it('sorts High to Low then oldest within the same band', () => {
    const rows = [
      { priority: 'low' as const, createdAt: '2026-11-23T11:50:00.000Z' },
      { priority: 'high' as const, createdAt: '2026-11-23T08:30:00.000Z' },
      { priority: 'high' as const, createdAt: '2026-11-23T08:00:00.000Z' },
      { priority: 'medium' as const, createdAt: '2026-11-23T10:30:00.000Z' },
      { priority: null, createdAt: '2026-11-23T07:00:00.000Z' },
    ];
    const sorted = [...rows].sort((a, b) =>
      compareByPriorityThenOldest(a, b, 'desc'),
    );
    expect(sorted.map((r) => `${r.priority}:${r.createdAt}`)).toEqual([
      'high:2026-11-23T08:00:00.000Z',
      'high:2026-11-23T08:30:00.000Z',
      'medium:2026-11-23T10:30:00.000Z',
      'low:2026-11-23T11:50:00.000Z',
      'null:2026-11-23T07:00:00.000Z',
    ]);
  });

  it('sorts Low to High then oldest within the same band', () => {
    const rows = [
      { priority: 'high' as const, createdAt: '2026-11-23T08:00:00.000Z' },
      { priority: 'low' as const, createdAt: '2026-11-23T11:50:00.000Z' },
      { priority: 'low' as const, createdAt: '2026-11-23T11:40:00.000Z' },
      { priority: 'medium' as const, createdAt: '2026-11-23T10:30:00.000Z' },
    ];
    const sorted = [...rows].sort((a, b) =>
      compareByPriorityThenOldest(a, b, 'asc'),
    );
    expect(sorted.map((r) => `${r.priority}:${r.createdAt}`)).toEqual([
      'low:2026-11-23T11:40:00.000Z',
      'low:2026-11-23T11:50:00.000Z',
      'medium:2026-11-23T10:30:00.000Z',
      'high:2026-11-23T08:00:00.000Z',
    ]);
  });

  it('sorts Medium first then High then Low with oldest within band', () => {
    const rows = [
      { priority: 'low' as const, createdAt: '2026-11-23T11:50:00.000Z' },
      { priority: 'high' as const, createdAt: '2026-11-23T08:30:00.000Z' },
      { priority: 'medium' as const, createdAt: '2026-11-23T10:40:00.000Z' },
      { priority: 'medium' as const, createdAt: '2026-11-23T10:30:00.000Z' },
      { priority: null, createdAt: '2026-11-23T07:00:00.000Z' },
    ];
    const sorted = [...rows].sort((a, b) =>
      compareByPriorityThenOldest(a, b, 'medium_first'),
    );
    expect(sorted.map((r) => `${r.priority}:${r.createdAt}`)).toEqual([
      'medium:2026-11-23T10:30:00.000Z',
      'medium:2026-11-23T10:40:00.000Z',
      'high:2026-11-23T08:30:00.000Z',
      'low:2026-11-23T11:50:00.000Z',
      'null:2026-11-23T07:00:00.000Z',
    ]);
  });
});
