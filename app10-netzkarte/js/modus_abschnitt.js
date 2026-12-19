// Modus 3 – Abschnitts-Netz: Verbindungen (letzter → nächster Halt) nach Ø Verspätung gefärbt, Breite nach Zahl der Züge, auffällige Halte glühen.
// WICHTIG: Die Färbung hängt an den Verbindungen zwischen geschätzten Halten. Eine Zuordnung Zug → DB_Netz-Strecke ist NICHT belegt;
// die echten Netzlinien dienen nur als Untergrund (falls geladen).
import { FELDER_ABSCHNITT, FELDER_HALT, BLOOM_NETZ, BLOOM_PUNKTE, STUFE_ZUG, abschnittItems, abschnittRenderer, haltLabels, haltRenderer, halteItems, zugItems } from "./ebenen.js";
import { Satz, kapselEbene, startItems } from "./modus_hilfe.js";

export const info = {
  id: "abschnitt", name: "Abschnitts-Netz", kurz: "Verbindungen nach Verspätung",
  hinweis: "Farbe und Breite gehören zu Verbindungen zwischen geschätzten Halten (keine Gleisgeometrie, keine Zuordnung zu DB_Netz-Strecken). Orange/Rot = Ø Verspätung des Abschnitts.",
};
let satz = null, verb = null, halte = null, kapseln = null;

export async function aktiviere(view, records, ctx) {
  satz = new Satz(ctx);
  const netz = ctx.netz(records), basis = ctx.basisEbene(0.4); if (basis) satz.add(basis);
  verb = satz.sync({ title: "Abschnitte (Verbindungen)", geometryType: "polyline", felder: FELDER_ABSCHNITT, renderer: abschnittRenderer(), effect: BLOOM_NETZ }, abschnittItems(netz));
  halte = satz.sync({ title: "Halte (geschätzt)", geometryType: "point", felder: FELDER_HALT, renderer: haltRenderer(true), effect: BLOOM_PUNKTE, labelingInfo: haltLabels(), labelsVisible: true }, halteItems(netz));
  kapseln = kapselEbene(satz, startItems(records), { size: 13, minScale: STUFE_ZUG });
}
export function aktualisiere(records, fokus, ctx) { const netz = ctx.netz(records); verb?.update(abschnittItems(netz)); halte?.update(halteItems(netz)); kapseln?.update(zugItems(records, fokus)); }
export function deaktiviere() { satz?.entferne(); satz = verb = halte = kapseln = null; }
export const klickEbenen = () => [kapseln?.layer].filter(Boolean);
