import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  getDeliveryTrackingActive,
  postDeliveryLocation,
  startDeliveryTracking,
  stopDeliveryTracking,
  type DeliveryActiveTracking,
} from "./lib/api";
import { hasAuthSession } from "./lib/authSession";
import {
  GPS_POOR_ACCURACY_METERS,
  GPS_UPDATE_INTERVAL_MS,
  classifyGeolocationError,
  geolocationSupported,
  nextBackoffMs,
  positionToFix,
  shouldCommitUploadResult,
  shouldSendFix,
  validateGpsFixForUpload,
  type GpsFix,
  type GpsUiStatus,
} from "./lib/deliveryGps";
import { navigate, PATHS } from "./navigation";

function statusLabel(status: GpsUiStatus): string {
  switch (status) {
    case "watching":
      return "GPS tracking active";
    case "requesting_permission":
      return "Waiting for location permission";
    case "permission_denied":
      return "Location permission denied";
    case "unsupported":
      return "GPS not supported on this browser";
    case "unavailable":
      return "Location services unavailable";
    case "timeout":
      return "GPS timeout";
    case "poor_accuracy":
      return "GPS active — weak accuracy";
    case "network_error":
      return "GPS active — upload delayed";
    case "stopped":
      return "Tracking stopped";
    default:
      return "Tracking idle";
  }
}

