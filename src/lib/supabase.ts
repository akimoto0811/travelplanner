import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Either the new publishable key (sb_publishable_…) or the legacy anon key works here. Both are safe to expose.
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let client: SupabaseClient | null = null;

/** The Supabase client, or null when the app runs without accounts (trips saved in this browser only). */
export function supabase(): SupabaseClient | null {
  if (!url || !key) return null;
  if (!client) client = createClient(url, key, { auth: { flowType: "pkce", persistSession: true, detectSessionInUrl: true } });
  return client;
}

export const accountsEnabled = Boolean(url && key);
// Google sign-in is shown by default. Set NEXT_PUBLIC_GOOGLE_SIGN_IN=false to hide it.
export const googleSignInEnabled = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN !== "false";
