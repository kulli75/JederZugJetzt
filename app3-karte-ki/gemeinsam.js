// Gemeinsame Bausteine der Apps 3 bis 5 (Quelle: arbeit/lku/apps-gemeinsam/, per tools/kopieren.ps1 in jede App kopiert).
// Datenquelle: Feature Layer JZJ_Zugpositionen_StoreLatest (Velocity). Positionen sind berechnet, keine GPS-Messung.
// Regeln (CLAUDE.md §5): Kennzahlen nur aus Abfragen am Layer, Datenstand sichtbar, veraltete Daten gekennzeichnet, keine Ebenen zur Laufzeit zur WebMap hinzufügen.
export const cfg = window.JZJ_CONFIG;
export const S0 = cfg.schwellenMin[0] * 60, S1 = cfg.schwellenMin[1] * 60;
export const $ = (id) => document.getElementById(id);
export const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
export const FARBEN = { g: "#3ec97b", o: "#F2A541", r: "#ff6b6b", n: "#8A97AD" };
export const klasse = (d) => (d == null ? "" : d >= S1 ? "r" : d >= S0 ? "o" : "g");
export const farbeDelay = (d) => (d == null ? FARBEN.n : d >= S1 ? FARBEN.r : d >= S0 ? FARBEN.o : FARBEN.g);
export const minText = (d) => (d == null ? "–" : d < S0 ? "pünktlich" : "+" + Math.round(d / 60) + " min");
export const zeit = (ms) => (ms ? new Date(ms).toLocaleTimeString("de-DE") : "–");
export const zahl = (n) => (n == null || Number.isNaN(n) ? "–" : Number(n).toLocaleString("de-DE"));
export const prozent = (a, b) => (b ? Math.round((a / b) * 100) + " %" : "–");

