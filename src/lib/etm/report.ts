import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, HeightRule, ImageRun, NumberFormat, Packer, PageNumber, Paragraph,
  LineRuleType, SectionType, ShadingType, SimpleField, Table, TableCell, TableLayoutType, TableOfContents, TableRow, TabStopType, TextRun, VerticalAlign, WidthType,
} from "docx";
import { isParticulate } from "./norms";
import { downloadBlob, fmt as fmtDot, interp, type ConfRow, type IndexRow, type Row, type StationIdx } from "./analysis";
import { REFERENCES } from "./references";
import { isParticulate } from "./norms";
import { bestIdwPower, computeGrid, crossValidate, fitVariogram, idwCrossValidate, idwPredictor, krigingPredictor, krigingStdPredictor, mergeDuplicates, type CVResult, type VModel } from "./spatial";
import { interpretConformity, interpretIndices, interpretLimits, interpretSpatial, interpretSynthesis, type Item } from "./interpretation";
import { renderMapPng, renderVariogramPng, type Figure, type MapOptions, type MapSet } from "./report-maps";

const W = 9026;
const HI2 = (t: string) => new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 200, after: 80 }, children: [new TextRun(t)] });
/** Paragraphes d'interprétation : intitulé en gras (élément, station…) suivi du texte. */
const paras = (items: Item[]) =>
  items.map((it) => new Paragraph({ spacing: { after: 100 }, children: [...(it.title ? [new TextRun({ text: `${it.title} — `, bold: true, size: 20 })] : []), new TextRun({ text: it.text, size: 20 })] }));
function table(headers: string[], rows: (string | number | null)[][]) {
  const cw = Math.floor(W / headers.length);
  const cell = (t: string, bold = false) =>
    new TableCell({ width: { size: cw, type: WidthType.DXA }, margins: { top: 40, bottom: 40, left: 80, right: 80 }, children: [new Paragraph({ children: [new TextRun({ text: t, bold, size: 16 })] })] });
  return new Table({
    width: { size: cw * headers.length, type: WidthType.DXA },
    columnWidths: headers.map(() => cw),
    rows: [new TableRow({ tableHeader: true, children: headers.map((h) => cell(h, true)) }), ...rows.map((r) => new TableRow({ children: r.map((v) => cell(v == null ? "—" : String(v))) }))],
  });
}
function barPng(title: string, labels: string[], values: number[]): Uint8Array {
  const c = document.createElement("canvas");
  c.width = 900; c.height = 420;
  const x = c.getContext("2d")!;
  x.fillStyle = "#fff"; x.fillRect(0, 0, 900, 420);
  x.fillStyle = "#1e293b"; x.font = "bold 18px Arial"; x.fillText(title, 20, 30);
  const max = Math.max(...values, 1e-9);
  const bw = 820 / Math.max(labels.length, 1);
  labels.forEach((l, i) => {
    const h = ((values[i] ?? 0) / max) * 300;
    x.fillStyle = "#1f5f99"; x.fillRect(50 + i * bw + bw * 0.15, 370 - h, bw * 0.7, h);
    x.fillStyle = "#334155"; x.font = "12px Arial";
    x.fillText(l.slice(0, 12), 50 + i * bw + 4, 390);
    x.fillText(fmt(values[i], 2), 50 + i * bw + 4, 365 - h);
  });
  const b = atob(c.toDataURL("image/png").split(",")[1] ?? "");
  return Uint8Array.from(b, (ch) => ch.charCodeAt(0));
}

const MODEL_LABEL: Record<VModel, string> = { spherical: "sphérique", exponential: "exponentiel", gaussian: "gaussien" };

