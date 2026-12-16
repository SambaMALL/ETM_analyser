import Papa from "papaparse";
import { EL_NAMES, isKnownUnit, normElement, normMatrix, num, strip, type Row } from "./analysis";
import { isParticulate } from "./norms";

/**
 * Import intelligent : lecture du fichier, détection automatique des colonnes utiles (par leur nom,
 * puis par leur contenu), association modifiable par l'utilisateur, puis conversion en mesures.
 * L'ordre des colonnes n'a aucune importance et les colonnes en trop sont simplement ignorées.
 */

export type FieldKey = "station" | "lat" | "lon" | "date" | "matrice" | "element" | "concentration" | "unite";
export type Confidence = "sure" | "probable" | "check" | "none";
export type Source = { kind: "col"; col: number } | { kind: "fixed"; value: string } | { kind: "none" };
export type Mapping = Record<FieldKey, Source>;

export interface FieldDef {
  key: FieldKey;
  /** Libellé affiché. */
  label: string;
  /** Nom de colonne du modèle CSV. */
  column: string;
  required: boolean;
  help: string;
  /** Noms de colonnes reconnus (écrits sans accent, en minuscules, sans séparateur). */
  aliases: string[];
  /** Noms plausibles mais ambigus (confiance réduite). */
  weak?: string[];
  /** Valeurs uniques proposées quand le fichier n'a pas cette colonne. */
  fixed?: string[];
}

export const FIELDS: FieldDef[] = [
  {
    key: "station", label: "Station", column: "Station", required: true, help: "Nom ou code du point de prélèvement",
    aliases: ["station", "stations", "nomstation", "codestation", "idstation", "numstation", "site", "nomsite", "codesite", "pointdeprelevement", "pointprelevement", "pointdemesure", "point", "localite", "lieu", "echantillon", "codeechantillon", "sample", "sampleid", "samplename", "stationname", "stationid", "location"],
    weak: ["id", "code", "nom", "name", "numero", "num", "ref", "reference", "identifiant"],
  },
  {
    key: "lat", label: "Latitude", column: "Latitude", required: true, help: "Degrés décimaux (WGS84), par exemple 14.75",
    aliases: ["latitude", "lat", "latitudedd", "latdd", "latitudedegres", "ylat", "coordy", "ycoord", "coordonneey", "y", "latitudewgs84", "latwgs84"],
  },
  {
    key: "lon", label: "Longitude", column: "Longitude", required: true, help: "Degrés décimaux (WGS84), par exemple −17.37",
    aliases: ["longitude", "lon", "long", "lng", "londd", "longitudedd", "longitudedegres", "xlon", "coordx", "xcoord", "coordonneex", "x", "longitudewgs84", "lonwgs84"],
  },
  {
    key: "date", label: "Date", column: "Date", required: false, help: "Date de prélèvement (facultatif)",
    aliases: ["date", "dateprelevement", "datedeprelevement", "dateechantillonnage", "dateechantillon", "datemesure", "datedemesure", "datecollecte", "sampledate", "samplingdate", "dateofsampling", "jour", "day", "periode", "campagne", "datetime", "horodatage"],
  },
  {
    key: "matrice", label: "Matrice", column: "Matrice", required: true, help: "Eau, Sol ou Air",
    aliases: ["matrice", "matrix", "milieu", "compartiment", "typemilieu", "typedechantillon", "typeechantillon", "typedematrice", "medium", "environnement", "sampletype"],
    weak: ["type", "nature", "support"],
    fixed: ["Eau", "Sol", "Air"],
  },
  {
    key: "element", label: "Élément / paramètre", column: "Element", required: true, help: "Symbole chimique (Pb, Cd, Zn…) ou PM2.5 / PM10",
    aliases: ["element", "elements", "parametre", "parameter", "polluant", "pollutant", "analyte", "metal", "metaux", "substance", "symbole", "symbol", "determinant", "composant", "espece", "variable", "contaminant", "elementtrace", "traceelement"],
  },
  {
    key: "concentration", label: "Concentration", column: "Concentration", required: true, help: "Valeur mesurée (nombre)",
    aliases: ["concentration", "concentrations", "conc", "valeur", "value", "resultat", "result", "mesure", "measurement", "teneur", "level", "concentrationmesuree", "resultatanalyse", "valeurmesuree", "val"],
    weak: ["taux"],
  },
  {
    key: "unite", label: "Unité", column: "Unite", required: true, help: "mg/L, mg/kg, µg/m³…",
    aliases: ["unite", "unites", "unit", "units", "uniteconcentration", "unitedemesure", "unitemesure", "unitofmeasure", "uom"],
    fixed: ["mg/L", "µg/L", "ng/L", "mg/kg", "µg/g", "µg/kg", "µg/m³", "ng/m³", "mg/m³"],
  },
];
export const FIELD_BY_KEY = Object.fromEntries(FIELDS.map((f) => [f.key, f])) as Record<FieldKey, FieldDef>;

