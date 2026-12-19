// Netzlinien: (1) echte Linien aus DB_Netz (Feature Service bzw. Portal-Item), nur nach Anmeldung; (2) RÜCKFALL: abgeleitetes Netz aus den Zugpositionen (keine Gleisgeometrie).
// Abgeleitetes Netz aus den Zugpositionen (RÜCKFALL, keine Gleisgeometrie).
// Im Zug-Layer gibt es keine Koordinaten der Halte. Darum werden die Halte GESCHÄTZT:
//   Haltposition = Schwerpunkt der Positionen aller Züge, die diesen Halt als letzten oder nächsten Halt führen
//   (Züge mit Status „hält“ zählen fünffach). Verbindung = gerade Linie zwischen den geschätzten Haltpositionen
//   eines Abschnitts (letzter → nächster Halt). Das sind Verbindungen zwischen geschätzten Punkten, KEINE Gleise.
// Reine Funktionen, keine Abhängigkeit von der Karte (testbar).
import { S0, S1, cfg, hatWert, klasse } from "./tools.js";

/** Layer-Titel der Web Map (von lku bestätigt, exakt, Groß-/Kleinschreibung egal). */
const TITEL = { netz: "Streckennetz", knoten: "Betriebsstellen", tunnel: "Tunnel", bruecken: "Eisenbahnbrücken", bue: "Bahnübergänge" };
const MAX_LINK_KM = 450; // längere „Verbindungen“ gelten als Ausreißer (falsche Schätzung) und werden nicht gezeichnet
const km = (a, b) => {
  const dx = (a.lon - b.lon) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), dy = (a.lat - b.lat) * 110.57;
  return Math.hypot(dx, dy);
};

/** Fokus-Regel (gleich wie in den anderen Apps): alle | linie | abschnitt | zug | ids */
export function inFokus(r, f) {
  if (!f || f.typ === "alle") return true;
  if (f.typ === "linie") return r.linie === f.linie;
  if (f.typ === "abschnitt") return r.letzter === f.von && r.naechster === f.nach;
  if (f.typ === "zug") return String(r.id) === String(f.id);
  if (f.typ === "ids") return f.ids.has(String(r.id));
  return true;
}

export const farbeAusAvg = (min) => (min == null ? "unsicher" : min * 60 < S0 ? "ok" : min * 60 < S1 ? "leicht" : "stark");

