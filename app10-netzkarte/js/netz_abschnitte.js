// Abschnitte auf das Streckennetz abbilden: Halt → Betriebsstelle → Netzknoten, kürzester Weg je Abschnitt, Aggregation je Kante.
// Keine Karten-Abhängigkeit. Zustand (Zuordnungen, Wege) wird zwischengespeichert; neu berechnet wird nur, was neu auftaucht.
// ANNAHME (im UI so benannt): kürzester Weg zwischen den Betriebsstellen; der tatsächliche Fahrweg kann abweichen.
//
// Zuordnung eines Halts, in dieser Reihenfolge (Quelle wird je Halt gemerkt und in der Diagnose gezählt):
//   name      Betriebsstelle per normalisiertem Namen (Textfeld mit bester Trefferquote), ≤ 15 km von der Haltposition
//   fuzzy     Betriebsstelle per Namensähnlichkeit (≥ 0,75), ≤ 10 km von der Haltposition
//   raum      nächste Betriebsstelle ≤ 3 km von der (stabilen) Haltposition
//   netz      nächster Netzknoten ≤ 5 km von der Haltposition (ohne Betriebsstelle)
//   schaetzung  ohne Betriebsstellen-Layer: Netzknoten ≤ 3 km
import { S0, S1 } from "./tools.js";
import { aehnlichkeit, berechneKomponenten, distM, kuerzesterWeg, normName, schnappe, verbindeKomponenten } from "./netz_graph.js";

const farbeAus = (min) => (min == null ? "unsicher" : min * 60 < S0 ? "ok" : min * 60 < S1 ? "leicht" : "stark");
const breiteStufe = (n) => (n < 3 ? 1 : n < 8 ? 4 : n < 20 ? 8 : 14); // Stufen passend zum Größen-Renderer (n-Stützwerte 1/4/12)
const ZELLE = 0.15; // Grad, Raster für die Betriebsstellen-Suche (≈ 16 km Breite, ≈ 10 km Länge bei 51°)

export class Abbildung {
  /**
   * @param {object} g  Graph (baueGraph)
   * @param {Array<{lon:number,lat:number,namen:Object<string,string>}>} betriebsstellen  Punkte mit Textattributen als Namenskandidaten ([] erlaubt)
   */
  constructor(g, betriebsstellen = [], opt = {}) {
    this.g = g; this.bst = betriebsstellen;
    this.raumM = opt.raumM ?? 3000; this.netzM = opt.netzM ?? 5000; this.nameMaxM = opt.nameMaxM ?? 15000; this.fuzzyMaxM = opt.fuzzyMaxM ?? 10000;
    this.snapM = opt.snapM ?? 2000; this.mindestRate = opt.mindestRate ?? 0.3; this.fuzzyMin = opt.fuzzyMin ?? 0.75;
    this.felder = [...new Set(betriebsstellen.flatMap((b) => Object.keys(b.namen || {})))];
    this.feld = null; this.feldRate = {}; this._feldGeprueft = false;
    this.raster = new Map();
    for (const b of betriebsstellen) { const k = this._zelle(b.lon, b.lat); (this.raster.get(k) || this.raster.set(k, []).get(k)).push(b); }
    this.zuordnung = new Map(); // haltName → { lon, lat, ziel | null, grund }
    this.wege = new Map();      // "a|b" → Weg | null
    this.verbunden = false; this.verbindung = null;
    this.komponenten = berechneKomponenten(g).anzahl;
    this.stats = {};
  }

  _zelle(lon, lat) { return `${Math.floor(lon / ZELLE)}|${Math.floor(lat / ZELLE)}`; }
  /** Alle Betriebsstellen innerhalb radiusM (aus dem Raster), mit Abstand. */
  _nah(lon, lat, radiusM) {
    const r = Math.max(1, Math.ceil(radiusM / 10_000)), cx = Math.floor(lon / ZELLE), cy = Math.floor(lat / ZELLE), aus = [];
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (const s of this.raster.get(`${cx + a}|${cy + b}`) || []) { const d = distM(s.lon, s.lat, lon, lat); if (d <= radiusM) aus.push({ b: s, d }); }
    return aus;
  }
  _norm(b, f) { b._n = b._n || {}; return (b._n[f] ??= normName(b.namen?.[f])); }

