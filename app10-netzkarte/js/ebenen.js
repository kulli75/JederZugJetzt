// Gemeinsame Bausteine der Darstellungsmodi: clientseitige FeatureLayer (source), Aktualisierung per applyEdits,
// Symbole und Renderer. Belegt in der Esri-Doku (Maps SDK JS 5.2): FeatureLayer.source + applyEdits, featureReduction
// (cluster/binning, maxScale, fields, renderer), effect "bloom(strength, radius, threshold)", Rotation als Visual Variable
// (rotationType "geographic"), SimpleMarkerSymbol style "path", HeatmapRenderer (field, radius, colorStops, maxDensity).
// Hinweis aus der Doku: effect geht NICHT mit featureReduction type "cluster" und nicht mit HeatmapRenderer; FeatureEffect
// ebenfalls nicht mit Cluster/Binning. Darum bekommen Cluster-/Heatmap-Ebenen kein Bloom.
import { S0, S1, hatWert, klasse } from "./tools.js";
import { inFokus } from "./netz_daten.js";

export const FARBE = { ok: [121, 184, 255], leicht: [242, 165, 65], stark: [255, 107, 61], unsicher: [138, 153, 181], gedimmt: [138, 153, 181] };
export const rgba = (k, a = 1) => [...FARBE[k], a];
/** Maßstabsgrenzen (VORSCHLAG): > STUFE_KLEIN = Landesüberblick, bis STUFE_ZUG = Cluster/Bins, darunter einzelne Züge als Kapseln. */
export const STUFE_KLEIN = 4_000_000;
export const STUFE_ZUG = 1_000_000;

/** Kapsel in Fahrtrichtung (zeigt nach Norden, wird per Rotation gedreht). Pfad in Pixeln um den Mittelpunkt. */
export const KAPSEL = "M -2.6 -6 A 2.6 2.6 0 0 1 2.6 -6 L 2.6 6 A 2.6 2.6 0 0 1 -2.6 6 Z";

export const FELDER_ZUG = [
  { name: "oid", type: "oid" }, { name: "trip_id", type: "string" }, { name: "linie", type: "string" }, { name: "ziel", type: "string" },
  { name: "letzter", type: "string" }, { name: "naechster", type: "string" }, { name: "delay_min", type: "double" },
  { name: "farbe", type: "string" }, { name: "farbe_anz", type: "string" }, { name: "fok", type: "integer" },
  { name: "bearing", type: "double" }, { name: "quali", type: "string" }, { name: "stand", type: "double" }, { name: "gewicht", type: "double" },
];

/** Records → Items für Sync. farbe_anz = Anzeigeklasse (außerhalb des Fokus „gedimmt“). */
/** Fokus = Filter: außerhalb des Fokus wird nichts gezeichnet (weder Kapsel noch Beschriftung noch Abschnitt). */
export function fokusRecords(records, fokus) {
  return !fokus || fokus.typ === "alle" ? records : records.filter((r) => inFokus(r, fokus));
}
export function zugItems(records, fokus) {
  return fokusRecords(records, fokus).map((r) => {
    const k = klasse(r), fok = inFokus(r, fokus) ? 1 : 0;
    return {
      key: String(r.id),
      geometry: { type: "point", x: r.lon, y: r.lat, spatialReference: { wkid: 4326 } },
      attributes: {
        trip_id: String(r.id), linie: r.linie || "", ziel: r.ziel || "", letzter: r.letzter || "", naechster: r.naechster || "",
        delay_min: hatWert(r) ? r.delay / 60 : null, farbe: k, farbe_anz: fok ? k : "gedimmt", fok, bearing: Number.isFinite(r.bearing) ? r.bearing : 0,
        quali: r.quali || "", stand: r.ds || 0,
        gewicht: hatWert(r) ? Math.max(0, Math.min(20, r.delay / 60)) : 0, // Heatmap-Gewicht: Verspätung in min, 0–20 (nicht Verspätete zählen 0)
      },
    };
  });
}