/* ---------- Lecture du fichier ---------- */
export interface RawTable {
  headers: string[];
  rows: string[][];
  delimiter: string;
  /** Index (à partir de 0) de la ligne d'en-têtes dans le fichier. */
  headerRow: number;
}

const nk = (s: string) => strip(s).replace(/[^a-z0-9]/g, "");
const tokens = (s: string) => strip(s).split(/[^a-z0-9]+/).filter(Boolean);
function lev(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/** Ressemblance (0 à 1) entre un nom de colonne et un champ attendu. */
function nameScore(header: string, def: FieldDef): number {
  const h = nk(header);
  if (!h) return 0;
  if (def.aliases.includes(h)) return 1;
  const tk = tokens(header);
  if (tk.some((t) => def.aliases.includes(t))) return 0.85;
  for (const a of def.aliases) if (a.length >= 4 && (h.startsWith(a) || h.endsWith(a))) return 0.75;
  for (const a of def.aliases) if (a.length >= 6 && lev(h, a) <= 1) return 0.85; // fautes de frappe : « Lattitude », « Concentartion »
  if (def.weak?.includes(h) || tk.some((t) => def.weak?.includes(t))) return 0.5;
  return 0;
}

/** Cherche la ligne d'en-têtes parmi les 10 premières (certains fichiers commencent par un titre). */
function pickHeaderRow(rows: string[][]): number {
  const score = (r: string[]) => r.reduce((a, c) => a + Math.max(0, ...FIELDS.map((f) => nameScore(c, f))), 0);
  let best = 0;
  let bestS = score(rows[0] ?? []);
  for (let i = 1; i < Math.min(rows.length, 10); i++) {
    const s = score(rows[i]!);
    if (s > bestS + 1) {
      best = i;
      bestS = s;
    }
  }
  return best;
}

export function readTable(text: string): RawTable {
  const res = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" });
  const all = (res.data as unknown as string[][]).map((r) => r.map((c) => (c ?? "").toString()));
  if (!all.length) return { headers: [], rows: [], delimiter: res.meta.delimiter, headerRow: 0 };
  const h = pickHeaderRow(all);
  const width = Math.max(all[h]!.length, ...all.slice(h + 1, h + 60).map((r) => r.length));
  const headers = Array.from({ length: width }, (_, j) => (all[h]![j] ?? "").trim() || `Colonne ${j + 1}`);
  const rows = all.slice(h + 1).map((r) => Array.from({ length: width }, (_, j) => r[j] ?? ""));
  return { headers, rows, delimiter: res.meta.delimiter, headerRow: h };
}

/* ---------- Dates ---------- */
/** Convertit les formats usuels (2026-03-15, 15/03/2026, 15-03-26…) en AAAA-MM-JJ ; jour en premier si ambigu. */
export function parseDate(v: string): string | null {
  const t = v.trim();
  let y: number, m: number, d: number;
  let x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(t);
  if (x) [y, m, d] = [+x[1]!, +x[2]!, +x[3]!];
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T].*)?$/.exec(t))) [d, m, y] = [+x[1]!, +x[2]!, +x[3]!];
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/.exec(t))) [d, m, y] = [+x[1]!, +x[2]!, 2000 + +x[3]!];
  else return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/* ---------- Détection ---------- */
