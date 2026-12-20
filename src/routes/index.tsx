import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { UploadCloud, FileDown, Sparkles, AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/etm/ui";
import { DataTable, type Col } from "@/components/etm/DataTable";
import { useAnalysis } from "@/lib/etm/store";
import { decodeText, downloadBlob, fmt, REQUIRED, sampleCSV, type Row } from "@/lib/etm/analysis";
import { autoImport, FIELDS, readTable, detectMapping, type Confidence, type FieldKey, type ImportResult, type Mapping, type RawTable } from "@/lib/etm/import";
import { ImportDialog } from "@/components/etm/ImportDialog";
import { useAuth } from "@/lib/auth";
import { pageHead } from "@/lib/etm/head";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: pageHead("Import des données", "Importez vos mesures d'éléments traces métalliques (CSV) pour l'eau, le sol ou l'air."),
  component: ImportPage,
});

const cols: Col<Row>[] = [
  { key: "station", label: "Station", value: (r) => r.station },
  { key: "lat", label: "Latitude", value: (r) => r.lat, num: true },
  { key: "lon", label: "Longitude", value: (r) => r.lon, num: true },
  { key: "date", label: "Date", value: (r) => r.date },
  { key: "mat", label: "Matrice", value: (r) => r.matrice },
  { key: "el", label: "Élément", value: (r) => r.element },
  { key: "c", label: "Concentration", value: (r) => r.concentration, render: (r) => fmt(r.concentration, 4), num: true },
  { key: "u", label: "Unité", value: (r) => r.unite },
];

