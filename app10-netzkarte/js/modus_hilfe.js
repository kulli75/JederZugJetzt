// Gemeinsame Hilfen der Darstellungsmodi: Ebenensatz (hinzufügen/entfernen) und die Standard-Zugebenen (Cluster + Kapseln).
import {
  FELDER_ZUG, NUR_ZUEGE_MIT_WERT, STUFE_KLEIN, STUFE_ZUG, BLOOM_PUNKTE, Sync, clusterBasisRenderer, clusterLabel, kapselRenderer, zugItems,
} from "./ebenen.js";

export class Satz {
  constructor(ctx) { this.ctx = ctx; this.layers = []; this.syncs = []; }
  add(layer) { this.ctx.map.add(layer); this.layers.push(layer); return layer; }
  /** Legt einen clientseitigen FeatureLayer an und fügt ihn der Karte hinzu; Rückgabe: Sync (update(items)). */
  sync(opts, items) { const s = new Sync(this.ctx.M, opts); this.add(s.erzeuge(items)); this.syncs.push(s); return s; }
  entferne() {
    const b = this.ctx.basis;
    for (const s of this.syncs) s.stop();
    for (const l of this.layers) { try { this.ctx.map.remove(l); if (l !== b.layer && l !== b.knoten) l.destroy(); } catch (e) { console.warn("[modus] entfernen", e?.message || e); } }
    this.layers = []; this.syncs = [];
  }
}

/** Kapseln in Fahrtrichtung ab STUFE_ZUG (minScale). size = Kapselhöhe in px. */
export function kapselEbene(satz, items, { size = 17, minScale = STUFE_ZUG, bloom = true } = {}) {
  return satz.sync({
    title: "Züge (berechnet)", geometryType: "point", felder: FELDER_ZUG, renderer: kapselRenderer(size), minScale, ...(bloom ? { effect: BLOOM_PUNKTE } : {}),
    labelingInfo: [{ labelExpressionInfo: { expression: "$feature.linie" }, minScale: 350_000, labelPlacement: "above-center", symbol: { type: "text", color: "#FFFFFF", font: { size: 10, weight: "bold" }, haloColor: [16, 25, 43, 0.9], haloSize: 1.2 } }],
    labelsVisible: true,
  }, items);
}

/** Cluster zwischen STUFE_KLEIN und STUFE_ZUG: Größe = Zahl der Züge, Farbe = Ø Verspätung (Cluster-Auto-Renderer liest die Farb-Visual-Variable). */
export function clusterEbene(satz, items, { minScale = STUFE_KLEIN, maxScale = STUFE_ZUG } = {}) {
  return satz.sync({
    title: "Cluster", geometryType: "point", felder: FELDER_ZUG, renderer: clusterBasisRenderer(), definitionExpression: NUR_ZUEGE_MIT_WERT, minScale, maxScale,
    featureReduction: { type: "cluster", clusterRadius: "58px", clusterMinSize: "22px", clusterMaxSize: "52px", labelingInfo: [clusterLabel()], labelsVisible: true },
  }, items);
}

export const startItems = (records) => zugItems(records, { typ: "alle" });