  /** Gibt für einen Halt den besten Namenstreffer {b, d, art:"name"|"fuzzy"} oder null. Mehrdeutige Treffer werden räumlich aufgelöst. */
  _nameTreffer(h, f) {
    const n = normName(h.name); if (!n || !f) return null;
    let best = null, fuzzy = null;
    for (const c of this._nah(h.lon, h.lat, Math.max(this.nameMaxM, this.fuzzyMaxM))) {
      const bn = this._norm(c.b, f); if (!bn) continue;
      if (bn === n) { if (c.d <= this.nameMaxM && (!best || c.d < best.d)) best = { ...c, art: "name" }; continue; }
      if (c.d > this.fuzzyMaxM) continue;
      const s = aehnlichkeit(n, bn);
      if (s >= this.fuzzyMin && (!fuzzy || s > fuzzy.s || (s === fuzzy.s && c.d < fuzzy.d))) fuzzy = { ...c, s, art: "fuzzy" };
    }
    return best || fuzzy;
  }

  /** Wählt das Textfeld der Betriebsstellen mit der besten Trefferquote (Name oder Fuzzy). Nicht plausibel (< 30 %) → kein Namensabgleich. */
  waehleNamensfeld(halte) {
    this.feld = null; this.feldRate = {};
    if (!this.bst.length || halte.length < 5) return;
    let beste = 0;
    for (const f of this.felder) {
      let tr = 0; for (const h of halte) if (this._nameTreffer(h, f)) tr++;
      const rate = tr / halte.length; this.feldRate[f] = Math.round(rate * 100) / 100;
      if (rate > beste) { beste = rate; this.feld = f; }
    }
    if (beste < this.mindestRate) this.feld = null;
  }

  /** Ordnet einen Halt (mit stabiler Position) einem Netzknoten zu. Ergebnis wird gemerkt, bei Positionssprung > 1 km neu bestimmt. */
  ordneHalt(h) {
    const alt = this.zuordnung.get(h.name);
    if (alt && distM(alt.lon, alt.lat, h.lon, h.lat) <= 1000) return alt.ziel;
    let ziel = null, grund = "Halt unbekannt";
    let treffer = null;
    if (this.feld) treffer = this._nameTreffer(h, this.feld);
    if (!treffer && this.bst.length) { let b = null; for (const c of this._nah(h.lon, h.lat, this.raumM)) if (!b || c.d < b.d) b = { ...c, art: "raum" }; treffer = b; }
    if (treffer) {
      const s = schnappe(this.g, treffer.b.lon, treffer.b.lat, this.snapM);
      if (s) ziel = { knoten: s.knoten, lon: treffer.b.lon, lat: treffer.b.lat, quelle: treffer.art, bst: treffer.b.namen?.[this.feld] ?? null, abstandM: Math.round(treffer.d) };
    }
    if (!ziel) { // Netz-Schnappen auf die stabile Haltposition (ohne Betriebsstelle)
      const s = schnappe(this.g, h.lon, h.lat, this.bst.length ? this.netzM : this.raumM);
      if (s) ziel = { knoten: s.knoten, lon: this.g.lon[s.knoten], lat: this.g.lat[s.knoten], quelle: this.bst.length ? "netz" : "schaetzung", bst: null, abstandM: Math.round(s.abstandM) };
    }
    this.zuordnung.set(h.name, { lon: h.lon, lat: h.lat, ziel, grund: ziel ? null : grund });
    return ziel;
  }

