"use client";

import { useEffect, useRef, useState } from "react";
import type { Stop, Trip } from "@/lib/types";
import { CATS, clone, dayDate, fmtDay, hasLoc, uid } from "@/lib/util";
import { searchPlaces, type PlaceHit } from "@/lib/geocode";
import { ConfirmButton, Sheet } from "./Sheet";

interface Props {
  trip: Trip;
  dayIndex: number;
  stop: Stop | null;
  hidden: boolean;
  pickedLoc: { lat: number; lng: number; key: number } | null;
  near: { lat: number; lng: number } | null;
  onPickOnMap(name: string): void;
  onPreview(lat: number, lng: number): void;
  onSave(stop: Stop, dayIndex: number): void;
  onDelete(): void;
  onClose(): void;
}

export function StopEditor({ trip, dayIndex, stop, hidden, pickedLoc, near, onPickOnMap, onPreview, onSave, onDelete, onClose }: Props) {
  const [d, setD] = useState<Stop>(() => (stop ? clone(stop) : { id: uid(), name: "", time: "", cat: "sight", cost: null, note: "", lat: null, lng: null }));
  const [day, setDay] = useState(dayIndex);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [hint, setHint] = useState("");
  const abort = useRef<AbortController | null>(null);

  // A pin dropped on the map comes back through props.
  const [seenPick, setSeenPick] = useState(pickedLoc?.key ?? 0);
  if (pickedLoc && pickedLoc.key !== seenPick) {
    setSeenPick(pickedLoc.key);
    setD((x) => ({ ...x, lat: pickedLoc.lat, lng: pickedLoc.lng, address: undefined }));
    setHint("Pin placed. Save to keep it.");
  }

  useEffect(() => {
    const term = q.trim();
    if (term.length < 3) return;
    const t = window.setTimeout(async () => {
      abort.current?.abort();
      const ac = new AbortController();
      abort.current = ac;
      try {
        setHint("Searching…");
        const res = await searchPlaces(term, near ?? undefined, ac.signal);
        setHits(res);
        setHint(res.length ? "" : "No places found. Try adding the city, or pick the spot on the map.");
      } catch (e) {
        if ((e as Error).name !== "AbortError") setHint("Search isn't responding. Pick the spot on the map instead.");
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [q, near]);

  const set = <K extends keyof Stop>(k: K, v: Stop[K]) => setD((x) => ({ ...x, [k]: v }));

  return (
    <Sheet
      title={stop ? "Edit stop" : "Add a stop"}
      onClose={onClose}
      hidden={hidden}
      footer={
        <>
          {stop && <ConfirmButton label="Delete stop" confirmLabel="Tap again to delete" onConfirm={onDelete} />}
          <div className="right">
            <button className="btn" type="button" onClick={onClose}>Cancel</button>
            <button className="btn primary" type="submit" form="stopForm">{stop ? "Save" : "Add stop"}</button>
          </div>
        </>
      }
    >
      <form
        id="stopForm"
        className="form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          const name = d.name.trim();
          if (!name) return;
          onSave({ ...d, name, note: d.note.trim() }, day);
        }}
      >
        <label className="field">
          <span>Place or activity</span>
          <input type="text" required maxLength={120} value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Louvre Museum, dinner at Le Comptoir" autoFocus />
        </label>
        <div className="row">
          <label className="field">
            <span>Day</span>
            <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {trip.days.map((dd, i) => {
                const dt = dayDate(trip, i);
                return <option key={dd.id} value={i}>{`Day ${i + 1}${dt ? " · " + fmtDay.format(dt) : ""}${dd.title ? " · " + dd.title : ""}`}</option>;
              })}
            </select>
          </label>
          <label className="field">
            <span>Time</span>
            <input type="time" value={d.time} onChange={(e) => set("time", e.target.value)} />
          </label>
          <label className="field">
            <span>Cost ({trip.currency})</span>
            <input type="number" min={0} step="any" inputMode="decimal" value={d.cost ?? ""} placeholder="0"
              onChange={(e) => set("cost", e.target.value === "" ? null : Math.max(0, Number(e.target.value) || 0))} />
          </label>
        </div>
        <div className="field">
          <span>Type</span>
          <div className="cats" role="radiogroup" aria-label="Type">
            {CATS.map((c) => (
              <label key={c.id}>
                <input type="radio" name="cat" value={c.id} checked={d.cat === c.id} onChange={() => set("cat", c.id)} />
                <span>{c.label}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Location</span>
          <div className="loc-box">
            <div className="loc-now">
              {hasLoc(d) ? (
                <>
                  <span>{d.address ? d.address : <>Pinned at <code>{d.lat!.toFixed(4)}, {d.lng!.toFixed(4)}</code></>}</span>
                  <span>
                    <button className="btn ghost sm" type="button" onClick={() => onPickOnMap(d.name)}>Move pin</button>
                    <button className="btn ghost sm" type="button" onClick={() => setD((x) => ({ ...x, lat: null, lng: null, address: undefined }))}>Remove</button>
                  </span>
                </>
              ) : (
                <>
                  <span className="hint">No location yet. Search below or</span>
                  <button className="btn sm" type="button" onClick={() => onPickOnMap(d.name)}>Pick on map</button>
                </>
              )}
            </div>
            <input type="search" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value.trim().length < 3) { setHits([]); setHint(""); } }} placeholder="Search places, addresses, cities" aria-label="Search for a place"
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
            {hits.length > 0 && (
              <ul className="results">
                {hits.map((h, i) => (
                  <li key={i}>
                    <button type="button" onClick={() => {
                      setD((x) => ({ ...x, lat: h.lat, lng: h.lng, address: [h.name, h.detail].filter(Boolean).join(", "), name: x.name.trim() ? x.name : h.name }));
                      setHits([]); setQ(""); setHint("");
                      onPreview(h.lat, h.lng);
                    }}>
                      <span>{h.name}</span>
                      <small>{h.detail}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {hint && <div className="hint">{hint}</div>}
          </div>
        </div>
        <label className="field">
          <span>Notes</span>
          <textarea maxLength={1000} value={d.note} onChange={(e) => set("note", e.target.value)} placeholder="Tickets, opening hours, who booked it…" />
        </label>
      </form>
    </Sheet>
  );
}
