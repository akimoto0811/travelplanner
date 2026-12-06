import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";
import type { Invite, Member, Role, SaveResult, StoreEvent, Trip } from "./types";
import { clone, versionMicros } from "./util";

export interface TripStore {
  kind: "local" | "cloud";
  load(): Promise<Trip[]>;
  subscribe(cb: (ev: StoreEvent) => void): () => void;
  /** Creates the trip and returns it as stored. */
  create(trip: Trip): Promise<Trip>;
  /** Saves the trip only if the stored copy is still at `baseVersion`; otherwise says why it didn't. */
  save(trip: Trip, baseVersion: string | null): Promise<SaveResult>;
  remove(id: string): Promise<void>;
  leave?(id: string): Promise<void>;
}

// ---------- Browser-only store (no accounts configured) ----------
const LS_KEY = "wayfare.trips.v1";
export class LocalStore implements TripStore {
  kind = "local" as const;
  private trips = new Map<string, Trip>();
  async load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) for (const t of JSON.parse(raw) as Trip[]) if (t?.id && Array.isArray(t.days)) this.trips.set(t.id, { ...t, role: "owner" });
    } catch { /* storage blocked */ }
    return [...this.trips.values()];
  }
  subscribe() { return () => {}; }
  private persist() {
    localStorage.setItem(LS_KEY, JSON.stringify([...this.trips.values()]));
  }
  async create(trip: Trip) { this.trips.set(trip.id, clone(trip)); this.persist(); return clone(trip); }
  async save(trip: Trip): Promise<SaveResult> { this.trips.set(trip.id, clone(trip)); this.persist(); return { status: "saved", trip: clone(trip) }; }
  async remove(id: string) { this.trips.delete(id); this.persist(); }
}

// ---------- Supabase store ----------
interface TripRow {
  id: string; owner_id: string; name: string; start_date: string | null; currency: string;
  days: Trip["days"]; updated_at: string; updated_by: string | null;
}
const rowToTrip = (r: TripRow, role: Role): Trip => ({
  id: r.id, ownerId: r.owner_id, name: r.name, start: r.start_date ?? "", currency: r.currency,
  days: Array.isArray(r.days) ? r.days : [], updatedAt: Math.floor(versionMicros(r.updated_at) / 1000), updatedBy: r.updated_by, role,
  version: r.updated_at,
});
const COLS = "id, owner_id, name, start_date, currency, days, updated_at, updated_by";

export class CloudStore implements TripStore {
  kind = "cloud" as const;
  private roles = new Map<string, Role>();
  constructor(private sb: SupabaseClient, private userId: string) {}

  async load() {
    const [{ data: trips, error }, { data: mem }] = await Promise.all([
      this.sb.from("trips").select(COLS),
      this.sb.from("trip_members").select("trip_id, role").eq("user_id", this.userId),
    ]);
    if (error) throw error;
    this.roles.clear();
    for (const m of mem ?? []) this.roles.set(m.trip_id, m.role as Role);
    return (trips as TripRow[]).map((r) => rowToTrip(r, this.roleFor(r)));
  }
  private roleFor(r: TripRow): Role {
    return r.owner_id === this.userId ? "owner" : this.roles.get(r.id) ?? "viewer";
  }

  subscribe(cb: (ev: StoreEvent) => void) {
    const ch: RealtimeChannel = this.sb
      .channel("trips-" + this.userId)
      .on("postgres_changes", { event: "*", schema: "public", table: "trips" }, (p) => {
        if (p.eventType === "DELETE") { const id = (p.old as { id?: string }).id; if (id) cb({ type: "delete", id }); return; }
        const r = p.new as TripRow;
        if (r.owner_id !== this.userId && !this.roles.has(r.id)) { cb({ type: "reload" }); return; }
        cb({ type: "upsert", trip: rowToTrip(r, this.roleFor(r)) });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "trip_members" }, () => cb({ type: "reload" }))
      .subscribe();
    return () => { this.sb.removeChannel(ch); };
  }

  async create(trip: Trip) {
    const { data, error } = await this.sb.from("trips").insert({
      id: trip.id, name: trip.name, start_date: trip.start || null, currency: trip.currency, days: trip.days,
    }).select(COLS).single();
    if (error) throw error;
    return rowToTrip(data as TripRow, "owner");
  }

