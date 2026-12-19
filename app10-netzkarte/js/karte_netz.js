// Karte „Netz“: arcgis-map (Maps SDK for JavaScript 5.2) + austauschbare Darstellungsmodi (js/modus_*.js).
// Signaturen kompatibel zu app8-bento/js/karte.js: initKarte, zeichne(records, fokus), setzeFokus, onZugKlick, flugZu, flugZuRecords,
// flugZuDeutschland, setzeBottom. Neu: registriereModus, setzeModus, setzeBasisNetz, holeAnsicht.
// Modus-Schnittstelle: { info:{id,name,kurz,hinweis}, aktiviere(view, records, ctx), aktualisiere(records, fokus, ctx), deaktiviere(), klickEbenen() }
import { baueNetz } from "./netz_daten.js";
import { NETZ_SYMBOL, BLOOM_NETZ, BLOOM_PUNKTE } from "./ebenen.js";

const deZiel = () => ({ center: [10.3, 51.1], zoom: matchMedia("(max-width: 760px)").matches ? 5.3 : 6.1 });
const modi = new Map();
let view, M = null, aktivId = null, aktiv = null, records = [], fokus = { typ: "alle" }, klickCb = null, bottom = null;
let basis = { layer: null, quelle: null, diag: null }, netzCache = { ref: null, netz: null };

/** Kontext, den jeder Modus erhält. */
export const optionen = { zeigeUnverortet: false };
export function setzeOption(k, v) { optionen[k] = v; zeichne(records, fokus); }
let abbZustand = { status: "aus", abbildung: null, text: "" }, meldungCb = null;
export function setzeAbbildung(z) { abbZustand = { status: "aus", abbildung: null, text: "", ...z }; zeichne(records, fokus); }
export const onMeldung = (cb) => { meldungCb = cb; };
const ctx = {
  get view() { return view; }, get map() { return view.map; }, get M() { return M; },
  get basis() { return basis; },
  /** Verbindungen und geschätzte Halte aus den Records (Rückfall und Abschnittsfärbung). */
  netz(recs) { if (netzCache.ref !== recs) netzCache = { ref: recs, netz: baueNetz(recs) }; return netzCache.netz; },
  /** Echte Netzlinien (DB_Netz) als gestylte Ebene oder null, wenn sie nicht geladen werden konnten. */
  /** Zustand der Netz-Abbildung: { status: "aus"|"laedt"|"bereit"|"fehler", abbildung: Abbildung|null, text } (Hintergrundaufbau durch main.js). */
  get abb() { return abbZustand; },
  /** Statusmeldung eines Modus (Anzeige im Panel). */
  meldung(t, d) { meldungCb?.(t, d); },
  /** Schalter der Modi (vom Panel gesetzt). */
  get optionen() { return optionen; },
  /** Echte Betriebsstellen (Web Map) als leuchtende Knoten oder null. */
  knotenEbene() { return basis.knoten || null; },
  basisEbene(deckkraft = 1) { if (!basis.layer) return null; basis.layer.opacity = deckkraft; return basis.layer; },
};

export async function initKarte(mapEl) {
  const [Map, Basemap, TileLayer, FeatureLayer, Graphic, GraphicsLayer, Extent, Point] = await $arcgis.import([
    "@arcgis/core/Map.js", "@arcgis/core/Basemap.js", "@arcgis/core/layers/TileLayer.js", "@arcgis/core/layers/FeatureLayer.js", "@arcgis/core/Graphic.js",
    "@arcgis/core/layers/GraphicsLayer.js", "@arcgis/core/geometry/Extent.js", "@arcgis/core/geometry/Point.js",
  ]);
  M = { Map, Basemap, TileLayer, FeatureLayer, Graphic, GraphicsLayer, Extent, Point };
  const dienst = "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/";
  const basemap = new Basemap({
    baseLayers: [new TileLayer({ url: dienst + "World_Dark_Gray_Base/MapServer", title: "Esri Dark Gray Canvas", opacity: 0.85 })],
    referenceLayers: [new TileLayer({ url: dienst + "World_Dark_Gray_Reference/MapServer", title: "Beschriftung", opacity: 0.4 })],
  });
  mapEl.map = new Map({ basemap });
  await mapEl.viewOnReady();
  view = mapEl.view;
  view.popupEnabled = false;
  view.constraints = { ...view.constraints, minZoom: 4 };
  anpassen(); addEventListener("resize", anpassen);
  await view.goTo(deZiel(), { animate: false });
  view.on("click", async (ev) => {
    if (!klickCb || !aktiv) return;
    try {
      const include = aktiv.klickEbenen?.() || [];
      if (!include.length) return;
      const res = await view.hitTest(ev, { include });
      const g = res.results.find((x) => x.graphic)?.graphic;
      if (!g) { klickCb(null, null); return; }
      if (g.isAggregate || g.attributes?.cluster_count != null || g.attributes?.aggregateCount != null) { klickCb(null, { aggregat: true, punkt: ev.mapPoint }); return; }
      klickCb(g.attributes?.trip_id ?? null, null);
    } catch (e) { console.warn("[karte] hitTest", e?.message || e); }
  });
  return view;
}

function anpassen() {
  if (!view) return;
  const mobil = matchMedia("(max-width: 760px)").matches;
  view.padding = mobil ? { top: 96, left: 0, right: 0, bottom: bottom ?? 150 } : { top: 0, left: 0, right: 0, bottom: 0 };
}
export function setzeBottom(px) { bottom = px; anpassen(); }
export const holeAnsicht = () => view;