/** Section « Cartographie et interpolation » : cartes, variogramme, validation croisée. */
async function mapsSection(sets: MapSet[], o: MapOptions, no: number, withText: boolean): Promise<(Paragraph | Table)[]> {
  const out: (Paragraph | Table)[] = [];
  const H1 = (t: string) => new Paragraph({ heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 300, after: 150 }, children: [new TextRun(t)] });
  const H2 = (t: string) => new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 240, after: 100 }, children: [new TextRun(t)] });
  const P2 = (t: string) => new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: t, size: 20 })] });
  const cap = (t: string) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 220 }, children: [new TextRun({ text: t, italics: true, size: 18 })] });
  const figure = (f: Figure, name: string) => {
    const w = Math.min(600, Math.round((520 * f.width) / f.height));
    const h = Math.round((w * f.height) / f.width);
    return new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, children: [new ImageRun({ type: "png", data: f.data, transformation: { width: w, height: h }, altText: { title: name, description: name, name } })] });
  };
  const cvLine = (name: string, par: string, cv: CVResult) => [name, par, fmt(cv.rmse, 3), fmt(cv.mae, 3), fmt(cv.bias, 3), `${fmt(cv.skill * 100, 0)} %`];

  out.push(H1(`${no}. Cartographie et interpolation spatiale`));
  out.push(P2("Les distances sont calculées en km sur un plan local centré sur les stations. Les surfaces interpolées sont limitées à l'enveloppe des stations plus une marge d'environ un espacement moyen ; elles ne descendent pas sous 0 (sauf Igeo). La validation croisée est de type leave-one-out ; le gain mesure l'amélioration par rapport à la simple moyenne des autres stations (≤ 0 % : l'interpolation n'apporte rien)."));
  let fig = 1;
  for (const [k, s] of sets.entries()) {
    out.push(H2(`${no}.${k + 1} ${s.title}`));
    const pts = mergeDuplicates(s.points);
    if (pts.length < 3) {
      out.push(P2("Au moins 3 stations avec une valeur sont nécessaires pour la cartographie."));
      continue;
    }
    const label = s.label + (s.unit ? ` (${s.unit})` : "");
    const limNote = s.limit != null ? ` Cercle rouge : dépassement de la limite « ${s.limitLabel ?? "norme"} ».` : "";
    const cvRows: string[][] = [];
    let idwInfo: { power: number; cv: CVResult } | undefined;
    let krigInfo: { model: VModel; fit: ReturnType<typeof fitVariogram>; cv: CVResult } | undefined;
    try {
      if (o.stations) {
        out.push(figure(await renderMapPng({ points: s.points, grid: null, label, limit: s.limit }), "Carte des stations"));
        out.push(cap(`Figure ${fig++} — Stations : ${label}.${limNote}`));
      }
      if (o.idw) {
        const bp = bestIdwPower(pts);
        const grid = computeGrid(pts, idwPredictor(pts, bp.power), 80, { floor: s.floor });
        out.push(figure(await renderMapPng({ points: s.points, grid, label, limit: s.limit }), "Carte IDW"));
        out.push(cap(`Figure ${fig++} — Interpolation IDW de ${label}, puissance optimale p = ${bp.power.toFixed(1)} (RMSE de validation croisée : ${fmt(bp.rmse, 3)}).${limNote}`));
        const icv = idwCrossValidate(pts, bp.power);
        idwInfo = { power: bp.power, cv: icv };
        cvRows.push(cvLine("IDW", `p = ${bp.power.toFixed(1)}`, icv));
      }
      if (o.krig || o.std || o.variogram) {
        const fit = fitVariogram(pts, o.model);
        const cv = crossValidate(pts, o.model, fit.params);
        if (o.krig) {
          const grid = computeGrid(pts, krigingPredictor(pts, o.model, fit.params), 60, { floor: s.floor });
          out.push(figure(await renderMapPng({ points: s.points, grid, label, limit: s.limit }), "Carte krigeage"));
          out.push(cap(`Figure ${fig++} — Krigeage ordinaire de ${label}, modèle ${MODEL_LABEL[o.model]} (portée ${fmt(fit.params.range, 1)} km).${limNote}`));
        }
        if (o.std) {
          const grid = computeGrid(pts, krigingStdPredictor(pts, o.model, fit.params), 60);
          out.push(figure(await renderMapPng({ points: s.points, grid, label: `Écart-type de krigeage — ${label}`, neutral: true }), "Incertitude du krigeage"));
          out.push(cap(`Figure ${fig++} — Incertitude (écart-type de krigeage) de ${label}. Elle augmente avec l'éloignement des stations.`));
        }
        if (o.variogram) {
          out.push(figure(renderVariogramPng(fit, o.model, MODEL_LABEL[o.model]), "Variogramme"));
          out.push(cap(`Figure ${fig++} — Variogramme expérimental et modèle ${MODEL_LABEL[o.model]} ajusté (${pts.length} stations).`));
        }
        krigInfo = { model: o.model, fit, cv };
        cvRows.push(cvLine("Krigeage ordinaire", MODEL_LABEL[o.model], cv));
        out.push(table(["Modèle", "Pépite", "Palier", "Portée (km)", "Part de pépite", "Structure spatiale"], [[MODEL_LABEL[o.model], fmt(fit.params.nugget, 3), fmt(fit.params.sill, 3), fmt(fit.params.range, 2), `${fmt(fit.nugRatio * 100, 0)} %`, fit.structure]]));
        out.push(P2(""));
        if (!withText && pts.length < 20) out.push(P2(`Attention : seulement ${pts.length} stations. Le variogramme repose sur très peu de paires de points (30 à 50 stations sont recommandées) ; le krigeage reste indicatif.`));
        if (!withText && fit.structure === "aucune") out.push(P2("Aucune structure spatiale nette n'est détectée (effet de pépite dominant) : le krigeage retombe sur la moyenne loin des stations."));
      }
      if (cvRows.length) {
        out.push(table(["Méthode", "Paramètre", "RMSE", "MAE", "Biais", "Gain vs. moyenne"], cvRows));
        out.push(P2(""));
      }
      if (withText) {
        const txt = interpretSpatial({ label, points: pts, idw: idwInfo, krig: krigInfo, std: o.std && !!krigInfo });
        if (txt.length) {
          out.push(new Paragraph({ keepNext: true, spacing: { before: 80, after: 60 }, children: [new TextRun({ text: "Interprétation", bold: true, size: 20 })] }));
          for (const t of txt) out.push(P2(t));
        }
      }
    } catch (e) {
      console.error(e);
      out.push(P2("Une figure n'a pas pu être générée pour cet élément."));
    }
  }
  return out;
}

