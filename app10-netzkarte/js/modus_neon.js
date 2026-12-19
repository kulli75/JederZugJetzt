// Modus 1 – Neon-Netz (Standard): leuchtende Netzlinien, Knoten (geschätzte Halte), Cluster (4 Mio. bis 1 Mio.), Kapseln in Fahrtrichtung (ab 1 Mio.).
import { FELDER_ABSCHNITT, FELDER_HALT, BLOOM_NETZ, BLOOM_PUNKTE, NETZ_SYMBOL, abschnittItems, haltLabels, haltRenderer, halteItems, zugItems, fokusRecords } from "./ebenen.js";
import { Satz, clusterEbene, kapselEbene, startItems } from "./modus_hilfe.js";

export const info = {
  id: "neon", name: "Neon-Netz", kurz: "Netz · Knoten · Cluster · Kapseln",
  hinweis: "Landesüberblick: Netz und Cluster, darunter Knoten (Betriebsstellen; ohne Web Map geschätzte Halte). Ab etwa 1:1 Mio. einzelne Züge als Kapseln in Fahrtrichtung.",
};
let satz = null, verb = null, halte = null, cluster = null, kapseln = null;

export async function aktiviere(view, records, ctx) {
  satz = new Satz(ctx);
  const netz = ctx.netz(records), basis = ctx.basisEbene(1);
  if (basis) satz.add(basis);
  else verb = satz.sync({ title: "Verbindungen (abgeleitet, keine Gleise)", geometryType: "polyline", felder: FELDER_ABSCHNITT, renderer: { type: "simple", symbol: NETZ_SYMBOL }, effect: BLOOM_NETZ }, abschnittItems(netz));
  const knoten = ctx.knotenEbene();
  if (knoten) satz.add(knoten); // echte Betriebsstellen als leuchtende Knoten
  else halte = satz.sync({ title: "Halte (geschätzt)", geometryType: "point", felder: FELDER_HALT, renderer: haltRenderer(), effect: BLOOM_PUNKTE, minScale: 3_000_000, labelingInfo: haltLabels(), labelsVisible: true }, halteItems(netz));
  const items = startItems(records);
  cluster = clusterEbene(satz, items, { minScale: 0 }); // auch im Landesüberblick geclustert
  kapseln = kapselEbene(satz, items);
}
export function aktualisiere(records, fokus, ctx) {
  const netz = ctx.netz(fokusRecords(records, fokus)), items = zugItems(records, fokus); // Filter: Verbindungen/Halte nur der Fokus-Züge
  verb?.update(abschnittItems(netz)); halte?.update(halteItems(netz)); cluster?.update(items); kapseln?.update(items);
}
export function deaktiviere() { satz?.entferne(); satz = verb = halte = cluster = kapseln = null; }
export const klickEbenen = () => [kapseln?.layer, cluster?.layer].filter(Boolean);

