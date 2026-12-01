/**
 * OSRM routing helpers for Track Your Order (polyline + ETA/distance).
 * Uses the public OSRM demo — production may swap the base URL via env later.
 */

import type { GeoPoint } from "./trackingGeo";

export type TrackingRouteMetrics = {
  geometry: Array<[number, number]>;
  distanceMeters: number;
  durationSeconds: number;
};

const OSRM_BASE = "https://router.project-osrm.org/route/v1/driving";

export async function fetchDrivingRoute(
  points: GeoPoint[],
  signal?: AbortSignal,
): Promise<TrackingRouteMetrics | null> {
  if (points.length < 2) return null;
  const path = points.map((point) => `${point.lng},${point.lat}`).join(";");
  const url = `${OSRM_BASE}/${path}?overview=full&geometries=geojson`;
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      code?: string;
      routes?: Array<{
        distance?: number;
        duration?: number;
        geometry?: { coordinates?: number[][] };
      }>;
    };
    if (payload.code !== "Ok") return null;
    const route = payload.routes?.[0];
    const coords = route?.geometry?.coordinates;
    if (!coords?.length) return null;
    const distanceMeters =
      typeof route?.distance === "number" && Number.isFinite(route.distance)
        ? route.distance
        : 0;
    const durationSeconds =
      typeof route?.duration === "number" && Number.isFinite(route.duration)
        ? route.duration
        : 0;
    return {
      geometry: coords.map(([lng, lat]) => [lat, lng] as [number, number]),
      distanceMeters,
      durationSeconds,
    };
  } catch {
    return null;
  }
}

export function formatDistanceKm(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

export function formatEtaMinutes(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) return "—";
  const minutes = Math.max(1, Math.round(durationSeconds / 60));
  return `${minutes} min`;
}

/** Haversine fallback when OSRM is unavailable (straight-line, not for fake GPS). */
export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earth = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rough ETA from straight-line distance assuming ~22 km/h city scooter. */
export function estimateEtaSecondsFromMeters(meters: number): number {
  if (!Number.isFinite(meters) || meters <= 0) return 0;
  const metersPerSecond = (22 * 1000) / 3600;
  return meters / metersPerSecond;
}
