import { createClient } from '@supabase/supabase-js';
// These two browser-safe project identifiers are public by design.
// Never put a service-role key, SMTP password or payment secret in this file.
const projectUrl=import.meta.env.VITE_SUPABASE_URL || 'https://bxcypkedkkfuwexdthss.supabase.co';
const publishableKey=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_eak0OMaz3UjMzW0ZZn-h3g_Ce_rjTYb';
export const authClient=createClient(projectUrl,publishableKey,{auth:{flowType:'pkce',persistSession:import.meta.env.VITE_HYBRID_PREVIEW!=='1',autoRefreshToken:import.meta.env.VITE_HYBRID_PREVIEW!=='1',detectSessionInUrl:import.meta.env.VITE_HYBRID_PREVIEW!=='1',storageKey:'smartdata-auth-v106'}});
