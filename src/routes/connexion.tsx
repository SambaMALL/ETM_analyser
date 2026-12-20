import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { CheckCircle2, FolderOpen, LogOut } from "lucide-react";
import { PageHeader, Panel } from "@/components/etm/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { pageHead } from "@/lib/etm/head";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/connexion")({
  head: pageHead("Compte", "Connexion, création de compte et réinitialisation du mot de passe."),
  component: AccountPage,
});

type Mode = "login" | "signup" | "reset";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium">{label}</span>
      {children}
    </label>
  );
}

function AccountPage() {
  const auth = useAuth();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setInfo(null);
  };

  if (!auth.configured)
    return (
      <>
        <PageHeader title="Compte" desc="Les comptes et les projets enregistrés ne sont pas encore activés." />
        <Panel title="Configurer Supabase">
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>Créez un fichier <code className="rounded bg-muted px-1">.env.local</code> à la racine du projet avec ces deux lignes :</li>
          </ol>
          <pre className="mt-2 overflow-x-auto rounded-xl bg-muted p-3 text-xs">{`VITE_SUPABASE_URL=https://votre-projet.supabase.co\nVITE_SUPABASE_ANON_KEY=votre-cle-publique`}</pre>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm" start={2}>
            <li>Relancez <code className="rounded bg-muted px-1">npm run dev</code>.</li>
            <li>Sur Netlify, ajoutez les mêmes variables (Site configuration → Environment variables), puis redéployez.</li>
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">Utilisez uniquement la clé publique (anon / publishable). Ne mettez jamais la clé « service_role » dans ce projet.</p>
        </Panel>
      </>
    );

  if (auth.loading)
    return (
      <>
        <PageHeader title="Compte" />
        <p className="text-sm text-muted-foreground">Chargement…</p>
      </>
    );

  const run = async (e: FormEvent, action: () => Promise<void>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  // Arrivée depuis le lien « mot de passe oublié »
  if (auth.recovery)
    return (
      <>
        <PageHeader title="Nouveau mot de passe" desc="Choisissez un nouveau mot de passe pour votre compte." />
        <Panel className="max-w-md">
          <form
            className="space-y-4"
            onSubmit={(e) =>
              run(e, async () => {
                if (password.length < 8) return setError("Le mot de passe doit contenir au moins 8 caractères.");
                const err = await auth.updatePassword(password);
                if (err) setError(err);
                else {
                  setPassword("");
                  setInfo("Mot de passe modifié.");
                }
              })
            }
          >
            <Field label="Nouveau mot de passe">
              <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Msg error={error} info={info} />
            <Button type="submit" disabled={busy}>Enregistrer le mot de passe</Button>
          </form>
        </Panel>
      </>
    );

  if (auth.user)
    return (
      <>
        <PageHeader title="Compte" />
        <Panel className="max-w-md">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-xl font-semibold text-primary-foreground">
              {(auth.user.user_metadata?.full_name ?? auth.user.email ?? "?").toString().charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold">{auth.user.user_metadata?.full_name || "Utilisateur"}</div>
              <div className="truncate text-sm text-muted-foreground">{auth.user.email}</div>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/projets"><FolderOpen className="mr-2 h-4 w-4" /> Mes projets</Link>
            </Button>
            <Button variant="outline" onClick={() => void auth.signOut()}>
              <LogOut className="mr-2 h-4 w-4" /> Se déconnecter
            </Button>
          </div>
        </Panel>
      </>
    );

  return (
    <>
      <PageHeader title="Compte" desc="Connectez-vous pour enregistrer vos données dans des projets, les retrouver sur tous vos appareils et les partager." />
      <Panel className="max-w-md">
        {mode !== "reset" && (
          <div className="mb-5 inline-flex rounded-full bg-muted/70 p-1 text-sm">
            {([["login", "Se connecter"], ["signup", "Créer un compte"]] as const).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => switchMode(k)}
                className={cn("rounded-full px-4 py-1.5 transition-colors", mode === k ? "bg-primary font-medium text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground")}
              >
                {l}
              </button>
            ))}
          </div>
        )}

        <form
          className="space-y-4"
          onSubmit={(e) =>
            run(e, async () => {
              if (mode === "login") {
                const err = await auth.signIn(email, password);
                if (err) setError(err);
              } else if (mode === "signup") {
                if (password.length < 8) return setError("Le mot de passe doit contenir au moins 8 caractères.");
                const r = await auth.signUp(email, password, name);
                if (r.error) setError(r.error);
                else if (r.needsConfirmation) setInfo("Compte créé. Un e-mail de confirmation vient de vous être envoyé : cliquez sur le lien qu'il contient, puis connectez-vous.");
              } else {
                const err = await auth.resetPassword(email);
                if (err) setError(err);
                else setInfo("Si un compte existe avec cette adresse, un e-mail de réinitialisation vient d'être envoyé.");
              }
            })
          }
        >
          {mode === "reset" && <p className="text-sm text-muted-foreground">Saisissez votre adresse e-mail : nous vous envoyons un lien pour choisir un nouveau mot de passe.</p>}
          {mode === "signup" && (
            <Field label="Nom complet">
              <Input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Prénom Nom" />
            </Field>
          )}
          <Field label="Adresse e-mail">
            <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.com" />
          </Field>
          {mode !== "reset" && (
            <Field label={mode === "signup" ? "Mot de passe (8 caractères minimum)" : "Mot de passe"}>
              <Input type="password" required autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          )}
          <Msg error={error} info={info} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy}>
              {mode === "login" ? "Se connecter" : mode === "signup" ? "Créer mon compte" : "Envoyer le lien"}
            </Button>
            {mode === "login" && (
              <button type="button" className="text-xs text-primary hover:underline" onClick={() => switchMode("reset")}>Mot de passe oublié ?</button>
            )}
            {mode === "reset" && (
              <button type="button" className="text-xs text-primary hover:underline" onClick={() => switchMode("login")}>Retour à la connexion</button>
            )}
          </div>
        </form>
      </Panel>
    </>
  );
}

function Msg({ error, info }: { error: string | null; info: string | null }) {
  if (error) return <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>;
  if (info)
    return (
      <div className="flex gap-2 rounded-xl border border-success/40 bg-success/10 p-3 text-sm">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
        {info}
      </div>
    );
  return null;
}
