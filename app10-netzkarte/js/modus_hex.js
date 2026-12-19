// Modus 4 – Hex-Bins: Binning (featureReduction type "binning", fester Geohash-Level) mit Ø Verspätung als Farbe; darunter Kapseln.
// Level 4 (Landesüberblick, grob) bis 2 Mio.; Level 5 (feiner) von 2 Mio. bis 1 Mio.; ab 1 Mio. einzelne Züge. Bin-Größen ändern sich nicht stufenlos (Esri-Doku).
// Hinweis: Geohash-Bins sind rechteckige Zellen, keine Sechsecke; der Modus heißt „Hex-Bins“ nach dem Auftrag. VORSCHLAG: Umbenennen in „Raster-Bins“.
import { FELDER_ZUG, NUR_ZUEGE_MIT_WERT, STUFE_ZUG, rgba, zugItems, farbVariable } from "./ebenen.js";
import { Satz, kapselEbene, startItems } from "./modus_hilfe.js";

export const info = {
  id: "hex", name: "Raster-Bins", kurz: "Bins nach Ø Verspätung",
  hinweis: "Raster-Zellen (Geohash-Binning) zeigen die Ø Verspätung der Züge in der Zelle, Zahl = Züge. Die Zellgröße ändert sich in zwei Stufen; ab etwa 1:1 Mio. einzelne Züge.",
};
let satz = null, bin4 = null, bin5 = null, kapseln = null;

const fuellung = () => ({
  type: "simple", symbol: { type: "simple-fill", color: rgba("ok", 0.45), outline: { color: [221, 230, 245, 0.35], width: 0.6 } },
  visualVariables: [{ type: "color", field: "avg_delay", stops: [
    { value: 0, color: rgba("ok", 0.5) }, { value: 3, color: rgba("leicht", 0.6) }, { value: 8, color: rgba("stark", 0.7) }] }],
});
const binLayer = (satz, items, level, minScale, maxScale) => satz.sync({
  title: `Bins Level ${level}`, geometryType: "point", felder: FELDER_ZUG, definitionExpression: NUR_ZUEGE_MIT_WERT, minScale, maxScale,
  renderer: { type: "simple", symbol: { type: "simple-marker", size: 5, color: rgba("ok", 0.8) } },
  featureReduction: {
    type: "binning", fixedBinLevel: level, renderer: fuellung(),
    fields: [{ name: "aggregateCount", statisticType: "count" }, { name: "avg_delay", onStatisticField: "delay_min", statisticType: "avg" }],
    labelingInfo: [{ labelExpressionInfo: { expression: "$feature.aggregateCount" }, symbol: { type: "text", color: "#FFFFFF", font: { size: 11, weight: "bold" }, haloColor: [16, 25, 43, 0.9], haloSize: 1.2 } }],
    labelsVisible: true,
  },
}, items);

export async function aktiviere(view, records, ctx) {
  satz = new Satz(ctx);
  const basis = ctx.basisEbene(0.3); if (basis) satz.add(basis);
  const items = startItems(records);
  bin4 = binLayer(satz, items, 4, 0, 2_000_000);       // sichtbar bei Maßstab > 1:2 Mio.
  bin5 = binLayer(satz, items, 5, 2_000_000, STUFE_ZUG); // 1:2 Mio. bis 1:1 Mio.
  kapseln = kapselEbene(satz, items);
}
export function aktualisiere(records, fokus) { const items = zugItems(records, fokus); bin4?.update(items); bin5?.update(items); kapseln?.update(items); }
export function deaktiviere() { satz?.entferne(); satz = bin4 = bin5 = kapseln = null; }
export const klickEbenen = () => [kapseln?.layer, bin5?.layer, bin4?.layer].filter(Boolean);
export { farbVariable };
