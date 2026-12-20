import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Client Supabase (comptes, projets, fichiers).
 * Les clés viennent du fichier .env.local (voir .env.example) et, en production, des variables
 * d'environnement de Netlify. Seule la clé PUBLIQUE (anon / publishable) a sa place ici :
 * la clé « service_role » ne doit JAMAIS apparaître dans le code du site.
 * Sans configuration, l'application fonctionne comme avant (sans comptes ni projets cloud).
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && key);

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url!, key!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;