// ---------- Stabile Haltpositionen ----------
// Die Position eines Halts wird NICHT bei jedem Update neu als Schwerpunkt berechnet (sonst wandern Verbindungen und es entstehen „Sterne“):
//   Quelle (Rang): layer 3 = Koordinaten aus dem Zug-Layer (falls vorhanden, Schalter cfg.haltKoordinatenAusLayer), haelt 2 = Median der Positionen
//   haltender Züge, median 1 = Median aller angrenzenden Züge (geschätzt). Es wird nur aktualisiert, wenn die neue Position einen höheren Rang hat
//   oder (gleicher/höherer Rang) mehr als 2 km abweicht.
const haltCache = new Map(); // name → { lon, lat, rang, quelle }
export const leereHaltCache = () => haltCache.clear();
const RANG = { median: 1, haelt: 2, layer: 3 };
export const median = (arr) => { const s = [...arr].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** @returns {{lon,lat,quelle}} stabile Position; punkte: [{lon,lat,quelle:'layer'|'haelt'|'median'}] */
export function stabilePosition(name, punkte, cache = haltCache) {
  let rang = 0; for (const p of punkte) rang = Math.max(rang, RANG[p.quelle]);
  const bester = punkte.filter((p) => RANG[p.quelle] === rang);
  const neu = { lon: median(bester.map((p) => p.lon)), lat: median(bester.map((p) => p.lat)), rang, quelle: bester[0].quelle };
  const alt = cache.get(name);
  if (!alt || neu.rang > alt.rang || (neu.rang === alt.rang && km(alt, neu) > 2)) { cache.set(name, neu); return neu; }
  return alt;
}

/**
 * @returns {{ halte: Array, abschnitte: Array, posQuellen: {layer:number,haelt:number,median:number} }}
 * halte: { key, name, lon, lat, n, avgMin|null, farbe, rang, posQuelle }   (n = Zahl angrenzender Züge)
 * abschnitte: { key, von, nach, a:{lon,lat}, b:{lon,lat}, n, avgMin|null, farbe, km }
 */
export function baueNetz(records, cache = haltCache) {
  const st = new Map(), nutzeLayer = cfg.haltKoordinatenAusLayer !== false;
  for (const r of records) {
    const haelt = /h[äa]lt/i.test(r.status || "");
    for (const [name, pos] of [[r.letzter, r.letzterPos], [r.naechster, r.naechsterPos]]) {
      if (!name) continue;
      const e = st.get(name) || { name, pts: [], n: 0, sd: 0, nd: 0 };
      if (nutzeLayer && pos && Number.isFinite(pos.lon) && Number.isFinite(pos.lat)) e.pts.push({ lon: pos.lon, lat: pos.lat, quelle: "layer" });
      else e.pts.push({ lon: r.lon, lat: r.lat, quelle: haelt ? "haelt" : "median" });
      e.n++;
      if (hatWert(r)) { e.sd += r.delay; e.nd++; }
      st.set(name, e);
    }
  }
  const halte = new Map(), posQuellen = { layer: 0, haelt: 0, median: 0 };
  for (const e of st.values()) {
    if (e.n < 2) continue; // eine Schätzung aus nur einem Zug ist zu unsicher
    const avgMin = e.nd ? e.sd / e.nd / 60 : null, p = stabilePosition(e.name, e.pts, cache);
    posQuellen[p.quelle]++;
    halte.set(e.name, { key: e.name, name: e.name, lon: p.lon, lat: p.lat, n: e.n, avgMin, farbe: farbeAusAvg(avgMin), posQuelle: p.quelle });
  }
  [...halte.values()].sort((a, b) => b.n - a.n).forEach((h, i) => { h.rang = i + 1; });
  const ab = new Map();
  for (const r of records) {
    if (!r.letzter || !r.naechster || r.letzter === r.naechster) continue;
    const a = halte.get(r.letzter), b = halte.get(r.naechster);
    if (!a || !b) continue;
    const key = [r.letzter, r.naechster].sort().join(" ↔ "); // beide Fahrtrichtungen teilen sich eine Verbindung
    const e = ab.get(key) || { key, von: r.letzter, nach: r.naechster, a, b, n: 0, sd: 0, nd: 0 };
    e.n++; if (hatWert(r)) { e.sd += r.delay; e.nd++; }
    ab.set(key, e);
  }
  const abschnitte = [];
  for (const e of ab.values()) {
    const d = km(e.a, e.b);
    if (d > MAX_LINK_KM || d < 0.2) continue;
    const avgMin = e.nd ? e.sd / e.nd / 60 : null;
    abschnitte.push({ key: e.key, von: e.von, nach: e.nach, a: { lon: e.a.lon, lat: e.a.lat }, b: { lon: e.b.lon, lat: e.b.lat }, n: e.n, avgMin, farbe: farbeAusAvg(avgMin), km: d });
  }
  return { halte: [...halte.values()], abschnitte, posQuellen };
}

// ---------- Echte Netzlinien (DB_Netz) laden ----------
const ZUTREFFER = /db_?netz|strecke/i;
const KATEGORIEFELD = /kateg|class|rang|typ|wichtig|bedeut/i; // nur Hinweis in der Diagnose, es wird NICHT geraten, welche Werte „hohe Kategorie“ bedeuten

const kurz = (layer) => ({ titel: layer.title, id: layer.layerId, geometryType: layer.geometryType, minScale: layer.minScale, maxScale: layer.maxScale,
  felder: (layer.fields || []).map((f) => `${f.name}:${f.type}`).join(", "), kategorieFeldKandidaten: (layer.fields || []).filter((f) => KATEGORIEFELD.test(f.name)).map((f) => f.name) });

/**
 * Lädt die Netzlinien nach der Anmeldung. Reihenfolge: (a) Feature Service per URL, (b) Portal-Item (Layer oder Web Map).
 * Nichts wird angenommen: Layer-IDs, Felder und Typen werden gelesen und in diag ausgegeben (auch per console.info).
 * @returns {Promise<{ layer: object|null, quelle: "db_netz_service"|"portal_item"|null, diag: object }>}  layer ist ein KLON, frei stylbar.
 */
export async function ladeNetzlinien() {
  const diag = { versuche: [] };
  const [FeatureLayer, Layer, PortalItem, WebMap, esriRequest] = await $arcgis.import([
    "@arcgis/core/layers/FeatureLayer.js", "@arcgis/core/layers/Layer.js", "@arcgis/core/portal/PortalItem.js", "@arcgis/core/WebMap.js", "@arcgis/core/request.js",
  ]);
  const waehle = async (kandidaten, herkunft) => {
    // bevorzugt: Titel/URL mit DB_Netz oder Strecke und Linien-Geometrie; sonst erste Linien-Ebene
    const linien = kandidaten.filter((l) => l.geometryType === "polyline");
    const pass = linien.find((l) => ZUTREFFER.test(`${l.title || ""} ${l.url || ""}`)) || linien[0];
    diag.versuche.push({ herkunft, kandidaten: kandidaten.map(kurz), gewaehlt: pass ? pass.title || pass.layerId : null });
    return pass ? pass.clone() : null;
  };
  // (0) Web Map (Item netzItemId, von lku bestätigt): Layer per exaktem Titel. Zugpositionen der Web Map werden NICHT verwendet.
  try {
    const wm = new WebMap({ portal: { url: cfg.portalUrl }, portalItem: { id: cfg.netzItemId, portal: { url: cfg.portalUrl } } });
    await wm.load(); await wm.loadAll().catch(() => {});
    const norm = (s) => String(s || "").trim().toLowerCase();
    const alle = wm.allLayers.filter((l) => l.type === "feature").toArray();
    const finde = (titel) => alle.find((l) => norm(l.title) === norm(titel)) || null;
    const roh = { netz: finde(TITEL.netz), knoten: finde(TITEL.knoten), tunnel: finde(TITEL.tunnel), bruecken: finde(TITEL.bruecken), bue: finde(TITEL.bue) };
    diag.webmap = { titel: wm.portalItem?.title, layerTitel: alle.map((l) => l.title) };
    const bericht = {};
    for (const [k, l] of Object.entries(roh)) {
      if (!l) { bericht[k] = null; continue; }
      try { await l.load(); } catch (e) { bericht[k] = { titel: l.title, fehler: String(e?.message || e) }; roh[k] = null; continue; }
      let anzahl = null; try { anzahl = await l.queryFeatureCount(); } catch (e) { anzahl = "Abfrage fehlgeschlagen: " + (e?.message || e); }
      bericht[k] = { titel: l.title, geometryType: l.geometryType, anzahl, felder: l.fields.map((f) => `${f.name}:${f.type}`), minScale: l.minScale, maxScale: l.maxScale,
        namensfeldKandidaten: l.fields.filter((f) => f.type === "string" && NAMENSFELD.test(f.name)).map((f) => f.name) };
    }
    diag.layer = bericht;
    console.info("[netz] Web Map Diagnose", JSON.stringify(diag.layer));
    if (roh.netz && roh.netz.geometryType === "polyline") {
      const kl = (l) => (l ? l.clone() : null);
      return { layer: kl(roh.netz), knoten: kl(roh.knoten), extras: { tunnel: kl(roh.tunnel), bruecken: kl(roh.bruecken), bue: kl(roh.bue) }, quelle: "web_map", diag };
    }
    diag.versuche.push({ herkunft: "webmap", fehler: `Layer „${TITEL.netz}“ nicht gefunden oder keine Linien. Vorhanden: ${diag.webmap.layerTitel.join(", ")}` });
  } catch (e) { diag.versuche.push({ herkunft: "webmap", fehler: String(e?.message || e) }); }
  // (a) Feature Service: Ebenenliste aus dem Dienst lesen (keine IDs raten)
  try {
    const info = (await esriRequest(cfg.netzServiceUrl, { query: { f: "json" }, responseType: "json" })).data;
    const ebenen = (info.layers || []).map((l) => ({ id: l.id, name: l.name }));
    diag.service = { ebenen };
    const geladen = [];
    for (const e of ebenen) { const l = new FeatureLayer({ url: `${cfg.netzServiceUrl}/${e.id}` }); try { await l.load(); geladen.push(l); } catch (err) { diag.versuche.push({ herkunft: "service", ebene: e.id, fehler: String(err?.message || err) }); } }
    const l = await waehle(geladen, "service");
    if (l) { console.info("[netz] Diagnose", diag); return { layer: l, quelle: "db_netz_service", diag }; }
  } catch (e) { diag.versuche.push({ herkunft: "service", fehler: String(e?.message || e) }); }
  // (b) Portal-Item: Web Map (Layer der Karte) oder einzelner Layer
  try {
    const item = new PortalItem({ id: cfg.netzItemId, portal: { url: cfg.portalUrl } });
    await item.load();
    diag.item = { typ: item.type, titel: item.title };
    let kandidaten = [];
    if (item.type === "Web Map") {
      const wm = new WebMap({ portalItem: item }); await wm.load();
      await wm.loadAll().catch(() => {}); // einzelne defekte Layer sollen nicht alles abbrechen
      kandidaten = wm.allLayers.filter((l) => l.type === "feature").toArray();
    } else {
      const l = await Layer.fromPortalItem({ portalItem: item }); await l.load();
      kandidaten = l.type === "group" ? l.layers.filter((x) => x.type === "feature").toArray() : [l];
    }
    for (const l of kandidaten) { try { await l.load(); } catch { /* wird in der Diagnose sichtbar */ } }
    const l = await waehle(kandidaten, "item");
    if (l) { console.info("[netz] Diagnose", diag); return { layer: l, quelle: "portal_item", diag }; }
  } catch (e) { diag.versuche.push({ herkunft: "item", fehler: String(e?.message || e) }); }
  console.warn("[netz] Netzlinien nicht ladbar, Rückfall auf Verbindungen. Diagnose:", diag);
  return { layer: null, quelle: null, diag };
}

// ---------- Geometrien für den Netzgraphen ----------
const NAMENSFELD = /name|bezeichn|bst|ril|ds100|kuerzel|kürzel|abk|betriebsstelle/i; // nur Kandidaten; welches Feld taugt, entscheidet der Trefferabgleich (Abbildung.waehleNamensfeld)
const SEITE = 1000, MAX_SEITEN = 400;

/** Fragt alle Features seitenweise ab (start/num). Nichts wird angenommen: bricht bei fehlendem Fortschritt ab. */
async function seitenweise(layer, basis, onFortschritt, ziel) {
  const alle = []; let start = 0, gesamt = null;
  try { gesamt = await layer.queryFeatureCount(); } catch { /* Zahl nur für die Fortschrittsanzeige */ }
  for (let s = 0; s < MAX_SEITEN; s++) {
    const res = await layer.queryFeatures({ where: "1=1", orderByFields: layer.objectIdField ? [`${layer.objectIdField} ASC`] : undefined, returnGeometry: true, outSpatialReference: { wkid: 4326 }, start, num: SEITE, ...basis });
    const n = res.features.length; if (!n) break;
    alle.push(...res.features); start += n;
    onFortschritt?.(`${ziel}: ${alle.length}${gesamt ? " von " + gesamt : ""}`);
    if (!res.exceededTransferLimit && n < SEITE) break;
  }
  return { features: alle, gesamt };
}

/**
 * Polylinien des Layers „Streckennetz“ (WGS84) für den Graphen. maxAllowableOffset (in Einheiten von outSR = Grad) generalisiert serverseitig.
 * @returns {{polylinien: Array<Array<[number,number]>>, zahl:{features:number,pfade:number,stuetzpunkte:number,gesamt:number|null}, dauerMs:number}}
 */
export async function ladeNetzGeometrie(layer, onFortschritt, { offsetGrad = 0.0003 } = {}) {
  const t0 = performance.now();
  const { features, gesamt } = await seitenweise(layer, { outFields: [], maxAllowableOffset: offsetGrad }, onFortschritt, "Streckennetz");
  const polylinien = []; let punkte = 0;
  for (const f of features) for (const p of f.geometry?.paths || []) { if (p.length > 1) { polylinien.push(p.map((c) => [c[0], c[1]])); punkte += p.length; } }
  return { polylinien, zahl: { features: features.length, pfade: polylinien.length, stuetzpunkte: punkte, gesamt }, dauerMs: Math.round(performance.now() - t0) };
}

/**
 * Betriebsstellen (Punkte) mit ihren Textattributen als Namenskandidaten. Es wird kein Feld angenommen: alle Textfelder, deren Name
 * nach Namen/Kennung klingt, werden mitgenommen; die Wahl trifft Abbildung per Trefferquote gegen die Halte.
 */
export async function ladeBetriebsstellen(layer, onFortschritt) {
  const t0 = performance.now();
  if (layer.geometryType !== "point") return { liste: [], felder: [], zahl: { features: 0 }, dauerMs: 0, hinweis: `Geometrietyp ${layer.geometryType}, nicht Punkt` };
  const felder = (layer.fields || []).filter((f) => f.type === "string" && NAMENSFELD.test(f.name)).map((f) => f.name).slice(0, 8);
  const { features } = await seitenweise(layer, { outFields: felder.length ? felder : ["*"] }, onFortschritt, "Betriebsstellen");
  const liste = [];
  for (const f of features) {
    const g = f.geometry; if (!g || g.x == null || g.y == null) continue;
    const namen = {}; for (const k of felder) { const v = f.attributes?.[k]; if (v != null && String(v).trim()) namen[k] = String(v); }
    liste.push({ lon: g.longitude ?? g.x, lat: g.latitude ?? g.y, namen });
  }
  return { liste, felder, zahl: { features: features.length, mitPosition: liste.length }, dauerMs: Math.round(performance.now() - t0) };
}

export { klasse };