/* ---------- Page de garde ---------- */
export interface CoverInfo {
  title?: string | undefined;
  author?: string | undefined;
  organization?: string | undefined;
  site?: string | undefined;
}
const DEFAULT_TITLE = "Rapport d'analyse des éléments traces métalliques";

function coverPage(d: { matrix: string; normName: string; rows: Row[]; elements: string[]; kpi: { stations: number; total: number; rate: number } }, cover: CoverInfo): Block[] {
  const title = cover.title?.trim() || DEFAULT_TITLE;
  const dates = [...new Set(d.rows.map((r) => r.date).filter(Boolean))].sort();
  const period = dates.length === 0 ? "" : dates.length === 1 ? (dates[0] ?? "") : `${dates[0]} → ${dates[dates.length - 1]}`;
  const banner = new Table({
    width: { size: W, type: WidthType.DXA },
    columnWidths: [W],
    borders: { ...NOB, insideHorizontal: NO, insideVertical: NO },
    rows: [
      new TableRow({
        height: { value: 5600, rule: HeightRule.ATLEAST },
        children: [
          new TableCell({
            width: { size: W, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            shading: { type: ShadingType.CLEAR, fill: C.primary, color: "auto" },
            margins: { top: 500, bottom: 500, left: 620, right: 620 },
            borders: NOB,
            children: [
              new Paragraph({ spacing: { after: 200 }, children: [run("RAPPORT D'ANALYSE · ETM ANALYZER", { size: 20, color: "A9B8F5", bold: true, spacing: 60 })] }),
              new Paragraph({ spacing: { after: 120, line: 240, lineRule: LineRuleType.AUTO }, children: [run(title, { size: 60, bold: true, color: "FFFFFF" })] }),
              new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 24, color: C.accent, space: 1 } }, indent: { right: 6200 }, spacing: { before: 60, after: 240 }, children: [] }),
              new Paragraph({ spacing: { after: 0 }, children: [run(`Matrice ${d.matrix.toLowerCase()}${d.normName ? ` — ${d.normName}` : ""}`, { size: 26, color: "DCE3FF" })] }),
            ],
          }),
        ],
      }),
    ],
  });
  const info: [string, string][] = [
    ["Zone d'étude", cover.site?.trim() ?? ""],
    ["Matrice analysée", d.matrix],
    ["Référentiel", d.normName],
    ["Période de prélèvement", period],
    ["Données", `${d.kpi.stations} stations · ${d.kpi.total} mesures · ${d.elements.length} éléments`],
    ["Taux de conformité", d.kpi.total ? `${fx(d.kpi.rate, 1)} %` : ""],
  ];
  const rows = info.filter(([, v]) => v);
  const lw = 2900;
  const infoTable = new Table({
    width: { size: W, type: WidthType.DXA },
    columnWidths: [lw, W - lw],
    borders: { ...NOB, insideHorizontal: NO, insideVertical: NO },
    rows: rows.map(([k, v]) =>
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({ width: { size: lw, type: WidthType.DXA }, margins: { top: 110, bottom: 110, left: 100, right: 100 }, borders: { ...NOB, bottom: line(C.line) }, children: [new Paragraph({ spacing: { after: 0 }, children: [run(k.toUpperCase(), { bold: true, size: 17, color: C.accentDark, spacing: 30 })] })] }),
          new TableCell({ width: { size: W - lw, type: WidthType.DXA }, margins: { top: 110, bottom: 110, left: 100, right: 100 }, borders: { ...NOB, bottom: line(C.line) }, children: [new Paragraph({ spacing: { after: 0 }, children: [run(v, { size: 23 })] })] }),
        ],
      }),
    ),
  });
  const who = [cover.author?.trim(), cover.organization?.trim()].filter(Boolean) as string[];
  return [
    banner,
    new Paragraph({ spacing: { before: 500, after: 0 }, children: [] }),
    infoTable,
    new Paragraph({ spacing: { before: 1500, after: 0 }, children: [] }),
    ...(who.length
      ? [
          new Paragraph({ spacing: { after: 40 }, children: [run("RÉALISÉ PAR", { bold: true, size: 16, color: C.muted, spacing: 40 })] }),
          ...who.map((w, i) => new Paragraph({ spacing: { after: 20 }, children: [run(w, { size: i === 0 ? 28 : 23, bold: i === 0, color: i === 0 ? C.primary : C.caption })] })),
        ]
      : []),
    new Paragraph({ spacing: { before: 240, after: 0 }, children: [run(`Rapport généré le ${new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })} avec ETM Analyzer`, { size: 18, color: C.muted })] }),
  ];
}

