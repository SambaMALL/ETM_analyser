import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, RotateCcw, Wand2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { applyMapping, columnExamples, FIELDS, type Confidence, type FieldDef, type FieldKey, type ImportResult, type Mapping, type RawTable, type Source } from "@/lib/etm/import";
import { fmt } from "@/lib/etm/analysis";
import { cn } from "@/lib/utils";

const encode = (s: Source) => (s.kind === "col" ? `col:${s.col}` : s.kind === "fixed" ? `fixed:${s.value}` : "none");
const decode = (v: string): Source => (v.startsWith("col:") ? { kind: "col", col: Number(v.slice(4)) } : v.startsWith("fixed:") ? { kind: "fixed", value: v.slice(6) } : { kind: "none" });

type Tone = "ok" | "warn" | "bad" | "info" | "muted";
const TONE: Record<Tone, string> = {
  ok: "bg-success/15 text-success",
  warn: "bg-warning/20 text-foreground",
  bad: "bg-destructive/15 text-destructive",
  info: "bg-primary/10 text-primary",
  muted: "bg-muted text-muted-foreground",
};

export function ImportDialog({
  table, fileName, initial, confidence, warnings, onCancel, onConfirm,
}: {
  table: RawTable;
  fileName: string;
  initial: Mapping;
  confidence: Record<FieldKey, Confidence>;
  warnings: string[];
  onCancel: () => void;
  onConfirm: (mapping: Mapping, result: ImportResult) => void;
}) {
  const [mapping, setMapping] = useState<Mapping>(initial);
  const [touched, setTouched] = useState<Set<FieldKey>>(new Set());
  const result = useMemo(() => applyMapping(table, mapping), [table, mapping]);

  const headerLabel = (j: number) => {
    const h = table.headers[j] ?? `Colonne ${j + 1}`;
    return table.headers.filter((x) => x === h).length > 1 ? `${h} (colonne ${j + 1})` : h;
  };
  const dupOf = (k: FieldKey): FieldKey[] => {
    const s = mapping[k];
    return s.kind === "col" ? (result.duplicates.find((d) => d.col === s.col)?.fields ?? []).filter((f) => f !== k) : [];
  };
  const blockers = result.missing.length > 0 || result.duplicates.length > 0 || result.rows.length === 0;
  const change = (k: FieldKey, v: string) => {
    setMapping((m) => ({ ...m, [k]: decode(v) }));
    setTouched((t) => new Set(t).add(k));
  };
  const reset = () => {
    setMapping(initial);
    setTouched(new Set());
  };

  const status = (f: FieldDef): { tone: Tone; text: string } => {
    const s = mapping[f.key];
    const missing = f.required && result.missing.includes(f.key);
    if (missing) return { tone: "bad", text: "À renseigner" };
    if (s.kind === "none") return { tone: "muted", text: "Ignoré" };
    if (dupOf(f.key).length) return { tone: "bad", text: "Colonne en double" };
    if (touched.has(f.key)) return { tone: "info", text: "Choisie par vous" };
    const c = confidence[f.key];
    return c === "sure" ? { tone: "ok", text: "Détectée" } : c === "probable" ? { tone: "ok", text: "Probable" } : { tone: "warn", text: "À vérifier" };
  };

  const st = result.stats;
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="flex max-h-[92vh] w-[96vw] max-w-5xl flex-col gap-0 overflow-hidden rounded-3xl p-0 sm:rounded-3xl">
        <DialogHeader className="space-y-1 border-b px-6 py-5 text-left">
          <DialogTitle className="flex items-center gap-2 text-xl font-semibold">
            <Wand2 className="h-5 w-5 text-primary" /> Vérifier l'association des colonnes
          </DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{fileName}</span> · {table.rows.length} lignes · {table.headers.length} colonnes
            {table.headerRow > 0 && <> · en-têtes trouvés à la ligne {table.headerRow + 1}</>}. Les colonnes ont été détectées automatiquement : contrôlez chaque ligne et corrigez-la avec la liste déroulante si besoin. L'ordre des colonnes n'a pas d'importance et les colonnes inutiles sont ignorées.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {warnings.map((w) => (
            <div key={w} className="flex gap-2 rounded-xl border border-warning/50 bg-warning/15 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              {w}
            </div>
          ))}

          <div className="overflow-hidden rounded-2xl border">
            <div className="hidden grid-cols-[1.1fr_1.3fr_1.2fr_0.7fr] gap-3 bg-muted px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground md:grid">
              <span>Champ attendu</span>
              <span>Colonne de votre fichier</span>
              <span>Exemples de valeurs</span>
              <span className="text-right">État</span>
            </div>
            {FIELDS.map((f) => {
              const s = mapping[f.key];
              const stt = status(f);
              const ex = s.kind === "col" ? columnExamples(table, s.col) : s.kind === "fixed" ? [s.value] : [];
              const stat = st[f.key];
              const issue = s.kind !== "none" && stat.invalid > 0 && (f.required || stat.filled > 0);
              return (
                <div key={f.key} className="grid gap-x-3 gap-y-1.5 border-t px-4 py-3 md:grid-cols-[1.1fr_1.3fr_1.2fr_0.7fr] md:items-center">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      {f.label}
                      <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", f.required ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                        {f.required ? "obligatoire" : "facultatif"}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground">{f.help}</div>
                  </div>
                  <select
                    aria-label={`Colonne pour ${f.label}`}
                    value={encode(s)}
                    onChange={(e) => change(f.key, e.target.value)}
                    className={cn(
                      "h-9 w-full rounded-full border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring",
                      stt.tone === "bad" ? "border-destructive/60" : stt.tone === "warn" ? "border-warning" : "border-input",
                    )}
                  >
                    <option value="none">{f.required ? "— Choisir une colonne —" : "— Aucune (ignorer) —"}</option>
                    <optgroup label="Colonnes du fichier">
                      {table.headers.map((_, j) => (
                        <option key={j} value={`col:${j}`}>{headerLabel(j)}</option>
                      ))}
                    </optgroup>
                    {f.fixed && (
                      <optgroup label="Même valeur pour toutes les lignes">
                        {f.fixed.map((v) => (
                          <option key={v} value={`fixed:${v}`}>{v} (pour toutes les lignes)</option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <div className="flex min-w-0 flex-wrap gap-1">
                    {ex.length ? ex.map((v) => (
                      <code key={v} className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{v}</code>
                    )) : <span className="text-xs text-muted-foreground">—</span>}
                  </div>
                  <div className="md:text-right">
                    <span className={cn("inline-block rounded-full px-2.5 py-1 text-xs font-medium", TONE[stt.tone])}>{stt.text}</span>
                  </div>
                  {(issue || dupOf(f.key).length > 0) && (
                    <div className="space-y-0.5 text-xs md:col-span-4">
                      {dupOf(f.key).length > 0 && <div className="text-destructive">Cette colonne est déjà utilisée pour « {dupOf(f.key).map((d) => FIELDS.find((x) => x.key === d)?.label).join(", ")} ».</div>}
                      {issue && (
                        <div className="text-warning-foreground/90">
                          <span className="font-medium text-warning">{stat.invalid} valeur(s) invalide(s)</span> sur {table.rows.length}
                          {stat.examples.length > 0 && <> (exemples : {stat.examples.map((v) => `« ${v} »`).join(", ")})</>} : ces lignes seront écartées.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl bg-muted/60 p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Lignes importées</div>
              <div className="font-mono text-3xl font-semibold text-primary">{result.rows.length}</div>
              <div className="text-xs text-muted-foreground">sur {result.total} lignes du fichier</div>
            </div>
            <div className={cn("rounded-2xl p-4 md:col-span-2", result.missing.length || result.dropped ? "bg-warning/15" : "bg-success/10")}>
              {result.missing.length > 0 ? (
                <>
                  <div className="mb-1 text-sm font-medium">À renseigner : {result.missing.map((k) => FIELDS.find((f) => f.key === k)?.label).join(", ")}</div>
                  <div className="text-xs text-muted-foreground">Choisissez la colonne correspondante dans la liste, ou « pour toutes les lignes » si votre fichier ne contient pas cette information (par exemple une seule matrice ou une seule unité).</div>
                </>
              ) : result.dropped === 0 ? (
                <div className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-5 w-5 text-success" /> Toutes les lignes sont valides.</div>
              ) : (
                <>
                  <div className="mb-1 text-sm font-medium">{result.dropped} ligne(s) seront écartées :</div>
                  <ul className="space-y-0.5 text-xs">
                    {result.reasons.map((r) => (
                      <li key={r.reason}><span className="font-mono font-semibold">{r.count}</span> · {r.reason}</li>
                    ))}
                  </ul>
                  {st.matrice.examples.length > 0 && <div className="mt-2 text-xs text-muted-foreground">Matrices non reconnues (ex. {st.matrice.examples.map((v) => `« ${v} »`).join(", ")}) : utilisez Eau, Sol ou Air.</div>}
                  {result.belowDetection > 0 && <div className="mt-1 text-xs text-muted-foreground">Les valeurs sous la limite de détection (« &lt; 0,01 », « ND ») ne sont pas encore prises en charge.</div>}
                </>
              )}
            </div>
          </div>

          {result.badUnits.length > 0 && (
            <div className="flex gap-2 rounded-xl border border-warning/50 bg-warning/15 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>Unités non reconnues : {result.badUnits.map((u) => `« ${u} »`).join(", ")}. Ces mesures ne pourront pas être comparées aux normes (unités attendues : mg/L, mg/kg, µg/m³…).</span>
            </div>
          )}

          {result.rows.length > 0 && (
            <div>
              <div className="mb-1.5 text-sm font-medium">Aperçu du résultat (5 premières lignes)</div>
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-[10px] uppercase tracking-wide text-muted-foreground">
                    <tr>{["Station", "Latitude", "Longitude", "Date", "Matrice", "Élément", "Concentration", "Unité"].map((h) => <th key={h} className="whitespace-nowrap px-2.5 py-1.5 text-left font-semibold">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {result.rows.slice(0, 5).map((r, i) => (
                      <tr key={i} className="border-t">
                        <td className="px-2.5 py-1.5">{r.station}</td>
                        <td className="px-2.5 py-1.5 font-mono">{r.lat}</td>
                        <td className="px-2.5 py-1.5 font-mono">{r.lon}</td>
                        <td className="px-2.5 py-1.5">{r.date || "—"}</td>
                        <td className="px-2.5 py-1.5">{r.matrice}</td>
                        <td className="px-2.5 py-1.5 font-medium">{r.element}</td>
                        <td className="px-2.5 py-1.5 font-mono">{fmt(r.concentration, 4)}</td>
                        <td className="px-2.5 py-1.5">{r.unite}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/40 px-6 py-4">
          <Button variant="ghost" size="sm" onClick={reset} disabled={touched.size === 0}>
            <RotateCcw className="mr-1.5 h-4 w-4" /> Rétablir la détection automatique
          </Button>
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-muted-foreground sm:inline">{result.rows.length} / {result.total} lignes valides</span>
            {blockers && result.rows.length === 0 && result.missing.length === 0 && result.duplicates.length === 0 && <span className="text-xs text-destructive">Aucune ligne valide avec cette association.</span>}
            <Button variant="outline" onClick={onCancel}>Annuler</Button>
            <Button disabled={blockers} onClick={() => onConfirm(mapping, result)}>Importer {result.rows.length} mesure{result.rows.length > 1 ? "s" : ""}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
