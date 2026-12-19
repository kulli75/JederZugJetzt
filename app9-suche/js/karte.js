// Karte: arcgis-map (Maps SDK for JavaScript 5.2), Esri-Dark-Gray-Canvas (öffentliche Kachel-Dienste, kein Login nötig).
// Züge als leuchtende Punkte (Halo + Kern) in zwei GraphicsLayern; Fokus (Linie/Abschnitt/Zug) blendet den Rest ab.
// Farben: Netz-Blau = pünktlich, Orange = leicht, Rotorange = stark verspätet (abgeleitet), grauer Ring = nur Fahrplan (unsicher).
import { klasse } from "./tools.js";

const FARBE = { ok: [121, 184, 255], leicht: [242, 165, 65], stark: [255, 107, 61], unsicher: [138, 153, 181] };
const deZiel = () => ({ center: [10.3, 51.1], zoom: matchMedia("(max-width: 760px)").matches ? 5.3 : 6.1 });

let bottomOverride = null;
let view, layerHalo, layerKern, layerRegion, Graphic, Extent, webMercatorUtils, lastRecords = [], lastFokus = { typ: "alle" };

export async function initKarte(mapEl) {
  const [Map, Basemap, TileLayer, GraphicsLayer, G, Ext, wmu] = await $arcgis.import([
    "@arcgis/core/Map.js", "@arcgis/core/Basemap.js", "@arcgis/core/layers/TileLayer.js", "@arcgis/core/layers/GraphicsLayer.js",
    "@arcgis/core/Graphic.js", "@arcgis/core/geometry/Extent.js", "@arcgis/core/geometry/support/webMercatorUtils.js",
  ]);
  Graphic = G; Extent = Ext; webMercatorUtils = wmu;
  const dienst = "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/";
  const basemap = new Basemap({
    baseLayers: [new TileLayer({ url: dienst + "World_Dark_Gray_Base/MapServer", title: "Esri Dark Gray Canvas" })],
    referenceLayers: [new TileLayer({ url: dienst + "World_Dark_Gray_Reference/MapServer", title: "Beschriftung", opacity: 0.55 })],
  });
  layerHalo = new GraphicsLayer({ title: "Halo", listMode: "hide" });
  layerKern = new GraphicsLayer({ title: "Züge (berechnet)", listMode: "hide" });
  layerRegion = new GraphicsLayer({ title: "Suchregion", listMode: "hide" });
  mapEl.map = new Map({ basemap, layers: [layerRegion, layerHalo, layerKern] });
  await mapEl.viewOnReady();
  view = mapEl.view;
  view.popupEnabled = false;
  view.constraints = { ...view.constraints, minZoom: 4 };
  anpassen();
  addEventListener("resize", anpassen);
  await view.goTo(deZiel(), { animate: false });
  return view;
}

/** Karte so verschieben, dass der Inhalt neben dem Text (Desktop) bzw. über dem Kartenblatt (Mobil) sichtbar bleibt. */
function anpassen() {
  if (!view) return;
  const mobil = matchMedia("(max-width: 860px)").matches;
  // Suche: Desktop liegt die Karte neben dem Panel (kein Versatz); Mobil bleibt unten das Bottom-Sheet frei, oben die Suchleiste.
  view.padding = mobil ? { top: 120, left: 0, right: 0, bottom: bottomOverride ?? 150 } : { top: 0, left: 0, right: 0, bottom: 0 };
}
/** Unterer Kartenrand (Mobil): so hoch wie das Sheet. null = Standard. */
export function setzeBottom(px) { bottomOverride = px; anpassen(); }

const sym = (rgb, size, a, ring) => ({
  type: "simple-marker", style: "circle", size,
  color: ring ? [0, 0, 0, 0] : [...rgb, a],
  outline: ring ? { color: [...rgb, Math.max(a, 0.7)], width: 1.2 } : { width: 0, color: [0, 0, 0, 0] },
});

