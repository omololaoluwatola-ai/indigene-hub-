// INDIGENE: Supabase connection. The publishable key is made to be public (it sits in the page);
// what it can touch is decided by the security rules in the database, not by hiding this key.
import { createClient } from "./supabase-js.mjs";

export const SUPABASE_URL = "https://gecussfasfbgcozvpsfp.supabase.co";
export const SUPABASE_KEY = "sb_publishable_VPZ69i7Txq3hB1uskSf6gw_qY1Bgb0x";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "indigene-auth" },
});
