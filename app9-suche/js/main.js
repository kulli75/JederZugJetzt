// Suche – Ablauf: Anmeldung (ArcGIS Online) prüfen → Live-Daten laden → Filter/Ergebnisse/Karte → Assistent.
// Ohne Anmeldung: nur das Anmelde-Tor, keine Daten. Alle Texte aus Daten per textContent (nie innerHTML).
// Der Filter wirkt nur auf die geladenen Records (Lesezugriff); die KI setzt Filter über setFilter, schreibt aber nirgends hin.
import { cfg, S0, S1, beschreibe, hatWert, klasse, kpis, minText, zahl } from "./tools.js";
import { fmtStand, ladeLive } from "./daten.js";
import { prepareAuthentication } from "./auth.js";
import { extentGeo, fangePunkt, flugZu, flugZuDeutschland, flugZuRecords, flugZuRegion, getAusschnitt, initKarte, onZugKlick, setzeBottom, setzeFokus, zeichne, zeichneRegion } from "./karte.js";
import { baueAssistent, regelChat } from "./assistent.js";
import { anwenden, chips, entferne, fromHash, istLeer, leerFilter, merge, norm, normLinienSet, parseText, sortieren, toCsv, toHash, vorschlagsListen } from "./filter.js";

const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const mobil = () => matchMedia("(max-width: 860px)").matches;
const KEY_SAVED = "jzj_suche_gespeichert";
const SEITE = 50;

let store = { records: [], modus: "live", datenstand: null, label: "", abfahrtFeld: null, felder: "" };
let F = leerFilter();            // gesetzter Filter (Chips)
let Fview = F;                   // Filter inklusive Live-Vorschau der Eingabe
let treffer = [];                // gefilterte + sortierte Records (Fview)
let sortKey = "delay", sortDir = -1, shown = SEITE;
let auswahl = null;              // gewählter Zug (Record) oder null
let listen = { linien: [], halte: [], ziele: [], status: [] }, linienSet = new Set();
let auth = null, signedIn = false, kartenBereit = false, vorschauT = null;

const ctx = () => ({ jetzt: Date.now(), aktuellMin: cfg.aktuellMin });
function toast(text, ms = 5000) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
const dez = (v) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const hhmm = (ms) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

// ---------- Bottom-Sheet (Mobil) und Tabs ----------
const SNAPS = { peek: () => 150, half: () => Math.round(innerHeight * 0.5), full: () => Math.round(innerHeight * 0.86) };
let snap = "half";
function setSnap(s) {
  snap = s; document.body.dataset.snap = s;
  const px = SNAPS[s](); document.body.style.setProperty("--sheet-px", px + "px");
  setzeBottom(mobil() ? Math.min(px, Math.round(innerHeight * 0.6)) : null);
}
function initSheet() {
  const sheet = $("sheet"), handle = $("handle"); let y0 = 0, h0 = 0, t0 = 0, aktiv = false;
  handle.addEventListener("pointerdown", (e) => { aktiv = true; y0 = e.clientY; h0 = sheet.offsetHeight; t0 = performance.now(); sheet.classList.add("drag"); handle.setPointerCapture(e.pointerId); });
  handle.addEventListener("pointermove", (e) => { if (aktiv) sheet.style.height = Math.max(110, Math.min(innerHeight * 0.92, h0 + (y0 - e.clientY))) + "px"; });
  const ende = (e) => {
    if (!aktiv) return; aktiv = false; sheet.classList.remove("drag");
    const hNow = sheet.offsetHeight, v = (y0 - e.clientY) / Math.max(1, performance.now() - t0); sheet.style.height = "";
    const ziel = hNow + v * 160, best = Object.keys(SNAPS).reduce((a, k) => (Math.abs(SNAPS[k]() - ziel) < Math.abs(SNAPS[a]() - ziel) ? k : a), "peek");
    setSnap(Math.abs(e.clientY - y0) < 6 ? (snap === "peek" ? "half" : snap === "half" ? "full" : "peek") : best); // Tippen wechselt reihum
  };
  handle.addEventListener("pointerup", ende); handle.addEventListener("pointercancel", ende);
  addEventListener("resize", () => setSnap(snap)); setSnap(mobil() ? "half" : "half");
}
function setTab(t) {
  document.body.dataset.tab = t;
  document.querySelectorAll("#sheet .tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.t === t)));
  document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.dataset.p !== t));
  if (mobil() && snap === "peek") setSnap("half");
}

