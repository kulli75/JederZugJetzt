// Karte aus der Web Map: <arcgis-map> lädt die Web Map (Item aus config.js). Heatmap, Cluster, Kapseln, Beschriftung und Popups
// kommen aus der gespeicherten Konfiguration (Arcade in der Web Map). Diese Datei rendert NICHTS selbst: sie sucht die Zug-Ebenen,
// filtert sie per definitionExpression (Fokus) und bewegt die Ansicht.
// Ebenen werden an ihren Eigenschaften erkannt (Felder trip_id + delay_s, Heatmap-Renderer), nicht an Ids oder Titeln:
// lku kann beides im Map Viewer ändern. Rückfall über die Ids der Vorlage (jzj-heat, jzj-zuege, jzj-cluster, jzj-kapseln).
import { cfg } from "./tools.js";

const deZiel = () => ({ center: [10.3, 51.1], zoom: matchMedia("(max-width: 760px)").matches ? 5.3 : 6.1 });
let view = null, M = null, bottom = null, stufeCb = null;
let ebenen = { heat: [], zuege: [], netz: [] };
const original = new Map(); // Layer -> ursprüngliche definitionExpression

/** SQL-Zeichenkette für where-Klauseln (Hochkomma verdoppeln). */
export const sql = (s) => "'" + String(s ?? "").replace(/'/g, "''") + "'";

const hatFeld = (l, n) => !!l.fields?.some((f) => f.name?.toLowerCase() === n);
const istZug = (l) => l.type === "feature" && hatFeld(l, "trip_id") && hatFeld(l, "delay_s");

export function sucheEbenen(map) {
  const alle = map.allLayers.toArray().filter((l) => l.type === "feature");
  const zug = alle.filter(istZug);
  const ids = (l) => String(l.id || "");
  const heat = zug.filter((l) => l.renderer?.type === "heatmap" || ids(l) === "jzj-heat");
  const zuege = zug.filter((l) => !heat.includes(l));
  const netz = alle.filter((l) => !zug.includes(l));
  return { heat, zuege, netz };
}

/** Maßstabsgrenzen aus der Web Map lesen (Heatmap: layer.maxScale; Cluster → Kapseln: featureReduction.maxScale oder minScale der Kapsel-Ebene), sonst Konfiguration. */
export function stufenGrenzen() {
  let heat = cfg.stufeHeat, kapsel = cfg.stufeKapsel, quelle = "Konfiguration (Rückfall)";
  const h = ebenen.heat.find((l) => l.maxScale > 0); if (h) { heat = h.maxScale; quelle = "Web Map"; }
  const c = ebenen.zuege.find((l) => l.featureReduction?.maxScale > 0); const k = ebenen.zuege.find((l) => l.minScale > 0 && l.minScale < heat && !l.featureReduction);
  if (c) { kapsel = c.featureReduction.maxScale; quelle = "Web Map"; } else if (k) { kapsel = k.minScale; quelle = "Web Map"; }
  return { heat, kapsel, quelle };
}
export function stufeBei(scale) {
  const g = stufenGrenzen();
  return { name: scale > g.heat ? "Heatmap (Überblick)" : scale > g.kapsel ? "Cluster" : "einzelne Züge (Kapseln)", scale: Math.round(scale), grenzen: g };
}

/** Web Map der Karte: Standard aus config.js; nur für Vergleiche überschreibt ?webmap=<32 Hex-Zeichen> sie (andere Werte werden ignoriert, nie als Adresse verwendet). */
export function webMapIdAktiv() {
  const p = new URLSearchParams(location.search).get("webmap");
  if (p && /^[0-9a-f]{32}$/i.test(p)) return p.toLowerCase();
  if (p) console.warn("[karte] ?webmap= ist keine gültige Item-Id (32 Hex-Zeichen) und wird ignoriert.");
  return cfg.webMapId;
}
export const istVergleichskarte = () => webMapIdAktiv() !== cfg.webMapId;
export const kartenTitel = () => view?.map?.title || "";

export async function initKarte(mapEl, webMapId = webMapIdAktiv()) {
  const [reactiveUtils, Extent] = await $arcgis.import(["@arcgis/core/core/reactiveUtils.js", "@arcgis/core/geometry/Extent.js"]);
  M = { reactiveUtils, Extent };
  mapEl.itemId = webMapId; // erst nach der Anmeldung: die Web Map ist nicht öffentlich
  try { await mapEl.viewOnReady(); view = mapEl.view; await view.when(); }
  catch (e) {
    const t = String(e?.message || e);
    throw new Error(`Web Map ${webMapId.slice(0, 8)}… nicht lesbar. Bitte prüfen: ist dein Konto Mitglied der Gruppe, für die lku sie geteilt hat? (${t})`);
  }
  await Promise.all(view.map.allLayers.toArray().map((l) => l.load?.().catch(() => null)));
  ebenen = sucheEbenen(view.map);
  if (!ebenen.zuege.length && !ebenen.heat.length) throw new Error("Die Web Map enthält keine Zug-Ebene (Felder trip_id und delay_s). Wurde die Ebene im Map Viewer entfernt oder umgebaut?");
  view.constraints = { ...view.constraints, minZoom: 4 };
  view.popupEnabled = true; // Popups (Arcade) kommen aus der Web Map
  anpassen(); addEventListener("resize", anpassen);
  await safe(view.goTo(deZiel(), { animate: false }));
  reactiveUtils.watch(() => view.scale, (s) => stufeCb?.(stufeBei(s)), { initial: true });
  console.info("[karte] Web Map geladen:", view.map.title, "| Ebenen:", { heat: ebenen.heat.map((l) => l.title), zuege: ebenen.zuege.map((l) => l.title), netz: ebenen.netz.map((l) => l.title) });
  return view;
}

function anpassen() {
  if (!view) return;
  const mobil = matchMedia("(max-width: 760px)").matches;
  view.padding = mobil ? { top: 96, left: 0, right: 0, bottom: bottom ?? 120 } : { top: 0, left: 0, right: 0, bottom: 0 };
}
export function setzeBottom(px) { bottom = px; anpassen(); }
export const holeAnsicht = () => view;
export const ebenenInfo = () => ({ heat: ebenen.heat.map((l) => l.title), zuege: ebenen.zuege.map((l) => l.title), netz: ebenen.netz.map((l) => l.title) });
export const onStufe = (cb) => { stufeCb = cb; };

// ---------- Fokus: Filter auf den Zug-Ebenen (definitionExpression, Original merken und wiederherstellen) ----------
/** where: SQL-Teil (bereits per sql() maskiert) oder null für „alles anzeigen“. */
export function setzeFilter(where) {
  for (const l of [...ebenen.heat, ...ebenen.zuege]) {
    if (!original.has(l)) original.set(l, l.definitionExpression || "");
    const o = original.get(l);
    l.definitionExpression = where ? [o, where].filter(Boolean).map((x) => `(${x})`).join(" AND ") : o;
  }
}
export function fokusWhere(f) {
  if (!f || f.typ === "alle") return null;
  if (f.typ === "linie") return `linie = ${sql(f.linie)}`;
  if (f.typ === "abschnitt") return `last_stop = ${sql(f.von)} AND next_stop = ${sql(f.nach)}`;
  if (f.typ === "zug") return `trip_id = ${sql(f.id)}`;
  return null;
}
export function setzeFokus(f) { setzeFilter(fokusWhere(f)); }

// ---------- Bewegung ----------
const safe = async (p) => { try { await p; } catch (e) { if (e?.name !== "AbortError") console.warn("[karte]", e?.message || e); } };
export async function flugZuDeutschland() { if (view) await safe(view.goTo(deZiel(), { duration: 1400, easing: "ease-in-out" })); }
export async function flugZu(lon, lat, zoom = 11) { if (view) await safe(view.goTo({ center: [lon, lat], zoom }, { duration: 1400, easing: "ease-in-out" })); }
export async function flugZuRecords(recs) {
  if (!view || recs.length === 0) return;
  if (recs.length === 1) return flugZu(recs[0].lon, recs[0].lat, 11);
  let x0 = 180, x1 = -180, y0 = 90, y1 = -90;
  for (const r of recs) { x0 = Math.min(x0, r.lon); x1 = Math.max(x1, r.lon); y0 = Math.min(y0, r.lat); y1 = Math.max(y1, r.lat); }
  const dx = Math.max((x1 - x0) * 0.25, 0.08), dy = Math.max((y1 - y0) * 0.25, 0.05);
  await safe(view.goTo(new M.Extent({ xmin: x0 - dx, xmax: x1 + dx, ymin: y0 - dy, ymax: y1 + dy, spatialReference: { wkid: 4326 } }), { duration: 1400, easing: "ease-in-out" }));
}
/** Auf den Zug zoomen und das Popup der Web Map (Arcade) öffnen. */
export async function zeigeZugPopup(r) {
  if (!view) return;
  await flugZu(r.lon, r.lat, 11);
  try { await view.openPopup({ location: { type: "point", longitude: r.lon, latitude: r.lat }, fetchFeatures: true }); }
  catch (e) { console.warn("[karte] Popup", e?.message || e); }
}
export const schliessePopup = () => { try { view?.closePopup(); } catch { /* ignorieren */ } };
