"use client";

import { useState } from "react";
import type { Day, Stop, Trip } from "@/lib/types";
import { catOf, dayColor, dayCost, dayDate, dayKm, fmtDay, fmtKm, hasLoc, km, money } from "@/lib/util";

interface Props {
  trip: Trip;
  day: Day;
  index: number;
  active: boolean;
  canEdit: boolean;
  selectedStop: string | null;
  onRename(title: string): void;
  onMenu(): void;
  onAdd(): void;
  onEdit(stopId: string): void;
  onShow(stop: Stop): void;
  onPin(stop: Stop): void;
  onMove(stopIndex: number, dir: -1 | 1): void;
  onSortByTime(): void;
}

export function DayCard({ trip, day, index: di, active, canEdit, selectedStop, onRename, onMenu, onAdd, onEdit, onShow, onPin, onMove, onSortByTime }: Props) {
  const [title, setTitle] = useState(day.title);
  const [lastTitle, setLastTitle] = useState(day.title);
  if (day.title !== lastTitle) { setLastTitle(day.title); setTitle(day.title); }
  const c = dayColor(di);
  const d = dayDate(trip, di);
  const dk = dayKm(day), dc = dayCost(day);
  const info: { n: number; hop: number | null }[] = [];
  {
    let n = 0;
    let prev: { lat: number; lng: number } | null = null;
    for (const s of day.stops) {
      if (hasLoc(s)) { n++; info.push({ n, hop: prev ? km(prev, s) : null }); prev = s; }
      else info.push({ n, hop: null });
    }
  }
  const lastDay = di === trip.days.length - 1;

  return (
    <article className="day" style={{ ["--c" as string]: c }} data-active={active}>
      <div className="day-h">
        <span className="day-badge">D{di + 1}</span>
        <div className="day-title">
          <div className="date">{d ? fmtDay.format(d) : `Day ${di + 1}`}</div>
          {canEdit ? (
            <input
              type="text"
              value={title}
              placeholder="Name this day"
              aria-label={`Day ${di + 1} title`}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => { if (title.trim() !== day.title) onRename(title.trim()); }}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            />
          ) : (
            <div className="day-name">{day.title || " "}</div>
          )}
        </div>
        <div className="day-sum">
          {dk > 0 && <div>{fmtKm(dk)}</div>}
          {dc > 0 && <div>{money(dc, trip.currency)}</div>}
        </div>
        {canEdit && (
          <button className="icon-btn" type="button" onClick={onMenu} aria-label={`Day ${di + 1} options`} title="Day options">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
          </button>
        )}
      </div>
      {!day.stops.length && <div className="empty-day">Nothing planned yet.</div>}
      <ol className="stops">
        {day.stops.map((s, si) => {
          const loc = hasLoc(s);
          const { n, hop } = info[si];
          const cat = catOf(s.cat);
          return (
            <li key={s.id} className={"stop" + (selectedStop === s.id ? " sel" : "")}>
              <div className="time">{s.time}</div>
              <div className="track"><span className={"node" + (loc ? "" : " noloc")} title={loc ? `Stop ${n} on the map` : "No map location yet"} /></div>
              <div className="body">
                <button type="button" className="name" onClick={() => (canEdit ? onEdit(s.id) : loc && onShow(s))}>{s.name}</button>
                <div className="sub">
                  <span className="cat" style={{ color: cat.color }}>{cat.label}</span>
                  {s.cost ? <span>{money(Number(s.cost), trip.currency)}</span> : null}
                  {hop !== null && <span className="hop">+{fmtKm(hop)} from last stop</span>}
                  {!loc && canEdit && <button type="button" className="link-btn" onClick={() => onPin(s)}>Set on map</button>}
                </div>
                {s.address && <div className="addr">{s.address}</div>}
                {s.note && <div className="note">{s.note}</div>}
              </div>
              <div className="acts">
                {loc && (
                  <button className="icon-btn" type="button" onClick={() => onShow(s)} aria-label={`Show ${s.name} on map`} title="Show on map">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 21s6-5.4 6-10.5a6 6 0 1 0-12 0C6 15.6 12 21 12 21Z" /><circle cx="12" cy="10.5" r="2" /></svg>
                  </button>
                )}
                {canEdit && (
                  <>
                    <button className="icon-btn" type="button" onClick={() => onMove(si, -1)} disabled={si === 0 && di === 0} aria-label="Move up" title="Move up">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
                    </button>
                    <button className="icon-btn" type="button" onClick={() => onMove(si, 1)} disabled={si === day.stops.length - 1 && lastDay} aria-label="Move down" title="Move down">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                    </button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {canEdit && (
        <div className="day-f">
          <button className="btn sm" type="button" onClick={onAdd}>+ Add stop</button>
          {day.stops.length > 1 && day.stops.some((s) => s.time) && <button className="btn ghost sm" type="button" onClick={onSortByTime}>Sort by time</button>}
        </div>
      )}
    </article>
  );
}
