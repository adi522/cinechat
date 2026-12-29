/**
 * Sign-in for CineChat.
 *
 * Browsing needs nothing: the catalogue, search, film and person pages are all
 * public. Only the assistant asks who is talking, and it asks through Supabase,
 * which gives Google and email/password from one client.
 *
 * When the two VITE_ variables are absent the app runs open, with a line in the
 * chat panel saying so. That keeps a clone of the repo usable without an account
 * and keeps the deployed site honest about which mode it is in.
 */
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL || '';
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const authEnabled = Boolean(url && anonKey);
export const supabase = authEnabled ? createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } }) : null;

export async function currentSession() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session || null;
}

export function onAuthChange(callback) {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((_event, session) => callback(session || null));
  return () => data.subscription.unsubscribe();
}

export async function signInWithGoogle() {
  if (!supabase) throw new Error('Sign-in is not configured on this deployment.');
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/` },
  });
  if (error) throw error;
}

export async function signInWithPassword(email, password) {
  if (!supabase) throw new Error('Sign-in is not configured on this deployment.');
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUpWithPassword(email, password) {
  if (!supabase) throw new Error('Sign-in is not configured on this deployment.');
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  if (!supabase) return;
  await supabase.auth.signOut();
}