  /**
   * Writes the trip only if nobody changed it since `baseVersion`. Row-level security makes an update that isn't
   * allowed match zero rows without an error, so zero rows is checked here: the trip is gone, the caller can no
   * longer edit it, or someone else saved first (a conflict, returned with their version so the caller can re-apply).
   */
  async save(trip: Trip, baseVersion: string | null): Promise<SaveResult> {
    let q = this.sb.from("trips")
      .update({ name: trip.name, start_date: trip.start || null, currency: trip.currency, days: trip.days })
      .eq("id", trip.id);
    q = baseVersion ? q.eq("updated_at", baseVersion) : q.is("updated_at", null);
    const { data, error } = await q.select(COLS);
    if (error) throw error;
    if (data && data.length) { const r = data[0] as TripRow; return { status: "saved", trip: rowToTrip(r, this.roleFor(r)) }; }

    const [{ data: cur, error: e2 }, { data: mem }] = await Promise.all([
      this.sb.from("trips").select(COLS).eq("id", trip.id).maybeSingle(),
      this.sb.from("trip_members").select("role").eq("trip_id", trip.id).eq("user_id", this.userId).maybeSingle(),
    ]);
    if (e2) throw e2;
    if (!cur) { this.roles.delete(trip.id); return { status: "gone" }; }
    const row = cur as TripRow;
    if (row.owner_id !== this.userId) {
      if (mem?.role) this.roles.set(trip.id, mem.role as Role); else this.roles.delete(trip.id);
    }
    const now = rowToTrip(row, this.roleFor(row));
    if (now.role === "viewer" || (row.owner_id !== this.userId && !mem)) return { status: "readonly", trip: now };
    if (versionMicros(row.updated_at) === versionMicros(baseVersion)) throw new Error("The trip didn't save. Try again.");
    return { status: "conflict", trip: now };
  }
  async remove(id: string) {
    const { error } = await this.sb.from("trips").delete().eq("id", id);
    if (error) throw error;
  }
  async leave(id: string) {
    const { error } = await this.sb.from("trip_members").delete().eq("trip_id", id).eq("user_id", this.userId);
    if (error) throw error;
  }

  // Sharing
  async members(trip: Trip): Promise<Member[]> {
    const { data, error } = await this.sb.from("trip_members").select("user_id, role, profiles(email, display_name)").eq("trip_id", trip.id);
    if (error) throw error;
    const { data: owner } = await this.sb.from("profiles").select("id, email, display_name").eq("id", trip.ownerId ?? "").maybeSingle();
    const list: Member[] = [];
    if (owner) list.push({ userId: owner.id, role: "owner", name: owner.display_name || owner.email || "Owner", email: owner.email });
    for (const m of (data ?? []) as unknown as { user_id: string; role: Role; profiles: { email: string | null; display_name: string | null } | null }[]) {
      list.push({ userId: m.user_id, role: m.role, name: m.profiles?.display_name || m.profiles?.email || "Someone", email: m.profiles?.email ?? null });
    }
    return list;
  }
  async setRole(tripId: string, userId: string, role: "editor" | "viewer") {
    const { error } = await this.sb.from("trip_members").update({ role }).eq("trip_id", tripId).eq("user_id", userId);
    if (error) throw error;
  }
  async removeMember(tripId: string, userId: string) {
    const { error } = await this.sb.from("trip_members").delete().eq("trip_id", tripId).eq("user_id", userId);
    if (error) throw error;
  }
  async invites(tripId: string): Promise<Invite[]> {
    const { data, error } = await this.sb.from("trip_invites").select("token, role, created_at").eq("trip_id", tripId).order("created_at");
    if (error) throw error;
    return (data ?? []).map((d) => ({ token: d.token, role: d.role, createdAt: d.created_at }));
  }
  async createInvite(tripId: string, role: "editor" | "viewer"): Promise<string> {
    const { data, error } = await this.sb.from("trip_invites").insert({ trip_id: tripId, role }).select("token").single();
    if (error) throw error;
    return data.token;
  }
  async revokeInvite(token: string) {
    const { error } = await this.sb.from("trip_invites").delete().eq("token", token);
    if (error) throw error;
  }
  async acceptInvite(token: string): Promise<string> {
    const { data, error } = await this.sb.rpc("accept_invite", { p_token: token });
    if (error) throw error;
    return data as string;
  }
  async names(ids: string[]): Promise<Record<string, string>> {
    if (!ids.length) return {};
    const { data } = await this.sb.from("profiles").select("id, email, display_name").in("id", ids);
    const out: Record<string, string> = {};
    for (const p of data ?? []) out[p.id] = p.id === this.userId ? "you" : p.display_name || p.email || "someone";
    return out;
  }
}