function inFokus(r, f) {
  if (f.typ === "linie") return r.linie === f.linie;
  if (f.typ === "abschnitt") return r.letzter === f.von && r.naechster === f.nach;
  if (f.typ === "zug") return String(r.id) === String(f.id);
  if (f.typ === "ids") return f.ids.has(String(r.id));
  return true;
}

export function zeichne(records, fokus = lastFokus) {
  lastRecords = records; lastFokus = fokus;
  if (!view) return;
  const halos = [], kerne = [];
  const gedimmt = fokus.typ !== "alle";
  for (const r of records) {
    const k = klasse(r), rgb = FARBE[k], an = inFokus(r, fokus);
    const geom = { type: "point", x: r.lon, y: r.lat, spatialReference: { wkid: 4326 } };
    if (k === "unsicher") { kerne.push(new Graphic({ attributes: { id: r.id }, geometry: geom, symbol: sym(rgb, an ? 6 : 4, an || !gedimmt ? 0.8 : 0.25, true) })); continue; }
    if (an) {
      if (k !== "ok" || gedimmt) halos.push(new Graphic({ attributes: { id: r.id }, geometry: geom, symbol: sym(rgb, gedimmt ? 20 : 15, 0.22) }));
      kerne.push(new Graphic({ attributes: { id: r.id }, geometry: geom, symbol: sym(rgb, gedimmt ? 9 : k === "ok" ? 5.5 : 7, 0.95) }));
    } else {
      kerne.push(new Graphic({ attributes: { id: r.id }, geometry: geom, symbol: sym([138, 153, 181], 3.5, 0.28) }));
    }
  }
  layerHalo.removeAll(); layerKern.removeAll();
  layerHalo.addMany(halos); layerKern.addMany(kerne);
}

export function setzeFokus(fokus) { zeichne(lastRecords, fokus); }

const safe = async (p) => { try { await p; } catch (e) { if (e?.name !== "AbortError") console.warn("[karte]", e?.message || e); } };

export async function flugZuDeutschland() { if (view) await safe(view.goTo(deZiel(), { duration: 1400, easing: "ease-in-out" })); }
export async function flugZu(lon, lat, zoom = 11) { if (view) await safe(view.goTo({ center: [lon, lat], zoom }, { duration: 1400, easing: "ease-in-out" })); }
export async function flugZuRecords(records) {
  if (!view || records.length === 0) return;
  if (records.length === 1) return flugZu(records[0].lon, records[0].lat, 11);
  let x0 = 180, x1 = -180, y0 = 90, y1 = -90;
  for (const r of records) { x0 = Math.min(x0, r.lon); x1 = Math.max(x1, r.lon); y0 = Math.min(y0, r.lat); y1 = Math.max(y1, r.lat); }
  const dx = Math.max((x1 - x0) * 0.25, 0.08), dy = Math.max((y1 - y0) * 0.25, 0.05);
  await safe(view.goTo(new Extent({ xmin: x0 - dx, xmax: x1 + dx, ymin: y0 - dy, ymax: y1 + dy, spatialReference: { wkid: 4326 } }), { duration: 1400, easing: "ease-in-out" }));
}


