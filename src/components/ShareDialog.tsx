"use client";

import { useCallback, useEffect, useState } from "react";
import type { CloudStore } from "@/lib/store";
import type { Invite, Member, Trip } from "@/lib/types";
import { ConfirmButton, Sheet } from "./Sheet";

export function ShareDialog({ trip, store, meId, onClose }: { trip: Trip; store: CloudStore | null; meId: string | null; onClose(): void }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const owner = trip.role === "owner";

  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    if (!store) return;
    let alive = true;
    Promise.all([store.members(trip), owner ? store.invites(trip.id) : Promise.resolve([] as Invite[])])
      .then(([m, i]) => { if (alive) { setMembers(m); setInvites(i); setErr(""); } })
      .catch((e) => { if (alive) setErr((e as Error).message || "Couldn't load who has access."); });
    return () => { alive = false; };
  }, [store, trip, owner, version]);

  if (!store) {
    return (
      <Sheet title="Plan with friends" onClose={onClose} footer={<div className="right"><button className="btn primary" type="button" onClick={onClose}>Got it</button></div>}>
        <p>Sharing needs accounts, which aren&apos;t switched on for this site yet. For now, trips are saved in this browser only.</p>
      </Sheet>
    );
  }
  if (trip.example) {
    return (
      <Sheet title="Plan with friends" onClose={onClose} footer={<div className="right"><button className="btn primary" type="button" onClick={onClose}>Got it</button></div>}>
        <p>This is the example trip. Create your own trip, or edit this one to keep it, and then you can invite friends to it.</p>
      </Sheet>
    );
  }

  const link = (token: string) => `${window.location.origin}/join/${token}`;
  const copy = async (token: string) => {
    try { await navigator.clipboard.writeText(link(token)); setCopied(token); window.setTimeout(() => setCopied(null), 2000); }
    catch { window.prompt("Copy this link", link(token)); }
  };
  const make = async (role: "editor" | "viewer") => {
    try { const token = await store.createInvite(trip.id, role); refresh(); copy(token); }
    catch (e) { setErr((e as Error).message); }
  };

  return (
    <Sheet title={`Share “${trip.name}”`} onClose={onClose} footer={<div className="right"><button className="btn primary" type="button" onClick={onClose}>Done</button></div>}>
      {owner ? (
        <>
          <p className="lead">Send friends an invite link. They sign in, and the trip shows up in their list. Changes appear for everyone live.</p>
          <div className="invite-actions">
            <button className="btn primary" type="button" onClick={() => make("editor")}>Copy link: can edit</button>
            <button className="btn" type="button" onClick={() => make("viewer")}>Copy link: view only</button>
          </div>
          {invites.length > 0 && (
            <div className="field">
              <span>Active invite links</span>
              <ul className="people">
                {invites.map((i) => (
                  <li key={i.token}>
                    <div><b>{i.role === "editor" ? "Can edit" : "View only"}</b><small>…{i.token.slice(-6)} · created {new Date(i.createdAt).toLocaleDateString()}</small></div>
                    <div className="row-actions">
                      <button className="btn sm" type="button" onClick={() => copy(i.token)}>{copied === i.token ? "Copied" : "Copy"}</button>
                      <ConfirmButton className="btn sm danger" label="Turn off" confirmLabel="Confirm" onConfirm={async () => { await store.revokeInvite(i.token).catch((e) => setErr(e.message)); refresh(); }} />
                    </div>
                  </li>
                ))}
              </ul>
              <small className="hint">Anyone with an active link can join. Turn a link off once everyone&apos;s in.</small>
            </div>
          )}
        </>
      ) : (
        <p className="lead">Only the trip&apos;s owner can invite people. You {trip.role === "editor" ? "can edit" : "can view"} this trip.</p>
      )}
      <div className="field">
        <span>People on this trip</span>
        <ul className="people">
          {members.map((m) => (
            <li key={m.userId}>
              <div><b>{m.name}{m.userId === meId ? " (you)" : ""}</b>{m.email && <small>{m.email}</small>}</div>
              <div className="row-actions">
                {m.role === "owner" || !owner ? (
                  <span className="role">{m.role === "owner" ? "Owner" : m.role === "editor" ? "Can edit" : "View only"}</span>
                ) : (
                  <>
                    <select aria-label={`Access for ${m.name}`} value={m.role} onChange={async (e) => { await store.setRole(trip.id, m.userId, e.target.value as "editor" | "viewer").catch((er) => setErr(er.message)); refresh(); }}>
                      <option value="editor">Can edit</option>
                      <option value="viewer">View only</option>
                    </select>
                    <ConfirmButton className="btn sm danger" label="Remove" confirmLabel="Confirm" onConfirm={async () => { await store.removeMember(trip.id, m.userId).catch((er) => setErr(er.message)); refresh(); }} />
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
      {err && <p className="error">{err}</p>}
    </Sheet>
  );
}
