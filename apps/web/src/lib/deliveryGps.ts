/** Pure helpers for delivery-partner live GPS capture (Phase 3). */

export const GPS_UPDATE_INTERVAL_MS = 4000;
export const GPS_MIN_MOVE_METERS = 3;
export const GPS_POOR_ACCURACY_METERS = 100;
export const GPS_MAX_BACKOFF_MS = 30_000;

/** Keep in sync with apps/api delivery-gps.validation.ts */
export const GPS_RECORDED_AT_MAX_AGE_MS = 2 * 60 * 1000;
export const GPS_RECORDED_AT_MAX_FUTURE_MS = 30 * 1000;
export const GPS_MAX_ACCURACY_METERS = 5000;

export type GpsFix = {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  headingDegrees: number | null;
  recordedAt: string;
};

export type GpsUiStatus =
  | "idle"
  | "requesting_permission"
  | "watching"
  | "permission_denied"
  | "unsupported"
  | "unavailable"
  | "timeout"
  | "poor_accuracy"
  | "network_error"
  | "stopped";

export function geolocationSupported(): boolean {
  return typeof navigator !== "undefined" && "geolocation" in navigator;
}

export function classifyGeolocationError(error: GeolocationPositionError): {
  status: GpsUiStatus;
  message: string;
} {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return {
        status: "permission_denied",
        message:
          "Location permission is blocked. Enable location for this site in your browser settings, then tap Start tracking again.",
      };
    case error.POSITION_UNAVAILABLE:
      return {
        status: "unavailable",
        message:
          "GPS is unavailable. Turn on location services on your phone and try again.",
      };
    case error.TIMEOUT:
      return {
        status: "timeout",
        message:
          "Timed out waiting for GPS. Move outdoors or near a window and try again.",
      };
    default:
      return {
        status: "unavailable",
        message: "Unable to read your location right now.",
      };
  }
}

export function positionToFix(position: GeolocationPosition): GpsFix {
  const { coords, timestamp } = position;
  const heading =
    typeof coords.heading === "number" && Number.isFinite(coords.heading)
      ? ((coords.heading % 360) + 360) % 360
      : null;
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracyMeters:
      typeof coords.accuracy === "number" && Number.isFinite(coords.accuracy)
        ? coords.accuracy
        : null,
    headingDegrees: heading,
    recordedAt: new Date(timestamp).toISOString(),
  };
}

/**
 * Client-side mirror of Nest GPS payload rules. Backend remains authoritative.
 */
export function validateGpsFixForUpload(
  fix: GpsFix,
  nowMs: number = Date.now(),
): { ok: true } | { ok: false; reason: string } {
  if (fix.accuracyMeters != null) {
    if (
      typeof fix.accuracyMeters !== "number" ||
      !Number.isFinite(fix.accuracyMeters)
    ) {
      return { ok: false, reason: "accuracyMeters must be a finite number." };
    }
    if (fix.accuracyMeters < 0) {
      return { ok: false, reason: "accuracyMeters cannot be negative." };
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
    return { ok: false, reason: "recordedAt must be a valid ISO-8601 timestamp." };
  }
  if (ts < nowMs - GPS_RECORDED_AT_MAX_AGE_MS) {
    return {
      ok: false,
      reason: "recordedAt is too old. GPS fix must be within the last 2 minutes.",
    };
  }
  if (ts > nowMs + GPS_RECORDED_AT_MAX_FUTURE_MS) {
    return {
      ok: false,
      reason:
        "recordedAt is too far in the future (max 30 seconds ahead of server time).",
    };
  }
  return { ok: true };
}

/** After stop/abort, successful HTTP responses must not update tracking state. */
export function shouldCommitUploadResult(
  trackingActive: boolean,
  signalAborted: boolean,
): boolean {
  return trackingActive && !signalAborted;
}

/** Haversine distance in meters. */
export function distanceMeters(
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

export function shouldSendFix(
  next: GpsFix,
  lastSent: GpsFix | null,
  nowMs: number,
  lastSentAtMs: number | null,
  intervalMs = GPS_UPDATE_INTERVAL_MS,
): boolean {
  if (!lastSent || lastSentAtMs === null) return true;
  const elapsed = nowMs - lastSentAtMs;
  if (elapsed < intervalMs) return false;
  const moved = distanceMeters(lastSent, next);
  if (moved >= GPS_MIN_MOVE_METERS) return true;
  // Stationary: occasional heartbeat, skip near-duplicate spam.
  return elapsed >= intervalMs * 3;
}

export function nextBackoffMs(attempt: number): number {
  const base = Math.min(GPS_MAX_BACKOFF_MS, 1000 * 2 ** Math.max(0, attempt));
  return base;
}
