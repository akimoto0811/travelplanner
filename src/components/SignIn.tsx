"use client";

import { useState } from "react";
import { googleSignInEnabled, supabase } from "@/lib/supabase";

export function SignIn({ joining }: { joining: boolean }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState("");
  const sb = supabase()!;
  const back = typeof window !== "undefined" ? window.location.href : undefined;

  return (
    <div className="signin">
      <div className="signin-card">
        <div className="brand big">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" stroke="currentColor" strokeWidth="2" /><circle cx="12" cy="10" r="2.6" fill="currentColor" /></svg>
          Wayfare
        </div>
        <h1>{joining ? "Sign in to join the trip" : "Plan trips together"}</h1>
        <p className="lead">Day-by-day plans with every stop on a street map. Your trips are saved to your account, and you can invite friends to plan with you.</p>
        {googleSignInEnabled && (
          <>
            <button className="btn big-btn" type="button" onClick={async () => {
              setErr("");
              const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: back } });
              if (error) setErr(/provider is not enabled|unsupported provider/i.test(error.message)
                ? "Google sign-in isn't switched on for this site yet. Use the email link below for now."
                : error.message);
            }}>
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
              Continue with Google
            </button>
            <div className="or"><span>or</span></div>
          </>
        )}
        {state === "sent" ? (
          <div className="banner">Check <b>{email}</b> for a sign-in link. You can close this tab once you&apos;ve opened it.</div>
        ) : (
          <form className="form" onSubmit={async (e) => {
            e.preventDefault();
            setErr(""); setState("sending");
            const { error } = await sb.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: back } });
            if (error) { setErr(error.message); setState("idle"); } else setState("sent");
          }}>
            <label className="field"><span>Email</span>
              <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            <button className="btn primary big-btn" type="submit" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Email me a sign-in link"}</button>
          </form>
        )}
        {err && <p className="error">{err}</p>}
      </div>
    </div>
  );
}
