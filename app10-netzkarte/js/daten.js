// Datenzugriff: nur Live aus dem Feature Layer StoreLatest (nur lesend, nur nach Anmeldung bei ArcGIS Online).
// Ergebnis: { records, modus: 'live', datenstand: ms|null, label, diag }
import { cfg } from "./tools.js";

const qualiAus = (a) => {
  if (typeof a.qualitaet === "string" && ["echtzeit", "veraltet", "fahrplan"].includes(a.qualitaet)) return a.qualitaet;
  if (a.quality === "A") return "echtzeit";
  if (a.quality === "B") return "veraltet";
  if (a.quality === "C" || a.status === "unsicher") return "fahrplan";
  return "echtzeit"; // Annahme, falls der Layer kein Qualitätsfeld hat
};
const zeitAus = (v) => (v == null ? null : typeof v === "number" ? v : Number.isNaN(Date.parse(v)) ? null : Date.parse(v));

// Optionale Haltkoordinaten im Zug-Layer (Feldnamen sind NICHT bekannt, es wird nur geprüft, ob diese Kandidaten in der Laufzeit-Feldliste stehen).
// Vorhandene Koordinaten ersetzen in baueNetz() die Schätzung (Schalter cfg.haltKoordinatenAusLayer, Standard an).
const KOORD_FELDER = ["last_stop_lon", "last_stop_lat", "next_stop_lon", "next_stop_lat"];
const ID_FELDER = ["last_stop_id", "next_stop_id", "last_stop_eva", "next_stop_eva", "eva", "stop_id"]; // nur zur Diagnose, noch nicht genutzt
const zahlOderNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const posAus = (lon, lat) => { const x = zahlOderNull(lon), y = zahlOderNull(lat); return x != null && y != null && x >= -180 && x <= 180 && y >= -90 && y <= 90 && !(x === 0 && y === 0) ? { lon: x, lat: y } : null; };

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
    letzterPos: posAus(a.last_stop_lon, a.last_stop_lat),
    naechsterPos: posAus(a.next_stop_lon, a.next_stop_lat),
    lon: geom?.longitude ?? a.lon,
    lat: geom?.latitude ?? a.lat,
    ds: zeitAus(a.datenstand) ?? zeitAus(a.ts),
  };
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
    felder: layer.fields.map((f) => f.name).join(", "),
    haltKoordFelder: KOORD_FELDER.filter((k) => layer.fields.some((f) => f.name.toLowerCase() === k)),
    haltIdFelder: ID_FELDER.filter((k) => layer.fields.some((f) => f.name.toLowerCase() === k)),
    mitHaltKoordinaten: records.filter((r) => r.letzterPos || r.naechsterPos).length, beispiel: features[0] ? JSON.stringify(features[0].attributes).slice(0, 400) : "–" };
  console.info("[live] Diagnose", diag);
  return { records, modus: "live", datenstand: stand, label: "Live · Feature Layer " + (layer.title || "StoreLatest"), diag };
}

export const fmtStand = (ms) => (ms ? new Date(ms).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "medium" }) + " Ortszeit" : "unbekannt");

