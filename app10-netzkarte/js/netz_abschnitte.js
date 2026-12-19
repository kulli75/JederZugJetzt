// Abschnitte auf das Streckennetz abbilden: Halt → Betriebsstelle → Netzknoten, kürzester Weg je Abschnitt, Aggregation je Kante.
// Keine Karten-Abhängigkeit. Zustand (Zuordnungen, Wege) wird zwischengespeichert; neu berechnet wird nur, was neu auftaucht.
// ANNAHME (im UI so benannt): kürzester Weg zwischen den Betriebsstellen; der tatsächliche Fahrweg kann abweichen.
import { S0, S1, hatWert } from "./tools.js";
import { distM, kuerzesterWeg, normName, schnappe } from "./netz_graph.js";

const farbeAus = (min) => (min == null ? "unsicher" : min * 60 < S0 ? "ok" : min * 60 < S1 ? "leicht" : "stark");
const breiteStufe = (n) => (n < 3 ? 1 : n < 8 ? 4 : n < 20 ? 8 : 14); // Stufen passend zum Größen-Renderer (n-Stützwerte 1/4/12)

/**
 * @param {object} g  Graph (baueGraph)
 * @param {Array<{lon:number,lat:number,namen:Object<string,string>}>} betriebsstellen  Punkte mit allen Textattributen, die als Namenskandidaten taugen ([] erlaubt)
 * @param {{raumM?:number,nameMaxM?:number,snapM?:number,mindestRate?:number}} opt
 */
export class Abbildung {
  constructor(g, betriebsstellen = [], opt = {}) {
    this.g = g; this.bst = betriebsstellen;
    this.raumM = opt.raumM ?? 3000;        // räumliches Schnappen Halt → Betriebsstelle
    this.nameMaxM = opt.nameMaxM ?? 15000; // Namenstreffer muss höchstens so weit von der geschätzten Haltposition liegen (Plausibilität)
    this.snapM = opt.snapM ?? 2000;        // Betriebsstelle → Netzknoten
    this.mindestRate = opt.mindestRate ?? 0.3; // Namensfeld gilt als erkannt, wenn so viele Halte per Namen gefunden werden
    this.felder = [...new Set(betriebsstellen.flatMap((b) => Object.keys(b.namen || {})))];
    this.feld = null; this.feldRate = {}; this.namenIndex = null;
    this.zuordnung = new Map(); // haltName → {knoten, lon, lat, quelle:"name"|"raum"|"schaetzung", bst, abstandM} | null
    this.wege = new Map();      // "a|b" → Weg | null
    this.stats = { halte: 0, name: 0, raum: 0, schaetzung: 0, ohne: 0, abschnitteNetz: 0, abschnitteGerade: 0, ohneWeg: 0 };
  }

  /** Wählt aus den Textfeldern der Betriebsstellen dasjenige, das die meisten Halte (plausibel, nahe) per Namen trifft. */
  waehleNamensfeld(halte) {
    this.feld = null; this.feldRate = {}; this.namenIndex = null;
    if (!this.bst.length || halte.length < 5) return;
    let besteRate = 0;
    for (const f of this.felder) {
      const idx = new Map();
      for (const b of this.bst) { const k = normName(b.namen?.[f]); if (k) (idx.get(k) || idx.set(k, []).get(k)).push(b); }
      let tr = 0;
      for (const h of halte) { if (this._naechster(idx.get(normName(h.name)), h, this.nameMaxM)) tr++; }
      const rate = tr / halte.length; this.feldRate[f] = Math.round(rate * 100) / 100;
      if (rate > besteRate) { besteRate = rate; this.feld = f; this.namenIndex = idx; }
    }
    if (besteRate < this.mindestRate) { this.feld = null; this.namenIndex = null; } // nicht plausibel → nur räumlich
  }

  _naechster(liste, h, maxM) {
    let best = null, bd = Infinity;
    for (const b of liste || []) { const d = distM(b.lon, b.lat, h.lon, h.lat); if (d < bd) { bd = d; best = b; } }
    return best && bd <= maxM ? { b: best, d: bd } : null;
  }

  _raeumlich(h) {
    let best = null, bd = this.raumM; // einfache Suche, nur für neue Halte (danach gecacht)
    for (const b of this.bst) { if (Math.abs(b.lat - h.lat) > this.raumM / 110_000) continue; const d = distM(b.lon, b.lat, h.lon, h.lat); if (d <= bd) { bd = d; best = b; } }
    return best ? { b: best, d: bd } : null;
  }