/** Clientseitiger FeatureLayer mit stabilen ObjectIDs; update() gleicht per applyEdits ab (nicht überlappend, nacheinander). */
export class Sync {
  /** @param {{FeatureLayer,Graphic}} M  @param {object} o { geometryType, felder, ...Layer-Eigenschaften } */
  constructor(M, o) {
    const { geometryType, felder, ...layerProps } = o;
    this.M = M; this.ids = new Map(); this.next = 1; this.q = Promise.resolve(); this.geometryType = geometryType; this.felder = felder; this.layerProps = layerProps; this.layer = null;
  }
  _grafik(it, oid) { return new this.M.Graphic({ geometry: it.geometry, attributes: { ...it.attributes, oid } }); }
  /** Legt den Layer mit den ersten Items an und gibt ihn zurück (zum Hinzufügen zur Karte). */
  erzeuge(items) {
    const source = items.map((it) => { const oid = this.next++; this.ids.set(it.key, oid); return this._grafik(it, oid); });
    this.layer = new this.M.FeatureLayer({
      source, objectIdField: "oid", geometryType: this.geometryType, fields: this.felder, outFields: ["*"], popupEnabled: false, legendEnabled: false, spatialReference: { wkid: 4326 }, ...this.layerProps,
    });
    return this.layer;
  }
  /** Beim Entfernen des Modus: laufende/folgende Updates verwerfen (kein applyEdits auf zerstörten Layer). */
  stop() { this.layer = null; }
  update(items) {
    this.q = this.q.then(async () => {
      if (!this.layer) return;
      const layer = this.layer;
      const add = [], upd = [], seen = new Set();
      for (const it of items) {
        seen.add(it.key);
        const oid = this.ids.get(it.key);
        if (oid == null) { const n = this.next++; this.ids.set(it.key, n); add.push(this._grafik(it, n)); } else upd.push(this._grafik(it, oid));
      }
      const del = [];
      for (const [key, oid] of this.ids) if (!seen.has(key)) { del.push({ objectId: oid }); this.ids.delete(key); }
      if (!add.length && !upd.length && !del.length) return;
      try { await layer.applyEdits({ addFeatures: add, updateFeatures: upd, deleteFeatures: del }); }
      catch (e) { if (this.layer) console.warn("[ebenen] applyEdits", layer.title, e?.message || e); }
    });
    return this.q;
  }
}

// ---------- Renderer ----------
const marker = (k, size, a = 0.95, ring = false) => ({
  type: "simple-marker", style: "circle", size, color: ring ? [0, 0, 0, 0] : rgba(k, a),
  outline: ring ? { color: rgba(k, 0.9), width: 1.2 } : { width: 0.6, color: [255, 255, 255, 0.55] },
});
const kapsel = (k, size, a = 0.95) => ({ type: "simple-marker", style: "path", path: KAPSEL, size, color: rgba(k, a), outline: { color: [255, 255, 255, 0.85], width: 0.7 } });

/** Kapseln in Fahrtrichtung: Farbe nach Klasse, Rotation nach bearing; gedimmte Züge klein und grau. */
export function kapselRenderer(size = 17) {
  return {
    type: "unique-value", field: "farbe_anz",
    defaultSymbol: marker("gedimmt", 4, 0.25),
    uniqueValueInfos: [
      { value: "ok", symbol: kapsel("ok", size) }, { value: "leicht", symbol: kapsel("leicht", size) }, { value: "stark", symbol: kapsel("stark", size + 2) },
      { value: "unsicher", symbol: { ...marker("unsicher", 7, 1, true) } }, { value: "gedimmt", symbol: marker("gedimmt", 4, 0.25) },
    ],
    visualVariables: [{ type: "rotation", field: "bearing", rotationType: "geographic" }],
  };
}

/** Farbverlauf nach Verspätung in Minuten (Cluster zeigen automatisch den Durchschnitt): Blau → Orange → Rotorange. */
export const farbVariable = (field = "delay_min") => ({
  type: "color", field,
  stops: [{ value: 0, color: rgba("ok") }, { value: S0 / 60, color: rgba("leicht") }, { value: S1 / 60 + 2, color: rgba("stark") }],
});

/** Punkt-Renderer für Cluster-Ebenen: einzelne Züge klein, Clusterfarbe = Ø Verspätung (Auto-Renderer der Cluster liest die Visual Variable). */
export function clusterBasisRenderer() {
  return { type: "simple", symbol: { type: "simple-marker", style: "circle", size: 7, color: rgba("ok"), outline: { color: [255, 255, 255, 0.5], width: 0.8 } }, visualVariables: [farbVariable()] };
}

export const clusterLabel = () => ({
  labelExpressionInfo: { expression: "$feature.cluster_count" }, deconflictionStrategy: "none", labelPlacement: "center-center",
  symbol: { type: "text", color: "#10192B", font: { size: 12, weight: "bold" }, haloSize: 0, haloColor: [255, 255, 255, 0] },
});

export const NUR_ZUEGE_MIT_WERT = "fok = 1 AND farbe <> 'unsicher'";

// ---------- Verbindungen und geschätzte Halte (aus netz_daten.js) ----------
export const FELDER_ABSCHNITT = [
  { name: "oid", type: "oid" }, { name: "von", type: "string" }, { name: "nach", type: "string" }, { name: "n", type: "integer" },
  { name: "avg_min", type: "double" }, { name: "farbe", type: "string" }, { name: "modus", type: "string" },
];
export const FELDER_HALT = [
  { name: "oid", type: "oid" }, { name: "name", type: "string" }, { name: "n", type: "integer" }, { name: "avg_min", type: "double" },
  { name: "farbe", type: "string" }, { name: "rang", type: "integer" },
];
export const abschnittItems = (netz) => netz.abschnitte.map((a) => ({
  key: a.key, geometry: { type: "polyline", paths: [[[a.a.lon, a.a.lat], [a.b.lon, a.b.lat]]], spatialReference: { wkid: 4326 } },
  attributes: { von: a.von, nach: a.nach, n: a.n, avg_min: a.avgMin, farbe: a.farbe, modus: "gerade" },
}));
export const halteItems = (netz) => netz.halte.map((h) => ({
  key: h.key, geometry: { type: "point", x: h.lon, y: h.lat, spatialReference: { wkid: 4326 } },
  attributes: { name: h.name, n: h.n, avg_min: h.avgMin, farbe: h.farbe, rang: h.rang },
}));

