import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudUpload, FolderOpen, Loader2, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { EmptyData, NativeSelect, PageHeader, Panel } from "@/components/etm/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { createProject, deleteProject, listProjects, loadProjectRows, saveDataset, updateProject, type CloudProject, type ProjectSettings } from "@/lib/etm/cloud";
import { pageHead } from "@/lib/etm/head";
import { useAnalysis } from "@/lib/etm/store";

export const Route = createFileRoute("/projets")({
  head: pageHead("Projets enregistrés", "Enregistrez vos données dans votre compte et retrouvez-les sur tous vos appareils."),
  component: ProjectsPage,
});

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });

function ProjectsPage() {
  const auth = useAuth();
  const a = useAnalysis();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [target, setTarget] = useState("new");
  const [newName, setNewName] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const projects = useQuery({ queryKey: ["projects", auth.user?.id], queryFn: listProjects, enabled: !!auth.user });

  const save = useMutation({
    mutationFn: async () => {
      const settings: ProjectSettings = { refs: a.allRefs };
      let projectId = target;
      if (target === "new") {
        projectId = await createProject({ name: newName.trim() || a.source || "Mon projet", matrix: a.matrix, normId: a.normId, settings });
      } else {
        await updateProject(target, { matrix: a.matrix, normId: a.normId, settings });
      }
      await saveDataset(projectId, a.source ?? "Données importées", a.rows, undefined, (done, total) => setProgress(`${done} / ${total} mesures envoyées…`));
      return projectId;
    },
    onSuccess: () => {
      toast.success("Données enregistrées dans votre compte");
      setNewName("");
      setTarget("new");
      void qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => setProgress(null),
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteProject(id),
    onSuccess: () => {
      toast.success("Projet supprimé");
      void qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const open = async (p: CloudProject) => {
    if (a.rows.length > 0 && !window.confirm("Remplacer les données actuellement chargées par celles du projet ?")) return;
    setOpening(p.id);
    try {
      const rows = await loadProjectRows(p.id);
      if (!rows.length) return void toast.error("Ce projet ne contient encore aucune mesure.");
      a.setData(rows, `Projet « ${p.name} »`);
      a.restore({ matrix: p.matrix ?? undefined, normId: p.normId ?? undefined, refs: p.settings.refs });
      toast.success(`${rows.length} mesures chargées`);
      void navigate({ to: "/tableau-de-bord" });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setOpening(null);
    }
  };

  if (!auth.configured)
    return (
      <>
        <PageHeader title="Projets enregistrés" />
        <EmptyData />
        <p className="mt-3 text-sm text-muted-foreground">Les comptes ne sont pas encore activés : voir la page <Link to="/connexion" className="text-primary underline">Compte</Link> pour la configuration.</p>
      </>
    );
  if (auth.loading) return (<><PageHeader title="Projets enregistrés" /><p className="text-sm text-muted-foreground">Chargement…</p></>);
  if (!auth.user)
    return (
      <>
        <PageHeader title="Projets enregistrés" desc="Enregistrez vos données dans votre compte pour les retrouver sur tous vos appareils et les partager avec vos collaborateurs." />
        <Panel className="max-w-md">
          <p className="mb-4 text-sm">Connectez-vous pour voir et créer vos projets.</p>
          <Button asChild><Link to="/connexion">Se connecter</Link></Button>
        </Panel>
      </>
    );

  const list = projects.data ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title="Projets enregistrés" desc="Vos données et vos réglages (matrice, référentiel, valeurs de référence) sont conservés dans votre compte." />

      {a.rows.length > 0 && (
        <Panel title="Enregistrer les données actuelles" desc={`${a.rows.length} mesures · matrice ${a.matrix} · ${a.source ?? "données importées"}`}>
          <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <div>
              <label className="mb-1 block text-xs font-medium">Enregistrer dans</label>
              <NativeSelect className="w-full" value={target} onChange={setTarget} options={[{ value: "new", label: "➕ Nouveau projet" }, ...list.filter((p) => p.ownerId === auth.user!.id).map((p) => ({ value: p.id, label: p.name }))]} />
            </div>
            {target === "new" ? (
              <div>
                <label className="mb-1 block text-xs font-medium">Nom du projet</label>
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={a.source ?? "Mon projet"} />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground md:pb-2">Les données seront ajoutées au projet comme un nouveau jeu de données.</p>
            )}
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CloudUpload className="mr-2 h-4 w-4" />}
              Enregistrer
            </Button>
          </div>
          {progress && <p className="mt-2 text-xs text-muted-foreground">{progress}</p>}
        </Panel>
      )}

      <Panel title="Mes projets" desc={projects.isLoading ? "Chargement…" : `${list.length} projet(s)`}>
        {projects.isError && <p className="text-sm text-destructive">{(projects.error as Error).message}</p>}
        {!projects.isLoading && list.length === 0 && !projects.isError && (
          <p className="text-sm text-muted-foreground">Aucun projet pour l'instant. Importez des données puis enregistrez-les ici.</p>
        )}
        <div className="grid gap-3 md:grid-cols-2">
          {list.map((p) => {
            const mine = p.ownerId === auth.user!.id;
            return (
              <div key={p.id} className="flex flex-col justify-between gap-3 rounded-2xl border bg-card/60 p-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold leading-tight">{p.name}</h3>
                    {!mine && <span className="flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary"><Users className="h-3 w-3" />Partagé</span>}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {p.rows} mesures · {p.datasets} jeu{p.datasets > 1 ? "x" : ""} de données{p.matrix ? ` · ${p.matrix}` : ""} · modifié le {fmtDate(p.updatedAt)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => void open(p)} disabled={opening === p.id || p.rows === 0}>
                    {opening === p.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FolderOpen className="mr-1.5 h-4 w-4" />}
                    Ouvrir
                  </Button>
                  {mine && (
                    <Button size="sm" variant="outline" disabled={remove.isPending} onClick={() => window.confirm(`Supprimer définitivement le projet « ${p.name} » et toutes ses données ?`) && remove.mutate(p.id)}>
                      <Trash2 className="mr-1.5 h-4 w-4" /> Supprimer
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}
