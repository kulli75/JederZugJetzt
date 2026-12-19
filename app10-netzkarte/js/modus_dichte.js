// Modus 2 – Dichte → Cluster → Zug: Heatmap der Verspätung (Landesüberblick), Cluster (4 Mio. bis 1 Mio.), Kapseln (ab 1 Mio.).
// Heatmap-Gewicht = Verspätung in Minuten (0–20, pünktliche Züge zählen 0). Heatmaps unterstützen kein effect/Bloom (Esri-Doku).
import { FELDER_ZUG, NUR_ZUEGE_MIT_WERT, STUFE_KLEIN, zugItems } from "./ebenen.js";
import { Satz, clusterEbene, kapselEbene, startItems } from "./modus_hilfe.js";

export const info = {
  id: "dichte", name: "Dichte → Zug", kurz: "Heatmap · Cluster · Kapseln",
  hinweis: "Heatmap: Dichte der Verspätung (Gewicht = Minuten, höchstens 20). Beim Hineinzoomen Cluster, dann einzelne Züge. Nur Züge mit Verspätungswert.",
};
let satz = null, heat = null, cluster = null, kapseln = null;

export async function aktiviere(view, records, ctx) {
  satz = new Satz(ctx);
  const basis = ctx.basisEbene(0.35); if (basis) satz.add(basis);
  const items = startItems(records);
  heat = satz.sync({
    title: "Verspätungsdichte", geometryType: "point", felder: FELDER_ZUG, definitionExpression: NUR_ZUEGE_MIT_WERT, maxScale: STUFE_KLEIN,
    renderer: {
      type: "heatmap", field: "gewicht", radius: 14, minDensity: 0, maxDensity: 0.4,
      colorStops: [
        { ratio: 0, color: "rgba(20, 35, 60, 0)" }, { ratio: 0.08, color: "rgba(121, 184, 255, 0.25)" }, { ratio: 0.3, color: "rgba(121, 184, 255, 0.7)" },
        { ratio: 0.55, color: "rgba(242, 165, 65, 0.85)" }, { ratio: 0.8, color: "rgba(255, 183, 90, 0.95)" }, { ratio: 1, color: "rgba(255, 107, 61, 1)" },
      ],
    },
  }, items);
  cluster = clusterEbene(satz, items);
  kapseln = kapselEbene(satz, items);
}
export function aktualisiere(records, fokus) { const items = zugItems(records, fokus); heat?.update(items); cluster?.update(items); kapseln?.update(items); }
export function deaktiviere() { satz?.entferne(); satz = heat = cluster = kapseln = null; }
export const klickEbenen = () => [kapseln?.layer, cluster?.layer].filter(Boolean);
