import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase, supabaseConfigured } from "./supabase";

/** Messages d'erreur Supabase en français. */
export function frError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials")) return "E-mail ou mot de passe incorrect.";
  if (m.includes("email not confirmed")) return "Adresse e-mail non confirmée : cliquez sur le lien reçu par e-mail.";
  if (m.includes("already registered") || m.includes("already been registered")) return "Un compte existe déjà avec cette adresse e-mail.";
  if (m.includes("at least") && m.includes("character")) return "Le mot de passe est trop court (6 caractères minimum).";
  if (m.includes("rate limit") || m.includes("too many")) return "Trop de tentatives : patientez quelques minutes avant de réessayer.";
  if (m.includes("invalid email") || m.includes("unable to validate email")) return "Adresse e-mail invalide.";
  if (m.includes("same password") || m.includes("different from the old")) return "Le nouveau mot de passe doit être différent de l'ancien.";
  if (m.includes("failed to fetch") || m.includes("network")) return "Connexion impossible : vérifiez votre accès à Internet.";
  return message;
}

interface AuthCtx {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  /** Vrai quand l'utilisateur arrive depuis un lien « mot de passe oublié ». */
  recovery: boolean;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string, name: string) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<string | null>;
  updatePassword: (password: string) => Promise<string | null>;
}

const g = globalThis as unknown as { __etmAuth?: React.Context<AuthCtx | null> };
const Ctx = g.__etmAuth ?? (g.__etmAuth = createContext<AuthCtx | null>(null));

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      if (event === "SIGNED_OUT") setRecovery(false);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) return "Supabase n'est pas configuré.";
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    return error ? frError(error.message) : null;
  }, []);

  const signUp = useCallback(async (email: string, password: string, name: string) => {
    if (!supabase) return { error: "Supabase n'est pas configuré.", needsConfirmation: false };
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { full_name: name.trim() }, emailRedirectTo: `${window.location.origin}/connexion` },
    });
    if (error) return { error: frError(error.message), needsConfirmation: false };
    // Avec la confirmation par e-mail activée, un compte déjà existant renvoie un utilisateur sans identité
    if (data.user && data.user.identities && data.user.identities.length === 0) return { error: frError("User already registered"), needsConfirmation: false };
    return { error: null, needsConfirmation: !data.session };
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    if (!supabase) return "Supabase n'est pas configuré.";
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/connexion` });
    return error ? frError(error.message) : null;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    if (!supabase) return "Supabase n'est pas configuré.";
    const { error } = await supabase.auth.updateUser({ password });
    if (!error) setRecovery(false);
    return error ? frError(error.message) : null;
  }, []);

  const value = useMemo<AuthCtx>(
    () => ({ configured: supabaseConfigured, loading, session, user: session?.user ?? null, recovery, signIn, signUp, signOut, resetPassword, updatePassword }),
    [loading, session, recovery, signIn, signUp, signOut, resetPassword, updatePassword],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("AuthProvider manquant");
  return c;
}