export function DeliveryTrackingPage() {
  const [tracking, setTracking] = useState<DeliveryActiveTracking | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsUiStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [lastFix, setLastFix] = useState<GpsFix | null>(null);
  const [busy, setBusy] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const activeRef = useRef(false);
  const inFlightRef = useRef(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const lastSentRef = useRef<GpsFix | null>(null);
  const lastSentAtRef = useRef<number | null>(null);
  const backoffAttemptRef = useRef(0);
  const backoffTimerRef = useRef<number | null>(null);
  const pendingFixRef = useRef<GpsFix | null>(null);

  const clearWatch = useCallback(() => {
    if (watchIdRef.current !== null && geolocationSupported()) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
  }, []);

  const clearBackoff = useCallback(() => {
    if (backoffTimerRef.current !== null) {
      window.clearTimeout(backoffTimerRef.current);
      backoffTimerRef.current = null;
    }
  }, []);

  const stopGpsCapture = useCallback(() => {
    // Gate new uploads immediately; abort any in-flight request.
    activeRef.current = false;
    sessionIdRef.current = null;
    pendingFixRef.current = null;
    clearWatch();
    clearBackoff();
    const inFlight = uploadAbortRef.current;
    if (inFlight) {
      inFlight.abort();
      uploadAbortRef.current = null;
    }
    inFlightRef.current = false;
  }, [clearBackoff, clearWatch]);

  const uploadFix = useCallback(
    async (fix: GpsFix) => {
      const sessionId = sessionIdRef.current;
      if (!sessionId || !activeRef.current) return;
      if (inFlightRef.current) {
        pendingFixRef.current = fix;
        return;
      }

      const validation = validateGpsFixForUpload(fix);
      if (!validation.ok) {
        // Drop invalid client fixes; do not retry stale/absurd readings.
        return;
      }

      const now = Date.now();
      if (
        !shouldSendFix(
          fix,
          lastSentRef.current,
          now,
          lastSentAtRef.current,
          GPS_UPDATE_INTERVAL_MS,
        )
      ) {
        return;
      }

      const abort = new AbortController();
      uploadAbortRef.current = abort;
      inFlightRef.current = true;
      try {
        await postDeliveryLocation(
          {
            sessionId,
            latitude: fix.latitude,
            longitude: fix.longitude,
            recordedAt: fix.recordedAt,
            accuracyMeters: fix.accuracyMeters ?? undefined,
            headingDegrees: fix.headingDegrees ?? undefined,
          },
          abort.signal,
        );

        if (
          !shouldCommitUploadResult(activeRef.current, abort.signal.aborted)
        ) {
          return;
        }

        lastSentRef.current = fix;
        lastSentAtRef.current = Date.now();
        backoffAttemptRef.current = 0;
        if (
          fix.accuracyMeters !== null &&
          fix.accuracyMeters > GPS_POOR_ACCURACY_METERS
        ) {
          setGpsStatus("poor_accuracy");
          setMessage(
            "Tracking is on, but GPS accuracy is weak. Stay outdoors if possible.",
          );
        } else {
          setGpsStatus("watching");
          setMessage(null);
        }
      } catch (err) {
        if (
          abort.signal.aborted ||
          !shouldCommitUploadResult(activeRef.current, false)
        ) {
          return;
        }
        const offline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        setGpsStatus("network_error");
        setMessage(
          offline
            ? "You appear offline. Tracking will retry when the network returns."
            : err instanceof ApiError
              ? err.message
              : "Could not upload location. Retrying…",
        );
        const attempt = backoffAttemptRef.current;
        backoffAttemptRef.current = attempt + 1;
        clearBackoff();
        backoffTimerRef.current = window.setTimeout(() => {
          if (!activeRef.current) return;
          void uploadFix(pendingFixRef.current ?? fix);
        }, nextBackoffMs(attempt));
      } finally {
        if (uploadAbortRef.current === abort) {
          uploadAbortRef.current = null;
        }
        inFlightRef.current = false;
        const queued = pendingFixRef.current;
        pendingFixRef.current = null;
        if (queued && activeRef.current) {
          void uploadFix(queued);
        }
      }
    },
    [clearBackoff],
  );

  const startGpsCapture = useCallback(() => {
    if (!geolocationSupported()) {
      setGpsStatus("unsupported");
      setMessage(
        "This browser cannot access GPS. Open Aahaa in Safari or Chrome on your phone.",
      );
      return;
    }
    if (watchIdRef.current !== null) return;

    setGpsStatus("requesting_permission");
    setMessage("Allow location access so customers can follow your delivery.");
    activeRef.current = true;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        if (!activeRef.current) return;
        const fix = positionToFix(position);
        setLastFix(fix);
        void uploadFix(fix);
      },
      (error) => {
        if (!activeRef.current) return;
        const classified = classifyGeolocationError(error);
        setGpsStatus(classified.status);
        setMessage(classified.message);
        if (classified.status === "permission_denied") {
          // Do not call watchPosition again after denial.
          clearWatch();
          activeRef.current = false;
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 15000,
      },
    );
  }, [clearWatch, uploadFix]);

  useEffect(() => {
    if (!hasAuthSession()) {
      navigate(PATHS.login);
      return;
    }
    const ac = new AbortController();
    void getDeliveryTrackingActive(ac.signal)
      .then((data) => {
        setTracking(data);
        if (data.trackingEligible && data.sessionId) {
          sessionIdRef.current = data.sessionId;
          startGpsCapture();
        }
      })
      .catch((err: unknown) => {
        setBootError(
          err instanceof ApiError
            ? err.message
            : "Unable to load delivery tracking status.",
        );
      });

    return () => {
      ac.abort();
      stopGpsCapture();
    };
  }, [startGpsCapture, stopGpsCapture]);

  async function onStart() {
    setBusy(true);
    setMessage(null);
    setBootError(null);
    try {
      const data = await startDeliveryTracking();
      setTracking(data);
      if (!data.sessionId || !data.trackingEligible) {
        setMessage("No eligible active assignment to track.");
        return;
      }
      sessionIdRef.current = data.sessionId;
      lastSentRef.current = null;
      lastSentAtRef.current = null;
      startGpsCapture();
    } catch (err) {
      setMessage(
        err instanceof ApiError
          ? err.message
          : "Could not start tracking.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function onStop() {
    setBusy(true);
    try {
      // Local stop first: clears watch, aborts upload, clears session id.
      stopGpsCapture();
      setGpsStatus("stopped");
      const data = await stopDeliveryTracking();
      setTracking(data);
      setMessage("Tracking stopped. Location is no longer being shared.");
    } catch (err) {
      setMessage(
        err instanceof ApiError
          ? err.message
          : "Could not stop tracking cleanly.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="dt-page">
      <header className="dt-header">
        <button type="button" className="dt-back" onClick={() => navigate(PATHS.deliveryOrders)}>
          Back to orders
        </button>
        <h1>Delivery GPS</h1>
        <p>Share your live location only while a delivery is in progress.</p>
      </header>

      {bootError ? <p className="dt-alert" role="alert">{bootError}</p> : null}

      <section className="dt-card" aria-live="polite">
        <h2>{statusLabel(gpsStatus)}</h2>
        {message ? <p className="dt-msg">{message}</p> : null}
        <dl className="dt-meta">
          <div>
            <dt>Assignment</dt>
            <dd>{tracking?.assignmentId ? "Active" : "None"}</dd>
          </div>
          <div>
            <dt>Session</dt>
            <dd>{tracking?.sessionStatus ?? "—"}</dd>
          </div>
          <div>
            <dt>Last fix</dt>
            <dd>
              {lastFix
                ? `${lastFix.latitude.toFixed(5)}, ${lastFix.longitude.toFixed(5)}` +
                  (lastFix.accuracyMeters != null
                    ? ` (±${Math.round(lastFix.accuracyMeters)} m)`
                    : "")
                : "—"}
            </dd>
          </div>
        </dl>
        <p className="dt-note">
          Location is captured only while tracking is active in this tab. Background
          or lock-screen GPS may pause on mobile browsers.
        </p>
        <div className="dt-actions">
          <button
            type="button"
            className="dt-btn dt-btn-primary"
            disabled={busy || gpsStatus === "watching" || gpsStatus === "poor_accuracy" || gpsStatus === "network_error"}
            onClick={() => void onStart()}
          >
            Start tracking
          </button>
          <button
            type="button"
            className="dt-btn"
            disabled={
              busy ||
              gpsStatus === "idle" ||
              gpsStatus === "stopped" ||
              gpsStatus === "unsupported"
            }
            onClick={() => void onStop()}
          >
            Stop tracking
          </button>
        </div>
      </section>

      <style>{`
        .dt-page { min-height: 100dvh; padding: 1.25rem; background: linear-gradient(165deg, #0f2f24 0%, #1a4d3a 42%, #f3efe6 42%); color: #14231c; font-family: "Segoe UI", system-ui, sans-serif; }
        .dt-header { color: #f4f7f5; margin-bottom: 1.5rem; max-width: 28rem; }
        .dt-header h1 { margin: 0.4rem 0 0.35rem; font-size: 1.75rem; letter-spacing: -0.02em; }
        .dt-header p { margin: 0; opacity: 0.9; font-size: 0.95rem; }
        .dt-back { background: transparent; border: 1px solid rgba(244,247,245,.35); color: inherit; border-radius: 999px; padding: 0.35rem 0.85rem; }
        .dt-card { background: #fffdf8; border-radius: 1rem; padding: 1.25rem; max-width: 28rem; box-shadow: 0 18px 40px rgba(15,47,36,.18); }
        .dt-card h2 { margin: 0 0 0.5rem; font-size: 1.15rem; }
        .dt-msg, .dt-alert { color: #8a3b12; margin: 0.4rem 0 0.8rem; }
        .dt-meta { display: grid; gap: 0.65rem; margin: 0 0 1rem; }
        .dt-meta div { display: grid; grid-template-columns: 7rem 1fr; gap: 0.4rem; font-size: 0.92rem; }
        .dt-meta dt { opacity: 0.65; }
        .dt-meta dd { margin: 0; font-variant-numeric: tabular-nums; word-break: break-all; }
        .dt-note { font-size: 0.85rem; opacity: 0.75; margin: 0 0 1rem; }
        .dt-actions { display: flex; gap: 0.65rem; flex-wrap: wrap; }
        .dt-btn { border-radius: 999px; border: 1px solid #c9d5ce; background: #fff; padding: 0.65rem 1rem; font-weight: 600; }
        .dt-btn-primary { background: #1f6b4f; border-color: #1f6b4f; color: #fff; }
        .dt-btn:disabled { opacity: 0.45; }
      `}</style>
    </main>
  );
}