const BELOW_DL = /^(<|≤|&lt;)\s*[\d.,]+$|^(nd|n\.d\.?|n\/d|ld|<ld|<lq|bld|non detecte|non detectee|non quantifie)$/i;
const SYMBOLS = new Set(["Pb", "Cd", "Cr", "Cu", "Zn", "As", "Hg", "Ni", "Co", "Mn", "V", "Sb", "Se", "Fe", "Al", "Ba", "Be", "B", "Mo", "Ag", "Tl", "Sn", "U", "Li", "Sr", "Ti", "Zr", "Th", "Bi"]);
const elementLike = (v: string) => {
  const k = strip(v);
  if (EL_NAMES[k] || isParticulate(normElement(v))) return true;
  const t = v.trim();
  return /^[A-Za-z]{1,2}$/.test(t) && SYMBOLS.has(t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
};

interface Stats {
  n: number;
  /** Part de valeurs numériques. */
  numRatio: number;
  /** Part de valeurs numériques ou « sous la limite de détection » (< 0,5, ND…). */
  concRatio: number;
  /** Parmi les valeurs numériques, part comprise entre −90 et 90 / −180 et 180. */
  latRatio: number;
  lonRatio: number;
  fracRatio: number;
  dateRatio: number;
  matRatio: number;
  elRatio: number;
  unitRatio: number;
  textRatio: number;
  distinct: number;
}
function columnStats(t: RawTable, j: number): Stats {
  const vals: string[] = [];
  for (let i = 0; i < t.rows.length && vals.length < 400; i++) {
    const v = (t.rows[i]?.[j] ?? "").trim();
    if (v) vals.push(v);
  }
  const n = vals.length;
  const nums = vals.map((v) => num(v));
  const ok = nums.filter((x): x is number => x != null);
  const ratio = (f: (v: string) => boolean) => (n ? vals.filter(f).length / n : 0);
  return {
    n,
    numRatio: n ? ok.length / n : 0,
    concRatio: n ? (ok.length + vals.filter((v, i) => nums[i] == null && BELOW_DL.test(strip(v))).length) / n : 0,
    latRatio: ok.length ? ok.filter((x) => Math.abs(x) <= 90).length / ok.length : 0,
    lonRatio: ok.length ? ok.filter((x) => Math.abs(x) <= 180).length / ok.length : 0,
    fracRatio: ok.length ? ok.filter((x) => !Number.isInteger(x)).length / ok.length : 0,
    dateRatio: ratio((v) => parseDate(v) != null),
    matRatio: ratio((v) => normMatrix(v) != null),
    elRatio: ratio(elementLike),
    unitRatio: ratio(isKnownUnit),
    textRatio: ratio((v) => num(v) == null),
    distinct: n ? new Set(vals).size / n : 1,
  };
}

function contentScore(field: FieldKey, s: Stats): number {
  if (!s.n) return 0;
  const tier = (r: number) => (r >= 0.8 ? 1 : r >= 0.5 ? 0.5 : 0);
  switch (field) {
    case "lat": return s.numRatio >= 0.9 && s.latRatio >= 0.9 ? (s.fracRatio > 0.5 ? 1 : 0.6) : 0;
    case "lon": return s.numRatio >= 0.9 && s.lonRatio >= 0.9 ? (s.fracRatio > 0.5 ? 1 : 0.6) : 0;
    case "concentration": return s.concRatio >= 0.9 ? (s.fracRatio > 0.3 ? 1 : 0.7) : 0;
    case "date": return tier(s.dateRatio);
    case "matrice": return tier(s.matRatio);
    case "element": return tier(s.elRatio);
    case "unite": return tier(s.unitRatio);
    case "station": return s.textRatio >= 0.8 ? (s.distinct <= 0.9 ? 0.6 : 0.4) : 0;
  }
}
const STRICT = new Set<FieldKey>(["lat", "lon", "concentration", "date", "matrice", "unite", "element"]);
function combine(field: FieldKey, name: number, content: number): number {
  if (name > 0) return (0.75 * name + 0.25 * content) * (STRICT.has(field) && content === 0 ? 0.8 : 1);
  return (field === "lat" || field === "lon" || field === "concentration" ? 0.5 : 0.6) * content;
}

export interface Detection {
  mapping: Mapping;
  confidence: Record<FieldKey, Confidence>;
  /** Remarques à afficher (ex. coordonnées projetées détectées). */
  warnings: string[];
}

/** Associe chaque champ attendu à la colonne la plus vraisemblable (une colonne ne sert qu'une fois). */
export function detectMapping(t: RawTable): Detection {
  const stats = t.headers.map((_, j) => columnStats(t, j));
  const warnings: string[] = [];
  const cands: { field: FieldKey; col: number; score: number; byName: boolean; content: number }[] = [];
  FIELDS.forEach((f) =>
    t.headers.forEach((h, j) => {
      const st = stats[j]!;
      const name = nameScore(h, f);
      const content = contentScore(f.key, st);
      // Colonne nommée « X » / « Y » mais remplie de grands nombres : coordonnées projetées (UTM…), non utilisables telles quelles
      if ((f.key === "lat" || f.key === "lon") && name > 0 && st.numRatio >= 0.9 && (f.key === "lat" ? st.latRatio : st.lonRatio) < 0.5) {
        warnings.push(`La colonne « ${h} » ressemble à des coordonnées projetées (UTM…) : seules les coordonnées en degrés décimaux (WGS84) sont acceptées.`);
        return;
      }
      const score = combine(f.key, name, content);
      if (score >= 0.29) cands.push({ field: f.key, col: j, score, byName: name > 0, content });
    }),
  );
  const order = new Map(FIELDS.map((f, i) => [f.key, i]));
  const sort = (a: (typeof cands)[number], b: (typeof cands)[number]) => b.score - a.score || order.get(a.field)! - order.get(b.field)! || a.col - b.col;
  const mapping = Object.fromEntries(FIELDS.map((f) => [f.key, { kind: "none" } as Source])) as Mapping;
  const confidence = Object.fromEntries(FIELDS.map((f) => [f.key, "none" as Confidence])) as Record<FieldKey, Confidence>;
  const usedCols = new Set<number>();
  const assign = (list: typeof cands) => {
    for (const c of [...list].sort(sort)) {
      if (mapping[c.field].kind !== "none" || usedCols.has(c.col)) continue;
      mapping[c.field] = { kind: "col", col: c.col };
      usedCols.add(c.col);
      confidence[c.field] = !c.byName || (STRICT.has(c.field) && c.content === 0) ? "check" : c.score >= 0.85 ? "sure" : c.score >= 0.55 ? "probable" : "check";
    }
  };
  // 1) d'abord les colonnes reconnues par leur nom, 2) puis, pour les champs restants, par leur contenu
  assign(cands.filter((c) => c.byName));
  assign(cands.filter((c) => !c.byName));
  // Station : à défaut, première colonne de texte encore libre
  if (mapping.station.kind === "none") {
    const j = stats.findIndex((st, k) => !usedCols.has(k) && st.n > 0 && st.textRatio >= 0.8);
    if (j >= 0) {
      mapping.station = { kind: "col", col: j };
      confidence.station = "check";
    }
  }
  return { mapping, confidence, warnings };
}

/* ---------- Conversion en mesures ---------- */
export interface FieldStat {
  filled: number;
  invalid: number;
  examples: string[];
}
export interface ImportResult {
  rows: Row[];
  total: number;
  dropped: number;
  reasons: { reason: string; count: number }[];
  stats: Record<FieldKey, FieldStat>;
  /** Champs obligatoires sans colonne ni valeur. */
  missing: FieldKey[];
  /** Colonnes utilisées pour plusieurs champs à la fois. */
  duplicates: { col: number; fields: FieldKey[] }[];
  /** Concentrations du type « < 0,01 » ou « ND » (limite de détection), non prises en charge. */
  belowDetection: number;
  badUnits: string[];
}

const REASON: Record<string, string> = {
  station: "Station vide",
  element: "Élément vide",
  matrice: "Matrice vide ou non reconnue",
  lat: "Latitude vide, non numérique ou hors de −90 à 90",
  lon: "Longitude vide, non numérique ou hors de −180 à 180",
  concentration: "Concentration vide, non numérique ou négative",
  detection: "Concentration sous la limite de détection (« < 0,01 », « ND »…)",
  unite: "Unité vide",
};

export function applyMapping(t: RawTable, m: Mapping): ImportResult {
  const stats = Object.fromEntries(FIELDS.map((f) => [f.key, { filled: 0, invalid: 0, examples: [] as string[] }])) as Record<FieldKey, FieldStat>;
  const missing = FIELDS.filter((f) => f.required && (m[f.key].kind === "none" || (m[f.key].kind === "fixed" && !(m[f.key] as { value: string }).value))).map((f) => f.key);
  const byCol = new Map<number, FieldKey[]>();
  for (const f of FIELDS) {
    const s = m[f.key];
    if (s.kind === "col") byCol.set(s.col, [...(byCol.get(s.col) ?? []), f.key]);
  }
  const duplicates = [...byCol.entries()].filter(([, fs]) => fs.length > 1).map(([col, fields]) => ({ col, fields }));

  const rows: Row[] = [];
  const dropCount = new Map<string, number>();
  const badUnits = new Set<string>();
  let belowDetection = 0;
  const bad = (k: FieldKey, raw: string) => {
    stats[k].invalid++;
    if (raw && stats[k].examples.length < 3 && !stats[k].examples.includes(raw)) stats[k].examples.push(raw);
  };
  const val = (k: FieldKey, r: string[]) => {
    const s = m[k];
    return s.kind === "col" ? (r[s.col] ?? "").trim() : s.kind === "fixed" ? s.value : "";
  };
  for (const r of t.rows) {
    const station = val("station", r);
    const elRaw = val("element", r);
    const matRaw = val("matrice", r);
    const latRaw = val("lat", r);
    const lonRaw = val("lon", r);
    const concRaw = val("concentration", r);
    const unite = val("unite", r);
    const dateRaw = val("date", r);
    const element = elRaw ? normElement(elRaw) : "";
    const matrice = matRaw ? normMatrix(matRaw) : null;
    const lat = num(latRaw);
    const lon = num(lonRaw);
    const c = num(concRaw);
    const detection = c == null && BELOW_DL.test(strip(concRaw));
    if (station) stats.station.filled++; else bad("station", "");
    if (element) stats.element.filled++; else bad("element", "");
    if (matrice) stats.matrice.filled++; else bad("matrice", matRaw);
    if (lat != null && Math.abs(lat) <= 90) stats.lat.filled++; else bad("lat", latRaw);
    if (lon != null && Math.abs(lon) <= 180) stats.lon.filled++; else bad("lon", lonRaw);
    if (c != null && c >= 0) stats.concentration.filled++; else bad("concentration", concRaw);
    if (unite) stats.unite.filled++; else bad("unite", "");
    if (dateRaw) stats.date.filled++;

    let why = "";
    if (!station) why = "station";
    else if (!element) why = "element";
    else if (!matrice) why = "matrice";
    else if (lat == null || Math.abs(lat) > 90) why = "lat";
    else if (lon == null || Math.abs(lon) > 180) why = "lon";
    else if (detection) why = "detection";
    else if (c == null || c < 0) why = "concentration";
    else if (!unite) why = "unite";
    if (why) {
      dropCount.set(why, (dropCount.get(why) ?? 0) + 1);
      if (why === "detection") belowDetection++;
      continue;
    }
    if (!isKnownUnit(unite)) badUnits.add(unite);
    rows.push({ station, lat: lat!, lon: lon!, date: dateRaw ? (parseDate(dateRaw) ?? dateRaw) : "", matrice: matrice!, element, concentration: c!, unite });
  }
  const reasons = [...dropCount.entries()].sort((a, b) => b[1] - a[1]).map(([k, count]) => ({ reason: REASON[k] ?? k, count }));
  return { rows, total: t.rows.length, dropped: t.rows.length - rows.length, reasons, stats, missing, duplicates, belowDetection, badUnits: [...badUnits] };
}

/** Détection puis conversion sans intervention (fichiers aux colonnes standard, données d'exemple). */
export function autoImport(text: string) {
  const table = readTable(text);
  const detection = detectMapping(table);
  return { table, detection, result: applyMapping(table, detection.mapping) };
}

/** Quelques valeurs distinctes d'une colonne, pour contrôle visuel. */
export function columnExamples(t: RawTable, col: number, n = 3): string[] {
  const out: string[] = [];
  for (const r of t.rows) {
    const v = (r[col] ?? "").trim();
    if (v && !out.includes(v)) out.push(v);
    if (out.length >= n) break;
  }
  return out;
}
