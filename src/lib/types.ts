export type Cat = "sight" | "food" | "stay" | "move" | "shop" | "other";
export type Role = "owner" | "editor" | "viewer";

export interface Stop {
  id: string;
  name: string;
  time: string; // "HH:MM" or ""
  cat: Cat;
  cost: number | null;
  note: string;
  lat: number | null;
  lng: number | null;
  address?: string;
}

export interface Day {
  id: string;
  title: string;
  stops: Stop[];
}

export interface Trip {
  id: string;
  name: string;
  start: string; // "YYYY-MM-DD" or ""
  currency: string;
  days: Day[];
  updatedAt: number;
  updatedBy: string | null;
  /** The server's updated_at for this copy, used to detect edits made by others in the meantime. */
  version?: string | null;
  ownerId: string | null;
  role: Role;
  example?: boolean;
}

/** What happened to a save. "conflict" and "readonly" carry the trip as it now stands on the server. */
export type SaveResult =
  | { status: "saved"; trip: Trip }
  | { status: "conflict"; trip: Trip }
  | { status: "readonly"; trip: Trip }
  | { status: "gone" };

export type StoreEvent = { type: "upsert"; trip: Trip } | { type: "delete"; id: string } | { type: "reload" };

export interface Member {
  userId: string;
  role: Role;
  name: string;
  email: string | null;
}

export interface Invite {
  token: string;
  role: "editor" | "viewer";
  createdAt: string;
}
