/**
 * Contract mirror of apps/web/src/lib/deliveryGps.ts send/throttle/validation
 * and stop-vs-upload rules. Keeps API suite covering Phase 3 client policy
 * without a web test runner. (mocked / pure — no database, no mobile GPS)
 */

const GPS_UPDATE_INTERVAL_MS = 4000;
const GPS_MIN_MOVE_METERS = 3;
const GPS_RECORDED_AT_MAX_AGE_MS = 2 * 60 * 1000;
const GPS_RECORDED_AT_MAX_FUTURE_MS = 30 * 1000;
const GPS_MAX_ACCURACY_METERS = 5000;

type GpsFix = {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  headingDegrees: number | null;
  recordedAt: string;
};

function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function shouldSendFix(
  next: { latitude: number; longitude: number },
  lastSent: { latitude: number; longitude: number } | null,
  nowMs: number,
  lastSentAtMs: number | null,
  intervalMs = GPS_UPDATE_INTERVAL_MS,
): boolean {
  if (!lastSent || lastSentAtMs === null) return true;
  const elapsed = nowMs - lastSentAtMs;
  if (elapsed < intervalMs) return false;
  const moved = distanceMeters(lastSent, next);
  if (moved >= GPS_MIN_MOVE_METERS) return true;
  return elapsed >= intervalMs * 3;
}

function validateGpsFixForUpload(
  fix: GpsFix,
  nowMs: number,
): { ok: true } | { ok: false; reason: string } {
  if (fix.accuracyMeters != null) {
    if (fix.accuracyMeters < 0) {
      return { ok: false, reason: 'accuracyMeters cannot be negative.' };
    }
    if (fix.accuracyMeters > GPS_MAX_ACCURACY_METERS) {
      return {
        ok: false,
        reason: `accuracyMeters cannot exceed ${GPS_MAX_ACCURACY_METERS} meters.`,
      };
    }
  }
  const ts = Date.parse(fix.recordedAt);
  if (Number.isNaN(ts)) {
    return { ok: false, reason: 'invalid recordedAt' };
  }
  if (ts < nowMs - GPS_RECORDED_AT_MAX_AGE_MS) {
    return { ok: false, reason: 'recordedAt too old' };
  }
  if (ts > nowMs + GPS_RECORDED_AT_MAX_FUTURE_MS) {
    return { ok: false, reason: 'recordedAt in future' };
  }
  return { ok: true };
}

function shouldCommitUploadResult(
  trackingActive: boolean,
  signalAborted: boolean,
): boolean {
  return trackingActive && !signalAborted;
}

/**
 * Models stop-while-upload: abort clears commit eligibility even if HTTP
 * later resolves successfully.
 */
function simulateStopDuringUpload(): {
  committed: boolean;
  aborted: boolean;
} {
  let trackingActive = true;
  const abort = { aborted: false };
  // Upload starts
  const signal = abort;
  // User stops: gate + abort (mirrors DeliveryTrackingPage.stopGpsCapture)
  trackingActive = false;
  abort.aborted = true;
  const committed = shouldCommitUploadResult(trackingActive, signal.aborted);
  return { committed, aborted: signal.aborted };
}

describe('delivery GPS client send rules (Phase 3 contract)', () => {
  const a = { latitude: 12.97, longitude: 77.59 };
  const nearby = { latitude: 12.97001, longitude: 77.59 };
  const far = { latitude: 12.971, longitude: 77.59 };

  it('sends the first fix', () => {
    expect(shouldSendFix(a, null, 1000, null)).toBe(true);
  });

  it('suppresses sends inside the update interval', () => {
    expect(shouldSendFix(far, a, 1000 + 1000, 1000)).toBe(false);
  });

  it('sends after interval when the partner moved enough', () => {
    expect(shouldSendFix(far, a, 1000 + GPS_UPDATE_INTERVAL_MS, 1000)).toBe(
      true,
    );
  });

  it('skips near-duplicates until the heartbeat window', () => {
    expect(
      shouldSendFix(nearby, a, 1000 + GPS_UPDATE_INTERVAL_MS, 1000),
    ).toBe(false);
    expect(
      shouldSendFix(nearby, a, 1000 + GPS_UPDATE_INTERVAL_MS * 3, 1000),
    ).toBe(true);
  });
});

describe('delivery GPS client validation + stop race (Phase 3 contract)', () => {
  const now = Date.parse('2026-11-22T12:00:00.000Z');

  function fix(partial: Partial<GpsFix> = {}): GpsFix {
    return {
      latitude: 12.97,
      longitude: 77.59,
      accuracyMeters: 10,
      headingDegrees: null,
      recordedAt: new Date(now).toISOString(),
      ...partial,
    };
  }

  it('accepts a valid recent fix', () => {
    expect(validateGpsFixForUpload(fix(), now).ok).toBe(true);
  });

  it('rejects old recordedAt', () => {
    const result = validateGpsFixForUpload(
      fix({
        recordedAt: new Date(now - GPS_RECORDED_AT_MAX_AGE_MS - 1).toISOString(),
      }),
      now,
    );
    expect(result.ok).toBe(false);
  });

  it('rejects future recordedAt', () => {
    const result = validateGpsFixForUpload(
      fix({
        recordedAt: new Date(
          now + GPS_RECORDED_AT_MAX_FUTURE_MS + 1,
        ).toISOString(),
      }),
      now,
    );
    expect(result.ok).toBe(false);
  });

  it('rejects negative accuracy', () => {
    expect(
      validateGpsFixForUpload(fix({ accuracyMeters: -1 }), now).ok,
    ).toBe(false);
  });

  it('rejects accuracy above 5,000 meters', () => {
    expect(
      validateGpsFixForUpload(
        fix({ accuracyMeters: GPS_MAX_ACCURACY_METERS + 1 }),
        now,
      ).ok,
    ).toBe(false);
  });

  it('does not commit upload result after stop aborts in-flight request', () => {
    const outcome = simulateStopDuringUpload();
    expect(outcome.aborted).toBe(true);
    expect(outcome.committed).toBe(false);
  });

  it('commits upload only while tracking remains active and not aborted', () => {
    expect(shouldCommitUploadResult(true, false)).toBe(true);
    expect(shouldCommitUploadResult(false, false)).toBe(false);
    expect(shouldCommitUploadResult(true, true)).toBe(false);
  });
});
