import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { GeoPoint, JourneyMapPoints } from "../lib/trackingGeo";
import {
  journeyPointsForBounds,
  liveDeliveryRoutePoints,
} from "../lib/trackingGeo";
import {
  estimateEtaSecondsFromMeters,
  fetchDrivingRoute,
  formatDistanceKm,
  formatEtaMinutes,
  haversineMeters,
  type TrackingRouteMetrics,
} from "../lib/trackingRoute";
type TrackOrderMapProps = {
  points: JourneyMapPoints;
  fromLabel: string;
  toLabel: string;
  pickupLabel: string;
  missingCoordLabels?: string[];
  journeyMissing?: boolean;
  /** Live partner GPS from Nest. When null, no courier marker is shown. */
  courierGps?: GeoPoint | null;
  courierHeadingDegrees?: number | null;
  trackingLive?: boolean;
  onRouteMetrics?: (metrics: {
    distanceMeters: number | null;
    durationSeconds: number | null;
  }) => void;
};

type RouteState = "idle" | "loading" | "ready" | "unavailable";

const AAHAA_PRIMARY = "#ff4b2b";
const AAHAA_PRIMARY_SOFT = "#ff7a62";

const MAP_ATTRIBUTION =
  '<a href="https://www.esri.com/">Esri</a> · <a href="https://www.openstreetmap.org/copyright">OSM</a>';

/** Shared Aahaa orange map-pin shell (custom, not a Google/default pin). */
function aahaaPinSvg(inner: string, label: string): string {
  return `<span class="ck-aahaa-pin" aria-hidden="true" title="${label}">
    <svg viewBox="0 0 44 56" width="40" height="52" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="22" cy="52" rx="10" ry="3.2" fill="rgb(41 6 0 / 22%)"/>
      <path d="M22 2.5C12.3 2.5 4.5 10.3 4.5 20c0 12.6 17.5 32.5 17.5 32.5S39.5 32.6 39.5 20C39.5 10.3 31.7 2.5 22 2.5z" fill="${AAHAA_PRIMARY}"/>
      <path d="M22 5.2C13.9 5.2 7.4 11.7 7.4 19.8c0 10.4 14.6 27.6 14.6 27.6S36.6 30.2 36.6 19.8C36.6 11.7 30.1 5.2 22 5.2z" fill="${AAHAA_PRIMARY_SOFT}" opacity="0.35"/>
      <circle cx="22" cy="20" r="11.5" fill="#fff"/>
      ${inner}
    </svg>
  </span>`;
}

function fromMarkerIcon(): L.DivIcon {
  const inner = `
    <circle cx="22" cy="20" r="3.2" fill="${AAHAA_PRIMARY}"/>
    <path d="M22 10.5v4.2M22 25.3v4.2M13.5 20h4.2M26.3 20h4.2" stroke="${AAHAA_PRIMARY}" stroke-width="2.2" stroke-linecap="round"/>
    <text x="22" y="42.5" text-anchor="middle" fill="#fff" font-size="8" font-weight="700" font-family="system-ui,sans-serif">A</text>
  `;
  return L.divIcon({
    className: "ck-leaflet-marker-wrap",
    html: aahaaPinSvg(inner, "From"),
    iconSize: [40, 52],
    iconAnchor: [20, 50],
    popupAnchor: [0, -44],
  });
}

function destinationMarkerIcon(): L.DivIcon {
  // Pickup / destination: parcel + check inside Aahaa orange pin.
  const inner = `
    <rect x="14.5" y="13.5" width="15" height="12.5" rx="2.2" fill="${AAHAA_PRIMARY}"/>
    <path d="M14.5 17.2h15" stroke="#fff" stroke-width="1.4" opacity="0.9"/>
    <path d="M18.2 22.2l2.4 2.3 5-5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="22" y="42.5" text-anchor="middle" fill="#fff" font-size="8" font-weight="700" font-family="system-ui,sans-serif">P</text>
  `;
  return L.divIcon({
    className: "ck-leaflet-marker-wrap",
    html: aahaaPinSvg(inner, "Pickup"),
    iconSize: [40, 52],
    iconAnchor: [20, 50],
    popupAnchor: [0, -44],
  });
}