// ---------- Anmelde-Tor / Kopfzeile ----------
function zeigeTor(text, knoepfe = []) {
  $("gate").hidden = false; $("gateText").textContent = text;
  const box = $("gateBtns"); box.replaceChildren();
  for (const k of knoepfe) { const b = h("button", k.primaer ? "btn" : "btn sek", k.label); b.type = "button"; b.addEventListener("click", k.fn); box.append(b); }
}
async function meldeAn() {
  try { try { sessionStorage.setItem("such_hash", location.hash || ""); } catch { /* ohne Speicher weiter */ } await auth.signIn(); }
  catch (e) { zeigeTor("Anmeldung nicht möglich: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: meldeAn, primaer: true }]); }
}
function renderStatus() {
  const pill = $("modusPill"), alter = store.datenstand ? (Date.now() - store.datenstand) / 60000 : Infinity, alt = alter > cfg.aktuellMin;
  pill.hidden = false; pill.className = "pill " + (alt ? "alt" : "live"); pill.querySelector("b").textContent = alt ? "LIVE · DATEN VERALTET" : "LIVE";
  $("loginBtn").hidden = !(auth && signedIn);
}

// ---------- Filter anwenden und anzeigen ----------
function kartenFokus() {
  if (auswahl) return { typ: "zug", id: auswahl.id };
  return istLeer(Fview) ? { typ: "alle" } : { typ: "ids", ids: new Set(treffer.map((r) => String(r.id))) };
}
function berechne() { treffer = sortieren(anwenden(store.records, Fview, ctx()), sortKey, sortDir); }

function renderChips() {
  const box = $("chips"); box.replaceChildren();
  for (const c of chips(F)) {
    const e = h("span", "chip"); e.append(h("small", "", c.gruppe), h("span", "", c.label));
    const b = h("button", "", "✕"); b.type = "button"; b.setAttribute("aria-label", `Filter ${c.gruppe} ${c.label} entfernen`);
    b.addEventListener("click", () => setF(entferne(F, c.id))); e.append(b); box.append(e);
  }
  const ids = new Set(chips(F).map((c) => c.id));
  for (const c of chips(Fview)) if (!ids.has(c.id)) { const e = h("span", "chip vorschau"); e.append(h("small", "", c.gruppe), h("span", "", c.label)); box.append(e); }
  $("chipsLeer").hidden = chips(F).length === 0;
}
function klassenText(r) { return klasse(r); }
function renderListe() {
  const ol = $("liste"); ol.replaceChildren();
  if (!treffer.length) {
    const li = h("li", "leer", store.records.length ? "Kein Zug passt zu den Filtern." : "Keine Daten geladen."); ol.append(li);
  }
  for (const r of treffer.slice(0, shown)) {
    const k = klassenText(r), li = h("li"), b = h("button", "row"); b.type = "button"; b.setAttribute("aria-pressed", String(!!auswahl && auswahl.id === r.id));
    const t = h("span", "t"); t.append(h("span", "", `${r.linie || "?"} → ${r.ziel || "–"}`), h("small", "", `${r.letzter || "–"} → ${r.naechster || "–"} · ${r.id}`));
    b.append(h("span", "badge " + k, r.linie || "?"), t, h("span", "v " + k, hatWert(r) ? minText(r.delay) : "Fahrplan"));
    b.addEventListener("click", () => zeigeZug(r, true)); li.append(b); ol.append(li);
  }
  $("mehr").hidden = treffer.length <= shown; $("mehr").textContent = `Mehr anzeigen (${Math.min(SEITE, treffer.length - shown)} von ${treffer.length - shown} weiteren)`;
  const k = kpis(treffer), info = $("resInfo"); info.replaceChildren();
  info.append(h("b", "", zahl(treffer.length)), ` von ${zahl(store.records.length)} Zügen`);
  if (k.nWert) info.append(` · Ø ${k.avg < 0 ? "−" : "+"}${dez(Math.abs(k.avg) / 60)} min · ${Math.round(k.quote * 100)} % pünktlich`);
  $("zaehlerN").textContent = `${zahl(treffer.length)} / ${zahl(store.records.length)}`; $("zaehler").hidden = !store.records.length;
  $("resFuss").textContent = `Datenstand ${fmtStand(store.datenstand)} · Positionen berechnet, keine GPS-Messung · pünktlich unter ${S0 / 60} min, stark ab ${S1 / 60} min (Vorschlag) · Filter ändern nur die Ansicht`;
}
function syncControls() {
  $("dmin").value = F.dmin ?? ""; $("dmax").value = F.dmax ?? "";
  document.querySelectorAll("#qualiBox .tgl").forEach((b) => b.setAttribute("aria-pressed", String(F.quali.includes(b.dataset.q))));
  document.querySelectorAll("#artBox .tgl").forEach((b) => b.setAttribute("aria-pressed", String(F.art.includes(b.dataset.a))));
  document.querySelectorAll("#statusBox .tgl").forEach((b) => b.setAttribute("aria-pressed", String(F.status.some((s) => norm(s) === norm(b.dataset.s)))));
  $("frisch").value = F.frisch || "";
  const abfOk = !!store.abfahrtFeld;
  $("abfVon").disabled = $("abfBis").disabled = !abfOk;
  const tm = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
  $("abfVon").value = F.abf ? tm(F.abf.vonMin) : ""; $("abfBis").value = F.abf ? tm(F.abf.bisMin) : "";
  $("abfHinweis").textContent = abfOk ? `Filter nutzt das Layer-Feld „${store.abfahrtFeld}“ (Annahme: Zeit am letzten Halt, Ortszeit; im Layer ungeprüft).`
    : "OFFEN: Der Zug-Layer hat kein erkennbares Abfahrtsfeld (gesucht: abfahrt, departure, dep_time, scheduled_departure, section_start_ts). Dafür braucht es einen Fahrplan-Layer (Daten-Rolle). Felder laut Diagnose: " + (store.felder || "unbekannt") + ".";
  const r = F.region; $("regHinweis").textContent = r ? `Region aktiv: ${r.label || (r.typ === "kreis" ? r.km + " km um gewählten Punkt" : "Rechteck")}.` : "Ortssuche nutzt den Geocoding-Dienst der Organisation (Credits). Eine Auswahl setzt das Rechteck des Ergebnisses als Region.";
}
function renderSaved() {
  const ul = $("saved"); ul.replaceChildren(); let arr = [];
  try { arr = JSON.parse(localStorage.getItem(KEY_SAVED) || "[]"); } catch { arr = []; }
  if (!arr.length) { ul.append(h("li", "hint", "Noch keine gespeicherte Suche.")); return; }
  arr.forEach((s, i) => {
    const li = h("li"), b = h("button", "btn sek name", s.name); b.type = "button"; b.addEventListener("click", () => { setF(fromHash(s.hash), { fliegen: true }); setTab("res"); });
    const d = h("button", "btn sek del", "✕"); d.type = "button"; d.setAttribute("aria-label", "Gespeicherte Suche löschen");
    d.addEventListener("click", () => { arr.splice(i, 1); try { localStorage.setItem(KEY_SAVED, JSON.stringify(arr)); } catch { /* ignorieren */ } renderSaved(); });
    li.append(b, d); ul.append(li);
  });
}
function aktualisiereAnsicht() {
  berechne(); renderChips(); renderListe();
  if (kartenBereit) { zeichne(store.records, kartenFokus()); zeichneRegion(Fview.region); }
}
/** Neuen (festen) Filter setzen. opts.fliegen: Karte auf die Treffer bewegen. */
function setF(neu, opts = {}) {
  F = neu; Fview = F; shown = SEITE;
  if (auswahl && !anwenden([auswahl], Fview, ctx()).length) { auswahl = null; $("zugKarte").hidden = true; }
  const hash = toHash(F); try { history.replaceState(null, "", location.pathname + location.search + hash); } catch { /* ohne Verlauf weiter */ }
  syncControls(); aktualisiereAnsicht();
  if (opts.fliegen) fliegeZuTreffern();
}
async function fliegeZuTreffern() {
  if (!kartenBereit) return;
  if (F.region) { await flugZuRegion(F.region); return; }
  if (treffer.length && treffer.length < store.records.length) await flugZuRecords(treffer); else if (!treffer.length || istLeer(F)) await flugZuDeutschland();
}

// ---------- Suchleiste ----------
function vorschau() {
  clearTimeout(vorschauT);
  vorschauT = setTimeout(() => {
    const txt = $("suchIn").value; Fview = txt.trim() ? merge(F, parseText(txt, linienSet).filter) : F;
    aktualisiereAnsicht(); vorschlaege(txt);
  }, 120);
}
function commit(fliegen = true) {
  const txt = $("suchIn").value; if (!txt.trim()) { if (fliegen) fliegeZuTreffern(); return; }
  const teil = parseText(txt, linienSet); $("suchIn").value = ""; hideSugg();
  setF(merge(F, teil.filter), { fliegen });
  if (teil.unbekannt.length) toast("Nicht verstanden, als Text gesucht: " + teil.unbekannt.join(" "));
  setTab("res"); if (mobil()) setSnap("half");
}
function hideSugg() { $("sugg").hidden = true; $("sugg").replaceChildren(); }
function vorschlaege(txt) {
  const sg = $("sugg"); const letztes = (/(\S+)$/.exec(txt) || [])[1] || ""; const q = norm(letztes), qk = q.replace(/\s+/g, "");
  if (q.length < 2 || /[:<>→]|->/.test(letztes)) { hideSugg(); return; }
  const l = listen.linien.filter((x) => norm(x).replace(/\s+/g, "").startsWith(qk)).slice(0, 4).map((x) => ({ typ: "linie", text: x }));
  const hl = listen.halte.filter((x) => norm(x).includes(q)).slice(0, 6).map((x) => ({ typ: "halt", text: x }));
  const all = [...l, ...hl]; sg.replaceChildren(); if (!all.length) { sg.hidden = true; return; }
  for (const s of all) {
    const li = h("li"), b = h("button", "", ""); b.type = "button"; b.setAttribute("role", "option"); b.append(h("span", "", s.text), h("small", "", s.typ === "linie" ? "Linie" : "Halt / Ziel"));
    b.addEventListener("pointerdown", (e) => e.preventDefault());
    b.addEventListener("click", () => {
      const rest = $("suchIn").value.replace(/\S+$/, "").trimEnd(); $("suchIn").value = rest; Fview = F;
      const t = leerFilter(); if (s.typ === "linie") t.linie.push(s.text); else t.halt.push(s.text);
      setF(merge(F, t), { fliegen: true }); hideSugg(); $("suchIn").focus(); setTab("res");
    });
    li.append(b); sg.append(li);
  }
  sg.hidden = false;
}

// ---------- Zug-Detail ----------
function zeigeZug(r, fliegen = true) {
  auswahl = r; const k = klasse(r), el = $("zugDelay");
  $("zugKlasse").textContent = { ok: "PÜNKTLICH", leicht: "LEICHT VERSPÄTET", stark: "STARK VERSPÄTET", unsicher: "UNSICHER · NUR FAHRPLAN" }[k];
  $("zugTitel").textContent = `${r.linie || "?"} → ${r.ziel || "–"}`; el.className = "delay " + k; el.textContent = hatWert(r) ? minText(r.delay) : "Verspätung unbekannt";
  $("zugVon").textContent = r.letzter || "–"; $("zugNach").textContent = r.naechster || "–"; $("zugId").textContent = r.id;
  $("zugQ").textContent = { echtzeit: "A · aktuelle Prognose", veraltet: "B · ältere Prognose", fahrplan: "C · nur Sollfahrplan" }[r.quali] || r.quali;
  $("zugAbfT").hidden = $("zugAbf").hidden = r.abf == null; if (r.abf != null) $("zugAbf").textContent = hhmm(r.abf) + " (Feld " + store.abfahrtFeld + ")";
  $("zugStand").textContent = "Datenstand " + fmtStand(r.ds || store.datenstand);
  $("zugKarte").hidden = false; if (mobil()) setSnap("peek");
  aktualisiereAnsicht(); if (fliegen) flugZu(r.lon, r.lat, 10);
}
function schliesseZug() { auswahl = null; $("zugKarte").hidden = true; aktualisiereAnsicht(); }

// ---------- Region ----------
function setRegion(region, fliegen = true) { setF({ ...F, region }, { fliegen }); }
function initRegion() {
  $("regAusschnitt").addEventListener("click", () => { const a = getAusschnitt(); if (a) setRegion({ typ: "bbox", w: a.w, s: a.s, e: a.e, n: a.n, label: "Kartenausschnitt" }, false); else toast("Karte noch nicht bereit."); });
  $("regLoeschen").addEventListener("click", () => setRegion(null, false));
  $("regKreis").addEventListener("click", () => {
    const km = Number($("kreisKm").value) || 50; $("fangAbbruch").hidden = false; if (mobil()) setSnap("peek");
    fangePunkt(({ lon, lat }) => { $("fangAbbruch").hidden = true; setRegion({ typ: "kreis", lon, lat, km, label: `${km} km um Punkt` }, true); });
  });
  $("fangAbbruch").addEventListener("click", () => { fangePunkt(null); $("fangAbbruch").hidden = true; });
  $("ortSuche").addEventListener("arcgisSelectResult", (e) => {
    const res = e.detail?.result; const box = extentGeo(res?.extent || res?.feature?.geometry);
    if (!box) { toast("Ort ohne Ausdehnung, keine Region gesetzt."); return; }
    const mw = Math.max(0.3 - (box.e - box.w), 0) / 2, mh = Math.max(0.2 - (box.n - box.s), 0) / 2;
    setRegion({ typ: "bbox", w: box.w - mw, s: box.s - mh, e: box.e + mw, n: box.n + mh, label: res?.name || "Ort" }, true);
  });
}

// ---------- Aktionen ----------
function csvExport() {
  const meta = { datenstand: fmtStand(store.datenstand), filter: chips(F).map((c) => `${c.gruppe}: ${c.label}`).join("; ") };
  const blob = new Blob([toCsv(treffer, meta)], { type: "text/csv;charset=utf-8" }), a = h("a"); a.href = URL.createObjectURL(blob);
  const d = new Date(), p = (n) => String(n).padStart(2, "0"); a.download = `zuege_suche_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.csv`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast(`CSV mit ${treffer.length} Zügen erstellt.`);
}
async function linkKopieren() {
  const url = location.origin + location.pathname + toHash(F);
  try { await navigator.clipboard.writeText(url); toast("Link kopiert (enthält den Filter im Hash)."); } catch { toast("Link: " + url, 9000); }
}
function sucheSpeichern() {
  if (istLeer(F)) { toast("Zuerst einen Filter setzen."); return; }
  let arr = []; try { arr = JSON.parse(localStorage.getItem(KEY_SAVED) || "[]"); } catch { arr = []; }
  const name = chips(F).map((c) => c.label).join(", ").slice(0, 60); arr.unshift({ name, hash: toHash(F), ts: Date.now() });
  try { localStorage.setItem(KEY_SAVED, JSON.stringify(arr.slice(0, 12))); toast("Suche gespeichert."); } catch { toast("Speichern im Browser nicht möglich."); }
  renderSaved();
}

// ---------- Assistent-Werkzeug setFilter ----------
function setFilterTool(i) {
  const mode = i.mode || "replace";
  if (mode === "clear") setF(leerFilter(), { fliegen: true });
  else {
    const t = i.query ? parseText(i.query, linienSet).filter : leerFilter();
    if (i.lineName) t.linie.push(String(i.lineName)); if (i.destination) t.ziel.push(String(i.destination)); if (i.stop) t.halt.push(String(i.stop));
    if (i.trainNumber) t.nr.push(String(i.trainNumber)); if (i.status) t.status.push(String(i.status)); if (i.quality) t.quali.push(String(i.quality)); if (i.trainType) t.art.push(String(i.trainType));
    if (Number.isFinite(Number(i.minimumDelayMinutes)) && i.minimumDelayMinutes !== undefined && i.minimumDelayMinutes !== null) t.dmin = Number(i.minimumDelayMinutes);
    if (Number.isFinite(Number(i.maximumDelayMinutes)) && i.maximumDelayMinutes !== undefined && i.maximumDelayMinutes !== null) t.dmax = Number(i.maximumDelayMinutes);
    setF(merge(mode === "add" ? F : leerFilter(), t), { fliegen: true });
  }
  toast(`Filter gesetzt: ${treffer.length} von ${store.records.length} Zügen.`);
  return {
    mode: "Live", dataTimestamp: fmtStand(store.datenstand), activeFilters: chips(F).map((c) => `${c.gruppe}: ${c.label}`),
    matchingTrains: treffer.length, trainsTotal: store.records.length, trains: treffer.slice(0, 8).map(beschreibe), note: "Der Filter ändert nur die Ansicht. Positionen berechnet, keine GPS-Messung.",
  };
}

// ---------- Verdrahtung ----------
function baueStatusToggles() {
  const box = $("statusBox"); box.replaceChildren();
  for (const s of listen.status) { const b = h("button", "tgl", s); b.type = "button"; b.dataset.s = s; box.append(b); }
}
function toggleIn(key, wert, gleich = (a, b) => a === b) {
  const has = F[key].some((x) => gleich(x, wert)); setF({ ...F, [key]: has ? F[key].filter((x) => !gleich(x, wert)) : [...F[key], wert] });
}
function initEvents() {
  $("suchForm").addEventListener("submit", (e) => { e.preventDefault(); commit(true); });
  $("suchIn").addEventListener("input", vorschau);
  $("suchIn").addEventListener("keydown", (e) => { if (e.key === "Escape") { hideSugg(); } if (e.key === "ArrowDown") { $("sugg").querySelector("button")?.focus(); } });
  $("suchIn").addEventListener("blur", () => setTimeout(hideSugg, 200));
  $("chipsLeer").addEventListener("click", () => setF(leerFilter()));
  document.querySelectorAll("#sheet .tabs button").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.t)));
  $("mehr").addEventListener("click", () => { shown += SEITE; renderListe(); });
  $("sortKey").addEventListener("change", () => { sortKey = $("sortKey").value; sortDir = sortKey === "delay" ? -1 : 1; $("sortDir").textContent = sortDir < 0 ? "↓" : "↑"; shown = SEITE; aktualisiereAnsicht(); });
  $("sortDir").addEventListener("click", () => { sortDir = -sortDir; $("sortDir").textContent = sortDir < 0 ? "↓" : "↑"; shown = SEITE; aktualisiereAnsicht(); });
  $("btnZoom").addEventListener("click", () => { fliegeZuTreffern(); if (mobil()) setSnap("peek"); });
  $("btnCsv").addEventListener("click", csvExport); $("btnLink").addEventListener("click", linkKopieren); $("btnSpeichern").addEventListener("click", sucheSpeichern);
  $("zugX").addEventListener("click", schliesseZug);
  const num = (id) => { const v = $(id).value.trim(); return v === "" || !Number.isFinite(Number(v.replace(",", "."))) ? null : Number(v.replace(",", ".")); };
  $("dmin").addEventListener("input", () => setF({ ...F, dmin: num("dmin") })); $("dmax").addEventListener("input", () => setF({ ...F, dmax: num("dmax") }));
  document.querySelectorAll(".quick [data-min]").forEach((b) => b.addEventListener("click", () => setF(b.dataset.min === "" ? { ...F, dmin: null, dmax: null } : { ...F, dmin: Number(b.dataset.min) })));
  $("qualiBox").addEventListener("click", (e) => { const b = e.target.closest("[data-q]"); if (b) toggleIn("quali", b.dataset.q); });
  $("artBox").addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (b) toggleIn("art", b.dataset.a); });
  $("statusBox").addEventListener("click", (e) => { const b = e.target.closest("[data-s]"); if (b) toggleIn("status", b.dataset.s, (a, c) => norm(a) === norm(c)); });
  $("frisch").addEventListener("change", () => setF({ ...F, frisch: $("frisch").value || null }));
  const abf = () => {
    const mi = (v) => { const m = /^(\d{2}):(\d{2})$/.exec(v); return m ? +m[1] * 60 + +m[2] : null; };
    const a = mi($("abfVon").value), b = mi($("abfBis").value); setF({ ...F, abf: a == null && b == null ? null : { vonMin: a ?? 0, bisMin: b ?? 1439 } });
  };
  $("abfVon").addEventListener("change", abf); $("abfBis").addEventListener("change", abf);
  $("loginBtn").addEventListener("click", () => { auth?.signOut(); location.reload(); });
  initRegion();
}