function ImportPage() {
  const a = useAnalysis();
  const auth = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [report, setReport] = useState<{ dropped: number; total: number; kept: number } | null>(null);
  // Fichier en cours de vérification (fenêtre ouverte) et dernier import (pour rouvrir l'association)
  const [pending, setPending] = useState<{ name: string; table: RawTable; mapping: Mapping; confidence: Record<FieldKey, Confidence>; warnings: string[] } | null>(null);
  const [last, setLast] = useState<{ name: string; table: RawTable; mapping: Mapping; confidence: Record<FieldKey, Confidence>; warnings: string[] } | null>(null);

  const finish = (result: ImportResult, name: string) => {
    setReport({ dropped: result.dropped, total: result.total, kept: result.rows.length });
    a.setData(result.rows, name);
    toast.success(`${result.rows.length} mesures importées`);
    if (result.badUnits.length) toast.warning(`Unités non reconnues : ${result.badUnits.map((u) => `« ${u} »`).join(", ")}. Les mesures concernées ne pourront pas être comparées aux normes (unités attendues : mg/L, mg/kg, µg/m³…).`, { duration: 12000 });
  };
  /** Données d'exemple : colonnes standard, pas besoin de fenêtre de vérification. */
  const loadSample = () => {
    const { table, detection, result } = autoImport(sampleCSV());
    finish(result, "Jeu d'exemple — Dakar");
    setLast({ name: "Jeu d'exemple — Dakar", table, mapping: detection.mapping, confidence: detection.confidence, warnings: detection.warnings });
  };
  const onFile = async (f?: File) => {
    if (!f) return;
    if (!/\.(csv|txt|tsv)$/i.test(f.name)) { toast.error("Le fichier doit être au format CSV (.csv, .txt ou .tsv)"); return; }
    const table = readTable(decodeText(await f.arrayBuffer()));
    if (table.rows.length === 0) { toast.error("Fichier vide ou sans ligne de données"); return; }
    const d = detectMapping(table);
    setPending({ name: f.name, table, mapping: d.mapping, confidence: d.confidence, warnings: d.warnings });
  };

  const inMatrix = a.matrixRows.length;
  const otherMatrices = [...new Set(a.rows.map((r) => r.matrice))];

  return (
    <div className="space-y-6">
      <PageHeader title="Import des données" desc="Chargez un fichier CSV de mesures. Les colonnes utiles sont détectées automatiquement, quel que soit leur ordre ou leur nom exact : vous vérifiez et corrigez l'association dans une fenêtre avant l'import." />
      <div className="grid gap-6 lg:grid-cols-3">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            onFile(e.dataTransfer.files[0]);
          }}
          onClick={() => input.current?.click()}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed bg-card p-10 text-center transition-colors lg:col-span-2",
            drag ? "border-primary bg-primary/5" : "border-border hover:border-primary/50",
          )}
        >
          <UploadCloud className="mb-3 h-10 w-10 text-primary" />
          <p className="font-medium">Glissez-déposez votre fichier CSV ici</p>
          <p className="mt-1 text-sm text-muted-foreground">ou cliquez pour parcourir</p>
          <input ref={input} type="file" accept=".csv,.txt,.tsv,text/csv" className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        <Panel title="Démarrer rapidement">
          <div className="space-y-2">
            <Button className="w-full justify-start" onClick={loadSample}>
              <Sparkles className="mr-2 h-4 w-4" /> Utiliser des données d'exemple
            </Button>
            <Button variant="outline" className="w-full justify-start" onClick={() => downloadBlob(new Blob([REQUIRED.join(";") + "\n"], { type: "text/csv" }), "modele_ETM.csv")}>
              <FileDown className="mr-2 h-4 w-4" /> Télécharger le modèle CSV
            </Button>
            {a.rows.length > 0 && (
              <Button variant="ghost" className="w-full justify-start text-muted-foreground" onClick={() => { a.clear(); setReport(null); setLast(null); }}>
                <Trash2 className="mr-2 h-4 w-4" /> Effacer les données
              </Button>
            )}
          </div>
          <div className="mt-4 text-xs text-muted-foreground">
            <div className="mb-1 font-medium text-foreground">Informations utilisées</div>
            <div className="flex flex-wrap gap-1">
              {FIELDS.map((f) => (
                <code key={f.key} className={cn("rounded px-1.5 py-0.5 font-mono", f.required ? "bg-muted" : "bg-muted/50 text-muted-foreground")}>{f.label}{f.required ? "" : " (facultatif)"}</code>
              ))}
            </div>
            <p className="mt-2">Votre fichier peut contenir d'autres colonnes et dans n'importe quel ordre : elles sont ignorées.</p>
          </div>
        </Panel>
      </div>

      {report && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-success/40 bg-success/10 p-4 text-sm">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" />
          <div className="min-w-0 flex-1">
            <strong>{report.kept}</strong> lignes valides sur {report.total}. {report.dropped > 0 && <>{report.dropped} ligne(s) incomplète(s) ou invalide(s) écartée(s).</>}
          </div>
          {last && (
            <Button size="sm" variant="outline" onClick={() => setPending(last)}>
              Revoir l'association des colonnes
            </Button>
          )}
          {auth.configured && (
            <Button size="sm" asChild>
              <Link to="/projets">Enregistrer dans un projet</Link>
            </Button>
          )}
        </div>
      )}

      {a.rows.length > 0 && inMatrix === 0 && (
        <div className="flex gap-3 rounded-xl border border-warning/50 bg-warning/15 p-4 text-sm">
          <AlertTriangle className="h-5 w-5 shrink-0 text-warning" />
          <div>
            Aucune donnée ne correspond à la matrice <strong>{a.matrix}</strong>. Matrices présentes dans le fichier : {otherMatrices.join(", ")}.
          </div>
        </div>
      )}

      {pending && (
        <ImportDialog
          key={pending.name + pending.table.rows.length}
          table={pending.table}
          fileName={pending.name}
          initial={pending.mapping}
          confidence={pending.confidence}
          warnings={pending.warnings}
          onCancel={() => setPending(null)}
          onConfirm={(mapping, result) => {
            finish(result, pending.name);
            setLast({ ...pending, mapping });
            setPending(null);
          }}
        />
      )}

      {a.rows.length > 0 && (
        <Panel title="Aperçu des données" desc={`Matrice ${a.matrix} · ${inMatrix} mesures`} actions={inMatrix > 0 && <Button asChild size="sm"><Link to="/tableau-de-bord">Voir le tableau de bord</Link></Button>}>
          <DataTable cols={cols} rows={a.matrixRows} />
        </Panel>
      )}
    </div>
  );
}