/** Cartes de synthèse (indicateurs clés). */
function kpiCards(d: { matrix: string; elements: string[]; kpi: { stations: number; total: number; ok: number; over: number; rate: number } }): Table {
  const k = d.kpi;
  const withNorm = k.ok + k.over;
  const cards: { label: string; value: string; sub: string; fill: string; color: string }[] = [
    { label: "TAUX DE CONFORMITÉ", value: withNorm ? `${fx(k.rate, 1)} %` : "—", sub: `${k.ok} / ${withNorm} mesures conformes`, fill: C.light, color: C.primary },
    { label: "MESURES", value: String(k.total), sub: `${k.stations} stations`, fill: C.light, color: C.primary },
    { label: d.elements.some(isParticulate) ? "PARAMÈTRES" : "ÉLÉMENTS", value: String(d.elements.length), sub: `Matrice ${d.matrix.toLowerCase()}`, fill: C.light, color: C.primary },
    { label: "DÉPASSEMENTS", value: String(k.over), sub: k.total ? `${fx((k.over / k.total) * 100, 1)} % des mesures` : "—", fill: k.over ? C.redLight : C.light, color: k.over ? C.red : C.primary },
  ];
  const cw = Math.floor(W / 4);
  const gap = { style: BorderStyle.SINGLE, size: 36, color: "FFFFFF" } as const;
  return new Table({
    width: { size: cw * 4, type: WidthType.DXA },
    columnWidths: [cw, cw, cw, cw],
    borders: { ...NOB, insideHorizontal: NO, insideVertical: NO },
    rows: [
      new TableRow({
        cantSplit: true,
        children: cards.map((c) =>
          new TableCell({
            width: { size: cw, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, fill: c.fill, color: "auto" },
            margins: { top: 160, bottom: 160, left: 180, right: 120 },
            borders: { top: gap, bottom: gap, left: gap, right: gap },
            children: [
              new Paragraph({ spacing: { after: 40 }, children: [run(c.label, { bold: true, size: 15, color: C.muted, spacing: 30 })] }),
              new Paragraph({ spacing: { after: 20 }, children: [run(c.value, { bold: true, size: 44, color: c.color })] }),
              new Paragraph({ spacing: { after: 0 }, children: [run(c.sub, { size: 16, color: C.muted })] }),
            ],
          }),
        ),
      }),
    ],
  });
}

