import { BadRequestException } from '@nestjs/common';

/** Max age of client GPS `recordedAt` relative to server time. */
export const GPS_RECORDED_AT_MAX_AGE_MS = 2 * 60 * 1000;

/** Max future skew allowed for client GPS `recordedAt`. */
export const GPS_RECORDED_AT_MAX_FUTURE_MS = 30 * 1000;

/** Reject absurd GPS accuracy readings (optional field). */
export const GPS_MAX_ACCURACY_METERS = 5000;

export function assertGpsRecordedAtFresh(
  recordedAt: string,
  nowMs: number = Date.now(),
): void {
  const ts = Date.parse(recordedAt);
  if (Number.isNaN(ts)) {
    throw new BadRequestException(
      'recordedAt must be a valid ISO-8601 timestamp.',
    );
  }
  if (ts < nowMs - GPS_RECORDED_AT_MAX_AGE_MS) {
    throw new BadRequestException(
      'recordedAt is too old. GPS fix must be within the last 2 minutes.',
    );
  }
  if (ts > nowMs + GPS_RECORDED_AT_MAX_FUTURE_MS) {
    throw new BadRequestException(
      'recordedAt is too far in the future (max 30 seconds ahead of server time).',
    );
  }
}

export function assertGpsAccuracyMeters(
  accuracyMeters: number | null | undefined,
): void {
  if (accuracyMeters === undefined || accuracyMeters === null) {
    return;
  }
  if (typeof accuracyMeters !== 'number' || !Number.isFinite(accuracyMeters)) {
    throw new BadRequestException('accuracyMeters must be a finite number.');
  }
  if (accuracyMeters < 0) {
    throw new BadRequestException('accuracyMeters cannot be negative.');
  }
  if (accuracyMeters > GPS_MAX_ACCURACY_METERS) {
    throw new BadRequestException(
      `accuracyMeters cannot exceed ${GPS_MAX_ACCURACY_METERS} meters.`,
    );
  }
}

/** PostgREST / Postgres unique_violation detection for concurrent open. */
export function isPostgresUniqueViolation(error: {
  code?: string;
  message?: string;
}): boolean {
  if (error.code === '23505') {
    return true;
  }
  const message = (error.message ?? '').toLowerCase();
  return (
    message.includes('duplicate key') ||
    message.includes('unique constraint') ||
    message.includes('unique_violation') ||
    message.includes('delivery_tracking_sessions_one_')
  );
}
