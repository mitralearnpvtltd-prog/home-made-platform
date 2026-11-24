import { BadRequestException } from '@nestjs/common';
import {
  GPS_MAX_ACCURACY_METERS,
  GPS_RECORDED_AT_MAX_AGE_MS,
  GPS_RECORDED_AT_MAX_FUTURE_MS,
  assertGpsAccuracyMeters,
  assertGpsRecordedAtFresh,
  isPostgresUniqueViolation,
} from './delivery-gps.validation';

describe('delivery GPS validation (mocked — no database)', () => {
  const now = Date.parse('2026-11-22T12:00:00.000Z');

  describe('recordedAt freshness', () => {
    it('accepts a valid recent timestamp', () => {
      expect(() =>
        assertGpsRecordedAtFresh(new Date(now - 30_000).toISOString(), now),
      ).not.toThrow();
    });

    it('rejects timestamps older than 2 minutes', () => {
      expect(() =>
        assertGpsRecordedAtFresh(
          new Date(now - GPS_RECORDED_AT_MAX_AGE_MS - 1).toISOString(),
          now,
        ),
      ).toThrow(BadRequestException);
    });

    it('rejects timestamps more than 30 seconds in the future', () => {
      expect(() =>
        assertGpsRecordedAtFresh(
          new Date(now + GPS_RECORDED_AT_MAX_FUTURE_MS + 1).toISOString(),
          now,
        ),
      ).toThrow(BadRequestException);
    });

    it('rejects non-parseable timestamps', () => {
      expect(() => assertGpsRecordedAtFresh('not-a-date', now)).toThrow(
        BadRequestException,
      );
    });
  });

  describe('accuracyMeters', () => {
    it('allows omitted accuracy', () => {
      expect(() => assertGpsAccuracyMeters(undefined)).not.toThrow();
      expect(() => assertGpsAccuracyMeters(null)).not.toThrow();
    });

    it('rejects negative accuracy', () => {
      expect(() => assertGpsAccuracyMeters(-1)).toThrow(BadRequestException);
    });

    it('rejects accuracy above 5,000 meters', () => {
      expect(() =>
        assertGpsAccuracyMeters(GPS_MAX_ACCURACY_METERS + 1),
      ).toThrow(BadRequestException);
    });

    it('accepts accuracy at the 5,000 meter limit', () => {
      expect(() =>
        assertGpsAccuracyMeters(GPS_MAX_ACCURACY_METERS),
      ).not.toThrow();
    });
  });

  describe('unique violation detection', () => {
    it('detects Postgres 23505', () => {
      expect(isPostgresUniqueViolation({ code: '23505' })).toBe(true);
    });

    it('detects duplicate-key messages', () => {
      expect(
        isPostgresUniqueViolation({
          message:
            'duplicate key value violates unique constraint "delivery_tracking_sessions_one_open_per_order_uidx"',
        }),
      ).toBe(true);
    });
  });
});
