// Netzgraph aus Polylinien (lon/lat, WGS84): Knotenverschmelzung, Schnappen, kürzester Weg (Dijkstra mit Heap), Namensnormalisierung.
// Reine Funktionen ohne Abhängigkeit von Karte oder Browser, testbar (siehe README, Browser-Testseite).
// Der Graph besteht aus den Stützpunkten der Streckennetz-Geometrie. Er enthält KEINE Fahrplan- oder Gleisinformationen:
// ein kürzester Weg ist eine Annahme, der tatsächliche Fahrweg kann abweichen.

const M_LAT = 110_570, M_LON0 = 111_320; // Meter je Grad (Näherung, reicht für Nahbereich und Wegbegrenzung)
/** Entfernung in Metern (lokale ebene Näherung). */
export const distM = (lon1, lat1, lon2, lat2) => {
  const dx = (lon1 - lon2) * M_LON0 * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180), dy = (lat1 - lat2) * M_LAT;
  return Math.hypot(dx, dy);
};

/**
 * @param {Array<Array<[number,number]>>} polylinien  Liste von Pfaden, je Pfad Liste von [lon, lat]
 * @param {{verschmelzenM?: number}} opt  Knoten näher als verschmelzenM Meter werden zu einem Knoten (Standard 8 m)
 * @returns Graph { lon[], lat[], adj: Array<Array<{to,len,seg}>>, segA[], segB[], zahl:{knoten,segmente,polylinien,stuetzpunkte}, index }
 */
export function graphBauer(opt = {}) {
  const tol = opt.verschmelzenM ?? 8;
  const zellGrad = Math.max(tol, 1) / M_LAT; // Rasterzelle in Grad Breite; Länge wird über cos(lat) skaliert
  const lon = [], lat = [], adj = [], segA = [], segB = [];
  const raster = new Map();
  let stuetz = 0;
  const knoten = (x, y) => {
    const cy = Math.floor(y / zellGrad), cx = Math.floor((x * Math.cos(y * Math.PI / 180)) / zellGrad);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const lst = raster.get(`${cx + dx}|${cy + dy}`);
      if (!lst) continue;
      for (const i of lst) if (distM(lon[i], lat[i], x, y) <= tol) return i;
    }
    const id = lon.length; lon.push(x); lat.push(y); adj.push([]);
    const k = `${cx}|${cy}`; (raster.get(k) || raster.set(k, []).get(k)).push(id);
    return id;
  };
  const kanten = new Set();
  let zahlPoly = 0;
  const fuegeHinzu = (polylinien) => { for (const pfad of polylinien) {
    zahlPoly++;
    let vor = -1;
    for (const p of pfad) {
      if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      stuetz++;
      const k = knoten(p[0], p[1]);
      if (vor >= 0 && k !== vor) {
        const ek = vor < k ? `${vor}-${k}` : `${k}-${vor}`;
        if (!kanten.has(ek)) {
          kanten.add(ek);
          const seg = segA.length, len = distM(lon[vor], lat[vor], lon[k], lat[k]);
          segA.push(vor); segB.push(k); adj[vor].push({ to: k, len, seg }); adj[k].push({ to: vor, len, seg });
        }
      }
      vor = k;
    }
  } };
  const fertig = () => {
  const g = { lon, lat, adj, segA, segB, zahl: { knoten: lon.length, segmente: segA.length, polylinien: zahlPoly, stuetzpunkte: stuetz }, index: null };
  g.index = baueIndex(g);
  return g;
  };
  return { fuegeHinzu, fertig };
}
export function baueGraph(polylinien, opt = {}) { const b = graphBauer(opt); b.fuegeHinzu(polylinien); return b.fertig(); }

// Knotenindex für „nächster Knoten“ (Zellen von ca. 1 km)
const ZELL_M = 1000;
function baueIndex(g) {
  const dy = ZELL_M / M_LAT, m = new Map();
  for (let i = 0; i < g.lon.length; i++) {
    const cy = Math.floor(g.lat[i] / dy), cx = Math.floor((g.lon[i] * Math.cos(g.lat[i] * Math.PI / 180)) / dy), k = `${cx}|${cy}`;
    (m.get(k) || m.set(k, []).get(k)).push(i);
  }
  return { dy, m };
}

