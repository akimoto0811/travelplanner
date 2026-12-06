"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Day, Stop, Trip } from "@/lib/types";
import { CloudStore, type TripStore } from "@/lib/store";
import { blankTrip, clone, dayColor, dayCost, dayDate, dayKm, exampleTrip, fmtRange, fmtKm, hasLoc, money, timeAgo, uid, versionMicros } from "@/lib/util";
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

  // Saving model: `base` is the last copy of each trip known to be on the server, and `queue` holds this person's edits
  // that aren't saved yet, as functions. What's shown is base + queue. A save sends that, but only if the server still
  // has `base`; if a friend saved first, their version becomes the new base and the queued edits are applied on top of it.
  const base = useRef(new Map<string, Trip>());
  const queue = useRef(new Map<string, Mutation[]>());
  const timers = useRef(new Map<string, number>());
  const inflight = useRef(new Set<string>());
  const needsCreate = useRef(new Set<string>());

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
      const ids = new Set(list.map((t) => t.id));
      for (const t of list) adoptServer(base.current, t);
      for (const id of [...base.current.keys()]) {
        if (!ids.has(id) && !inflight.current.has(id) && !needsCreate.current.has(id)) { base.current.delete(id); queue.current.delete(id); }
      }
      setTrips((prev) => {
        const next: Record<string, Trip> = {};
        for (const [id, b] of base.current) next[id] = withEdits(b, queue.current.get(id), meId);
        const ex = Object.values(prev).find((t) => t.example);
        if (!Object.keys(next).length) { const e = ex ?? exampleTrip(); next[e.id] = e; }
        return next;
      });
      setLoadError(null);
      return list;
    } catch (e) {
      setLoadError((e as Error).message || "Couldn't load your trips.");
      return null;
    }
  }, [store, meId]);

  /** Re-shows a trip as its server copy plus this person's unsaved edits. */
  const refresh = useCallback((id: string) => {
    const b = base.current.get(id);
    if (!b) return;
    const t = withEdits(b, queue.current.get(id), meId);
    setTrips((prev) => ({ ...prev, [id]: t }));
  }, [meId]);

  const dropTrip = useCallback((id: string) => {
    base.current.delete(id); queue.current.delete(id); needsCreate.current.delete(id);
    window.clearTimeout(timers.current.get(id));
    setTrips((prev) => { const n = { ...prev }; delete n[id]; return withExample(n); });
  }, []);

  const updateSaveState = useCallback(() => {
    const unsaved = [...queue.current.values()].some((q) => q.length) || inflight.current.size > 0 || needsCreate.current.size > 0;
    setSaveState(unsaved ? { text: "Saving…" } : { text: store.kind === "cloud" ? "All changes saved" : "Saved in this browser" });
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
      if (ev.type === "delete") { dropTrip(ev.id); return; }
      // A friend's save (or the echo of ours): it becomes the new base if it's newer, with unsaved edits kept on top.
      if (adoptServer(base.current, ev.trip)) refresh(ev.trip.id);
    });
    return () => { alive = false; unsub(); };
  }, [store, reload, initialTripId, refresh, dropTrip]);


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
    const b = base.current.get(id);
    const ops = queue.current.get(id) ?? [];
    const creating = needsCreate.current.has(id);
    if (!b || (!ops.length && !creating)) { updateSaveState(); return; }
    const n = ops.length;
    const candidate = withEdits(b, ops, meId);
    inflight.current.add(id);
    updateSaveState();
    let retryIn: number | null = null;
    try {
      const res = creating
        ? { status: "saved" as const, trip: await store.create(candidate) }
        : await store.save(candidate, b.version ?? null);
      if (res.status === "saved") {
        needsCreate.current.delete(id);
        adoptServer(base.current, res.trip);
        queue.current.set(id, (queue.current.get(id) ?? []).slice(n));
        refresh(id);
      } else if (res.status === "conflict") {
        // Someone else saved first: take their version and re-apply our queued edits on top of it.
        adoptServer(base.current, res.trip);
        refresh(id);
        retryIn = 0;
      } else if (res.status === "readonly") {
        adoptServer(base.current, res.trip);
        queue.current.delete(id);
        refresh(id);
        showToast("Your access changed to view only, so your last changes weren't saved.");
      } else {
        dropTrip(id);
        showToast("This trip was deleted, or you were removed from it. Your last changes weren't saved.");
      }
    } catch (e) {
      const msg = (e as Error).message || "";
      if (/row-level security|permission/i.test(msg)) {
        queue.current.delete(id);
        showToast("You can't edit this trip, so your last changes weren't saved.");
        reload();
      } else {
        setSaveState({ text: "Couldn't save. Retrying…", warn: true });
        inflight.current.delete(id);
        window.setTimeout(() => flushRef.current(id), 5000);
        return;
      }
    } finally {
      inflight.current.delete(id);
    }
    if (retryIn !== null || queue.current.get(id)?.length) window.setTimeout(() => flushRef.current(id), retryIn ?? 50);
    updateSaveState();
  }, [store, meId, reload, refresh, dropTrip, updateSaveState, showToast]);

  useEffect(() => { flushRef.current = flush; }, [flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if ([...queue.current.values()].some((q) => q.length) || inflight.current.size || needsCreate.current.size) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  /** Apply an edit to the current trip and save it. Edits find days and stops by id, so they still work on top of a friend's newer version. */
  const update = useCallback((mutate: Mutation) => {
    if (!trip || trip.role === "viewer") { showToast("You can view this trip but not edit it."); return; }
    if (trip.example) {
      const t = clone(trip);
      mutate(t);
      t.example = false;
      t.id = uid();
      t.name = t.name.replace(/\s*\(example\)$/, "");
      t.ownerId = meId;
      t.updatedAt = Date.now();
      t.updatedBy = meId;
      t.version = null;
      base.current.set(t.id, t);
      needsCreate.current.add(t.id);
      setTrips((prev) => { const n = { ...prev }; delete n[trip.id]; n[t.id] = t; return n; });
      setCurrentId(t.id);
      flush(t.id).then(() => { if (!needsCreate.current.has(t.id) && base.current.has(t.id)) showToast("Saved the example as your own trip"); });
      return;
    }
    const id = trip.id;
    if (!base.current.has(id)) base.current.set(id, clone(trip));
    queue.current.set(id, [...(queue.current.get(id) ?? []), mutate]);
    refresh(id);
    setSaveState({ text: "Saving…" });
    window.clearTimeout(timers.current.get(id));
    timers.current.set(id, window.setTimeout(() => flush(id), 600));
  }, [trip, meId, flush, refresh, showToast]);

  // ---------- actions ----------
  const createTrip = async (v: { name: string; start: string; currency: string; days?: number }) => {
    const t = blankTrip(v.name, v.days ?? 3);
    t.start = v.start; t.currency = v.currency; t.ownerId = meId; t.updatedBy = meId;
    setSheet(null);
    try {
      inflight.current.add(t.id);
      const saved = await store.create(t);
      base.current.set(saved.id, saved);
      setTrips((prev) => {
        const n: Record<string, Trip> = {};
        for (const x of Object.values(prev)) if (!x.example) n[x.id] = x;
        n[saved.id] = saved;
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
    queue.current.delete(id);
    try {
      await store.remove(id);
      dropTrip(id);
      showToast("Trip deleted");
    } catch (e) { showToast("Couldn't delete: " + (e as Error).message); }
  };
  const leaveTrip = async () => {
    if (!trip || !store.leave) return;
    const id = trip.id;
    setSheet(null);
    try { await store.leave(id); dropTrip(id); showToast("You left the trip"); }
    catch (e) { showToast("Couldn't leave: " + (e as Error).message); }
  };

  const moveStop = (di: number, si: number, dir: -1 | 1) => {
    const stopId = trip?.days[di]?.stops[si]?.id;
    if (!stopId) return;
    update((t) => {
      const at = findStop(t, stopId);
      if (!at) return;
      const day = t.days[at.di];
      const [s] = day.stops.splice(at.si, 1);
      const ni = at.si + dir;
      if (ni < 0) { if (at.di > 0) t.days[at.di - 1].stops.push(s); else day.stops.unshift(s); }
      else if (ni > day.stops.length) { if (at.di < t.days.length - 1) t.days[at.di + 1].stops.unshift(s); else day.stops.push(s); }
      else day.stops.splice(ni, 0, s);
    });
    setSelectedStop(stopId);
  };

  const saveStop = (stop: Stop, targetDay: number) => {
    if (!sheet || sheet.kind !== "stop") return;
    const { day: di, stopId } = sheet;
    const targetDayId = trip?.days[targetDay]?.id ?? trip?.days[di]?.id;
    update((t) => {
      const at = stopId ? findStop(t, stopId) : null;
      const target = findDay(t, targetDayId) ?? (at ? t.days[at.di] : t.days[t.days.length - 1]);
      if (!target) return;
      if (at && t.days[at.di] === target) { target.stops[at.si] = stop; return; }
      if (at) t.days[at.di].stops.splice(at.si, 1);
      target.stops.push(stop); // a stop a friend deleted meanwhile comes back, rather than overwriting another one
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
    else update((t) => { const at = findStop(t, target.stopId); if (at) { const s = t.days[at.di].stops[at.si]; s.lat = lat; s.lng = lng; } });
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
  const editingAt = stopSheet && stopSheet.stopId ? findStop(trip!, stopSheet.stopId) : null;
  const editingStop = editingAt ? trip!.days[editingAt.di].stops[editingAt.si] : null;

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
                    onRename={(title) => update((t) => { const d = findDay(t, day.id); if (d) d.title = title; })}
                    onMenu={() => setSheet({ kind: "day", day: di })}
                    onAdd={() => setSheet({ kind: "stop", day: di, stopId: null })}
                    onEdit={(id) => setSheet({ kind: "stop", day: di, stopId: id })}
                    onShow={(s) => { setSelectedStop(s.id); setView("map"); setFlyTo({ lat: s.lat!, lng: s.lng!, zoom: 15, key: Date.now() }); }}
                    onPin={(s) => startPick(s.name, { day: di, stopId: s.id })}
                    onMove={(si, dir) => moveStop(di, si, dir)}
                    onSortByTime={() => update((t) => { findDay(t, day.id)?.stops.sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99")); })}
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
          onDelete={() => { const { stopId } = stopSheet; update((t) => { const at = stopId ? findStop(t, stopId) : null; if (at) t.days[at.di].stops.splice(at.si, 1); }); setSheet(null); showToast("Stop deleted"); }}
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
          onInsert={() => { const id = trip.days[sheet.day]?.id; update((t) => { const i = t.days.findIndex((d) => d.id === id); t.days.splice(i < 0 ? t.days.length : i, 0, { id: uid(), title: "", stops: [] }); }); setFocusDay("all"); setSheet(null); }}
          onSwap={(dir) => { const id = trip.days[sheet.day]?.id; update((t) => { const i = t.days.findIndex((d) => d.id === id); const j = i + dir; if (i < 0 || j < 0 || j >= t.days.length) return; [t.days[i], t.days[j]] = [t.days[j], t.days[i]]; }); setFocusDay("all"); setSheet(null); }}
          onDelete={() => { const id = trip.days[sheet.day]?.id; update((t) => { if (t.days.length > 1) t.days = t.days.filter((d) => d.id !== id); }); setFocusDay("all"); setSheet(null); showToast("Day deleted"); }}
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

type Mutation = (t: Trip) => void;

/** The trip as shown: the server copy with this person's unsaved edits applied. An edit whose target is gone is skipped. */
function withEdits(b: Trip, ops: Mutation[] | undefined, meId: string | null): Trip {
  if (!ops?.length) return b;
  const t = clone(b);
  for (const op of ops) {
    try { op(t); } catch { /* the day or stop it changed was removed by someone else */ }
  }
  t.updatedAt = Date.now();
  t.updatedBy = meId;
  return t;
}

/** Records a server copy as the base for its trip unless a newer one is already known. Returns whether it was taken. */
function adoptServer(bases: Map<string, Trip>, t: Trip) {
  const cur = bases.get(t.id);
  if (cur && versionMicros(t.version) < versionMicros(cur.version)) return false;
  bases.set(t.id, t);
  return true;
}

function findDay(t: Trip, id: string | undefined): Day | undefined {
  return id ? t.days.find((d) => d.id === id) : undefined;
}

function findStop(t: Trip, stopId: string): { di: number; si: number } | null {
  for (let di = 0; di < t.days.length; di++) {
    const si = t.days[di].stops.findIndex((s) => s.id === stopId);
    if (si >= 0) return { di, si };
  }
  return null;
}
