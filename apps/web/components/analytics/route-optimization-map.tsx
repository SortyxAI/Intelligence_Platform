"use client";

import { Fragment, useEffect, useMemo } from "react";
import { MapContainer, TileLayer, Marker, Polyline, Popup, CircleMarker, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "@/lib/leaflet-setup";
import { FULL_THRESHOLD, STATUS_META } from "@/lib/portal/bin-status";
import { binPinColor, binPinIcon, isOfflineStatus } from "@/lib/maps/bin-marker-icon";
import { useSpreadPositions } from "@/lib/maps/use-spread-positions";

type Bin = {
  id: string;
  device_id: string;
  latitude: number | null;
  longitude: number | null;
  status: string;
  latest_fill_level: number | null;
  location_name: string | null;
};

const defaultCenter: [number, number] = [27.4728, 89.6390];

function MapInvalidateSize() {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 200);
    return () => clearTimeout(t);
  }, [map]);
  return null;
}

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    map.fitBounds(points, { padding: [50, 50], maxZoom: 15 });
  }, [map, points]);
  return null;
}

/**
 * Bin pins coloured by fill level (green / amber / red). With a planned route,
 * each stop carries its number; start and end pins are larger. Pins that share
 * a location are fanned out so every bin stays visible.
 */
function RouteMarkers({ bins, orderedStops }: { bins: Bin[]; orderedStops: Bin[] }) {
  const routed = orderedStops.length > 0;
  const list = routed ? orderedStops : bins;
  const located = useMemo(
    () => list.filter((b) => b.latitude != null && b.longitude != null),
    [list]
  );
  const points = useMemo(
    () => located.map((b) => ({ id: b.id, lat: Number(b.latitude), lng: Number(b.longitude) })),
    [located]
  );
  const spread = useSpreadPositions(points, 44);
  const last = orderedStops.length - 1;

  return (
    <>
      {located.map((b) => {
        const pos = spread.get(b.id);
        if (!pos) return null;
        const i = routed ? orderedStops.indexOf(b) : -1;
        const isEnd = routed && (i === 0 || i === last);
        const fill = Number(b.latest_fill_level ?? 0) || 0;
        const offline = isOfflineStatus(b.status);
        return (
          <Fragment key={b.id}>
            {pos.displaced && (
              <>
                <Polyline
                  positions={[pos.origin, pos.position]}
                  pathOptions={{ color: "#334155", weight: 1.5, opacity: 0.55, dashArray: "3 3", interactive: false }}
                />
                <CircleMarker
                  center={pos.origin}
                  radius={3}
                  pathOptions={{ color: "#fff", weight: 1.5, fillColor: "#334155", fillOpacity: 1, interactive: false }}
                />
              </>
            )}
            <Marker
              position={pos.position}
              title={routed ? `Stop ${i + 1}: ${b.device_id}` : `${b.device_id} · ${Math.round(fill)}%`}
              zIndexOffset={isEnd || fill >= FULL_THRESHOLD ? 1000 : 0}
              icon={binPinIcon({
                color: binPinColor(fill),
                large: isEnd,
                badge: routed ? i + 1 : undefined,
                fill,
                offline,
              })}
            >
              <Popup>
                <div className="min-w-[160px] space-y-1 font-sans text-xs">
                  {routed && (
                    <p className="flex items-center gap-1 text-sm font-semibold">
                      {i === 0 ? (
                        <span className="text-green-600">Start · Stop 1</span>
                      ) : i === last ? (
                        <span className="text-red-600">End · Stop {i + 1}</span>
                      ) : (
                        <span>Stop {i + 1}</span>
                      )}
                    </p>
                  )}
                  <p className={routed ? "font-medium" : "text-sm font-semibold"}>{b.device_id}</p>
                  {b.location_name && <p className="text-muted-foreground">{b.location_name}</p>}
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Fill:</span>
                    <span className="inline-flex items-center gap-1 font-medium">
                      <span className="h-2 w-2 rounded-full" style={{ background: binPinColor(fill) }} aria-hidden />
                      {Math.round(fill)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Status:</span>
                    <span>{STATUS_META[b.status]?.label ?? b.status}</span>
                  </div>
                </div>
              </Popup>
            </Marker>
          </Fragment>
        );
      })}
    </>
  );
}

export default function RouteOptimizationMap({
  bins,
  routeGeometry,
  orderedStops,
}: {
  bins: Bin[];
  routeGeometry: [number, number][];
  orderedStops: Bin[];
}) {
  const allPoints = orderedStops.length > 0
    ? orderedStops
    : bins;

  const points: [number, number][] = allPoints
    .filter((b) => b.latitude != null && b.longitude != null)
    .map((b) => [b.latitude!, b.longitude!]);

  const center: [number, number] = points.length > 0 ? points[0] : defaultCenter;

  return (
    <div className="relative z-0 h-[500px] w-full">
      <MapContainer center={center} zoom={13} className="h-full w-full" scrollWheelZoom zoomControl={false}>
        <MapInvalidateSize />
        <FitBounds points={routeGeometry.length > 0 ? routeGeometry : points} />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {routeGeometry.length > 1 && (
          <Polyline
            positions={routeGeometry}
            pathOptions={{ color: "#7c3aed", weight: 4, opacity: 0.85 }}
          />
        )}
        <RouteMarkers bins={bins} orderedStops={orderedStops} />
      </MapContainer>
    </div>
  );
}
