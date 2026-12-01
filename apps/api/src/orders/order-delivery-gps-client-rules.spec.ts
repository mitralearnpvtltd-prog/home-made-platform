/**
 * Contract mirror of apps/web/src/lib/orderDeliveryGps.ts (Phase 2 customer map).
 * Web package has no Jest runner — keep policy covered in the API suite.
 */

const ORDER_DELIVERY_GPS_POLL_MS = 4500;
const MOVE_EPSILON = 0.00005;

type GeoPoint = { lat: number; lng: number; label: string; source: string };

type OrderDeliveryLocation =
  | {
      active: true;
      latitude: number;
      longitude: number;
      recordedAt: string;
      headingDegrees: number | null;
      partner: { displayName: string; phone: string | null } | null;
    }
  | {
      active: false;
      partner: { displayName: string; phone: string | null } | null;
    };

function shouldPollOrderDeliveryGps(status: string | null | undefined): boolean {
  if (!status) return false;
  return status !== 'completed' && status !== 'cancelled';
}

function isAbortLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string; details?: unknown };
  if (e.name === 'AbortError') return true;
  if (typeof e.message === 'string' && /abort/i.test(e.message)) return true;
  const details = e.details;
  if (details instanceof Error) {
    if (details.name === 'AbortError') return true;
    if (/abort/i.test(details.message)) return true;
  }
  return false;
}

function courierGpsFromDeliveryLocation(
  response: OrderDeliveryLocation,
): GeoPoint | null {
  if (!response.active) return null;
  const { latitude: lat, longitude: lng } = response;
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng, label: 'Delivery partner', source: 'database' };
}

function coordinatesMoved(
  prev: { lat: number; lng: number } | null,
  next: { lat: number; lng: number } | null,
): boolean {
  if (!prev || !next) return false;
  return (
    Math.abs(prev.lat - next.lat) > MOVE_EPSILON ||
    Math.abs(prev.lng - next.lng) > MOVE_EPSILON
  );
}

function resolvePartnerGpsUiState(input: {
  pollEligible: boolean;
  courierGps: GeoPoint | null;
  sawActiveOnce: boolean;
}): 'live' | 'waiting' | 'ended' | 'unavailable' {
  if (!input.pollEligible) {
    return input.sawActiveOnce ? 'ended' : 'unavailable';
  }
  if (input.courierGps) return 'live';
  return input.sawActiveOnce ? 'ended' : 'waiting';
}

/** Minimal poll scheduler model for cleanup / eligibility tests. */
function createPollController(opts: {
  eligible: boolean;
  onTick: () => void;
}) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let aborted = false;
  let ticks = 0;

  const stop = () => {
    aborted = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = () => {
    if (aborted || !opts.eligible) return;
    timer = setTimeout(() => {
      ticks += 1;
      opts.onTick();
      schedule();
    }, ORDER_DELIVERY_GPS_POLL_MS);
  };

  if (opts.eligible) {
    ticks += 1;
    opts.onTick();
    schedule();
  }

  return {
    stop,
    get ticks() {
      return ticks;
    },
    get running() {
      return timer !== null;
    },
  };
}

describe('order delivery GPS client rules (Phase 2 contract)', () => {
  it('maps active GPS response into courierGps', () => {
    const point = courierGpsFromDeliveryLocation({
      active: true,
      latitude: 12.900197,
      longitude: 77.636678,
      recordedAt: new Date().toISOString(),
      headingDegrees: null,
      partner: null,
    });
    expect(point).toEqual({
      lat: 12.900197,
      lng: 77.636678,
      label: 'Delivery partner',
      source: 'database',
    });
  });

  it('clears courierGps when active is false', () => {
    expect(
      courierGpsFromDeliveryLocation({ active: false, partner: null }),
    ).toBeNull();
  });

  it('does not poll completed or cancelled orders', () => {
    expect(shouldPollOrderDeliveryGps('preparing')).toBe(true);
    expect(shouldPollOrderDeliveryGps('ready_for_pickup')).toBe(true);
    expect(shouldPollOrderDeliveryGps('completed')).toBe(false);
    expect(shouldPollOrderDeliveryGps('cancelled')).toBe(false);
  });

  it('stops the poll scheduler on cleanup (unmount)', () => {
    jest.useFakeTimers();
    const onTick = jest.fn();
    const poll = createPollController({ eligible: true, onTick });
    expect(onTick).toHaveBeenCalledTimes(1);
    poll.stop();
    jest.advanceTimersByTime(ORDER_DELIVERY_GPS_POLL_MS * 3);
    expect(onTick).toHaveBeenCalledTimes(1);
    expect(poll.running).toBe(false);
    jest.useRealTimers();
  });

  it('does not start polling when the order is not eligible', () => {
    jest.useFakeTimers();
    const onTick = jest.fn();
    const poll = createPollController({ eligible: false, onTick });
    jest.advanceTimersByTime(ORDER_DELIVERY_GPS_POLL_MS * 2);
    expect(onTick).not.toHaveBeenCalled();
    poll.stop();
    jest.useRealTimers();
  });

  it('treats abort-like errors as non-banner failures', () => {
    expect(
      isAbortLikeError({
        name: 'ApiError',
        message: 'Unable to reach the API: signal is aborted without reason',
        details: Object.assign(new Error('signal is aborted without reason'), {
          name: 'AbortError',
        }),
      }),
    ).toBe(true);
    expect(isAbortLikeError({ name: 'AbortError', message: 'Aborted' })).toBe(
      true,
    );
    expect(isAbortLikeError({ message: 'Network down' })).toBe(false);
  });

  it('resolves waiting / live / ended UI states honestly', () => {
    expect(
      resolvePartnerGpsUiState({
        pollEligible: true,
        courierGps: null,
        sawActiveOnce: false,
      }),
    ).toBe('waiting');
    expect(
      resolvePartnerGpsUiState({
        pollEligible: true,
        courierGps: {
          lat: 12.9,
          lng: 77.6,
          label: 'Delivery partner',
          source: 'database',
        },
        sawActiveOnce: true,
      }),
    ).toBe('live');
    expect(
      resolvePartnerGpsUiState({
        pollEligible: true,
        courierGps: null,
        sawActiveOnce: true,
      }),
    ).toBe('ended');
  });

  it('detects real movement vs near-stationary noise', () => {
    const a = { lat: 12.9, lng: 77.6 };
    expect(coordinatesMoved(a, { lat: 12.9, lng: 77.6 })).toBe(false);
    expect(coordinatesMoved(a, { lat: 12.901, lng: 77.6 })).toBe(true);
  });
});
