"use client";

import { useEffect } from "react";
import { MapContainer, TileLayer, Popup, Marker, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "@/lib/leaflet-setup";
import Link from "next/link";
import type { BinMapMarker } from "./bin-map";
import { FULL_THRESHOLD, STATUS_META } from "@/lib/portal/bin-status";
import { binPinColor, binPinIcon } from "@/lib/maps/bin-marker-icon";

const defaultCenter: [number, number] = [27.4728, 89.6390];

function MapInvalidateSize() {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => map.invalidateSize(), 200);
    return () => clearTimeout(t);
  }, [map]);
  return null;
}

function MapBounds({ markers }: { markers: BinMapMarker[] }) {
  const map = useMap();
  useEffect(() => {
    if (markers.length === 0) return;
    const valid = markers.filter((m) => m.latitude != null && m.longitude != null);
    if (valid.length === 0) return;
    const bounds = valid.map((m) => [m.latitude, m.longitude] as [number, number]);
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
  }, [map, markers]);
  return null;
}

export default function BinMapInner({ markers }: { markers: BinMapMarker[] }) {
  const valid = markers.filter(
    (m) => m.latitude != null && m.longitude != null && !Number.isNaN(m.latitude)
  );
  const center: [number, number] =
    valid.length > 0 ? [valid[0].latitude, valid[0].longitude] : defaultCenter;

  return (
    <div className="relative z-0 h-[420px] w-full">
      <MapContainer
        center={center}
        zoom={valid.length > 1 ? 13 : 14}
        className="h-full w-full"
        scrollWheelZoom
        zoomControl={false}
      >
        <MapInvalidateSize />
        {valid.length > 1 && <MapBounds markers={valid} />}
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {valid.map((bin) => {
          const fill = bin.latest_fill_level ?? 0;
          const offline = bin.status === "offline" || bin.status === "unregistered";
          const needsCollection = !offline && fill >= FULL_THRESHOLD;
          return (
            <Marker
              key={bin.id}
              position={[bin.latitude, bin.longitude]}
              title={`${bin.device_id} · ${Math.round(fill)}%`}
              zIndexOffset={needsCollection ? 1000 : 0}
              icon={binPinIcon({
                color: binPinColor(bin.status, fill),
                large: needsCollection,
                pulse: needsCollection,
                fill: offline ? null : fill,
              })}
            >
              <Popup>
                <div className="text-xs space-y-1 font-sans min-w-[140px]">
                  <p className="font-semibold text-sm">{bin.device_id}</p>
                  {bin.location_name && (
                    <p className="text-muted-foreground">{bin.location_name}</p>
                  )}
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-muted-foreground">Fill:</span>
                    <span className="font-medium">{bin.latest_fill_level ?? 0}%</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Status:</span>
                    <span>{STATUS_META[bin.status]?.label ?? bin.status}</span>
                  </div>
                  {bin.customer_name && (
                    <p className="text-muted-foreground text-[10px]">{bin.customer_name}</p>
                  )}
                  <Link
                    href={`/bins/${bin.id}`}
                    className="inline-flex items-center text-primary text-[10px] font-medium hover:underline mt-1"
                  >
                    View details →
                  </Link>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
      {valid.length === 0 && (
        <p className="absolute bottom-3 left-3 right-3 rounded-lg bg-background/90 backdrop-blur-sm border px-3 py-2 text-xs text-muted-foreground text-center">
          No bins with GPS coordinates yet. Set location when adding a bin.
        </p>
      )}
    </div>
  );
}