/** Nächster Knoten innerhalb maxM Metern oder null. @returns {{knoten:number, abstandM:number}|null} */
export function schnappe(g, x, y, maxM = 2000) {
  if (!g || !g.lon.length) return null;
  const { dy, m } = g.index, cy = Math.floor(y / dy), cx = Math.floor((x * Math.cos(y * Math.PI / 180)) / dy), r = Math.max(1, Math.ceil(maxM / ZELL_M));
  let best = -1, bd = Infinity;
  for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
    const lst = m.get(`${cx + a}|${cy + b}`); if (!lst) continue;
    for (const i of lst) { const d = distM(g.lon[i], g.lat[i], x, y); if (d < bd) { bd = d; best = i; } }
  }
  return best >= 0 && bd <= maxM ? { knoten: best, abstandM: bd } : null;
}

// ---------- Binärer Min-Heap (Priorität, Wert) ----------
class Heap {
  constructor() { this.p = []; this.v = []; }
  get size() { return this.p.length; }
  push(p, v) {
    let i = this.p.length; this.p.push(p); this.v.push(v);
    while (i > 0) { const q = (i - 1) >> 1; if (this.p[q] <= this.p[i]) break; this._tausch(i, q); i = q; }
  }
  pop() {
    const p0 = this.p[0], v0 = this.v[0], pl = this.p.pop(), vl = this.v.pop(), n = this.p.length;
    if (n) {
      this.p[0] = pl; this.v[0] = vl; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < n && this.p[l] < this.p[s]) s = l; if (r < n && this.p[r] < this.p[s]) s = r; if (s === i) break; this._tausch(i, s); i = s; }
    }
    return [p0, v0];
  }
  _tausch(a, b) { [this.p[a], this.p[b]] = [this.p[b], this.p[a]]; [this.v[a], this.v[b]] = [this.v[b], this.v[a]]; }
}

/**
 * Kürzester Weg zwischen zwei Knoten. Wegbegrenzung: Länge ≤ faktor × Luftlinie (Standard 2,2 ×, mindestens minM = 5 km, damit kurze Abschnitte Umwege dürfen).
 * @returns {{knoten:number[], segmente:number[], laengeM:number}|null}  null = kein Weg innerhalb der Grenze
 */
export function kuerzesterWeg(g, a, b, { faktor = 2.2, minM = 5000 } = {}) {
  if (a === b) return { knoten: [a], segmente: [], laengeM: 0 };
  const luft = distM(g.lon[a], g.lat[a], g.lon[b], g.lat[b]), limit = Math.max(luft * faktor, minM);
  const dist = new Map([[a, 0]]), vor = new Map(), heap = new Heap();
  heap.push(0, a);
  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > (dist.get(u) ?? Infinity)) continue;
    if (u === b) break;
    for (const e of g.adj[u]) {
      const nd = d + e.len;
      if (nd > limit || nd >= (dist.get(e.to) ?? Infinity)) continue;
      dist.set(e.to, nd); vor.set(e.to, { u, seg: e.seg }); heap.push(nd, e.to);
    }
  }
  if (!dist.has(b)) return null;
  const knoten = [b], segmente = [];
  for (let c = b; c !== a;) { const v = vor.get(c); segmente.push(v.seg); knoten.push(v.u); c = v.u; }
  return { knoten: knoten.reverse(), segmente: segmente.reverse(), laengeM: dist.get(b) };
}

/** Pfad als Liste von [lon, lat]. */
export const pfadKoordinaten = (g, weg) => weg.knoten.map((i) => [g.lon[i], g.lat[i]]);

// ---------- Namensabgleich ----------
/** Normalisiert Halt-/Betriebsstellennamen für den Vergleich: Umlaute, Klammern, Bahnhofs-Zusätze, Satzzeichen. */
export function normName(s) {
  if (s == null) return "";
  let t = String(s).toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/\([^)]*\)/g, " ")            // „Frankfurt (Main) Hbf“ → „frankfurt hbf“
    .replace(/\b(hauptbahnhof|hbf|bahnhof|bf|hp|haltepunkt|s-bahn|sbf)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  return t;
}

