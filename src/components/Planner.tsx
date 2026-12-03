"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Stop, Trip } from "@/lib/types";
import { CloudStore, type TripStore } from "@/lib/store";
import { blankTrip, clone, dayColor, dayCost, dayDate, dayKm, exampleTrip, fmtRange, fmtKm, hasLoc, money, timeAgo, uid } from "@/lib/util";
import { DayCard } from "./DayCard";
import { StopEditor } from "./StopEditor";
import { DayMenu, TripEditor } from "./TripDialogs";
import { ShareDialog } from "./ShareDialog";

const MapView = dynamic(() => import("./MapView"), { ssr: false, loading: () => <div className="map map-loading">Loading map…</div> });

type SheetState =
  | { kind: "stop"; day: number; stopId: string | null }
  | { kind: "trip"; isNew: boolean }
  | { kind: "day"; day: number }
  | { kind: "share" }
  | null;

interface Props {
  store: TripStore;
  meId: string | null;
  meLabel: string | null;
  onSignOut?: () => void;
  initialTripId?: string | null;
}

export function Planner({ store, meId, meLabel, onSignOut, initialTripId }: Props) {
  const [trips, setTrips] = useState<Record<string, Trip>>({});
  const [loaded, setLoaded] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [focusDay, setFocusDay] = useState<"all" | number>("all");
  const [selectedStop, setSelectedStop] = useState<string | null>(null);
  const [view, setView] = useState<"plan" | "map">("plan");
  const [sheet, setSheet] = useState<SheetState>(null);
  const [picking, setPicking] = useState<{ label: string; target: "editor" | { day: number; stopId: string } } | null>(null);
  const [pickedLoc, setPickedLoc] = useState<{ lat: number; lng: number; key: number } | null>(null);
  const [fitKey, setFitKey] = useState(0);
  const [flyTo, setFlyTo] = useState<{ lat: number; lng: number; zoom?: number; key: number } | null>(null);
  const [saveState, setSaveState] = useState<{ text: string; warn?: boolean }>({ text: "Loading…" });
  const [toast, setToast] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const dark = useDarkMode();

  const pending = useRef(new Map<string, Trip>());
  const timers = useRef(new Map<string, number>());
  const inflight = useRef(new Set<string>());
  const lastWrite = useRef(new Map<string, number>());

  // If the chosen trip disappears (deleted elsewhere, or you were removed), show the most recent one.
  const activeId = useMemo(() => {
    if (currentId && trips[currentId]) return currentId;
    const list = Object.values(trips).sort((a, b) => b.updatedAt - a.updatedAt);
    return list[0]?.id ?? null;
  }, [trips, currentId]);
  const trip = activeId ? trips[activeId] : null;
  const canEdit = !!trip && trip.role !== "viewer";

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2800);
  }, []);

  // ---------- load + live updates ----------
  const reload = useCallback(async () => {
    try {
      const list = await store.load();
      setTrips((prev) => {
        const next: Record<string, Trip> = {};
        for (const t of list) next[t.id] = pending.current.get(t.id) ?? t;
        const ex = Object.values(prev).find((t) => t.example);
        if (!list.length) { const e = ex ?? exampleTrip(); next[e.id] = e; }
        return next;
      });
      setLoadError(null);
      return list;
    } catch (e) {
      setLoadError((e as Error).message || "Couldn't load your trips.");
      return null;
    }
  }, [store]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const list = await reload();
      if (!alive) return;
      const wanted = initialTripId ?? safeGet("wayfare.current");
      const ids = list?.map((t) => t.id) ?? [];
      const pick = wanted && ids.includes(wanted) ? wanted : list && list.length ? [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0].id : "example";
      setCurrentId(pick);
      setLoaded(true);
      setFitKey((k) => k + 1);
      setSaveState({ text: store.kind === "cloud" ? "All changes saved" : "Saved in this browser" });
    })();
    const unsub = store.subscribe((ev) => {
      if (ev.type === "reload") { reload(); return; }
      if (ev.type === "delete") {
        setTrips((prev) => { const n = { ...prev }; delete n[ev.id]; return withExample(n); });
        return;
      }
      const t = ev.trip;
      if (pending.current.has(t.id) || inflight.current.has(t.id)) return; // our newer edit wins
      if (t.updatedBy === meId && Date.now() - (lastWrite.current.get(t.id) ?? 0) < 4000) return; // echo of our own save
      setTrips((prev) => ({ ...prev, [t.id]: t }));
    });
    return () => { alive = false; unsub(); };
  }, [store, reload, initialTripId, meId]);


  // Keep the URL pointing at the open trip so it can be bookmarked.
  useEffect(() => {
    if (!loaded || !trip) return;
    const url = new URL(window.location.href);
    if (trip.example) url.searchParams.delete("trip"); else url.searchParams.set("trip", trip.id);
    if (url.pathname !== "/") url.pathname = "/";
    window.history.replaceState(null, "", url);
    safeSet("wayfare.current", trip.example ? "" : trip.id);
  }, [loaded, trip]);

  // Names for "last edited by"
  const editor = trip?.updatedBy ?? null;
  useEffect(() => {
    if (!editor || names[editor] || !(store instanceof CloudStore)) return;
    store.names([editor]).then((n) => setNames((p) => ({ ...p, ...n }))).catch(() => {});
  }, [editor, names, store]);

  // ---------- saving ----------
  const flushRef = useRef<(id: string) => void>(() => {});
  const flush = useCallback(async (id: string) => {
    if (inflight.current.has(id)) return;
    const t = pending.current.get(id);
    if (!t) return;
    pending.current.delete(id);
    inflight.current.add(id);
    try {
      await store.save(t);
      lastWrite.current.set(id, Date.now());
      if (!pending.current.size) setSaveState({ text: store.kind === "cloud" ? "All changes saved" : "Saved in this browser" });
    } catch (e) {
      const msg = (e as Error).message || "";
      if (/row-level security|permission/i.test(msg)) {
        setSaveState({ text: "You can't edit this trip", warn: true });
        reload();
      } else {
        setSaveState({ text: "Couldn't save. Retrying…", warn: true });
        if (!pending.current.has(id)) pending.current.set(id, t);
        window.setTimeout(() => flushRef.current(id), 5000);
      }
    } finally {
      inflight.current.delete(id);
      if (pending.current.has(id)) window.setTimeout(() => flushRef.current(id), 50);
    }
  }, [store, reload]);

  useEffect(() => { flushRef.current = flush; }, [flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current.size || inflight.current.size) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  /** Apply an edit to the current trip and save it. */
  const update = useCallback((mutate: (t: Trip) => void) => {
    if (!trip || trip.role === "viewer") { showToast("You can view this trip but not edit it."); return; }
    const t = clone(trip);
    mutate(t);
    t.updatedAt = Date.now();
    t.updatedBy = meId;
    if (t.example) {
      t.example = false;
      t.id = uid();
      t.name = t.name.replace(/\s*\(example\)$/, "");
      t.ownerId = meId;
      setTrips((prev) => { const n = { ...prev }; delete n[trip.id]; n[t.id] = t; return n; });
      setCurrentId(t.id);
      setSaveState({ text: "Saving…" });
      inflight.current.add(t.id);
      store.create(t)
        .then(() => { lastWrite.current.set(t.id, Date.now()); setSaveState({ text: "All changes saved" }); showToast("Saved the example as your own trip"); })
        .catch((e) => setSaveState({ text: "Couldn't save: " + ((e as Error).message || "error"), warn: true }))
        .finally(() => { inflight.current.delete(t.id); if (pending.current.has(t.id)) flush(t.id); });
      return;
    }
    setTrips((prev) => ({ ...prev, [t.id]: t }));
    pending.current.set(t.id, t);
    setSaveState({ text: "Saving…" });
    window.clearTimeout(timers.current.get(t.id));
    timers.current.set(t.id, window.setTimeout(() => flush(t.id), 600));
  }, [trip, meId, store, flush, showToast]);

  // ---------- actions ----------
  const createTrip = async (v: { name: string; start: string; currency: string; days?: number }) => {
    const t = blankTrip(v.name, v.days ?? 3);
    t.start = v.start; t.currency = v.currency; t.ownerId = meId; t.updatedBy = meId;
    setSheet(null);
    try {
      inflight.current.add(t.id);
      await store.create(t);
      lastWrite.current.set(t.id, Date.now());
      setTrips((prev) => {
        const n: Record<string, Trip> = {};
        for (const x of Object.values(prev)) if (!x.example) n[x.id] = x;
        n[t.id] = t;
        return n;
      });
      setCurrentId(t.id); setFocusDay("all");
      showToast("Trip created. Add your first stop.");
    } catch (e) {
      showToast("Couldn't create the trip: " + (e as Error).message);
    } finally { inflight.current.delete(t.id); }
  };

  const deleteTrip = async () => {
    if (!trip) return;
    const id = trip.id;
    setSheet(null);
    pending.current.delete(id);
    try {
      await store.remove(id);
      setTrips((prev) => { const n = { ...prev }; delete n[id]; return withExample(n); });
      showToast("Trip deleted");
    } catch (e) { showToast("Couldn't delete: " + (e as Error).message); }
  };
  const leaveTrip = async () => {
    if (!trip || !store.leave) return;
    const id = trip.id;
    setSheet(null);
    try { await store.leave(id); setTrips((prev) => { const n = { ...prev }; delete n[id]; return withExample(n); }); showToast("You left the trip"); }
    catch (e) { showToast("Couldn't leave: " + (e as Error).message); }
  };

  const moveStop = (di: number, si: number, dir: -1 | 1) => {
    let movedId = "";
    update((t) => {
      const day = t.days[di];
      const [s] = day.stops.splice(si, 1);
      movedId = s.id;
      const ni = si + dir;
      if (ni < 0) t.days[di - 1].stops.push(s);
      else if (ni > day.stops.length) t.days[di + 1].stops.unshift(s);
      else day.stops.splice(ni, 0, s);
    });
    setSelectedStop(movedId);
  };

  const saveStop = (stop: Stop, targetDay: number) => {
    if (!sheet || sheet.kind !== "stop") return;
    const { day: di, stopId } = sheet;
    update((t) => {
      if (stopId) {
        const from = t.days[di].stops;
        const idx = from.findIndex((s) => s.id === stopId);
        if (targetDay === di) from[idx] = stop;
        else { from.splice(idx, 1); t.days[targetDay].stops.push(stop); }
      } else t.days[targetDay].stops.push(stop);
    });
    setSelectedStop(stop.id);
    setSheet(null);
    if (hasLoc(stop)) setFlyTo({ lat: stop.lat, lng: stop.lng, zoom: 14, key: Date.now() });
  };

  const startPick = (label: string, target: "editor" | { day: number; stopId: string }) => {
    setPicking({ label, target });
    setView("map");
  };
  const onPick = (lat: number, lng: number) => {
    if (!picking) return;
    const target = picking.target;
    setPicking(null);
    if (target === "editor") { setPickedLoc({ lat, lng, key: Date.now() }); setView("plan"); }
    else update((t) => { const s = t.days[target.day].stops.find((x) => x.id === target.stopId); if (s) { s.lat = lat; s.lng = lng; } });
  };
  const cancelPick = () => { const wasEditor = picking?.target === "editor"; setPicking(null); if (wasEditor) setView("plan"); };

  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && picking.target !== "editor") setPicking(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [picking]);

  // ---------- derived ----------
  const sortedTrips = useMemo(() => Object.values(trips).sort((a, b) => (a.start || "").localeCompare(b.start || "") || a.name.localeCompare(b.name)), [trips]);
  const near = useMemo(() => {
    if (!trip) return null;
    const pts = trip.days.flatMap((d) => d.stops).filter(hasLoc);
    if (!pts.length) return null;
    return { lat: pts.reduce((a, s) => a + s.lat, 0) / pts.length, lng: pts.reduce((a, s) => a + s.lng, 0) / pts.length };
  }, [trip]);

  const stopSheet = sheet?.kind === "stop" && trip ? sheet : null;
  const editingStop = stopSheet && stopSheet.stopId ? trip!.days[stopSheet.day]?.stops.find((s) => s.id === stopSheet.stopId) ?? null : null;

  // ---------- render ----------
  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" stroke="currentColor" strokeWidth="2" /><circle cx="12" cy="10" r="2.6" fill="currentColor" /></svg>
          Wayfare
        </div>
        <div className="trip-pick">
          <select aria-label="Choose a trip" value={activeId ?? ""} onChange={(e) => { setCurrentId(e.target.value); setFocusDay("all"); setSelectedStop(null); setFitKey((k) => k + 1); }}>
            {sortedTrips.map((t) => <option key={t.id} value={t.id}>{t.name}{t.role !== "owner" ? (t.role === "editor" ? " · shared with you" : " · view only") : ""}</option>)}
          </select>
          {trip && <button className="btn sm" type="button" onClick={() => setSheet({ kind: "trip", isNew: false })}>{canEdit ? "Edit trip" : "Trip info"}</button>}
          <button className="btn sm" type="button" onClick={() => setSheet({ kind: "share" })}>Share</button>
          <button className="btn sm primary" type="button" onClick={() => setSheet({ kind: "trip", isNew: true })}>+ New trip</button>
        </div>
        <span className={"save-state" + (saveState.warn ? " warn" : "")} role="status">{saveState.text}</span>
        {meLabel && (
          <div className="account">
            <span className="who" title={meLabel}>{meLabel}</span>
            {onSignOut && <button className="btn ghost sm" type="button" onClick={onSignOut}>Sign out</button>}
          </div>
        )}
        <div className="view-switch" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "plan"} onClick={() => setView("plan")}>Plan</button>
          <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}>Map</button>
        </div>
      </header>

      <main className="main" data-view={view}>
        <section className="rail" aria-label="Itinerary">
          <div className="rail-scroll">
            {loadError && <div className="banner warn">{loadError} <button className="btn sm" type="button" onClick={() => reload()}>Try again</button></div>}
            {!loaded && <div className="skeleton">Loading your trips…</div>}
            {loaded && trip && (
              <>
                {trip.example && (
                  <div className="banner">
                    <span>This is an example trip. Edit anything to keep it, or start your own.</span>
                    <button className="btn sm primary" type="button" onClick={() => setSheet({ kind: "trip", isNew: true })}>Start my trip</button>
                  </div>
                )}
                {trip.role === "viewer" && <div className="banner muted">You can view this trip. Ask the owner for an edit link to make changes.</div>}
                <TripHead trip={trip} editorName={trip.updatedBy ? names[trip.updatedBy] : undefined} store={store} />
                <div className="day-chips" role="group" aria-label="Show on map">
                  <button type="button" className="chip" aria-pressed={focusDay === "all"} onClick={() => { setFocusDay("all"); setFitKey((k) => k + 1); }}>All days</button>
                  {trip.days.map((d, i) => (
                    <button key={d.id} type="button" className="chip" style={{ ["--c" as string]: dayColor(i) }} aria-pressed={focusDay === i} onClick={() => { setFocusDay(i); setFitKey((k) => k + 1); }}>
                      <span className="dot" />Day {i + 1}
                    </button>
                  ))}
                </div>
                {trip.days.map((day, di) => (
                  <DayCard
                    key={day.id}
                    trip={trip}
                    day={day}
                    index={di}
                    active={focusDay === di}
                    canEdit={canEdit}
                    selectedStop={selectedStop}
                    onRename={(title) => update((t) => { t.days[di].title = title; })}
                    onMenu={() => setSheet({ kind: "day", day: di })}
                    onAdd={() => setSheet({ kind: "stop", day: di, stopId: null })}
                    onEdit={(id) => setSheet({ kind: "stop", day: di, stopId: id })}
                    onShow={(s) => { setSelectedStop(s.id); setView("map"); setFlyTo({ lat: s.lat!, lng: s.lng!, zoom: 15, key: Date.now() }); }}
                    onPin={(s) => startPick(s.name, { day: di, stopId: s.id })}
                    onMove={(si, dir) => moveStop(di, si, dir)}
                    onSortByTime={() => update((t) => { t.days[di].stops.sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99")); })}
                  />
                ))}
              </>
            )}
          </div>
          {trip && canEdit && (
            <div className="rail-foot">
              <button className="btn" type="button" onClick={() => update((t) => { t.days.push({ id: uid(), title: "", stops: [] }); })}>+ Add day</button>
              <button className="btn ghost" type="button" onClick={() => { setFocusDay("all"); setView("map"); setFitKey((k) => k + 1); }}>Show whole trip on map</button>
            </div>
          )}
        </section>

        <section className="map-wrap" aria-label="Map">
          <MapView
            trip={trip}
            focusDay={focusDay}
            selectedStop={selectedStop}
            picking={!!picking}
            canEdit={canEdit}
            dark={dark}
            fitKey={fitKey}
            flyTo={flyTo}
            onPick={onPick}
            onSelectStop={(_, id) => setSelectedStop(id)}
            onEditStop={(di, id) => { setView("plan"); setSheet({ kind: "stop", day: di, stopId: id }); }}
          />
          {picking && (
            <div className="map-overlay" role="status">
              <span>Tap the map to place {picking.label ? `“${picking.label}”` : "this stop"}</span>
              <button className="btn sm" type="button" onClick={cancelPick}>Cancel</button>
            </div>
          )}
          {trip && <Legend trip={trip} />}
        </section>
      </main>

      {stopSheet && trip && (
        <StopEditor
          key={stopSheet.stopId ?? "new-" + stopSheet.day}
          trip={trip}
          dayIndex={stopSheet.day}
          stop={editingStop}
          hidden={picking?.target === "editor"}
          pickedLoc={pickedLoc}
          near={near}
          onPickOnMap={(label) => startPick(label, "editor")}
          onPreview={(lat, lng) => setFlyTo({ lat, lng, zoom: 15, key: Date.now() })}
          onSave={saveStop}
          onDelete={() => { const { day, stopId } = stopSheet; update((t) => { t.days[day].stops = t.days[day].stops.filter((s) => s.id !== stopId); }); setSheet(null); showToast("Stop deleted"); }}
          onClose={() => { setSheet(null); setPicking(null); }}
        />
      )}
      {sheet?.kind === "trip" && (
        <TripEditor
          trip={sheet.isNew ? null : trip}
          onClose={() => setSheet(null)}
          onDelete={deleteTrip}
          onLeave={leaveTrip}
          onSave={(v) => {
            if (sheet.isNew) createTrip(v);
            else { update((t) => { t.name = v.name; t.start = v.start; t.currency = v.currency; }); setSheet(null); }
          }}
        />
      )}
      {sheet?.kind === "day" && trip && (
        <DayMenu
          trip={trip}
          index={sheet.day}
          onClose={() => setSheet(null)}
          onInsert={() => { update((t) => { t.days.splice(sheet.day, 0, { id: uid(), title: "", stops: [] }); }); setFocusDay("all"); setSheet(null); }}
          onSwap={(dir) => { const i = sheet.day; update((t) => { [t.days[i], t.days[i + dir]] = [t.days[i + dir], t.days[i]]; }); setFocusDay("all"); setSheet(null); }}
          onDelete={() => { update((t) => { t.days.splice(sheet.day, 1); }); setFocusDay("all"); setSheet(null); showToast("Day deleted"); }}
        />
      )}
      {sheet?.kind === "share" && trip && (
        <ShareDialog trip={trip} store={store instanceof CloudStore ? store : null} meId={meId} onClose={() => setSheet(null)} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function TripHead({ trip, editorName, store }: { trip: Trip; editorName?: string; store: TripStore }) {
  const nStops = trip.days.reduce((a, d) => a + d.stops.length, 0);
  const totalKm = trip.days.reduce((a, d) => a + dayKm(d), 0);
  const totalCost = trip.days.reduce((a, d) => a + dayCost(d), 0);
  const first = dayDate(trip, 0), last = dayDate(trip, trip.days.length - 1);
  return (
    <div className="trip-head">
      <h1>{trip.name}</h1>
      <div className="trip-meta">
        {first && <span>{fmtRange.format(first)}{trip.days.length > 1 && last ? ` – ${fmtRange.format(last)}` : ""}</span>}
        <span><b>{trip.days.length}</b> {trip.days.length === 1 ? "day" : "days"}</span>
        <span><b>{nStops}</b> {nStops === 1 ? "stop" : "stops"}</span>
        {totalKm > 0 && <span><b>{fmtKm(totalKm)}</b> point to point</span>}
        {totalCost > 0 && <span><b>{money(totalCost, trip.currency)}</b> planned</span>}
      </div>
      {store.kind === "cloud" && !trip.example && trip.updatedAt > 0 && (
        <div className="edited">Last edited {editorName ? `by ${editorName} ` : ""}{timeAgo(trip.updatedAt)}</div>
      )}
    </div>
  );
}

function Legend({ trip }: { trip: Trip }) {
  const rows = trip.days.map((d, i) => ({ d, i })).filter(({ d }) => d.stops.some(hasLoc));
  if (rows.length < 2) return null;
  return (
    <div className="map-legend">
      {rows.map(({ d, i }) => (
        <div key={d.id} style={{ ["--c" as string]: dayColor(i) }}><i />Day {i + 1}{d.title ? ` · ${d.title}` : ""}</div>
      ))}
    </div>
  );
}

function useDarkMode() {
  const [dark, setDark] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

function withExample(n: Record<string, Trip>) {
  if (Object.keys(n).length) return n;
  const e = exampleTrip();
  return { [e.id]: e };
}

function safeGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