const frontTitle = (t: string, pageBreak = false) => new Paragraph({ style: "FrontTitle", ...(pageBreak ? { pageBreakBefore: true } : {}), children: [new TextRun(t)] });

/* ---------- Rapport ---------- */
export async function buildReport(d: {
  matrix: string; normName: string; rows: Row[]; conf: ConfRow[]; idx: IndexRow[]; stations: StationIdx[]; elements: string[];
  kpi: { stations: number; total: number; ok: number; over: number; rate: number };
  maps?: { sets: MapSet[]; opts: MapOptions } | undefined;
  interpretations?: boolean | undefined;
  cover?: CoverInfo | undefined;
}) {
  const on = d.interpretations !== false;
  const ctx = new Ctx();
  const over = d.conf.filter((c) => c.status === "Dépassement");
  const title = d.cover?.title?.trim() || DEFAULT_TITLE;

  // Contenu du corps, dans l'ordre : les légendes sont numérotées au fil de la construction
  const body: Block[] = [];
  body.push(H1("1. Synthèse"));
  body.push(kpiCards(d));
  body.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
  if (on) body.push(...callout("Interprétation", interpretSynthesis(d)));
  else body.push(P(`${d.kpi.stations} stations, ${d.kpi.total} mesures, ${d.kpi.ok} conformes, ${d.kpi.over} dépassements. Taux de conformité : ${fx(d.kpi.rate, 1)} %.`));

  body.push(H1("2. Coordonnées des stations"));
  body.push(ctx.table("Coordonnées des stations (WGS84, degrés décimaux)"));
  body.push(table(["Station", "Latitude", "Longitude"], d.stations.map((s) => [s.station, s.lat.toFixed(5), s.lon.toFixed(5)])));

  body.push(H1("3. Résultats de conformité"));
  body.push(picture(barPng("Nombre de dépassements par élément", d.elements, d.elements.map((e) => over.filter((o) => o.element === e).length), () => `#${C.red}`), 560, 265, "Dépassements par élément"));
  body.push(...ctx.figure("Nombre de dépassements par élément", "Dépassements de la limite réglementaire du référentiel retenu."));
  if (on) body.push(...callout("Interprétation", interpretConformity(d)));
  body.push(ctx.table(`Dépassements détectés (${over.length})`));
  body.push(
    table(["Station", "Date", "Élément", "C", "Unité", "Limite", "Ratio", "Statut"], over.map((r) => [r.station, r.date, r.element, fmt(r.concentration, 4), r.unite, fmt(r.limit, 4), fx(r.ratio, 2), r.status]), {
      emph: (col, t) => (col === 6 ? { color: Number(t) > 2 ? C.red : C.orange, bold: true } : col === 7 ? { color: C.red } : undefined),
    }),
  );

  body.push(H1("4. Indices de pollution"));
  const metalIdx = d.idx.filter((r) => !isParticulate(r.element));
  const metalSt = d.stations.filter((s) => s.n > 0);
  if (!metalSt.length) {
    body.push(P("Aucun indice de pollution n'est calculé : les indices (FC, Igeo, Er, PLI, Cd, RI, Nemerow) ne concernent que les éléments traces, et le jeu de données ne contient que des particules (PM2.5, PM10)."));
  } else {
    body.push(picture(barPng("Indice de risque écologique potentiel (RI) par station", metalSt.map((s) => s.station), metalSt.map((s) => s.ri), (v) => RI_COLORS[interp.ri(v).level] ?? RI_COLORS[0]!, "Classes de Hakanson : < 150 faible · 150–300 modéré · 300–600 considérable · > 600 très élevé"), 560, 265, "RI par station"));
    body.push(...ctx.figure("Indice de risque écologique potentiel (RI) par station"));
    if (on) body.push(...callout("Interprétation", interpretIndices(d)));
    body.push(ctx.table("Indices de contamination par station et par élément"));
    body.push(table(["Station", "Élément", "FC", "Igeo", "Er", "Interprétation Igeo"], metalIdx.map((r) => [r.station, r.element, fx(r.fc, 2), fx(r.igeo, 2), fx(r.er, 1), interp.igeo(r.igeo).label])));
    body.push(P(""));
    body.push(ctx.table("Indices intégrés par station (PLI, Cd, RI, Nemerow)"));
    body.push(table(["Station", "PLI", "Cd", "RI", "Nemerow", "Interprétation RI"], metalSt.map((s) => [s.station, fx(s.pli, 2), fx(s.cd, 2), fx(s.ri, 1), fx(s.nemerow, 2), interp.ri(s.ri).label])));
  }

  const maps = d.maps ? await mapsSection(ctx, d.maps.sets, d.maps.opts, 5, on) : [];
  body.push(...maps);
  let sec = maps.length ? 6 : 5;
  const nLim = on ? sec++ : 0;
  const nRaw = sec++;
  const nBib = sec++;
  const doc = new Document({
    styles: { default: { document: { run: { font: "Arial", size: 20 } } } },
    sections: [{
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, heading: HeadingLevel.TITLE, children: [new TextRun({ text: "Rapport ETM Analyzer", bold: true, size: 40 })] }),
        P(`Matrice : ${d.matrix} — Référentiel : ${d.normName} — Généré le ${new Date().toLocaleDateString("fr-FR")}`),
        H("1. Synthèse"),
        P(`${d.kpi.stations} stations, ${d.kpi.total} mesures, ${d.kpi.ok} conformes, ${d.kpi.over} dépassements. Taux de conformité : ${d.kpi.rate.toFixed(1)} %.`),
        ...(on ? [HI2("Interprétation"), ...paras(interpretSynthesis(d))] : []),
        H("2. Coordonnées des stations"),
        table(["Station", "Latitude", "Longitude"], d.stations.map((s) => [s.station, s.lat, s.lon])),
        H("3. Résultats de conformité"),
        img(barPng("Dépassements par élément", d.elements, d.elements.map((e) => over.filter((o) => o.element === e).length))),
        ...(on ? [HI2("Interprétation"), ...paras(interpretConformity(d))] : []),
        table(["Station", "Date", "Élément", "C", "Unité", "Limite", "Ratio", "Statut"], over.map((r) => [r.station, r.date, r.element, fmt(r.concentration, 4), r.unite, fmt(r.limit, 4), fmt(r.ratio, 2), r.status])),
        H("4. Indices de pollution"),
        img(barPng("Indice de risque écologique RI par station", stRi.map((s) => s.station), stRi.map((s) => s.ri))),
        table(["Station", "Élément", "FC", "Igeo", "Er", "Interprétation Igeo"], d.idx.filter((r) => !isParticulate(r.element)).map((r) => [r.station, r.element, fmt(r.fc, 2), fmt(r.igeo, 2), fmt(r.er, 1), interp.igeo(r.igeo).label])),
        P(""),
        table(["Station", "PLI", "Cd", "RI", "Nemerow", "Interprétation RI"], d.stations.map((s) => [s.station, fmt(s.pli, 2), fmt(s.cd, 2), fmt(s.ri, 1), fmt(s.nemerow, 2), interp.ri(s.ri).label])),
        ...(on ? [HI2("Interprétation"), ...paras(interpretIndices(d))] : []),
        ...maps,
        ...(on ? [H(`${nLim}. Limites et précautions`), ...paras(interpretLimits(d))] : []),
        H(`${nRaw}. Données brutes`),
        P(d.rows.length > 300 ? `300 premières lignes sur ${d.rows.length}.` : ""),
        table(["Station", "Date", "Élément", "Concentration", "Unité"], d.rows.slice(0, 300).map((r) => [r.station, r.date, r.element, fmt(r.concentration, 4), r.unite])),
        H(`${nBib}. Bibliographie`),
        ...REFERENCES.map((r) => P(r)),
      ],
    }],
  });
  downloadBlob(await Packer.toBlob(doc), `rapport_ETM_${d.matrix}.docx`);
}