const linie = (k, w, a) => ({ type: "simple-line", color: rgba(k, a), width: w, cap: "round", join: "round" });
/** Netzfarbe: dünne bläuliche Linien (Referenzbilder), Leuchten über effect bloom (nur auf Ebenen ohne Cluster/Heatmap). */
export const NETZ_SYMBOL = { type: "simple-line", color: [121, 184, 255, 0.55], width: 0.9, cap: "round", join: "round" };
export const BLOOM_NETZ = [
  { scale: 20_000_000, value: "bloom(1.6, 0.4px, 8%)" }, { scale: 2_000_000, value: "bloom(1.8, 0.6px, 8%)" }, { scale: 200_000, value: "bloom(2, 0.8px, 8%)" },
];
export const BLOOM_PUNKTE = [
  { scale: 20_000_000, value: "bloom(2, 0.5px, 10%)" }, { scale: 2_000_000, value: "bloom(2.2, 0.7px, 10%)" }, { scale: 200_000, value: "bloom(2.4, 0.9px, 10%)" },
];
/** Abschnitts-Verbindungen nach Ø Verspätung gefärbt, Breite nach Zahl der Züge. */
export function abschnittRenderer() {
  return {
    type: "unique-value", field: "farbe", defaultSymbol: linie("unsicher", 1, 0.4),
    uniqueValueInfos: [{ value: "ok", symbol: linie("ok", 1.2, 0.55) }, { value: "leicht", symbol: linie("leicht", 1.6, 0.85) }, { value: "stark", symbol: linie("stark", 2.2, 0.95) }, { value: "unsicher", symbol: linie("unsicher", 1, 0.35) }],
    visualVariables: [{ type: "size", field: "n", stops: [{ value: 1, size: 1 }, { value: 4, size: 2.2 }, { value: 12, size: 4 }] }],
  };
}
/** Rückfall-Abschnitte ohne Netzpfad: gestrichelt, damit sie nicht wie Gleise wirken. */
export function abschnittRendererGerade() {
  const l = (k, w, a) => ({ type: "simple-line", color: rgba(k, a), width: w, style: "dash", cap: "butt" });
  return {
    type: "unique-value", field: "farbe", defaultSymbol: l("unsicher", 1, 0.4),
    uniqueValueInfos: [{ value: "ok", symbol: l("ok", 1.1, 0.5) }, { value: "leicht", symbol: l("leicht", 1.4, 0.8) }, { value: "stark", symbol: l("stark", 1.8, 0.9) }, { value: "unsicher", symbol: l("unsicher", 1, 0.35) }],
  };
}
/** Geschätzte Halte als Knoten: Größe nach Zahl angrenzender Züge, Farbe nach Ø Verspätung. */
export function haltRenderer(nurAuffaellig = false) {
  const p = (k, a) => ({ type: "simple-marker", style: "circle", size: 6, color: rgba(k, a), outline: { color: [255, 255, 255, 0.5], width: 0.5 } });
  return {
    type: "unique-value", field: "farbe", defaultSymbol: p("unsicher", 0.3),
    uniqueValueInfos: [{ value: "ok", symbol: p("ok", nurAuffaellig ? 0.15 : 0.85) }, { value: "leicht", symbol: p("leicht", 0.95) }, { value: "stark", symbol: p("stark", 1) }, { value: "unsicher", symbol: p("unsicher", 0.3) }],
    visualVariables: [{ type: "size", field: "n", stops: [{ value: 2, size: 4 }, { value: 8, size: 8 }, { value: 30, size: 15 }] }],
  };
}
export const haltLabels = () => ([
  { where: "rang <= 14", labelExpressionInfo: { expression: "$feature.name" }, labelPlacement: "above-right", symbol: { type: "text", color: "#FFFFFF", font: { size: 11, weight: "bold" }, haloColor: [16, 25, 43, 0.9], haloSize: 1.5 } },
  { where: "rang <= 250", minScale: 3_000_000, labelExpressionInfo: { expression: "$feature.name" }, labelPlacement: "above-right", symbol: { type: "text", color: "#DDE6F5", font: { size: 10 }, haloColor: [16, 25, 43, 0.9], haloSize: 1.2 } },
]);