/** Custom Aahaa rider: person on scooter with orange branded delivery bag. */
function courierIcon(headingDegrees: number | null | undefined): L.DivIcon {
  const rot =
    typeof headingDegrees === "number" && Number.isFinite(headingDegrees)
      ? headingDegrees
      : 0;
  const riderSvg = `
    <svg class="ck-leaflet-courier-svg" viewBox="0 0 108 82" width="96" height="74" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="54" cy="76" rx="30" ry="4.5" fill="rgb(41 6 0 / 20%)"/>
      <circle cx="28" cy="60" r="11" fill="#1f1f1f"/>
      <circle cx="28" cy="60" r="6.5" fill="none" stroke="#ff4b2b" stroke-width="2.4"/>
      <circle cx="28" cy="60" r="2.4" fill="#ff4b2b"/>
      <circle cx="78" cy="60" r="11" fill="#1f1f1f"/>
      <circle cx="78" cy="60" r="6.5" fill="none" stroke="#ff4b2b" stroke-width="2.4"/>
      <circle cx="78" cy="60" r="2.4" fill="#ff4b2b"/>
      <path d="M38 58h32c2.4 0 4.5-1.8 4.5-4V45.5c0-2.2-1.4-4-3.6-4H54l-4.5-9H40l-2.2 9h-3.2c-2.3 0-4 1.8-4 4V54c0 2.2 1.8 4 4 4z" fill="#2c2c2c"/>
      <path d="M52 34h16c2 0 3.6 1.5 3.6 3.4V45H52z" fill="#ff4b2b"/>
      <path d="M66 16h20c2.6 0 4.8 2.1 4.8 4.7v16.6c0 2.6-2.2 4.7-4.8 4.7H66c-2.6 0-4.8-2.1-4.8-4.7V20.7c0-2.6 2.2-4.7 4.8-4.7z" fill="#ff4b2b"/>
      <path d="M66 16h20" stroke="#ff7a62" stroke-width="3" opacity="0.7"/>
      <path d="M71 29.2l4.6 4.5 8-8.2" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="47" cy="18" r="8" fill="#ff4b2b"/>
      <path d="M42 18.8h8.5" stroke="#1a1a1a" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M45 25c0 7 3 11.5 6.5 14.2 2.4 1.8 5.2 2.4 8 1.6" stroke="#ff4b2b" stroke-width="6.2" stroke-linecap="round"/>
      <path d="M51 39c3.2 4.5 7.8 7.8 13.5 7.8" stroke="#2c2c2c" stroke-width="4.4" stroke-linecap="round"/>
      <path d="M36 45h12" stroke="#ff7a62" stroke-width="3.4" stroke-linecap="round"/>
      <circle cx="22" cy="44" r="2.4" fill="#d0d0d0"/>
      <path d="M22 44h10" stroke="#d0d0d0" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`;
  return L.divIcon({
    className: "ck-leaflet-marker-wrap ck-leaflet-courier-wrap",
    html: `<span class="ck-leaflet-courier ck-leaflet-courier--aahaa" title="Delivery partner" style="--rider-rot:${rot}deg">
      <span class="ck-leaflet-courier-art">${riderSvg}</span>
      <span class="ck-leaflet-courier-pulse" aria-hidden="true"></span>
    </span>`,
    iconSize: [100, 84],
    iconAnchor: [50, 76],
    popupAnchor: [0, -62],
  });
}

function pointKey(point: GeoPoint | null | undefined): string {
  return point ? `${point.lat.toFixed(5)},${point.lng.toFixed(5)},${point.label}` : "";
}