// ---- Zugkategorie: ABGELEITET aus dem Liniennamen (VORSCHLAG, der Layer hat kein Kategorie-Feld) ----
export const KATEGORIEN = {
  fern: { name: "Fernverkehr", praefix: ["ICE", "IC", "EC", "FLX", "NJ", "RJ"] },
  regional: { name: "Regionalverkehr", praefix: ["RE", "RB", "IRE", "MEX", "RS"] },
  sbahn: { name: "S-Bahn", praefix: ["S0", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9"] },
};
export const kategorie = (linie) => {
  const l = String(linie || "").toUpperCase().replace(/\s+/g, "");
  if (/^S\d/.test(l)) return "sbahn";
  for (const k of ["fern", "regional"]) if (KATEGORIEN[k].praefix.some((p) => l.startsWith(p))) return k;
  return "sonstige";
};
const likes = (keys) => keys.flatMap((k) => KATEGORIEN[k].praefix.map((p) => `linie LIKE '${p}%'`));
export const kategorieWhere = (aktiv) => {
  const alle = ["fern", "regional", "sbahn", "sonstige"], sel = alle.filter((k) => aktiv.has(k));
  if (sel.length === 0 || sel.length === alle.length) return "";
  const teile = likes(sel.filter((k) => k !== "sonstige"));
  if (sel.includes("sonstige")) teile.push(`(linie IS NULL OR NOT (${likes(["fern", "regional", "sbahn"]).join(" OR ")}))`);
  return "(" + teile.join(" OR ") + ")";
};

// ---- Darstellung: Donut als SVG ----
export function donut(teile, mitte, klein) {
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 42 42"); svg.setAttribute("class", "donut"); svg.setAttribute("role", "img");
  const summe = teile.reduce((s, t) => s + t.wert, 0);
  const kreis = (farbe, dash, off) => { const c = document.createElementNS(ns, "circle"); c.setAttribute("cx", "21"); c.setAttribute("cy", "21"); c.setAttribute("r", "15.9155"); c.setAttribute("fill", "none"); c.setAttribute("stroke", farbe); c.setAttribute("stroke-width", "5"); if (dash) { c.setAttribute("stroke-dasharray", dash); c.setAttribute("stroke-dashoffset", String(off)); } return c; };
  svg.appendChild(kreis("rgba(121,184,255,.15)"));
  let off = 25;
  if (summe > 0) teile.forEach((t) => { if (!t.wert) return; const p = (t.wert / summe) * 100; svg.appendChild(kreis(t.farbe, `${p} ${100 - p}`, off)); off -= p; });
  const t1 = document.createElementNS(ns, "text"); t1.setAttribute("x", "21"); t1.setAttribute("y", klein ? "21" : "23"); t1.setAttribute("text-anchor", "middle"); t1.setAttribute("class", "donut-zahl"); t1.textContent = mitte; svg.appendChild(t1);
  if (klein) { const t2 = document.createElementNS(ns, "text"); t2.setAttribute("x", "21"); t2.setAttribute("y", "26.5"); t2.setAttribute("text-anchor", "middle"); t2.setAttribute("class", "donut-klein"); t2.textContent = klein; svg.appendChild(t2); }
  return svg;
}
export function balken(name, wert, max, farbe, text) {
  const r = el("div", "bal"), b = el("span", "bal-b"), i = el("i"); i.style.width = (max > 0 ? Math.max(2, Math.round((wert / max) * 100)) : 0) + "%"; i.style.background = farbe; b.appendChild(i);
  r.append(el("span", "bal-n", name), b, el("span", "bal-w", text)); return r;
}

// ---- Hell/Dunkel ----
export function initModus(knopf, mapEl) {
  const setzen = (hell) => {
    document.body.classList.toggle("calcite-mode-light", hell); document.body.classList.toggle("calcite-mode-dark", !hell);
    if (knopf) { knopf.replaceChildren(window.jzjIcon(hell ? "mond" : "sonne")); const t = hell ? "Dunklen Modus einschalten" : "Hellen Modus einschalten"; knopf.title = t; knopf.setAttribute("aria-label", t); }
    if (mapEl && mapEl.map) setzeBasemap(mapEl, hell);
    try { localStorage.setItem("jzj-modus", hell ? "hell" : "dunkel"); } catch (e) { /* ignorieren */ }
  };
  let g = null; try { g = localStorage.getItem("jzj-modus"); } catch (e) { /* ignorieren */ }
  setzen(g === "hell");
  if (knopf) knopf.addEventListener("click", () => setzen(!document.body.classList.contains("calcite-mode-light")));
}
export async function setzeBasemap(mapEl, hell) {
  const [Basemap] = await $arcgis.import(["@arcgis/core/Basemap.js"]);
  const b = new Basemap({ style: { id: hell ? "arcgis/light-gray" : "arcgis/dark-gray" } }); await b.load(); mapEl.map.basemap = b;
}

// ---- Frische-Fenster (siehe App 2): sind alle Positionen älter als aktuellMin, gilt der jüngste Datenstand als Bezug und wird als VERALTET gekennzeichnet ----
export const frisch = (ctx) => `datenstand >= ${ctx.bezug - cfg.aktuellMin * 60000}`;
export const wo = (ctx, zusatz) => [frisch(ctx), ctx.filter, zusatz].filter(Boolean).join(" AND ");
const stat = (typ, feld, name) => ({ statisticType: typ, onStatisticField: feld, outStatisticFieldName: name });
export async function bestimmeBezug(ctx) {
  const r = await ctx.layer.queryFeatures({ where: "1=1", outStatistics: [stat("max", "datenstand", "ds")] });
  const jung = r.features[0] && r.features[0].attributes.ds;
  ctx.veraltet = !!jung && jung < Date.now() - cfg.aktuellMin * 60000;
  ctx.bezug = ctx.veraltet ? jung : Date.now(); ctx.jung = jung;
  return jung;
}
export const veraltetText = (ctx) => (ctx.veraltet ? `VERALTET: jüngster Datenstand ${new Date(ctx.jung).toLocaleString("de-DE")}, ${Math.round((Date.now() - ctx.jung) / 60000)} min alt. Gezeigt wird der letzte Stand, keine Live-Lage.` : "");
export const artText = (ctx, s) => (!s.gesamt ? "keine Daten" : ctx.veraltet ? "VERALTET (letzter Stand, nicht live)" : s.replay.size === 1 && s.replay.has("nein") ? "live (Feld replay = nein)" : s.replay.size === 1 && s.replay.has("ja") ? "REPLAY" : "gemischt (live und Replay)");

// ---- Statistik serverseitig (outStatistics). Leere Gruppen ohne Werte werden verworfen ----
export async function holeStats(ctx, o = {}) {
  const L = ctx.layer, w = wo(ctx);
  const q = async (x) => (await L.queryFeatures(x)).features.map((f) => f.attributes);
  const ok = (a) => a.filter((r) => r && Number.isFinite(Number(r.n)) && Number(r.n) > 0);
  const eins = async (zusatz) => { const a = ok(await q({ where: w + zusatz, outStatistics: [stat("count", "objectid", "n")] })); return a[0] ? Number(a[0].n) : 0; };
  const [lin, sta, pk, leicht, stark, absch] = await Promise.all([
    q({ where: w, groupByFieldsForStatistics: ["linie"], outStatistics: [stat("count", "objectid", "n"), stat("avg", "delay_s", "avg_d")] }),
    q({ where: w, groupByFieldsForStatistics: ["status", "replay"], outStatistics: [stat("count", "objectid", "n")] }),
    eins(` AND delay_s < ${S0}`), eins(` AND delay_s >= ${S0} AND delay_s < ${S1}`), eins(` AND delay_s >= ${S1}`),
    o.abschnitte ? q({ where: w + " AND last_stop IS NOT NULL AND next_stop IS NOT NULL", groupByFieldsForStatistics: ["last_stop", "next_stop"], outStatistics: [stat("count", "objectid", "n"), stat("avg", "delay_s", "avg_d")] }) : Promise.resolve([]),
  ]);
  const linien = ok(lin).map((r) => ({ linie: r.linie, n: Number(r.n), avg: r.avg_d })), status = {}, replay = new Set();
  ok(sta).forEach((r) => { status[r.status || "ohne Status"] = (status[r.status || "ohne Status"] || 0) + Number(r.n); replay.add(String(r.replay || "").toLowerCase()); });
  const gesamt = linien.reduce((s, l) => s + l.n, 0);
  const kat = { fern: 0, regional: 0, sbahn: 0, sonstige: 0 }; linien.forEach((l) => { kat[kategorie(l.linie)] += l.n; });
  return { gesamt, linien, status, replay, pk, leicht, stark, ausf: status["ausgefallen"] || 0, kat,
    abschnitte: ok(absch).filter((a) => a.avg_d != null).map((a) => ({ von: a.last_stop, nach: a.next_stop, n: Number(a.n), avg: a.avg_d })).sort((a, b) => b.avg - a.avg) };
}
export async function holeZuege(ctx, o = {}) {
  const r = await ctx.layer.queryFeatures({ where: wo(ctx, o.where), outFields: ["*"], orderByFields: [o.sort || "delay_s DESC"], num: o.num || 50, returnGeometry: true });
  return r.features;
}

// ---- Zug: Popup, Fortschritt ----
export const zugTabelle = (a) => {
  const tab = el("table", "popup-tab");
  [["Linie", a.linie], ["Ziel", a.destination], ["Letzter Halt", a.last_stop], ["Nächster Halt", a.next_stop], ["Verspätung", a.delay_s == null ? null : minText(a.delay_s) + (a.delay_s >= S0 ? ` (${a.delay_s} s)` : "")],
    ["Status", a.status], ["Positionsqualität", a.quality], ["Fahrt (trip_id)", a.trip_id], ["Richtung", a.bearing == null ? null : Math.round(a.bearing) + "°"],
    ["Datenstand", a.datenstand ? new Date(a.datenstand).toLocaleString("de-DE") : null], ["Replay", a.replay], ["Betriebstag", a.service_date]]
    .forEach(([k, v]) => { if (v == null || v === "") return; const tr = el("tr"); tr.append(el("th", "", k), el("td", "", String(v))); tab.appendChild(tr); });
  return tab;
};
// Anteil der Strecke zwischen letztem und nächstem Halt (aus position_m, section_start_m, section_end_m: berechnet, keine GPS-Messung)
export const fortschritt = (a) => {
  const s = a.section_start_m, e = a.section_end_m, p = a.position_m;
  if (![s, e, p].every((x) => typeof x === "number") || e <= s) return null;
  return { anteil: Math.min(1, Math.max(0, (p - s) / (e - s))), hinterKm: Math.max(0, (p - s) / 1000), laengeKm: (e - s) / 1000, laufwegKm: p / 1000 };
};

// ---- Layer ohne Karte (Dashboard) ----
export async function ladeLayerOhneKarte() {
  const [identityManager, OAuthInfo, esriConfig, FeatureLayer] = await $arcgis.import(["@arcgis/core/identity/IdentityManager.js", "@arcgis/core/identity/OAuthInfo.js", "@arcgis/core/config.js", "@arcgis/core/layers/FeatureLayer.js"]);
  void identityManager; void OAuthInfo; void esriConfig;
  const layer = new FeatureLayer({ portalItem: { id: cfg.zuegeItemId, portal: { url: cfg.portalUrl } }, layerId: 0 });
  await layer.load();
  return { layer, bezug: Date.now(), veraltet: false, filter: "", jung: null };
}

// ---- Karte aus der WebMap ----
export async function starteKarte(mapEl, o = {}) {
  const popupEl = document.querySelector("arcgis-popup");
  await mapEl.viewOnReady(); await mapEl.map.load();
  await setzeBasemap(mapEl, document.body.classList.contains("calcite-mode-light"));
  const layer = mapEl.map.layers.toArray().find((l) => l.queryFeatures && new RegExp(cfg.zuegeLayerTitel, "i").test(l.title || ""));
  if (!layer) throw new Error("In der WebMap gibt es keine Ebene mit „" + cfg.zuegeLayerTitel + "“ im Titel.");
  await layer.load(); layer.refreshInterval = cfg.refreshS / 60; // Minuten
  const ctx = { layer, mapEl, popupEl, bezug: Date.now(), veraltet: false, filter: "", jung: null, onAuswahl: o.onAuswahl || (() => {}) };
  // Darstellung wie in jegos App: Pfeil nach bearing in Verspätungsfarbe, Größe nach Maßstab; Linien-Piktogramm ab 1:1,5 Mio. als Grafik der Ansicht (keine neue Ebene)
  const rand = document.body.classList.contains("calcite-mode-light") ? "#FFFFFF" : "#10192B";
  const pfeil = (c) => ({ type: "simple-marker", style: "triangle", size: 14, color: c, outline: { color: rand, width: 1.5 } });
  layer.renderer = { type: "class-breaks", field: "delay_s",
    visualVariables: [{ type: "rotation", field: "bearing", rotationType: "geographic" }, { type: "size", valueExpression: "$view.scale", stops: [{ value: 600000, size: 16 }, { value: 3000000, size: 11 }, { value: 12000000, size: 7 }] }],
    defaultSymbol: pfeil(FARBEN.n), classBreakInfos: [{ minValue: -1e9, maxValue: S0 - 1, symbol: pfeil(FARBEN.g) }, { minValue: S0, maxValue: S1 - 1, symbol: pfeil(FARBEN.o) }, { minValue: S1, maxValue: 1e9, symbol: pfeil(FARBEN.r) }] };
  layer.labelsVisible = false;
  const cache = new Map();
  const badge = (linie, delay) => {
    const c = farbeDelay(delay), name = String(linie || "Zug").replace(/\s+/g, "").replace(/[<>&"']/g, ""), ck = c + "|" + name + "|" + rand;
    if (!cache.has(ck)) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="58" height="24" viewBox="0 0 58 24"><rect x="1" y="1" width="56" height="22" rx="5" fill="${c}" stroke="${rand}" stroke-width="1.5"/>` +
        `<g fill="#10192B"><rect x="7" y="5" width="12" height="11" rx="3"/><rect x="9" y="7" width="3.5" height="3.5" fill="${c}"/><rect x="13.5" y="7" width="3.5" height="3.5" fill="${c}"/><rect x="8" y="17" width="10" height="1.6" rx=".8"/><circle cx="10" cy="20" r="1.3"/><circle cx="16" cy="20" r="1.3"/></g>` +
        `<text x="24" y="16.5" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" fill="#10192B">${name}</text></svg>`;
      cache.set(ck, { type: "picture-marker", url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), width: 58, height: 24, yoffset: 20 });
    }
    return cache.get(ck);
  };
  let laeuft = false;
  ctx.zeichneBadges = async () => {
    const v = mapEl.view; if (!v || laeuft) return; laeuft = true;
    try {
      const [Graphic] = await $arcgis.import(["@arcgis/core/Graphic.js"]);
      v.graphics.removeMany(v.graphics.toArray().filter((g) => g.attributes && g.attributes.__badge));
      if (v.scale > 1500000) return;
      const r = await layer.queryFeatures({ where: wo(ctx), geometry: v.extent, outFields: [layer.objectIdField, "linie", "delay_s"], num: 1500, returnGeometry: true });
      v.graphics.addMany(r.features.map((f) => new Graphic({ geometry: f.geometry, symbol: badge(f.attributes.linie, f.attributes.delay_s), attributes: { __badge: true, [layer.objectIdField]: f.attributes[layer.objectIdField] } })));
    } catch (e) { console.warn("Piktogramme:", e); } finally { laeuft = false; }
  };
  const [reactiveUtils] = await $arcgis.import(["@arcgis/core/core/reactiveUtils.js"]);
  let t = null; reactiveUtils.watch(() => mapEl.view.stationary, (s) => { if (s) { clearTimeout(t); t = setTimeout(ctx.zeichneBadges, 300); } });
  // Auswahl: vollständige Attribute per Abfrage (das Kartensymbol trägt nur Renderer-Felder)
  ctx.waehle = async (f, zoom) => {
    if (!f) return; ctx.onAuswahl(f);
    if (!f.geometry) return;
    if (popupEl) { popupEl.location = f.geometry; popupEl.heading = `${f.attributes.linie || "Zug"} · berechnete Position (keine GPS-Messung)`; popupEl.content = zugTabelle(f.attributes); popupEl.open = true; }
    if (zoom) { try { await mapEl.goTo({ target: f.geometry, zoom: Math.max(mapEl.zoom, 10) }); } catch (e) { /* unterbrochen */ } }
  };
  mapEl.addEventListener("arcgisViewClick", async (ev) => {
    try {
      const erg = await mapEl.hitTest(ev.detail);
      const tr = (erg.results || []).find((r) => r.type === "graphic" && r.graphic && r.graphic.attributes);
      if (!tr) { if (popupEl) popupEl.open = false; return; }
      const lyr = tr.layer || tr.graphic.layer;
      if (lyr === layer || tr.graphic.attributes.__badge) {
        const oid = tr.graphic.attributes[layer.objectIdField] ?? tr.graphic.attributes.objectid;
        const r = await layer.queryFeatures({ objectIds: [oid], outFields: ["*"], returnGeometry: true });
        if (r.features[0]) ctx.waehle(r.features[0], false);
      } else if (popupEl) {
        const tab = el("table", "popup-tab");
        Object.entries(tr.graphic.attributes).forEach(([k, v]) => { if (v == null || v === "") return; const x = el("tr"); x.append(el("th", "", k), el("td", "", String(v))); tab.appendChild(x); });
        popupEl.location = ev.detail.mapPoint; popupEl.heading = (lyr && lyr.title) || "Objekt"; popupEl.content = tab; popupEl.open = true;
      }
    } catch (e) { console.error(e); }
  });
  ctx.zoomAufZuege = async () => {
    try {
      const r = await layer.queryExtent({ where: wo(ctx) });
      if (r && r.count > 0 && r.extent) { const ex = r.extent; if (ex.width === 0 && ex.height === 0) await mapEl.goTo({ target: ex.center, zoom: 11 }); else await mapEl.goTo({ target: ex.clone().expand(1.4) }); }
    } catch (e) { console.warn("Zoom auf Züge:", e); }
  };
  ctx.setzeFilter = async () => { await bestimmeBezug(ctx); layer.definitionExpression = wo(ctx); };
  // Zoom-Knöpfe
  ctx.zoomRein = () => { mapEl.zoom = mapEl.zoom + 1; }; ctx.zoomRaus = () => { mapEl.zoom = mapEl.zoom - 1; };
  return ctx;
}
export const meldung = (text, fehler = false) => { const s = $("status"); if (!s) return; s.textContent = text; s.className = fehler ? "fehler" : ""; s.style.display = text ? "block" : "none"; };
export const uhr = (zeitEl, datumEl) => { const t = () => { const d = new Date(); if (zeitEl) zeitEl.textContent = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }); if (datumEl) datumEl.textContent = d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "long", year: "numeric" }); }; t(); setInterval(t, 20000); };

// ---- Mobile Navigation (untere Leiste, nur ≤ 640 px sichtbar): setzt body[data-m] und blendet die zugehörige Ansicht ein ----
export function initMobilNav(nach) {
  const bs = [...document.querySelectorAll(".mnav button")];
  bs.forEach((b) => b.addEventListener("click", () => {
    document.body.dataset.m = b.dataset.m; bs.forEach((x) => x.classList.toggle("an", x === b));
    setTimeout(() => window.dispatchEvent(new Event("resize")), 60); if (nach) nach(b.dataset.m);
  }));
}
