"use client";

import { useEffect } from "react";
import { MapContainer, TileLayer, Marker, Polyline, Popup, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "@/lib/leaflet-setup";
import { STATUS_META } from "@/lib/portal/bin-status";
import { BIN_PIN_COLORS, binPinColor, binPinIcon } from "@/lib/maps/bin-marker-icon";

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
        {orderedStops.length > 0
          ? orderedStops.map((b, i) => {
              if (b.latitude == null || b.longitude == null) return null;
              return (
                <Marker
                  key={b.id}
                  position={[b.latitude, b.longitude]}
                  title={`Stop ${i + 1}: ${b.device_id}`}
                  zIndexOffset={i === 0 || i === orderedStops.length - 1 ? 1000 : 0}
                  icon={binPinIcon({
                    color:
                      i === 0
                        ? BIN_PIN_COLORS.start
                        : i === orderedStops.length - 1
                          ? BIN_PIN_COLORS.end
                          : binPinColor(b.status, b.latest_fill_level),
                    large: i === 0 || i === orderedStops.length - 1,
                    badge: i + 1,
                    fill: b.latest_fill_level,
                  })}
                >
                  <Popup>
                    <div className="text-xs space-y-1 font-sans min-w-[160px]">
                      <p className="font-semibold text-sm flex items-center gap-1">
                        {i === 0 ? <span className="text-green-600">Start</span> : i === orderedStops.length - 1 ? <span className="text-red-600">End</span> : <span>Stop {i + 1}</span>}
                      </p>
                      <p className="font-medium">{b.device_id}</p>
                      {b.location_name && <p className="text-muted-foreground">{b.location_name}</p>}
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">Fill:</span>
                        <span className="font-medium">{b.latest_fill_level ?? 0}%</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">Status:</span>
                        <span>{STATUS_META[b.status]?.label ?? b.status}</span>
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })
          : bins.map((b) => {
              if (b.latitude == null || b.longitude == null) return null;
              return (
                <Marker
                  key={b.id}
                  position={[b.latitude, b.longitude]}
                  title={`${b.device_id} · ${Math.round(b.latest_fill_level ?? 0)}%`}
                  icon={binPinIcon({ color: binPinColor(b.status, b.latest_fill_level), fill: b.latest_fill_level })}
                >
                  <Popup>
                    <div className="text-xs space-y-1 font-sans min-w-[140px]">
                      <p className="font-semibold text-sm">{b.device_id}</p>
                      {b.location_name && <p className="text-muted-foreground">{b.location_name}</p>}
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">Fill:</span>
                        <span className="font-medium">{b.latest_fill_level ?? 0}%</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">Status:</span>
                        <span>{STATUS_META[b.status]?.label ?? b.status}</span>
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}
      </MapContainer>
    </div>
  );
}
