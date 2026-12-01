/**
 * Pure helpers for customer Track Your Order live GPS polling (Phase 2).
 * Backend freshness is authoritative (90s); this module maps API → map UI.
 */

import type { OrderDeliveryLocation } from "./api";
import type { GeoPoint } from "./trackingGeo";

/** Customer map poll interval while the order is eligible. */
export const ORDER_DELIVERY_GPS_POLL_MS = 4500;

const MOVE_EPSILON = 0.00005; // ~5m near equator — avoid claiming motion on noise

export type PartnerGpsUiState = "live" | "waiting" | "ended" | "unavailable";

export function shouldPollOrderDeliveryGps(
  status: string | null | undefined,
): boolean {
  if (!status) return false;
  return status !== "completed" && status !== "cancelled";
}

export function isAbortLikeError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string; details?: unknown };
  if (e.name === "AbortError") return true;
  if (typeof e.message === "string" && /abort/i.test(e.message)) return true;
  const details = e.details;
  if (details instanceof DOMException && details.name === "AbortError") {
    return true;
  }
  if (details instanceof Error) {
    if (details.name === "AbortError") return true;
    if (/abort/i.test(details.message)) return true;
  }
  return false;
}

/** Map Nest response to Leaflet GeoPoint, or null when inactive/invalid. */
export function courierGpsFromDeliveryLocation(
  response: OrderDeliveryLocation,
): GeoPoint | null {
  if (!response.active) return null;
  const lat = response.latitude;
  const lng = response.longitude;
  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return {
    lat,
    lng,
    label: "Delivery partner",
    source: "database",
  };
}

export function coordinatesMoved(
  prev: { lat: number; lng: number } | null,
  next: { lat: number; lng: number } | null,
): boolean {
  if (!prev || !next) return false;
  return (
    Math.abs(prev.lat - next.lat) > MOVE_EPSILON ||
    Math.abs(prev.lng - next.lng) > MOVE_EPSILON
  );
}

export function partnerGpsStatusMessage(
  state: PartnerGpsUiState,
  movedSinceLastFix: boolean,
): string {
  switch (state) {
    case "live":
      return movedSinceLastFix
        ? "Rider is on the way"
        : "Rider is on the way · waiting for the next GPS update";
    case "waiting":
      return "Waiting for your delivery partner to start sharing location.";
    case "ended":
      return "Live location sharing has ended.";
    default:
      return "Live location is temporarily unavailable.";
  }
}

export function partnerGpsHeadline(state: PartnerGpsUiState): string {
  switch (state) {
    case "live":
      return "Rider is on the way";
    case "waiting":
      return "Waiting for rider location";
    case "ended":
      return "Live tracking ended";
    default:
      return "Live location unavailable";
  }
}

/**
 * Derive UI state after a successful poll (or when polling is not eligible).
 * `sawActiveOnce` distinguishes "not started yet" vs "ended after being live".
 */
export function resolvePartnerGpsUiState(input: {
  orderStatus: string | null | undefined;
  pollEligible: boolean;
  courierGps: GeoPoint | null;
  sawActiveOnce: boolean;
}): PartnerGpsUiState {
  if (!input.pollEligible) {
    return input.sawActiveOnce ? "ended" : "unavailable";
  }
  if (input.courierGps) return "live";
  return input.sawActiveOnce ? "ended" : "waiting";
}