export function registriereModus(mod) { modi.set(mod.info.id, mod); }
export const modusListe = () => [...modi.values()].map((m) => m.info);
export const aktiverModus = () => aktivId;

/** Echte Netzlinien (Ergebnis von ladeNetzlinien) übernehmen und einmalig stylen. */
export function setzeBasisNetz(res) {
  basis = res || { layer: null, quelle: null, diag: null };
  const l = basis.layer;
  if (!l) return;
  l.renderer = { type: "simple", symbol: NETZ_SYMBOL };
  l.effect = BLOOM_NETZ; l.labelsVisible = false; l.popupEnabled = false; l.legendEnabled = false; l.title = "Streckennetz";
  // Betriebsstellen: leuchtende Knoten; Beschriftung nur, wenn zur Laufzeit ein Namensfeld gefunden wird (kein Raten)
  const k = basis.knoten;
  if (k) {
    k.renderer = { type: "simple", symbol: { type: "simple-marker", style: "circle", size: 4.5, color: [242, 165, 65, 0.95], outline: { color: [255, 183, 90, 0.9], width: 0.8 } } };
    k.effect = BLOOM_PUNKTE; k.popupEnabled = false; k.legendEnabled = false; k.title = "Betriebsstellen"; k.minScale = 3_000_000;
    const nameField = k.fields?.find((f) => f.type === "string" && /^(name|bezeichnung|bst_?name|betriebsstelle|ds100_?name|langname)$/i.test(f.name))?.name;
    if (nameField) { k.labelingInfo = [{ labelExpressionInfo: { expression: `$feature["${nameField}"]` }, minScale: 600_000, labelPlacement: "above-right", symbol: { type: "text", color: "#DDE6F5", font: { size: 9 }, haloColor: [16, 25, 43, 0.9], haloSize: 1.2 } }]; k.labelsVisible = true; }
    basis.knotenLabelFeld = nameField || null;
  }
  // Tunnel, Brücken, Bahnübergänge: optional, standardmäßig aus (Schalter siehe setzeExtra)
  const stile = {
    tunnel: { type: "simple-line", color: [121, 184, 255, 0.9], width: 2.4, style: "short-dash" },
    bruecken: { type: "simple-line", color: [221, 230, 245, 0.9], width: 2.4 },
    bue: { type: "simple-marker", style: "diamond", size: 6, color: [255, 107, 61, 0.9], outline: { color: [255, 255, 255, 0.6], width: 0.5 } },
  };
  for (const [key, e] of Object.entries(basis.extras || {})) {
    if (!e) continue;
    e.renderer = { type: "simple", symbol: stile[key] }; e.visible = false; e.popupEnabled = false; e.legendEnabled = false; e.minScale = 1_000_000;
    view.map.add(e, 0);
  }
}
export const verfuegbareExtras = () => Object.entries(basis.extras || {}).filter(([, l]) => l).map(([k, l]) => ({ key: k, titel: l.title }));
export function setzeExtra(key, an) { const l = basis.extras?.[key]; if (l) l.visible = !!an; }
export const basisInfo = () => ({ quelle: basis.quelle, diag: basis.diag });

let kette = Promise.resolve();
/** Moduswechsel laufen nacheinander (sonst überlappen sich aktiviere/deaktiviere und Ebenen bleiben liegen). */
export function setzeModus(id) {
  const lauf = kette.then(async () => {
    const m = modi.get(id);
    if (!m || !view) return false;
    if (aktiv) { try { aktiv.deaktiviere(); } catch (e) { console.warn("[karte] deaktiviere", e?.message || e); } }
    aktiv = m; aktivId = id;
    await m.aktiviere(view, records, ctx);
    m.aktualisiere(records, fokus, ctx);
    return true;
  });
  kette = lauf.catch(() => {});
  return lauf;
}

export function zeichne(recs, f = fokus) { records = recs; fokus = f; if (aktiv) aktiv.aktualisiere(records, fokus, ctx); }
export function setzeFokus(f) { zeichne(records, f); }
export function onZugKlick(cb) { klickCb = cb; }

const safe = async (p) => { try { await p; } catch (e) { if (e?.name !== "AbortError") console.warn("[karte]", e?.message || e); } };
export async function flugZuDeutschland() { if (view) await safe(view.goTo(deZiel(), { duration: 1400, easing: "ease-in-out" })); }
export async function flugZu(lon, lat, zoom = 11) { if (view) await safe(view.goTo({ center: [lon, lat], zoom }, { duration: 1400, easing: "ease-in-out" })); }
/** Zoomt um zwei Stufen auf einen Punkt (Klick auf einen Cluster oder Bin). */
export async function hineinZoomen(punkt) { if (view) await safe(view.goTo({ center: punkt, zoom: view.zoom + 2 }, { duration: 700 })); }
export async function flugZuRecords(recs) {
  if (!view || recs.length === 0) return;
  if (recs.length === 1) return flugZu(recs[0].lon, recs[0].lat, 11);
  let x0 = 180, x1 = -180, y0 = 90, y1 = -90;
  for (const r of recs) { x0 = Math.min(x0, r.lon); x1 = Math.max(x1, r.lon); y0 = Math.min(y0, r.lat); y1 = Math.max(y1, r.lat); }
  const dx = Math.max((x1 - x0) * 0.25, 0.08), dy = Math.max((y1 - y0) * 0.25, 0.05);
  await safe(view.goTo(new M.Extent({ xmin: x0 - dx, xmax: x1 + dx, ymin: y0 - dy, ymax: y1 + dy, spatialReference: { wkid: 4326 } }), { duration: 1400, easing: "ease-in-out" }));
}

