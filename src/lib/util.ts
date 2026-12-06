import type { Cat, Day, Stop, Trip } from "./types";

export const DAY_COLORS = ["#e4572e", "#2e86ab", "#3a9e5f", "#a23b72", "#d98e04", "#5c6bc0", "#00897b", "#c2185b", "#6d4c41", "#546e7a"];
export const dayColor = (i: number) => DAY_COLORS[i % DAY_COLORS.length];

export const CATS: { id: Cat; label: string; color: string }[] = [
  { id: "sight", label: "Sight", color: "#2e86ab" },
  { id: "food", label: "Food", color: "#e4572e" },
  { id: "stay", label: "Stay", color: "#5c6bc0" },
  { id: "move", label: "Transit", color: "#546e7a" },
  { id: "shop", label: "Shop", color: "#a23b72" },
  { id: "other", label: "Other", color: "#6d7a73" },
];
export const catOf = (id: string) => CATS.find((c) => c.id === id) ?? CATS[CATS.length - 1];

export const CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "CNY", "HKD", "IDR", "INR", "KRW", "MXN", "NZD", "SGD", "THB", "TWD", "VND", "PHP", "MYR"];

export const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export const hasLoc = (s: Stop): s is Stop & { lat: number; lng: number } =>
  typeof s.lat === "number" && typeof s.lng === "number" && Number.isFinite(s.lat) && Number.isFinite(s.lng);

export function todayISO() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
export function addDays(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n));
}
export const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const fmtRange = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const dayDate = (trip: Trip, i: number) => (trip.start ? addDays(trip.start, i) : null);

export function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const fmtKm = (d: number) => (d < 1 ? Math.round(d * 1000) + " m" : d < 10 ? d.toFixed(1) + " km" : Math.round(d).toLocaleString() + " km");

export function money(v: number, cur: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: cur || "USD", maximumFractionDigits: ["JPY", "KRW", "IDR", "VND"].includes(cur) ? 0 : 2 }).format(v);
  } catch {
    return `${cur} ${v}`;
  }
}

export function dayKm(day: Day) {
  let t = 0;
  let prev: { lat: number; lng: number } | null = null;
  for (const s of day.stops) if (hasLoc(s)) { if (prev) t += km(prev, s); prev = s; }
  return t;
}
export const dayCost = (day: Day) => day.stops.reduce((a, s) => a + (Number(s.cost) || 0), 0);

export function timeAgo(t: number) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function blankTrip(name: string, days = 3): Trip {
  return {
    id: uid(), name, start: todayISO(), currency: "USD", updatedAt: Date.now(), updatedBy: null, ownerId: null, role: "owner",
    days: Array.from({ length: days }, () => ({ id: uid(), title: "", stops: [] })),
  };
}

export function exampleTrip(): Trip {
  const s = (name: string, time: string, cat: Cat, lat: number, lng: number, note = "", cost: number | null = null): Stop => ({ id: uid(), name, time, cat, lat, lng, note, cost });
  return {
    id: "example", example: true, name: "Kyoto & Osaka (example)", start: addDays(todayISO(), 30).toISOString().slice(0, 10), currency: "JPY",
    updatedAt: 0, updatedBy: null, ownerId: null, role: "owner",
    days: [
      { id: uid(), title: "Arrive in Kyoto, Higashiyama", stops: [
        s("Kyoto Station", "10:30", "move", 34.9858, 135.7588, "Haruka express from Kansai Airport, about 75 min.", 3600),
        s("Fushimi Inari Taisha", "12:00", "sight", 34.9671, 135.7727, "Walk the torii gates up to Yotsutsuji viewpoint."),
        s("Kiyomizu-dera", "15:30", "sight", 34.9949, 135.785, "", 500),
        s("Hanamikoji, Gion", "17:30", "sight", 35.0037, 135.775, "Evening stroll."),
        s("Pontocho alley dinner", "19:00", "food", 35.0058, 135.7708, "Book a kawayuka riverside table.", 8000),
      ] },
      { id: uid(), title: "Arashiyama and the Golden Pavilion", stops: [
        s("Arashiyama Bamboo Grove", "08:00", "sight", 35.017, 135.6713, "Go early to beat the crowds."),
        s("Tenryu-ji", "09:00", "sight", 35.0157, 135.6738, "", 500),
        s("Kinkaku-ji", "13:00", "sight", 35.0394, 135.7292, "", 500),
        s("Nishiki Market", "16:30", "food", 35.005, 135.7649, "Snack crawl.", 3000),
      ] },
      { id: uid(), title: "Day trip to Osaka", stops: [
        s("JR Special Rapid to Osaka", "09:30", "move", 34.7025, 135.4959, "About 30 min from Kyoto Station.", 580),
        s("Osaka Castle", "10:30", "sight", 34.6873, 135.5262, "", 600),
        s("Kuromon Market", "13:00", "food", 34.6655, 135.5065, "", 2500),
        s("Dotonbori", "18:00", "food", 34.6687, 135.5013, "Takoyaki and the Glico sign.", 4000),
      ] },
    ],
  };
}

/**
 * A Postgres timestamp as microseconds since 1970, for comparing versions. Accepts both "2026-12-06T02:44:52.123456+00:00"
 * (the REST API) and "2026-12-06 02:44:52.123456+00" (Realtime). Missing or unreadable values sort first.
 */
export function versionMicros(v: string | null | undefined): number {
  if (!v) return -Infinity;
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.(\d+))?\s*(Z|[+-]\d\d(?::?\d\d)?)?$/i.exec(v.trim());
  if (!m) { const t = Date.parse(v); return Number.isNaN(t) ? -Infinity : t * 1000; }
  let tz = m[4] ?? "Z";
  if (/^[+-]\d\d$/.test(tz)) tz += ":00";
  else if (/^[+-]\d{4}$/.test(tz)) tz = tz.slice(0, 3) + ":" + tz.slice(3);
  const sec = Date.parse(`${m[1]}T${m[2]}${tz.toUpperCase()}`);
  if (Number.isNaN(sec)) return -Infinity;
  const frac = Number(((m[3] ?? "") + "000000").slice(0, 6));
  return sec * 1000 + frac;
}

export const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o));

export function googleMapsUrl(s: Stop) {
  const q = hasLoc(s) ? `${s.lat.toFixed(6)},${s.lng.toFixed(6)}` : s.name;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
