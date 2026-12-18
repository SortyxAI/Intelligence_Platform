"use client";

import { useEffect, useMemo, useState } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";

export type SpreadInput = { id: string; lat: number; lng: number };
export type SpreadPosition = {
  /** Where the pin is drawn. */
  position: [number, number];
  /** The bin's true location. */
  origin: [number, number];
  /** True when the pin was moved off its true location to stay visible. */
  displaced: boolean;
};

/**
 * Pins that sit on (or within `minPx` screen pixels of) each other are fanned
 * out in a ring around their shared centre so every bin stays visible and
 * clickable. Recomputed on zoom, so pins separate naturally as you zoom in.
 * Must be called inside a react-leaflet <MapContainer>.
 */
export function useSpreadPositions(points: SpreadInput[], minPx = 30): Map<string, SpreadPosition> {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useEffect(() => {
    const sync = () => setZoom(map.getZoom());
    map.on("zoomend viewreset", sync);
    // A sibling (e.g. fitBounds) may already have changed the zoom before this
    // listener was attached — pick that up now.
    sync();
    return () => {
      map.off("zoomend viewreset", sync);
    };
  }, [map]);

  return useMemo(() => {
    const out = new Map<string, SpreadPosition>();
    const projected = points.map((p) => ({ ...p, px: map.project(L.latLng(p.lat, p.lng), zoom) }));

    // Greedy grouping: each point joins the first group whose anchor is within minPx.
    const groups: { anchor: L.Point; members: typeof projected }[] = [];
    for (const p of projected) {
      const g = groups.find((grp) => grp.anchor.distanceTo(p.px) < minPx);
      if (g) g.members.push(p);
      else groups.push({ anchor: p.px, members: [p] });
    }

    for (const g of groups) {
      if (g.members.length === 1) {
        const m = g.members[0];
        out.set(m.id, { position: [m.lat, m.lng], origin: [m.lat, m.lng], displaced: false });
        continue;
      }
      const n = g.members.length;
      const cx = g.members.reduce((s, m) => s + m.px.x, 0) / n;
      const cy = g.members.reduce((s, m) => s + m.px.y, 0) / n;
      // Ring circumference ≈ n pin-widths, never tighter than a minimum radius.
      const radius = Math.max(minPx * 0.9, (n * minPx * 1.05) / (2 * Math.PI));
      // Stable order so pins don't swap places between renders.
      const members = [...g.members].sort((a, b) => a.id.localeCompare(b.id));
      members.forEach((m, i) => {
        const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
        const pt = L.point(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
        const ll = map.unproject(pt, zoom);
        out.set(m.id, { position: [ll.lat, ll.lng], origin: [m.lat, m.lng], displaced: true });
      });
    }
    return out;
  }, [map, zoom, points, minPx]);
}
