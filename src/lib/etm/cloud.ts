import { supabase } from "@/lib/supabase";
import type { Row } from "./analysis";
import type { Mapping } from "./import";

/** Accès aux projets enregistrés dans Supabase (les règles RLS de la base filtrent déjà par utilisateur). */

export type MatrixName = "Eau" | "Sol" | "Air";
export interface ProjectSettings {
  /** Valeurs de référence saisies par l'utilisateur, par matrice puis par élément. */
  refs?: Record<string, Record<string, number>>;
}
export interface CloudProject {
  id: string;
  ownerId: string;
  name: string;
  description: string | null;
  matrix: MatrixName | null;
  normId: string | null;
  settings: ProjectSettings;
  createdAt: string;
  updatedAt: string;
  datasets: number;
  rows: number;
}

const db = () => {
  if (!supabase) throw new Error("Supabase n'est pas configuré (variables VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY).");
  return supabase;
};

/** Message lisible pour une erreur renvoyée par l'API. */
export function friendlyError(e: { message: string }): Error {
  const m = e.message.toLowerCase();
  if (m.includes("row-level security") || m.includes("permission denied")) return new Error("Droits insuffisants pour cette action.");
  if (m.includes("failed to fetch") || m.includes("network")) return new Error("Connexion impossible : vérifiez votre accès à Internet.");
  if (m.includes("jwt expired") || m.includes("not authenticated")) return new Error("Session expirée : reconnectez-vous.");
  return new Error(e.message);
}
const check = (error: { message: string } | null) => {
  if (error) throw friendlyError(error);
};

/* ---------- Conversion mesure de l'application <-> ligne de la base ---------- */
interface MeasurementDb {
  station: string;
  lat: number;
  lon: number;
  sampled_on: string | null;
  matrix: MatrixName;
  element: string;
  concentration: number;
  unit: string;
}
export const toDb = (r: Row, projectId: string, datasetId: string) => ({
  project_id: projectId,
  dataset_id: datasetId,
  station: r.station,
  lat: r.lat,
  lon: r.lon,
  sampled_on: r.date || null,
  matrix: r.matrice,
  element: r.element,
  concentration: r.concentration,
  unit: r.unite,
});
export const fromDb = (m: MeasurementDb): Row => ({
  station: m.station,
  lat: m.lat,
  lon: m.lon,
  date: m.sampled_on ?? "",
  matrice: m.matrix,
  element: m.element,
  concentration: m.concentration,
  unite: m.unit,
});

/* ---------- Projets ---------- */
export async function listProjects(): Promise<CloudProject[]> {
  const { data, error } = await db()
    .from("projects")
    .select("id, owner_id, name, description, matrix, norm_id, settings, created_at, updated_at, datasets(row_count)")
    .order("updated_at", { ascending: false });
  check(error);
  return (data ?? []).map((p: Record<string, unknown>) => {
    const ds = (p.datasets as { row_count: number }[] | null) ?? [];
    return {
      id: p.id as string,
      ownerId: p.owner_id as string,
      name: p.name as string,
      description: (p.description as string | null) ?? null,
      matrix: (p.matrix as MatrixName | null) ?? null,
      normId: (p.norm_id as string | null) ?? null,
      settings: (p.settings as ProjectSettings | null) ?? {},
      createdAt: p.created_at as string,
      updatedAt: p.updated_at as string,
      datasets: ds.length,
      rows: ds.reduce((a, d) => a + (d.row_count ?? 0), 0),
    };
  });
}

export async function createProject(input: { name: string; description?: string; matrix?: MatrixName; normId?: string; settings?: ProjectSettings }): Promise<string> {
  const { data, error } = await db()
    .from("projects")
    .insert({ name: input.name.trim(), description: input.description?.trim() || null, matrix: input.matrix ?? null, norm_id: input.normId ?? null, settings: input.settings ?? {} })
    .select("id")
    .single();
  check(error);
  return (data as { id: string }).id;
}

export async function updateProject(id: string, patch: { name?: string; description?: string | null; matrix?: MatrixName | null; normId?: string | null; settings?: ProjectSettings }) {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name.trim();
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.matrix !== undefined) body.matrix = patch.matrix;
  if (patch.normId !== undefined) body.norm_id = patch.normId;
  if (patch.settings !== undefined) body.settings = patch.settings;
  const { error } = await db().from("projects").update(body).eq("id", id);
  check(error);
}

export async function deleteProject(id: string) {
  const { error } = await db().from("projects").delete().eq("id", id);
  check(error);
}

/* ---------- Données ---------- */
const CHUNK = 1000;

/** Enregistre un jeu de mesures dans un projet (un fichier importé = un jeu de données). */
export async function saveDataset(projectId: string, name: string, rows: Row[], mapping?: Mapping, onProgress?: (done: number, total: number) => void): Promise<string> {
  const c = db();
  const { data, error } = await c.from("datasets").insert({ project_id: projectId, name, row_count: rows.length, mapping: mapping ?? null }).select("id").single();
  check(error);
  const datasetId = (data as { id: string }).id;
  try {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { error: e } = await c.from("measurements").insert(rows.slice(i, i + CHUNK).map((r) => toDb(r, projectId, datasetId)));
      check(e);
      onProgress?.(Math.min(i + CHUNK, rows.length), rows.length);
    }
  } catch (err) {
    await c.from("datasets").delete().eq("id", datasetId); // annule le jeu incomplet (les mesures partielles partent avec)
    throw err;
  }
  return datasetId;
}

/** Charge toutes les mesures d'un projet (par pages : l'API limite le nombre de lignes par requête). */
export async function loadProjectRows(projectId: string, onProgress?: (loaded: number) => void): Promise<Row[]> {
  const c = db();
  const out: Row[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await c
      .from("measurements")
      .select("station, lat, lon, sampled_on, matrix, element, concentration, unit")
      .eq("project_id", projectId)
      .order("id", { ascending: true })
      .range(from, from + CHUNK - 1);
    check(error);
    const page = (data ?? []) as MeasurementDb[];
    if (!page.length) break;
    out.push(...page.map(fromDb));
    from += page.length;
    onProgress?.(out.length);
  }
  return out;
}

export async function deleteDataset(id: string) {
  const { error } = await db().from("datasets").delete().eq("id", id);
  check(error);
}
