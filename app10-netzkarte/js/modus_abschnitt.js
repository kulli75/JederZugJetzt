// Modus 3 – Abschnitts-Netz: Abschnitte (letzter → nächster Halt) werden entlang des Layers „Streckennetz“ geführt (kürzester Weg zwischen den
// Betriebsstellen), je Netzkante nach Ø Verspätung der nutzenden Züge gefärbt, Breite nach Zugzahl. Ohne Netzgraph (Test, Ladefehler, Ladezeit)
// bleibt der bisherige Rückfall: gerade Verbindungen zwischen geschätzten Halten, GESTRICHELT und als „nicht auf dem Netz verortet“ benannt.
// Der tatsächliche Fahrweg kann vom kürzesten Weg abweichen.
import { FELDER_ABSCHNITT, FELDER_HALT, BLOOM_NETZ, BLOOM_PUNKTE, STUFE_ZUG, abschnittItems, abschnittRenderer, abschnittRendererGerade, haltLabels, haltRenderer, halteItems, zugItems, fokusRecords } from "./ebenen.js";
import { Satz, kapselEbene, startItems } from "./modus_hilfe.js";
import { diagnoseText } from "./netz_abschnitte.js";

export const info = {
  id: "abschnitt", name: "Abschnitts-Netz", kurz: "Abschnitte auf dem Streckennetz",
  hinweis: "Abschnitte folgen dem Streckennetz (kürzester Weg zwischen Betriebsstellen); tatsächlicher Fahrweg kann abweichen. Gestrichelt = gerade Verbindung, nicht auf dem Netz verortet. Orange/Rot = Ø Verspätung.",
};
let satz = null, verb = null, gerade = null, halte = null, kapseln = null;

export async function aktiviere(view, records, ctx) {
  satz = new Satz(ctx);
  const basis = ctx.basisEbene(0.35); if (basis) satz.add(basis);
  const leer = [];
  verb = satz.sync({ title: "Abschnitte (Streckennetz)", geometryType: "polyline", felder: FELDER_ABSCHNITT, renderer: abschnittRenderer(), effect: BLOOM_NETZ }, leer);
  gerade = satz.sync({ title: "Abschnitte (gerade Verbindung, nicht auf dem Netz)", geometryType: "polyline", felder: FELDER_ABSCHNITT, renderer: abschnittRendererGerade() }, leer);
  halte = satz.sync({ title: "Halte", geometryType: "point", felder: FELDER_HALT, renderer: haltRenderer(true), effect: BLOOM_PUNKTE, labelingInfo: haltLabels(), labelsVisible: true }, leer);
  kapseln = kapselEbene(satz, startItems(records), { size: 13, minScale: STUFE_ZUG });
}

let letzteDiag = "";
export function aktualisiere(records, fokus, ctx) {
  const netz = ctx.netz(fokusRecords(records, fokus)), z = ctx.abb; // Filter: nur Abschnitte der Fokus-Züge
  let netzItems = [], geradeItems = abschnittItems(netz), halteNetz = netz, text, diag = "";
  if (z.status === "bereit" && z.abbildung) {
    try {
      const r = z.abbildung.abbilden(netz), s = r.stats;
      netzItems = r.netzItems; halteNetz = { halte: r.halte };
      // Nicht verortete Abschnitte (gerade Rückfall-Linien) standardmäßig NICHT zeichnen; der Zähler bleibt im Text.
      geradeItems = ctx.optionen?.zeigeUnverortet ? abschnittItems({ abschnitte: r.geradeItems }) : [];
      text = `${s.abschnitteNetz} von ${s.abschnitteNetz + s.abschnitteGerade} Abschnitten auf dem Netz, ${s.abschnitteGerade} nicht verortet${ctx.optionen?.zeigeUnverortet ? " (gerade, gestrichelt dargestellt)" : " (ausgeblendet)"}.`;
      diag = diagnoseText(s); window.__abbStats = s; // Testhaken (Diagnose), keine Funktion
      const roh = JSON.stringify({ g: s.gruende, a: [s.abschnitteNetz, s.abschnitteGerade], h: [s.name, s.fuzzy, s.raum, s.netz, s.schaetzung, s.ohne] });
      if (roh !== letzteDiag) { letzteDiag = roh; console.info("[netz] Abbildung", JSON.stringify(s)); }
    } catch (e) { console.warn("[abschnitt] Abbildung", e); text = "Abbildung auf das Netz fehlgeschlagen, Rückfall: gerade Verbindungen (gestrichelt)."; }
  } else if (z.status === "laedt") text = z.text || "Streckennetz wird geladen … bis dahin gerade Verbindungen (gestrichelt).";
  else if (z.status === "fehler") text = (z.text || "Streckennetz nicht ladbar") + " – gerade Verbindungen (gestrichelt), nicht auf dem Netz verortet.";
  else text = "Kein Streckennetz geladen – gerade Verbindungen (gestrichelt), nicht auf dem Netz verortet.";
  ctx.meldung?.(text, diag);
  verb?.update(netzItems); gerade?.update(geradeItems); halte?.update(halteItems(halteNetz)); kapseln?.update(zugItems(records, fokus));
}export function deaktiviere() { satz?.entferne(); satz = verb = gerade = halte = kapseln = null; }
export const klickEbenen = () => [kapseln?.layer].filter(Boolean);