  _weg(a, b) {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!this.wege.has(k)) this.wege.set(k, kuerzesterWeg(this.g, a, b));
    return this.wege.get(k);
  }
  _wegOderNull(za, zb) { return za && zb && za.knoten !== zb.knoten ? this._weg(za.knoten, zb.knoten) : null; }

  /** Nächste Betriebsstelle zu einem Halt (beliebiger Abstand, nur für Beispiele der Diagnose). */
  _naechsteBst(h) {
    let best = null; for (const b of this.bst) { const d = distM(b.lon, b.lat, h.lon, h.lat); if (!best || d < best.d) best = { b, d }; }
    return best ? { name: (this.feld ? best.b.namen?.[this.feld] : Object.values(best.b.namen || {})[0]) ?? "(ohne Namen)", abstandM: Math.round(best.d) } : null;
  }

  /**
   * @param {{halte:Array, abschnitte:Array}} netz  aus baueNetz(records) (stabile Haltpositionen)
   * @returns {{ netzItems:Array, geradeItems:Array, halte:Array, stats:object }}
   */
  abbilden(netz) {
    if (!this._feldGeprueft && netz.halte.length >= 5) { this.waehleNamensfeld(netz.halte); this._feldGeprueft = true; }
    const st = { halte: netz.halte.length, name: 0, fuzzy: 0, raum: 0, netz: 0, schaetzung: 0, ohne: 0, abschnitteNetz: 0, abschnitteGerade: 0,
      gruende: { haltUnbekannt: 0, wegFehlt: 0, zuLang: 0 }, beispiele: [], kanten: 0, mittlererUmwegfaktor: null, komponenten: this.komponenten, verbindung: this.verbindung };
    const halte = netz.halte.map((h) => {
      const z = this.ordneHalt(h);
      if (!z) { st.ohne++; return { ...h, verortet: false }; }
      st[z.quelle]++;
      return { ...h, lon: z.lon, lat: z.lat, verortet: true, quelle: z.quelle };
    });
    // Wege bestimmen; fehlt ein Weg, einmalig nahe Teilnetze (≤ 50 m) verbinden und die Fehlschläge wiederholen
    const wegeJe = (netz.abschnitte).map((a) => {
      const za = this.ordneHalt({ name: a.von, lon: a.a.lon, lat: a.a.lat }), zb = this.ordneHalt({ name: a.nach, lon: a.b.lon, lat: a.b.lat });
      return { a, za, zb, weg: this._wegOderNull(za, zb) };
    });
    if (!this.verbunden && wegeJe.some((w) => w.za && w.zb && w.za.knoten !== w.zb.knoten && !w.weg)) {
      this.verbunden = true; this.verbindung = verbindeKomponenten(this.g, 50); this.komponenten = this.verbindung.nachher; st.komponenten = this.komponenten; st.verbindung = this.verbindung;
      for (const [k, v] of this.wege) if (v === null) this.wege.delete(k);
      for (const w of wegeJe) if (!w.weg) w.weg = this._wegOderNull(w.za, w.zb);
    }
    const seg = new Map(), gerade = []; let faktorSumme = 0;
    const kompId = this.g.komp?.id;
    for (const { a, za, zb, weg } of wegeJe) {
      if (!weg) {
        st.abschnitteGerade++; gerade.push(a);
        let grund = "haltUnbekannt";
        if (za && zb) grund = za.knoten === zb.knoten ? "haltUnbekannt" : (kompId && kompId[za.knoten] !== kompId[zb.knoten] ? "wegFehlt" : "zuLang");
        st.gruende[grund]++;
        if (st.beispiele.length < 10 && (grund !== "haltUnbekannt" || !(za && zb))) {
          const fehlt = !za ? { name: a.von, a: a.a } : !zb ? { name: a.nach, a: a.b } : null;
          if (fehlt) { const nb = this._naechsteBst({ lon: fehlt.a.lon, lat: fehlt.a.lat }); st.beispiele.push({ grund: "Halt unbekannt", halt: fehlt.name, naechsteBetriebsstelle: nb?.name ?? "–", abstandM: nb?.abstandM ?? null }); }
          else st.beispiele.push({ grund: grund === "wegFehlt" ? "Weg fehlt (getrennte Teilnetze)" : "Weg zu lang", abschnitt: `${a.von} → ${a.nach}`, luftlinieKm: Math.round(distM(a.a.lon, a.a.lat, a.b.lon, a.b.lat) / 100) / 10 });
        }
        continue;
      }
      st.abschnitteNetz++;
      faktorSumme += weg.laengeM / Math.max(distM(a.a.lon, a.a.lat, a.b.lon, a.b.lat), 1);
      const mittel = a.avgMin == null ? null : a.avgMin * 60;
      for (const s of weg.segmente) {
        const e = seg.get(s) || { n: 0, sd: 0, nd: 0 };
        e.n += a.n; if (mittel != null) { e.sd += mittel * a.n; e.nd += a.n; }
        seg.set(s, e);
      }
    }
    // Aggregation je Kante, dann Gruppierung (Farbe × Breitenstufe) zu Mehrfach-Polylinien: wenige Features, nichts doppelt gemalt
    const gruppen = new Map();
    for (const [s, e] of seg) {
      const farbe = farbeAus(e.nd ? e.sd / e.nd / 60 : null), b = breiteStufe(e.n), k = `${farbe}|${b}`;
      const gr = gruppen.get(k) || { farbe, n: b, pfade: [] }, A = this.g.segA[s], B = this.g.segB[s];
      gr.pfade.push([[this.g.lon[A], this.g.lat[A]], [this.g.lon[B], this.g.lat[B]]]);
      gruppen.set(k, gr);
    }
    const netzItems = [...gruppen.values()].map((gr) => ({
      key: `netz|${gr.farbe}|${gr.n}`, geometry: { type: "polyline", paths: gr.pfade, spatialReference: { wkid: 4326 } },
      attributes: { von: "Streckennetz", nach: "", n: gr.n, avg_min: null, farbe: gr.farbe, modus: "netz" },
    }));
    st.kanten = seg.size; st.mittlererUmwegfaktor = st.abschnitteNetz ? Math.round((faktorSumme / st.abschnitteNetz) * 100) / 100 : null;
    // Beispiele nicht verorteter Halte (Haltname, nächste Betriebsstelle, Abstand) auffüllen
    if (st.beispiele.length < 10) for (const h of netz.halte) {
      if (st.beispiele.length >= 10) break;
      if (this.zuordnung.get(h.name)?.ziel) continue;
      const nb = this._naechsteBst(h); st.beispiele.push({ grund: "Halt unbekannt", halt: h.name, naechsteBetriebsstelle: nb?.name ?? "–", abstandM: nb?.abstandM ?? null });
    }
    st.namensfeld = this.feld; st.feldRate = this.feldRate; st.bstZahl = this.bst.length;
    st.posQuellen = netz.posQuellen || null;
    this.stats = st;
    return { netzItems, geradeItems: gerade, halte, stats: st };
  }
}