  /** Ordnet einen Halt (mit geschätzter Position) einem Netzknoten zu. */
  ordneHalt(h) {
    if (this.zuordnung.has(h.name)) return this.zuordnung.get(h.name);
    let treffer = null, quelle = null;
    if (this.namenIndex) { treffer = this._naechster(this.namenIndex.get(normName(h.name)), h, this.nameMaxM); if (treffer) quelle = "name"; }
    if (!treffer && this.bst.length) { treffer = this._raeumlich(h); if (treffer) quelle = "raum"; }
    let ziel = null;
    if (treffer) {
      const s = schnappe(this.g, treffer.b.lon, treffer.b.lat, this.snapM);
      if (s) ziel = { knoten: s.knoten, lon: treffer.b.lon, lat: treffer.b.lat, quelle, bst: treffer.b.namen?.[this.feld] ?? null, abstandM: Math.round(treffer.d) };
    } else if (!this.bst.length) { // ganz ohne Betriebsstellen: geschätzte Position direkt auf das Netz schnappen
      const s = schnappe(this.g, h.lon, h.lat, this.raumM);
      if (s) ziel = { knoten: s.knoten, lon: this.g.lon[s.knoten], lat: this.g.lat[s.knoten], quelle: "schaetzung", bst: null, abstandM: Math.round(s.abstandM) };
    }
    this.zuordnung.set(h.name, ziel);
    return ziel;
  }

  _weg(a, b) {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!this.wege.has(k)) this.wege.set(k, kuerzesterWeg(this.g, a, b));
    return this.wege.get(k);
  }

  /**
   * @param {{halte:Array, abschnitte:Array}} netz  aus baueNetz(records)
   * @returns {{ netzItems:Array, geradeItems:Array, halte:Array, stats:object }}
   *   netzItems: Mehrfach-Polylinien je (Farbe, Breitenstufe), Aggregation je Netzkante
   *   geradeItems: Abschnitte ohne Netzpfad (gerade, gestrichelt dargestellt)
   *   halte: Halte mit Position der Betriebsstelle, wo zugeordnet
   */
  abbilden(netz) {
    // Namensfeld einmalig bestimmen (sobald genügend Halte vorliegen)
    if (this.feld === null && this._feldGeprueft !== true && netz.halte.length >= 5) { this.waehleNamensfeld(netz.halte); this._feldGeprueft = true; }
    const st = { halte: netz.halte.length, name: 0, raum: 0, schaetzung: 0, ohne: 0, abschnitteNetz: 0, abschnitteGerade: 0, ohneWeg: 0, kanten: 0, mittlereLaengenfaktor: null };
    const halte = netz.halte.map((h) => {
      const z = this.ordneHalt(h);
      if (!z) { st.ohne++; return { ...h, verortet: false }; }
      st[z.quelle]++;
      return { ...h, lon: z.lon, lat: z.lat, verortet: true, quelle: z.quelle };
    });
    const seg = new Map(); // Segment-ID → { n, sd, nd }
    const gerade = [];
    let faktorSumme = 0;
    for (const a of netz.abschnitte) {
      const za = this.ordneHalt({ name: a.von, lon: a.a.lon, lat: a.a.lat }), zb = this.ordneHalt({ name: a.nach, lon: a.b.lon, lat: a.b.lat });
      const weg = za && zb && za.knoten !== zb.knoten ? this._weg(za.knoten, zb.knoten) : null;
      if (!weg) { st.abschnitteGerade++; if (za && zb && za.knoten !== zb.knoten) st.ohneWeg++; gerade.push(a); continue; }
      st.abschnitteNetz++;
      const luft = distM(a.a.lon, a.a.lat, a.b.lon, a.b.lat) || 1; faktorSumme += weg.laengeM / Math.max(luft, 1);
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
      const gr = gruppen.get(k) || { farbe, n: b, pfade: [] };
      const A = this.g.segA[s], B = this.g.segB[s];
      gr.pfade.push([[this.g.lon[A], this.g.lat[A]], [this.g.lon[B], this.g.lat[B]]]);
      gruppen.set(k, gr);
    }
    const netzItems = [...gruppen.values()].map((gr) => ({
      key: `netz|${gr.farbe}|${gr.n}`, geometry: { type: "polyline", paths: gr.pfade, spatialReference: { wkid: 4326 } },
      attributes: { von: "Streckennetz", nach: "", n: gr.n, avg_min: null, farbe: gr.farbe, modus: "netz" },
    }));
    st.kanten = seg.size; st.mittlereLaengenfaktor = st.abschnitteNetz ? Math.round((faktorSumme / st.abschnitteNetz) * 100) / 100 : null;
    st.namensfeld = this.feld; st.feldRate = this.feldRate; st.bstZahl = this.bst.length;
    this.stats = st;
    return { netzItems, geradeItems: gerade, halte, stats: st };
  }
}

