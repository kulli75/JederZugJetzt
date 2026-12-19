// Datenzugriff: nur Live aus dem Feature Layer StoreLatest (nur lesend, nur nach Anmeldung bei ArcGIS Online).
// Ergebnis: { records, modus: 'live', datenstand: ms|null, label, diag }
// Record: { id, linie, ziel, status, quali, delay, letzter, naechster, bearing, lon, lat, ds, abf }
// abf = Abfahrtszeit in ms, NUR wenn der Layer ein passendes Feld hat (siehe ABF_FELD). Sonst null. Das Feld ist im Layer nicht bestätigt.
import { cfg } from "./tools.js";

const qualiAus = (a) => {
  if (typeof a.qualitaet === "string" && ["echtzeit", "veraltet", "fahrplan"].includes(a.qualitaet)) return a.qualitaet;
  if (a.quality === "A") return "echtzeit";
  if (a.quality === "B") return "veraltet";
  if (a.quality === "C" || a.status === "unsicher") return "fahrplan";
  return "echtzeit"; // Annahme, falls der Layer kein Qualitätsfeld hat
};
const zeitAus = (v) => (v == null ? null : typeof v === "number" ? v : Number.isNaN(Date.parse(v)) ? null : Date.parse(v));

/** Feldnamen, die als Abfahrtszeit gelesen werden (ANNAHME, im Layer ungeprüft). section_start_ts = Zeit am letzten Halt (Replay-Datei). */
export const ABF_FELD = /^(abfahrt|abfahrtszeit|departure|departure_time|dep_time|scheduled_departure|section_start_ts)$/i;

export function normiere(attr, geom) {
  const a = {};
  for (const k of Object.keys(attr)) a[k.toLowerCase()] = attr[k];
  const abfKey = Object.keys(a).find((k) => ABF_FELD.test(k));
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
    abf: abfKey ? zeitAus(a[abfKey]) : null,
  };
}

// <<HOLE>> (der Testserver ersetzt diesen Block durch aufgezeichnete Replay-Daten, siehe README; normiere() bleibt echter Code)
async function holeFeatures() {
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
  return { features, felder: layer.fields.map((f) => f.name), titel: layer.title || "StoreLatest" };
}
// <</HOLE>>

export async function ladeLive() {
  const { features, felder, titel } = await holeFeatures();
  const records = features.map((f) => normiere(f.attributes, f.geometry)).filter((r) => Number.isFinite(r.lon) && Number.isFinite(r.lat));
  const stand = records.reduce((m, r) => (r.ds && r.ds > m ? r.ds : m), 0) || null;
  const abfahrtFeld = felder.find((n) => ABF_FELD.test(n)) || null;
  const diag = { abgefragt: features.length, mitPosition: records.length, mitWert: records.filter((r) => r.delay != null && r.quali !== "fahrplan").length,
    felder: felder.join(", "), abfahrtFeld, beispiel: features[0] ? JSON.stringify(features[0].attributes).slice(0, 400) : "–" };
  console.info("[live] Diagnose", diag);
  return { records, modus: "live", datenstand: stand, label: "Live · Feature Layer " + titel, diag };
}

export const fmtStand = (ms) => (ms ? new Date(ms).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "medium" }) + " Ortszeit" : "unbekannt");