/** Mehrzeiliger Diagnosetext (Panel) aus den Statistiken von Abbildung.abbilden. */
export function diagnoseText(s) {
  const z = [];
  z.push(`Abschnitte: ${s.abschnitteNetz} auf dem Netz, ${s.abschnitteGerade} nicht verortet (Halt unbekannt ${s.gruende.haltUnbekannt} · Weg fehlt ${s.gruende.wegFehlt} · zu lang ${s.gruende.zuLang}).`);
  z.push(`Halte (${s.halte}): ${s.name} per Name, ${s.fuzzy} per Namensähnlichkeit, ${s.raum} räumlich zur Betriebsstelle, ${s.netz + s.schaetzung} direkt auf das Netz, ${s.ohne} nicht verortet.`);
  z.push(`Namensfeld: ${s.namensfeld ?? "keines plausibel"}${s.feldRate && Object.keys(s.feldRate).length ? " (Trefferquoten " + Object.entries(s.feldRate).map(([k, v]) => `${k} ${v}`).join(", ") + ")" : ""} · Betriebsstellen: ${s.bstZahl}.`);
  z.push(`Netz: ${s.kanten} genutzte Kanten, ${s.komponenten} Teilnetz(e)${s.verbindung ? `, ${s.verbindung.neueKanten} Lücken ≤ 50 m verbunden (${s.verbindung.vorher}→${s.verbindung.nachher})` : ""}, mittlerer Umwegfaktor ${s.mittlererUmwegfaktor ?? "–"}.`);
  if (s.posQuellen) z.push(`Haltpositionen: ${s.posQuellen.layer} aus Zug-Layer-Koordinaten, ${s.posQuellen.haelt} aus haltenden Zügen, ${s.posQuellen.median} Median aller Züge (geschätzt).`);
  if (s.beispiele.length) z.push("Beispiele:\n" + s.beispiele.map((b) => b.halt ? `· ${b.grund}: ${b.halt} – nächste Betriebsstelle ${b.naechsteBetriebsstelle} (${b.abstandM ?? "?"} m)` : `· ${b.grund}: ${b.abschnitt} (${b.luftlinieKm} km Luftlinie)`).join("\n"));
  return z.join("\n");
}
