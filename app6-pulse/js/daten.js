// Datenzugriff: Live (Feature Layer StoreLatest, nur lesend) oder Demo (eingebettetes Replay).
// Beide Wege liefern dieselbe Form: { records, modus: 'live'|'demo', datenstand: ms|null, label }
import { DEMO_META, DEMO_SPALTEN, DEMO_ZEILEN } from "../demo-daten.js";
import { cfg } from "./tools.js";

const qualiAus = (a) => {
  if (typeof a.qualitaet === "string" && ["echtzeit", "veraltet", "fahrplan"].includes(a.qualitaet)) return a.qualitaet;
  if (a.quality === "A") return "echtzeit";
  if (a.quality === "B") return "veraltet";
  if (a.quality === "C" || a.status === "unsicher") return "fahrplan";
  return "echtzeit"; // Annahme, falls der Layer kein Qualitätsfeld hat
};
const zeitAus = (v) => (v == null ? null : typeof v === "number" ? v : Number.isNaN(Date.parse(v)) ? null : Date.parse(v));

function normiere(attr, geom) {
  const a = {};
  for (const k of Object.keys(attr)) a[k.toLowerCase()] = attr[k];
  return {
    id: String(a.trip_id ?? a.objectid ?? ""),
    linie: a.linie ?? "",
    ziel: a.destination ?? "",
    status: a.status ?? "",
    quali: qualiAus(a),
    delay: typeof a.delay_s === "number" ? a.delay_s : null,
    letzter: a.last_stop ?? "",
    naechster: a.next_stop ?? "",
    bearing: typeof a.bearing === "number" ? a.bearing : 0,
    lon: geom?.longitude ?? a.lon,
    lat: geom?.latitude ?? a.lat,
    ds: zeitAus(a.datenstand) ?? zeitAus(a.ts),
  };
}

export function ladeDemo() {
  const ds = Date.parse(DEMO_META.datenstand);
  const records = DEMO_ZEILEN.map((z) => {
    const a = {};
    DEMO_SPALTEN.forEach((s, i) => (a[s] = z[i]));
    return { id: String(a.trip_id), linie: a.linie, ziel: a.destination, status: a.status, quali: a.qualitaet, delay: a.delay_s, letzter: a.last_stop, naechster: a.next_stop, bearing: a.bearing, lon: a.lon, lat: a.lat, ds };
  });
  return { records, modus: "demo", datenstand: ds, label: DEMO_META.label };
}

export async function ladeLive() {
  const [FeatureLayer] = await $arcgis.import(["@arcgis/core/layers/FeatureLayer.js"]);
  const layer = new FeatureLayer({ portalItem: { id: cfg.zuegeItemId }, layerId: 0 });
  await layer.load();
  const features = [];
  let start = 0;
  for (let seite = 0; seite < 20; seite++) {
    const r = await layer.queryFeatures({ where: "1=1", outFields: ["*"], returnGeometry: true, outSpatialReference: { wkid: 4326 }, orderByFields: [layer.objectIdField], start, num: 2000 });
    features.push(...r.features);
    if (!r.exceededTransferLimit || r.features.length === 0) break;
    start += r.features.length;
  }
  const records = features.map((f) => normiere(f.attributes, f.geometry)).filter((r) => Number.isFinite(r.lon) && Number.isFinite(r.lat));
  const stand = records.reduce((m, r) => (r.ds && r.ds > m ? r.ds : m), 0) || null;
  const diag = { abgefragt: features.length, mitPosition: records.length, mitWert: records.filter((r) => r.delay != null && r.quali !== "fahrplan").length,
    felder: layer.fields.map((f) => f.name).join(", "), beispiel: features[0] ? JSON.stringify(features[0].attributes).slice(0, 400) : "–" };
  console.info("[live] Diagnose", diag);
  return { records, modus: "live", datenstand: stand, label: "Live · Feature Layer " + (layer.title || "StoreLatest"), diag };
}

export const fmtStand = (ms) => (ms ? new Date(ms).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "medium" }) + " Ortszeit" : "unbekannt");