function fitDeliveryBounds(map: L.Map, points: GeoPoint[]) {
  if (points.length >= 2) {
    const bounds = L.latLngBounds(points.map((point) => [point.lat, point.lng]));
    map.fitBounds(bounds.pad(0.35), { animate: false, maxZoom: 14 });
    return;
  }
  if (points.length === 1) {
    map.setView([points[0].lat, points[0].lng], 13, { animate: false });
    return;
  }
  map.setView([12.9716, 77.5946], 12, { animate: false });
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function TrackOrderMap({
  points,
  fromLabel,
  pickupLabel,
  missingCoordLabels = [],
  journeyMissing = false,
  courierGps = null,
  courierHeadingDegrees = null,
  trackingLive = false,
  onRouteMetrics,
}: TrackOrderMapProps) {
  const reactId = useId().replace(/:/g, "");
  const mapId = `ck-track-map-${reactId}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const staticLayerRef = useRef<L.LayerGroup | null>(null);
  const routeUnderlayRef = useRef<L.Polyline | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const courierMarkerRef = useRef<L.Marker | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const animFromRef = useRef<{ lat: number; lng: number } | null>(null);
  const animToRef = useRef<{ lat: number; lng: number } | null>(null);
  const animStartRef = useRef(0);
  /** Once the user zooms/pans, stop auto fitBounds from snapping the view back. */
  const userMovedMapRef = useRef(false);
  const onRouteMetricsRef = useRef(onRouteMetrics);
  onRouteMetricsRef.current = onRouteMetrics;

  const [routeState, setRouteState] = useState<RouteState>("idle");
  const [etaLabel, setEtaLabel] = useState<string | null>(null);
  const [distanceLabel, setDistanceLabel] = useState<string | null>(null);

  const routePoints = liveDeliveryRoutePoints(points, courierGps);
  const boundPoints = journeyPointsForBounds(points, courierGps);
  const hasDeliveryMarkers = boundPoints.length > 0;
  const canRoute = routePoints.length >= 2;
  const staticKey = [pointKey(points.from), pointKey(points.pickup)].join("|");
  const courierKey = pointKey(courierGps);
  const routeKey = `${staticKey}|${courierKey}`;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: true,
    });

    L.control.attribution({ position: "bottomleft", prefix: false }).addTo(map);
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      {
        attribution: MAP_ATTRIBUTION,
        maxZoom: 19,
      },
    ).addTo(map);

    L.control.zoom({ position: "bottomright" }).addTo(map);
    staticLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    map.setView([12.9716, 77.5946], 12);
    userMovedMapRef.current = false;

    const markUserMoved = () => {
      userMovedMapRef.current = true;
    };
    map.on("zoomstart", markUserMoved);
    map.on("dragstart", markUserMoved);

    const onResize = () => {
      map.invalidateSize();
      // Do not re-fit on resize after the user has zoomed/panned.
    };
    window.addEventListener("resize", onResize);

    const t1 = window.setTimeout(() => map.invalidateSize(), 80);
    const t2 = window.setTimeout(() => map.invalidateSize(), 320);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", onResize);
      map.off("zoomstart", markUserMoved);
      map.off("dragstart", markUserMoved);
      if (animFrameRef.current !== null) {
        window.cancelAnimationFrame(animFrameRef.current);
      }
      map.remove();
      mapRef.current = null;
      staticLayerRef.current = null;
      routeUnderlayRef.current = null;
      routeLayerRef.current = null;
      courierMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount once
  }, []);

  // Static From + destination markers (not rebuilt on every GPS tick).
  useEffect(() => {
    const map = mapRef.current;
    const layers = staticLayerRef.current;
    if (!map || !layers) return;

    layers.clearLayers();

    if (points.from) {
      L.marker([points.from.lat, points.from.lng], {
        icon: fromMarkerIcon(),
        zIndexOffset: 400,
      })
        .bindTooltip(`From · ${fromLabel || points.from.label}`, {
          direction: "top",
          opacity: 0.95,
        })
        .addTo(layers);
    }

    if (points.pickup) {
      L.marker([points.pickup.lat, points.pickup.lng], {
        icon: destinationMarkerIcon(),
        zIndexOffset: 450,
      })
        .bindTooltip(`Pickup · ${pickupLabel || points.pickup.label}`, {
          direction: "top",
          opacity: 0.95,
        })
        .addTo(layers);
    }

    // Initial fit only — never fight the user's zoom.
    if (!courierGps && !userMovedMapRef.current) {
      fitDeliveryBounds(map, journeyPointsForBounds(points, null));
      requestAnimationFrame(() => {
        if (!mapRef.current || userMovedMapRef.current) return;
        mapRef.current.invalidateSize();
        fitDeliveryBounds(mapRef.current, journeyPointsForBounds(points, null));
      });
    }
  }, [staticKey, fromLabel, pickupLabel, points, courierGps]);

  // Smooth courier marker updates from real GPS only.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!courierGps) {
      if (courierMarkerRef.current) {
        map.removeLayer(courierMarkerRef.current);
        courierMarkerRef.current = null;
      }
      animFromRef.current = null;
      animToRef.current = null;
      if (animFrameRef.current !== null) {
        window.cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      return;
    }

    const target = { lat: courierGps.lat, lng: courierGps.lng };

    if (!courierMarkerRef.current) {
      courierMarkerRef.current = L.marker([target.lat, target.lng], {
        icon: courierIcon(courierHeadingDegrees),
        zIndexOffset: 900,
      })
        .bindTooltip("Delivery partner · live GPS", {
          direction: "top",
          opacity: 0.95,
        })
        .addTo(map);
      animFromRef.current = target;
      animToRef.current = target;
      return;
    }

    courierMarkerRef.current.setIcon(courierIcon(courierHeadingDegrees));

    const current = courierMarkerRef.current.getLatLng();
    animFromRef.current = { lat: current.lat, lng: current.lng };
    animToRef.current = target;
    animStartRef.current = performance.now();

    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current);
    }

    const durationMs = 900;
    const step = (now: number) => {
      const from = animFromRef.current;
      const to = animToRef.current;
      const marker = courierMarkerRef.current;
      if (!from || !to || !marker) return;
      const t = Math.min(1, (now - animStartRef.current) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      marker.setLatLng([lerp(from.lat, to.lat, eased), lerp(from.lng, to.lng, eased)]);
      if (t < 1) {
        animFrameRef.current = window.requestAnimationFrame(step);
      } else {
        animFrameRef.current = null;
        animFromRef.current = to;
      }
    };
    animFrameRef.current = window.requestAnimationFrame(step);
  }, [courierKey, courierHeadingDegrees, courierGps]);

  // Route polyline + ETA/distance from OSRM (real routing; no fabricated GPS).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let cancelled = false;
    const ac = new AbortController();

    const clearRoute = () => {
      if (routeUnderlayRef.current) {
        map.removeLayer(routeUnderlayRef.current);
        routeUnderlayRef.current = null;
      }
      if (routeLayerRef.current) {
        map.removeLayer(routeLayerRef.current);
        routeLayerRef.current = null;
      }
    };

    const publishMetrics = (
      distanceMeters: number | null,
      durationSeconds: number | null,
    ) => {
      if (distanceMeters != null && durationSeconds != null) {
        setDistanceLabel(formatDistanceKm(distanceMeters));
        setEtaLabel(formatEtaMinutes(durationSeconds));
      } else {
        setDistanceLabel(null);
        setEtaLabel(null);
      }
      onRouteMetricsRef.current?.({ distanceMeters, durationSeconds });
    };

    const paintRoute = (metrics: TrackingRouteMetrics) => {
      clearRoute();
      const geometry = metrics.geometry as L.LatLngExpression[];
      routeUnderlayRef.current = L.polyline(geometry, {
        color: AAHAA_PRIMARY,
        weight: 10,
        opacity: 0.18,
        lineJoin: "round",
        lineCap: "round",
      }).addTo(map);

      routeLayerRef.current = L.polyline(geometry, {
        color: AAHAA_PRIMARY,
        weight: 5,
        opacity: 0.95,
        lineJoin: "round",
        lineCap: "round",
      }).addTo(map);

      // Fit once for the initial route only; preserve user zoom/pan afterward.
      if (!userMovedMapRef.current) {
        const fitTargets = courierGps
          ? [...geometry, [courierGps.lat, courierGps.lng] as L.LatLngExpression]
          : geometry;
        const routeBounds = L.latLngBounds(fitTargets);
        const applyFit = () => {
          if (!mapRef.current || userMovedMapRef.current) return;
          mapRef.current.invalidateSize();
          mapRef.current.fitBounds(routeBounds.pad(0.28), {
            animate: false,
            maxZoom: 14,
          });
        };
        applyFit();
        window.setTimeout(applyFit, 120);
      }

      publishMetrics(metrics.distanceMeters, metrics.durationSeconds);
      setRouteState("ready");
    };

    if (routePoints.length < 2) {
      clearRoute();
      setRouteState(canRoute ? "unavailable" : "idle");
      publishMetrics(null, null);
      return () => {
        cancelled = true;
        ac.abort();
      };
    }

    setRouteState("loading");
    void fetchDrivingRoute(routePoints, ac.signal).then((metrics) => {
      if (cancelled || !mapRef.current) return;
      if (metrics?.geometry.length) {
        paintRoute(metrics);
        return;
      }

      // Keep markers; show haversine ETA only as a soft fallback when OSRM fails.
      clearRoute();
      if (routePoints.length >= 2) {
        const meters = haversineMeters(routePoints[0], routePoints[1]);
        publishMetrics(meters, estimateEtaSecondsFromMeters(meters));
      } else {
        publishMetrics(null, null);
      }
      setRouteState("unavailable");
    });

    return () => {
      cancelled = true;
      ac.abort();
    };
    // routeKey covers point/GPS identity; avoid depending on routePoints array identity
    // (new array each render would re-fetch and re-fit constantly).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, canRoute]);

  function recenter() {
    const map = mapRef.current;
    if (!map) return;
    userMovedMapRef.current = false;
    if (routeLayerRef.current) {
      map.fitBounds(routeLayerRef.current.getBounds().pad(0.28), { maxZoom: 14 });
      return;
    }
    fitDeliveryBounds(map, journeyPointsForBounds(points, courierGps));
  }

  const showBanner =
    journeyMissing ||
    !hasDeliveryMarkers ||
    missingCoordLabels.length > 0 ||
    routeState === "unavailable";

  const showEtaCard = Boolean(etaLabel && distanceLabel);

  return (
    <section
      className={`ck-track-map${trackingLive ? " is-live" : ""}`}
      aria-label={`Delivery route to ${pickupLabel}`}
      style={
        {
          "--aahaa-primary": AAHAA_PRIMARY,
          "--aahaa-primary-soft": AAHAA_PRIMARY_SOFT,
        } as CSSProperties
      }
    >
      <div id={mapId} ref={containerRef} className="ck-track-map-canvas" />

      {showEtaCard ? (
        <div className="ck-track-eta" role="status">
          <span className="ck-track-eta-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18">
              <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M12 7v5l3 2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <div className="ck-track-eta-copy">
            <strong>Estimated delivery {etaLabel}</strong>
            <span>{distanceLabel} away</span>
          </div>
        </div>
      ) : null}

      {showBanner ? (
        <div className="ck-track-map-banner" role="status">
          <strong>
            {journeyMissing
              ? "Saved journey missing"
              : !hasDeliveryMarkers
                ? "Delivery map ready"
                : routeState === "unavailable"
                  ? "Markers shown · route unavailable"
                  : "Partial delivery coordinates"}
          </strong>
          <p>
            {journeyMissing
              ? "This order has no saved From / To journey snapshot. The map cannot invent locations. Place a new order with From and To selected to see the delivery route."
              : !hasDeliveryMarkers
                ? "Verified From and Majestic pickup coordinates are missing, so markers and the route stay hidden."
                : missingCoordLabels.length > 0
                  ? `Missing verified coordinates for: ${missingCoordLabels.join("; ")}. Delivery routing uses From → Majestic pickup, or live rider → pickup when GPS is active.`
                  : routeState === "unavailable"
                    ? "A driving route could not be retrieved from the routing service. Markers remain without a fabricated path."
                    : "Showing the verified delivery route from the order snapshot."}
          </p>
        </div>
      ) : null}

      <div className="ck-map-controls">
        <button type="button" aria-label="Recenter map" onClick={recenter}>
          ◎
        </button>
      </div>
    </section>
  );
}