/** Klick auf einen Zug: ruft cb(id) mit der Fahrt-ID, sonst cb(null). Ist fangePunkt aktiv, liefert der Klick stattdessen den Punkt. */
export function onZugKlick(cb) {
  if (!view) return;
  view.on("click", async (ev) => {
    try {
      if (fangeCb) {
        const p = ev.mapPoint, g = p.spatialReference?.isWebMercator ? webMercatorUtils.webMercatorToGeographic(p) : p;
        const f = fangeCb; fangePunkt(null); f({ lon: g.x, lat: g.y }); return;
      }
      const res = await view.hitTest(ev, { include: [layerKern] });
      const g = res.results.find((x) => x.graphic?.attributes?.id != null);
      cb(g ? g.graphic.attributes.id : null);
    } catch (e) { console.warn("[karte] hitTest", e?.message || e); }
  });
}
// ---------- Suche: Ausschnitt, Punkt wählen, Region zeichnen ----------
/** Sichtbarer Kartenausschnitt in Längen-/Breitengrad: { w, s, e, n, lon, lat } (Mitte). */
export function getAusschnitt() {
  if (!view) return null;
  const e = view.extent; if (!e) return null;
  const g = e.spatialReference?.isWebMercator ? webMercatorUtils.webMercatorToGeographic(e) : e;
  const c = view.center;
  const cg = c.spatialReference?.isWebMercator ? webMercatorUtils.webMercatorToGeographic(c) : c;
  return { w: g.xmin, s: g.ymin, e: g.xmax, n: g.ymax, lon: cg.x, lat: cg.y };
}

let fangeCb = null;
/** Der nächste Klick auf die Karte (nicht auf einen Zug) liefert cb({ lon, lat }). */
export function fangePunkt(cb) { fangeCb = cb; if (view?.container) view.container.style.cursor = cb ? "crosshair" : ""; }

/** Region (Kreis oder Rechteck) als Umriss auf der Karte; null löscht sie. region: {typ:'kreis',lon,lat,km} | {typ:'bbox',w,s,e,n} */
export function zeichneRegion(region) {
  if (!layerRegion) return;
  layerRegion.removeAll();
  if (!region) return;
  let ring;
  if (region.typ === "kreis") {
    ring = [];
    const dLat = region.km / 111.32, dLon = region.km / (111.32 * Math.cos((region.lat * Math.PI) / 180));
    for (let i = 0; i <= 72; i++) { const a = (i / 72) * 2 * Math.PI; ring.push([region.lon + dLon * Math.cos(a), region.lat + dLat * Math.sin(a)]); }
  } else ring = [[region.w, region.s], [region.e, region.s], [region.e, region.n], [region.w, region.n], [region.w, region.s]];
  layerRegion.add(new Graphic({
    geometry: { type: "polygon", rings: [ring], spatialReference: { wkid: 4326 } },
    symbol: { type: "simple-fill", color: [242, 165, 65, 0.06], outline: { color: [255, 183, 90, 0.9], width: 1.6, style: "dash" } },
  }));
}

/** Auf eine Region (Kreis/Rechteck) zoomen. */
export async function flugZuRegion(region) {
  if (!view || !region) return;
  if (region.typ === "kreis") {
    const dLat = region.km / 111.32, dLon = region.km / (111.32 * Math.cos((region.lat * Math.PI) / 180));
    return safe(view.goTo(new Extent({ xmin: region.lon - dLon, xmax: region.lon + dLon, ymin: region.lat - dLat, ymax: region.lat + dLat, spatialReference: { wkid: 4326 } }), { duration: 1000 }));
  }
  return safe(view.goTo(new Extent({ xmin: region.w, xmax: region.e, ymin: region.s, ymax: region.n, spatialReference: { wkid: 4326 } }), { duration: 1000 }));
}
/** Rechteck (Extent) oder Punkt eines Suchergebnisses in Längen-/Breitengrad: { w, s, e, n } (Punkt: Rechteck von ±0,15°). */
export function extentGeo(geom) {
  if (!geom) return null;
  const wm = geom.spatialReference?.isWebMercator;
  if (geom.type === "extent") { const g = wm ? webMercatorUtils.webMercatorToGeographic(geom) : geom; return { w: g.xmin, s: g.ymin, e: g.xmax, n: g.ymax }; }
  const lon = geom.longitude ?? geom.x, lat = geom.latitude ?? geom.y;
  return Number.isFinite(lon) ? { w: lon - 0.15, s: lat - 0.1, e: lon + 0.15, n: lat + 0.1 } : null;
}