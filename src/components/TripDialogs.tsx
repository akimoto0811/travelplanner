"use client";

import { useState } from "react";
import type { Trip } from "@/lib/types";
import { CURRENCIES, todayISO } from "@/lib/util";
import { ConfirmButton, Sheet } from "./Sheet";

export function TripEditor({ trip, onSave, onDelete, onLeave, onClose }: {
  trip: Trip | null;
  onSave(v: { name: string; start: string; currency: string; days?: number }): void;
  onDelete(): void;
  onLeave(): void;
  onClose(): void;
}) {
  const isNew = !trip;
  const [name, setName] = useState(trip?.example ? trip.name.replace(/\s*\(example\)$/, "") : trip?.name ?? "");
  const [start, setStart] = useState(trip?.start ?? todayISO());
  const [currency, setCurrency] = useState(trip?.currency ?? "USD");
  const [days, setDays] = useState(3);
  const owner = trip?.role === "owner";
  return (
    <Sheet
      title={isNew ? "New trip" : "Edit trip"}
      onClose={onClose}
      footer={
        <>
          {trip && !trip.example && owner && <ConfirmButton label="Delete trip" confirmLabel={`Tap again to delete “${trip.name.slice(0, 24)}”`} onConfirm={onDelete} />}
          {trip && !owner && <ConfirmButton label="Leave trip" confirmLabel="Tap again to leave" onConfirm={onLeave} />}
          <div className="right">
            <button className="btn" type="button" onClick={onClose}>Cancel</button>
            <button className="btn primary" type="submit" form="tripForm">{isNew ? "Create trip" : "Save"}</button>
          </div>
        </>
      }
    >
      <form id="tripForm" className="form" autoComplete="off" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave({ name: name.trim(), start, currency, days: isNew ? Math.min(60, Math.max(1, days)) : undefined });
      }}>
        <label className="field"><span>Trip name</span>
          <input type="text" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lisbon long weekend" autoFocus />
        </label>
        <div className="row">
          <label className="field"><span>Start date</span><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          {isNew && <label className="field"><span>Days</span><input type="number" min={1} max={60} value={days} onChange={(e) => setDays(parseInt(e.target.value, 10) || 1)} /></label>}
          <label className="field"><span>Currency</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
          </label>
        </div>
        {trip?.example && <p className="hint">Saving turns this example into your own trip.</p>}
      </form>
    </Sheet>
  );
}

export function DayMenu({ trip, index, onInsert, onSwap, onDelete, onClose }: {
  trip: Trip; index: number; onInsert(): void; onSwap(dir: -1 | 1): void; onDelete(): void; onClose(): void;
}) {
  const day = trip.days[index];
  return (
    <Sheet title={`Day ${index + 1}${day.title ? ": " + day.title : ""}`} onClose={onClose}>
      <div className="menu">
        <button className="btn" type="button" onClick={onInsert}>Insert a day before this one</button>
        <button className="btn" type="button" disabled={index === 0} onClick={() => onSwap(-1)}>Swap with the day before</button>
        <button className="btn" type="button" disabled={index === trip.days.length - 1} onClick={() => onSwap(1)}>Swap with the day after</button>
        <ConfirmButton label={`Delete this day${day.stops.length ? ` and its ${day.stops.length} stops` : ""}`} confirmLabel="Tap again to delete the day" disabled={trip.days.length === 1} onConfirm={onDelete} />
        <p className="hint">Dates follow the trip start date, so moving days shifts which date each plan falls on.</p>
      </div>
    </Sheet>
  );
}