/** Index normalisierter Namen → Liste von Einträgen. Einträge: { name, lon, lat, ... } */
export function baueNamensIndex(eintraege, nameFn) {
  const m = new Map();
  for (const e of eintraege) { const k = normName(nameFn(e)); if (k) (m.get(k) || m.set(k, []).get(k)).push(e); }
  return m;
}


// ---------- Komponenten ----------
/** Komponenten-ID je Knoten (Union-Find) und Zahl der Komponenten. Ergebnis wird am Graphen gemerkt (g.komp) und mit verbindeKomponenten erneuert. */
export function berechneKomponenten(g) {
  const n = g.lon.length, p = new Int32Array(n).map((_, i) => i);
  const find = (x) => { while (p[x] !== x) { p[x] = p[p[x]]; x = p[x]; } return x; };
  for (let u = 0; u < n; u++) for (const e of g.adj[u]) { const a = find(u), b = find(e.to); if (a !== b) p[a] = b; }
  const id = new Int32Array(n), neu = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); if (!neu.has(r)) neu.set(r, neu.size); id[i] = neu.get(r); }
  g.komp = { id, anzahl: neu.size };
  return g.komp;
}

/**
 * Verbindet Teilnetze: Knoten verschiedener Komponenten, die höchstens abstandM (Standard 50 m) auseinanderliegen, erhalten eine Kante
 * (Lücken in den Netzdaten, z. B. an Blattstößen). Verändert den Graphen. @returns {{vorher:number, nachher:number, neueKanten:number}}
 */
export function verbindeKomponenten(g, abstandM = 50) {
  const vor = berechneKomponenten(g).anzahl; let neu = 0;
  const { dy, m } = g.index, id = g.komp.id, r = Math.max(1, Math.ceil(abstandM / ZELL_M));
  const gesehen = new Set();
  for (let i = 0; i < g.lon.length; i++) {
    const cy = Math.floor(g.lat[i] / dy), cx = Math.floor((g.lon[i] * Math.cos(g.lat[i] * Math.PI / 180)) / dy);
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      const lst = m.get(`${cx + a}|${cy + b}`); if (!lst) continue;
      for (const j of lst) {
        if (j <= i || id[j] === id[i]) continue;
        const d = distM(g.lon[i], g.lat[i], g.lon[j], g.lat[j]); if (d > abstandM) continue;
        const k = `${i}-${j}`; if (gesehen.has(k)) continue; gesehen.add(k);
        const seg = g.segA.length; g.segA.push(i); g.segB.push(j); g.adj[i].push({ to: j, len: d, seg }); g.adj[j].push({ to: i, len: d, seg }); neu++;
      }
    }
  }
  const nach = berechneKomponenten(g).anzahl;
  g.zahl.segmente = g.segA.length;
  return { vorher: vor, nachher: nach, neueKanten: neu };
}

// ---------- Fuzzy-Namensvergleich ----------
const trigramme = (s) => { const t = `  ${s} `, m = new Map(); for (let i = 0; i < t.length - 2; i++) { const k = t.slice(i, i + 3); m.set(k, (m.get(k) || 0) + 1); } return m; };
/**
 * Ähnlichkeit zweier BEREITS normalisierter Namen (0..1): Trigramm-Dice; enthält ein Name den anderen als ganzes Wort/Wortfolge (mind. 4 Zeichen),
 * zählt der Längenanteil (0,5 + 0,45 × kurz/lang): „essen“ in „essen steele“ ergibt ca. 0,69 und bleibt damit unter der Annahmeschwelle 0,75 der Abbildung, ein knapper Zusatz („buchholz“ in „buchholz nord“) darüber.
 */
export function aehnlichkeit(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = trigramme(a), tb = trigramme(b); let gem = 0, na = 0, nb = 0;
  for (const [k, v] of ta) { na += v; gem += Math.min(v, tb.get(k) || 0); }
  for (const v of tb.values()) nb += v;
  let s = (2 * gem) / (na + nb);
  const kurz = a.length <= b.length ? a : b, lang = a.length <= b.length ? b : a;
  if (kurz.length >= 4 && (` ${lang} `).includes(` ${kurz} `)) s = Math.max(s, 0.5 + 0.45 * (kurz.length / lang.length));
  return s;
}

