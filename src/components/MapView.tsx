"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import type { Map as MLMap, Marker, Popup, MapMouseEvent } from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { Trip } from "@/lib/types";
import { catOf, dayColor, dayDate, fmtDay, googleMapsUrl, hasLoc } from "@/lib/util";

const STYLE_LIGHT = process.env.NEXT_PUBLIC_MAP_STYLE_LIGHT || "https://tiles.openfreemap.org/styles/liberty";
const STYLE_DARK = process.env.NEXT_PUBLIC_MAP_STYLE_DARK || "https://tiles.openfreemap.org/styles/dark";

// The worker file is copied into /public by scripts/copy-maplibre-worker.mjs.
maplibregl.setWorkerUrl(`/maplibre/maplibre-gl-worker.mjs?v=${maplibregl.getVersion()}`);

export interface MapViewProps {
  trip: Trip | null;
  focusDay: "all" | number;
  selectedStop: string | null;
  picking: boolean;
  canEdit: boolean;
  dark: boolean;
  fitKey: number;
  flyTo: { lat: number; lng: number; zoom?: number; key: number } | null;
  onPick(lat: number, lng: number): void;
  onSelectStop(day: number, stopId: string): void;
  onEditStop(day: number, stopId: string): void;
}

export default function MapView(props: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const popup = useRef<Popup | null>(null);
  const latest = useRef(props);
  const routes = useRef<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] });
  useEffect(() => { latest.current = props; });

  // Create the map once.
  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: latest.current.dark ? STYLE_DARK : STYLE_LIGHT,
      center: [10, 25],
      zoom: 1.5,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.addControl(new maplibregl.GeolocateControl({ trackUserLocation: false }), "top-right");
    m.on("style.load", () => addRouteLayer(m, routes.current));
    m.on("click", (e: MapMouseEvent) => {
      if (latest.current.picking) latest.current.onPick(e.lngLat.lat, e.lngLat.wrap().lng);
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  // Theme
  const dark = props.dark;
  const styleIsDark = useRef(props.dark);
  useEffect(() => {
    const m = map.current;
    if (!m || styleIsDark.current === dark) return;
    styleIsDark.current = dark;
    m.setStyle(dark ? STYLE_DARK : STYLE_LIGHT);
  }, [dark]);

  // Picking cursor
  useEffect(() => {
    const c = map.current?.getCanvasContainer();
    if (c) c.style.cursor = props.picking ? "crosshair" : "";
  }, [props.picking]);

  // Markers and routes
  const { trip, focusDay, selectedStop, canEdit } = props;
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((mk) => mk.remove());
    markers.current = [];
    const features: GeoJSON.Feature[] = [];
    trip?.days.forEach((day, di) => {
      const focus = focusDay === "all" || focusDay === di;
      const color = dayColor(di);
      const pts = day.stops.filter(hasLoc);
      if (pts.length > 1) {
        features.push({ type: "Feature", properties: { color, focus: focus ? 1 : 0 }, geometry: { type: "LineString", coordinates: pts.map((s) => [s.lng, s.lat]) } });
      }
      pts.forEach((s, n) => {
        const node = document.createElement("button");
        node.type = "button";
        node.className = "pin" + (selectedStop === s.id ? " sel" : "") + (focus ? "" : " dim");
        node.style.setProperty("--c", color);
        node.setAttribute("aria-label", `Day ${di + 1}, stop ${n + 1}: ${s.name}`);
        const span = document.createElement("span");
        span.textContent = String(n + 1);
        node.appendChild(span);
        node.addEventListener("click", (e) => {
          e.stopPropagation();
          latest.current.onSelectStop(di, s.id);
          popup.current?.remove();
          popup.current = new maplibregl.Popup({ offset: [0, -30], maxWidth: "280px" })
            .setLngLat([s.lng, s.lat])
            .setDOMContent(popupContent(di, s.id, n + 1))
            .addTo(m);
        });
        const mk = new maplibregl.Marker({ element: node, anchor: "bottom" }).setLngLat([s.lng, s.lat]).addTo(m);
        if (selectedStop === s.id || focus) mk.getElement().style.zIndex = selectedStop === s.id ? "3" : "2";
        markers.current.push(mk);
      });
    });
    routes.current = { type: "FeatureCollection", features };
    const src = m.getSource("routes") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(routes.current);

    function popupContent(di: number, stopId: string, n: number) {
      const t = latest.current.trip!;
      const s = t.days[di].stops.find((x) => x.id === stopId)!;
      const root = document.createElement("div");
      root.className = "pop";
      const h = document.createElement("h4");
      h.textContent = `${n}. ${s.name}`;
      const meta = document.createElement("div");
      meta.className = "m";
      const d = dayDate(t, di);
      meta.textContent = [`Day ${di + 1}`, d ? fmtDay.format(d) : "", s.time, catOf(s.cat).label].filter(Boolean).join(" · ");
      root.append(h, meta);
      if (s.note) { const p = document.createElement("p"); p.textContent = s.note; root.appendChild(p); }
      const links = document.createElement("div");
      links.className = "links";
      const g = document.createElement("a");
      g.href = googleMapsUrl(s); g.target = "_blank"; g.rel = "noopener noreferrer"; g.textContent = "Open in Google Maps";
      links.appendChild(g);
      if (latest.current.canEdit) {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = "Edit";
        b.addEventListener("click", () => { popup.current?.remove(); latest.current.onEditStop(di, stopId); });
        links.appendChild(b);
      }
      root.appendChild(links);
      return root;
    }
  }, [trip, focusDay, selectedStop, canEdit]);

  // Fit to the focused stops when asked
  const fitKey = props.fitKey;
  useEffect(() => {
    const m = map.current;
    const t = latest.current.trip;
    if (!m || !t || !fitKey) return;
    const f = latest.current.focusDay;
    const pts = t.days.flatMap((d, i) => (f === "all" || f === i ? d.stops.filter(hasLoc) : []));
    if (!pts.length) return;
    if (pts.length === 1) { m.flyTo({ center: [pts[0].lng, pts[0].lat], zoom: 14 }); return; }
    const b = new maplibregl.LngLatBounds();
    pts.forEach((s) => b.extend([s.lng, s.lat]));
    m.fitBounds(b, { padding: 60, maxZoom: 15, duration: 600 });
  }, [fitKey]);

  const fly = props.flyTo;
  useEffect(() => {
    if (fly && map.current) map.current.flyTo({ center: [fly.lng, fly.lat], zoom: Math.max(map.current.getZoom(), fly.zoom ?? 15) });
  }, [fly]);

  return <div ref={el} className="map" />;
}

function addRouteLayer(m: MLMap, data: GeoJSON.FeatureCollection) {
  if (!m.getSource("routes")) m.addSource("routes", { type: "geojson", data });
  if (!m.getLayer("routes-casing")) {
    m.addLayer({ id: "routes-casing", type: "line", source: "routes", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": ["case", ["==", ["get", "focus"], 1], 8, 5], "line-opacity": ["case", ["==", ["get", "focus"], 1], 0.9, 0.3] } });
  }
  if (!m.getLayer("routes")) {
    m.addLayer({ id: "routes", type: "line", source: "routes", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["get", "color"], "line-width": ["case", ["==", ["get", "focus"], 1], 4.5, 3], "line-opacity": ["case", ["==", ["get", "focus"], 1], 0.95, 0.3] } });
  }
}
