"use client";

import { use, useEffect, useMemo, useState } from "react";
import { browser } from "react-dom";
import type { Session } from "@supabase/supabase-js";
import { accountsEnabled, supabase } from "@/lib/supabase";
import { CloudStore, LocalStore } from "@/lib/store";
import { Planner } from "./Planner";
import { SignIn } from "./SignIn";

/** Shows sign-in when accounts are configured, then the planner. Without Supabase settings it runs in this browser only. */
export function App({ joinToken }: { joinToken?: string }) {
  use(browser("Trips load in the browser after sign-in."));
  const sb = supabase();
  const [session, setSession] = useState<Session | null | undefined>(accountsEnabled ? undefined : null);
  const [joinState, setJoinState] = useState<{ tripId?: string; error?: string; done: boolean }>({ done: !joinToken });

  useEffect(() => {
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, [sb]);

  const userId = session?.user.id ?? null;
  const store = useMemo(() => (sb && userId ? new CloudStore(sb, userId) : sb ? null : new LocalStore()), [sb, userId]);

  // Accept an invite link once signed in.
  useEffect(() => {
    if (!joinToken || !(store instanceof CloudStore) || joinState.done) return;
    store.acceptInvite(joinToken)
      .then((tripId) => setJoinState({ tripId, done: true }))
      .catch((e) => setJoinState({ error: (e as Error).message || "This invite link didn't work.", done: true }));
  }, [joinToken, store, joinState.done]);

  if (session === undefined) return <div className="splash">Loading…</div>;
  if (sb && !session) return <SignIn joining={!!joinToken} />;
  if (!store) return <div className="splash">Loading…</div>;
  if (!joinState.done) return <div className="splash">Joining the trip…</div>;

  const meta = session?.user.user_metadata as { full_name?: string; name?: string } | undefined;
  const label = session ? meta?.full_name || meta?.name || session.user.email || "Signed in" : null;
  const initialTripId = joinState.tripId ?? (typeof window !== "undefined" ? new URL(window.location.href).searchParams.get("trip") : null);

  return (
    <>
      {joinState.error && <div className="join-error" role="alert">{joinState.error}</div>}
      <Planner
        key={userId ?? "local"}
        store={store}
        meId={userId}
        meLabel={label}
        initialTripId={initialTripId}
        onSignOut={sb ? () => { sb.auth.signOut(); } : undefined}
      />
    </>
  );
}