async function boot() {
  initSheet(); initEvents(); renderSaved(); setTab("res");
  await customElements.whenDefined("arcgis-map");
  const karteP = initKarte($("karte")).then(() => { kartenBereit = true; onZugKlick((id) => { const r = id == null ? null : store.records.find((x) => String(x.id) === String(id)); if (r) zeigeZug(r, false); else if (auswahl) schliesseZug(); }); })
    .catch((e) => { console.error("[karte]", e); toast("Karte konnte nicht geladen werden: " + (e?.message || "Fehler")); });
  if (!cfg.appId) { zeigeTor("Es ist keine Client-ID konfiguriert (config.js). Ohne Anmeldung gibt es keine Daten."); return; }
  try { auth = await prepareAuthentication(); signedIn = !!(await auth.findCredential()); }
  catch (e) { console.warn("[auth]", e); zeigeTor("Die Anmeldung konnte nicht vorbereitet werden: " + (e?.message || "Fehler")); return; }
  if (!signedIn) { zeigeTor("Diese App zeigt Live-Daten aus ArcGIS Online (Organisation sandbox-esridech). Bitte melde dich mit deinem Konto an.", [{ label: "Mit ArcGIS Online anmelden", fn: meldeAn, primaer: true }]); return; }
  try {
    const s = await ladeLive();
    if (!s.records.length) throw new Error(`Der Layer liefert keine Züge mit Position (abgefragt: ${s.diag.abgefragt}).`);
    store = { ...s, abfahrtFeld: s.diag.abfahrtFeld, felder: s.diag.felder };
    toast(`Live: ${s.diag.abgefragt} Züge, ${s.diag.mitWert} mit Verspätungswert. Datenstand ${fmtStand(s.datenstand)}`, 7000);
  } catch (e) {
    console.warn("[live]", e);
    zeigeTor("Live-Daten konnten nicht geladen werden: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: () => location.reload(), primaer: true }, { label: "Mit anderem Konto anmelden", fn: () => { auth.signOut(); location.reload(); }, primaer: false }]);
    return;
  }
  $("gate").hidden = true; listen = vorschlagsListen(store.records); linienSet = normLinienSet(listen.linien); baueStatusToggles();
  // Filter aus dem Link (Hash) oder aus dem Stand vor der Anmelde-Weiterleitung wiederherstellen
  let hash = location.hash; if (!/[=]/.test(hash)) { try { hash = sessionStorage.getItem("such_hash") || ""; } catch { hash = ""; } } try { sessionStorage.removeItem("such_hash"); } catch { /* egal */ }
  renderStatus(); F = fromHash(hash); Fview = F; syncControls(); berechne(); renderChips(); renderListe();
  await karteP; zeichne(store.records, kartenFokus()); zeichneRegion(F.region); if (!istLeer(F)) fliegeZuTreffern();
  const assistOpts = {
    live: true, getStore: () => store, zeigeZug: (r) => zeigeZug(r, true), setFilter: setFilterTool,
    onFehler: (msg) => {
      const hint = $("kiHinweis"); hint.textContent = "KI-Assistent meldet einen Fehler: " + msg + " "; hint.style.color = "var(--rot)";
      const b = h("button", "btn", "Ohne KI weiter"); b.type = "button"; b.addEventListener("click", () => { regelChat($("kiHost"), assistOpts, "REGELBASIERT · OHNE KI · Esri-Assistent hat einen Fehler gemeldet"); hint.textContent = "Regelbasierte Antworten ohne Sprachmodell. „Filter: …“ setzt Filter."; hint.style.color = ""; });
      hint.append(b);
    },
  };
  window.JZJ_SUCHE = { assistOpts, setFilter: setFilterTool }; // Zugang für Tests und die Konsole (liest/setzt nur die Ansicht)
  const form = await baueAssistent($("kiHost"), assistOpts);
  $("kiHinweis").textContent = form === "esri" ? "Esri-KI-Assistent (Beta), Agent „Zuglage“ mit Werkzeug setFilter (nur Ansicht). Antworten nennen den Datenstand; Zahlen stammen aus Berechnungen." : "Regelbasierte Antworten ohne Sprachmodell (der Esri-Assistent konnte nicht starten). „Filter: …“ setzt Filter.";
  setInterval(async () => {
    try {
      const s = await ladeLive(); if (!s.records.length) return;
      store = { ...s, abfahrtFeld: s.diag.abfahrtFeld, felder: s.diag.felder }; listen = vorschlagsListen(store.records); linienSet = normLinienSet(listen.linien);
      if (auswahl) auswahl = store.records.find((r) => r.id === auswahl.id) || null; if (!auswahl) $("zugKarte").hidden = true;
      renderStatus(); aktualisiereAnsicht();
    } catch (e) { console.warn("[refresh]", e); toast("Aktualisierung fehlgeschlagen, letzter Stand bleibt sichtbar."); }
  }, cfg.refreshS * 1000);
}
boot().catch((e) => { console.error(e); zeigeTor("Fehler beim Start: " + (e?.message || e)); });
