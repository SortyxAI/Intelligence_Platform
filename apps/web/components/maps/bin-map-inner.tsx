"use client";

import { Fragment, useEffect, useMemo } from "react";
import { MapContainer, TileLayer, Popup, Marker, Polyline, CircleMarker, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "@/lib/leaflet-setup";
import Link from "next/link";
import type { BinMapMarker } from "./bin-map";
import { FULL_THRESHOLD, STATUS_META } from "@/lib/portal/bin-status";
import {
  BIN_PIN_COLORS,
  FILL_WARN_THRESHOLD,
  binPinColor,
  binPinIcon,
  isOfflineStatus,
} from "@/lib/maps/bin-marker-icon";
import { useSpreadPositions } from "@/lib/maps/use-spread-positions";

const defaultCenter: [number, number] = [27.4728, 89.6390];

type ValidMarker = BinMapMarker & { lat: number; lng: number; fill: number };

function MapInvalidateSize() {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 200);
    return () => clearTimeout(t);
  }, [map]);
  return null;
}

/** Fit all bins once per distinct set of locations (not on every live refresh). */
function MapBounds({ markers }: { markers: ValidMarker[] }) {
  const map = useMap();
  const key = markers.map((m) => `${m.id}:${m.lat.toFixed(5)},${m.lng.toFixed(5)}`).sort().join("|");
  useEffect(() => {
    if (markers.length === 0) return;
    const bounds = markers.map((m) => [m.lat, m.lng] as [number, number]);
    const fit = () => {
      map.invalidateSize();
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16, animate: false });
    };
    fit();
    // The container can still be settling its size on first paint (dynamic import,
    // fonts, layout) — fit again once it has.
    const t = setTimeout(fit, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

function BinMarkers({ markers }: { markers: ValidMarker[] }) {
  const points = useMemo(() => markers.map((m) => ({ id: m.id, lat: m.lat, lng: m.lng })), [markers]);
  const spread = useSpreadPositions(points, 44);

  return (
    <>
      {markers.map((bin) => {
        const pos = spread.get(bin.id);
        if (!pos) return null;
        const offline = isOfflineStatus(bin.status);
        const needsCollection = bin.fill >= FULL_THRESHOLD;
        const color = binPinColor(bin.fill);
        return (
          <Fragment key={bin.id}>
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
              title={`${bin.device_id} · ${Math.round(bin.fill)}%${offline ? " · offline" : ""}`}
              zIndexOffset={needsCollection ? 1000 : 0}
              icon={binPinIcon({ color, large: needsCollection, pulse: needsCollection && !offline, fill: bin.fill, offline })}
            >
              <Popup>
                <div className="min-w-[150px] space-y-1 font-sans text-xs">
                  <p className="text-sm font-semibold">{bin.device_id}</p>
                  {bin.location_name && <p className="text-muted-foreground">{bin.location_name}</p>}
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-muted-foreground">Fill:</span>
                    <span className="inline-flex items-center gap-1 font-medium">
                      <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden />
                      {Math.round(bin.fill)}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Status:</span>
                    <span>{STATUS_META[bin.status]?.label ?? bin.status}</span>
                  </div>
                  {bin.customer_name && <p className="text-[10px] text-muted-foreground">{bin.customer_name}</p>}
                  {pos.displaced && (
                    <p className="text-[10px] text-muted-foreground">Shares a location with other bins</p>
                  )}
                  <Link
                    href={`/bins/${bin.id}`}
                    className="mt-1 inline-flex items-center text-[10px] font-medium text-primary hover:underline"
                  >
                    View details →
                  </Link>
                </div>
              </Popup>
            </Marker>
          </Fragment>
        );
      })}
    </>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-full ring-2 ring-white" style={{ background: color }} aria-hidden />
      {label}
    </span>
  );
}

export default function BinMapInner({ markers }: { markers: BinMapMarker[] }) {
  const valid = useMemo<ValidMarker[]>(
    () =>
      markers.flatMap((m) => {
        if (m.latitude == null || m.longitude == null) return [];
        const lat = Number(m.latitude);
        const lng = Number(m.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
        return [{ ...m, lat, lng, fill: Math.max(0, Number(m.latest_fill_level ?? 0) || 0) }];
      }),
    [markers]
  );
  const missing = markers.length - valid.length;
  const center: [number, number] = valid.length > 0 ? [valid[0].lat, valid[0].lng] : defaultCenter;

  return (
    <div className="relative z-0 h-[420px] w-full">
      <MapContainer center={center} zoom={14} className="h-full w-full" scrollWheelZoom zoomControl={false}>
        <MapInvalidateSize />
        <MapBounds markers={valid} />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <BinMarkers markers={valid} />
      </MapContainer>

      {valid.length > 0 && (
        <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-background/90 px-2.5 py-1.5 text-[11px] text-foreground shadow-sm backdrop-blur-sm">
          <LegendDot color={BIN_PIN_COLORS.green} label={`< ${FILL_WARN_THRESHOLD}%`} />
          <LegendDot color={BIN_PIN_COLORS.amber} label={`${FILL_WARN_THRESHOLD}–${FULL_THRESHOLD - 1}%`} />
          <LegendDot color={BIN_PIN_COLORS.red} label={`≥ ${FULL_THRESHOLD}%`} />
          <LegendDot color="#64748b" label="Offline" />
        </div>
      )}

      {(valid.length === 0 || missing > 0) && (
        <p className="absolute bottom-3 left-3 right-3 z-[400] rounded-lg border bg-background/90 px-3 py-2 text-center text-xs text-muted-foreground backdrop-blur-sm">
          {valid.length === 0
            ? "No bins with GPS coordinates yet. Set location when adding a bin."
            : `${missing} bin${missing !== 1 ? "s have" : " has"} no GPS coordinates and ${missing !== 1 ? "are" : "is"} not shown. Set a location on the bin to place it on the map.`}
        </p>
      )}
    </div>
  );
}
