// Netzkarte (Web Map) – Ablauf: Anmeldung (ArcGIS Online) prüfen → Live-Daten laden (Kennzahlen, Listen, Assistent) → Karte aus der Web Map → Assistent.
// Die Karte rendert nichts selbst: Zugdarstellung, Arcade und Popups stammen aus der Web Map (js/karte_webmap.js).
// Ohne Anmeldung nur das Anmelde-Tor, keine Daten. Texte aus Daten immer per textContent (nie innerHTML).
import { cfg, S0, S1, findTrip, hotspots, kpis, minText, worstLines, zahl } from "./tools.js";
import { fmtStand, ladeLive } from "./daten.js";
import { prepareAuthentication } from "./auth.js";
import { baueAssistent, regelChat } from "./assistent.js";
import { ebenenInfo, flugZuDeutschland, flugZuRecords, holeAnsicht, initKarte, istVergleichskarte, kartenTitel, onStufe, schliessePopup, setzeBottom, setzeFokus, webMapIdAktiv, zeigeZugPopup } from "./karte_webmap.js";

const $ = (id) => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const mobil = () => matchMedia("(max-width: 760px)").matches;
const dez = (v) => Number(v).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

let store = { records: [], datenstand: null, label: "" };
let fokus = { typ: "alle" };
let tabLage = "hot";
let auth = null, signedIn = false, kartenBereit = false;

function toast(text, ms = 6000) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }

// ---------- Kopf, Tor ----------
function renderStatus() {
  const pill = $("modusPill"), alter = store.datenstand ? (Date.now() - store.datenstand) / 60000 : Infinity, alt = alter > cfg.aktuellMin;
  pill.hidden = false; pill.className = "pill " + (alt ? "alt" : "live"); pill.querySelector("b").textContent = alt ? "LIVE · DATEN VERALTET" : "LIVE";
  $("loginBtn").hidden = !(auth && signedIn);
}
function zeigeTor(text, knoepfe = []) {
  $("gate").hidden = false; $("gateText").textContent = text;
  const box = $("gateBtns"); box.replaceChildren();
  for (const k of knoepfe) { const b = h("button", k.primaer ? "btn" : "btn sek", k.label); b.type = "button"; b.addEventListener("click", k.fn); box.append(b); }
}
async function meldeAn() {
  try { await auth.signIn(); } catch (e) { zeigeTor("Anmeldung nicht möglich: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: meldeAn, primaer: true }]); }
}

// ---------- Anzeige ----------
function renderKpis() {
  const k = kpis(store.records);
  $("kQuote").textContent = k.quote == null ? "–" : Math.round(k.quote * 100) + " %";
  $("kAvg").textContent = k.avg == null ? "–" : (k.avg < 0 ? "−" : "+") + dez(Math.abs(k.avg) / 60) + " min";
  $("kStark").textContent = zahl(k.stark); $("kN").textContent = zahl(k.nWert);
  $("kStand").textContent = store.datenstand ? new Date(store.datenstand).toLocaleTimeString("de-DE") : "–";
  $("kStand").title = "Datenstand " + fmtStand(store.datenstand) + " · Live-Layer · Positionen berechnet, keine GPS-Messung";
  for (const [id, v] of [["lS0", S0 / 60], ["lS0b", S0 / 60], ["lS1", S1 / 60], ["lS1b", S1 / 60]]) $(id).textContent = String(v);
}
function renderListe() {
  const ol = $("liste"); ol.replaceChildren();
  $("tabHot").setAttribute("aria-selected", String(tabLage === "hot")); $("tabLin").setAttribute("aria-selected", String(tabLage === "lin"));
  if (tabLage === "hot") {
    const arr = hotspots(store.records, 8);
    if (!arr.length) { ol.append(h("li", "empty", "Aktuell kein Abschnitt mit mindestens zwei Zügen und auffälliger mittlerer Verspätung.")); return; }
    for (const x of arr) {
      const li = h("li"), b = h("button", "row"); b.type = "button";
      b.setAttribute("aria-pressed", String(fokus.typ === "abschnitt" && fokus.von === x.von && fokus.nach === x.nach));
      const t = h("span", "t", `${x.von} → ${x.nach}`); t.append(h("small", "", `${x.n} Züge · Linien ${x.linien.slice(0, 4).join(", ")}`));
      b.append(t, h("span", "v" + (x.avg >= S1 ? " red" : ""), "Ø " + minText(x.avg)));
      b.addEventListener("click", () => waehle(`${x.von} → ${x.nach}`, { typ: "abschnitt", von: x.von, nach: x.nach }, store.records.filter((r) => r.letzter === x.von && r.naechster === x.nach)));
      li.append(b); ol.append(li);
    }
  } else {
    const arr = worstLines(store.records, 8);
    if (!arr.length) { ol.append(h("li", "empty", "Zu wenige Züge mit Echtzeitwert für ein Ranking.")); return; }
    for (const e of arr) {
      const li = h("li"), b = h("button", "row"); b.type = "button";
      b.setAttribute("aria-pressed", String(fokus.typ === "linie" && fokus.linie === e.linie));
      const t = h("span", "t", e.linie); t.append(h("small", "", `${e.n} Züge · Ø, mind. ${cfg.mindestZuegeLinie} mit Wert`));
      b.append(t, h("span", "v" + (e.avg >= S1 ? " red" : e.avg < S0 ? " blue" : ""), minText(e.avg)));
      b.addEventListener("click", () => waehle("Linie " + e.linie, { typ: "linie", linie: e.linie }, store.records.filter((r) => r.linie === e.linie)));
      li.append(b); ol.append(li);
    }
  }
}
function renderAlles() { renderStatus(); renderKpis(); renderListe(); }

// ---------- Auswahl ----------
function zeigeChip(text) { $("auswahlText").textContent = text; $("auswahl").hidden = !text; }
function schliesseLage() { document.body.dataset.lage = "zu"; $("lageBtn").setAttribute("aria-expanded", "false"); $("lageBtn").textContent = "Lage ▲"; }
async function waehle(label, f, recs) {
  fokus = f; zeigeChip(label); schliessePopup(); if (mobil()) schliesseLage();
  if (kartenBereit) setzeFokus(fokus);
  renderListe(); if (kartenBereit) await flugZuRecords(recs);
}
async function zuruecksetzen() {
  fokus = { typ: "alle" }; zeigeChip(""); schliessePopup();
  if (kartenBereit) { setzeFokus(fokus); }
  renderListe(); if (kartenBereit) await flugZuDeutschland();
}
async function zeigeZug(r) {
  fokus = { typ: "zug", id: r.id }; zeigeChip(`Zug ${r.linie} → ${r.ziel}`); if (mobil()) schliesseLage();
  renderListe(); if (!kartenBereit) return;
  setzeFokus(fokus); await zeigeZugPopup(r);
}

// ---------- Karte ----------
function stufeText(s) { $("stufe").textContent = `${s.name} · Maßstab 1:${s.scale.toLocaleString("de-DE")}`; $("kartenQuelle").textContent = `Maßstabsgrenzen (${(s.grenzen.heat / 1e6).toLocaleString("de-DE")} Mio. / ${(s.grenzen.kapsel / 1e6).toLocaleString("de-DE")} Mio.) aus: ${s.grenzen.quelle}.` + (istVergleichskarte() ? ` OPTIK-TEST: Web Map ${kartenTitel() ? `„${kartenTitel()}“ ` : ""}(${webMapIdAktiv().slice(0, 8)}…) über ?webmap=, nicht die Standard-Karte.` : ""); }
async function startKarte() {
  let letzter;
  for (let i = 1; i <= 3; i++) { // Karte lädt Calcite-/t9n-Dateien nach; einzelne CDN-Abrufe scheitern gelegentlich
    try { await customElements.whenDefined("arcgis-map"); onStufe(stufeText); return await initKarte($("karte")); }
    catch (e) { letzter = e; console.warn(`[karte] Start-Versuch ${i} fehlgeschlagen:`, e?.message || e); if (/Gruppe|Web Map/.test(String(e?.message))) break; await new Promise((r) => setTimeout(r, 1500)); }
  }
  throw letzter;
}

// ---------- Start ----------
async function boot() {
  $("tabHot").addEventListener("click", () => { tabLage = "hot"; renderListe(); });
  $("tabLin").addEventListener("click", () => { tabLage = "lin"; renderListe(); });
  $("lageBtn").addEventListener("click", () => {
    const auf = document.body.dataset.lage !== "auf"; document.body.dataset.lage = auf ? "auf" : "zu";
    $("lageBtn").setAttribute("aria-expanded", String(auf)); $("lageBtn").textContent = auf ? "Lage ▼" : "Lage ▲";
  });
  $("auswahl").addEventListener("click", zuruecksetzen);
  $("kiFab").addEventListener("click", () => { document.body.classList.add("ki-open"); $("kiFab").setAttribute("aria-expanded", "true"); });
  $("kiClose").addEventListener("click", () => { document.body.classList.remove("ki-open"); $("kiFab").setAttribute("aria-expanded", "false"); });
  $("loginBtn").addEventListener("click", () => { auth?.signOut(); location.reload(); });
  setzeBottom(mobil() ? 120 : null); addEventListener("resize", () => setzeBottom(mobil() ? 120 : null));

  $("gateText").textContent = "Anmeldung und Daten werden vorbereitet …";
  if (!cfg.appId) { zeigeTor("Es ist keine Client-ID konfiguriert (config.js). Ohne Anmeldung gibt es keine Daten."); return; }
  try { auth = await prepareAuthentication(); signedIn = !!(await auth.findCredential()); }
  catch (e) { console.warn("[auth]", e); zeigeTor("Die Anmeldung konnte nicht vorbereitet werden: " + (e?.message || "Fehler")); return; }
  if (!signedIn) { zeigeTor("Diese App zeigt Live-Daten aus ArcGIS Online (Organisation sandbox-esridech). Die Karte kommt aus einer Web Map, die in einer Gruppe geteilt ist. Bitte melde dich mit deinem Konto an.", [{ label: "Mit ArcGIS Online anmelden", fn: meldeAn, primaer: true }]); return; }

  // Karte und Daten parallel, aber erst nach der Anmeldung (Web Map ist nicht öffentlich).
  const karteP = startKarte().then(() => { kartenBereit = true; })
    .catch((e) => { console.error("[karte]", e); $("stufe").textContent = "Karte nicht verfügbar"; toast("Karte konnte nicht geladen werden: " + (e?.message || "Fehler"), 14000); });
  try {
    const s = await ladeLive();
    if (!s.records.length) throw new Error(`Der Layer liefert keine Züge mit Position (abgefragt: ${s.diag.abgefragt}).`);
    store = s; toast(`Live: ${s.diag.abgefragt} Züge, ${s.diag.mitWert} mit Verspätungswert. Datenstand ${fmtStand(s.datenstand)}`, 8000);
  } catch (e) {
    console.warn("[live]", e);
    zeigeTor("Live-Daten konnten nicht geladen werden: " + (e?.message || "Fehler"), [{ label: "Erneut versuchen", fn: () => location.reload(), primaer: true }, { label: "Mit anderem Konto anmelden", fn: () => { auth.signOut(); location.reload(); }, primaer: false }]);
    return;
  }
  $("gate").hidden = true; renderAlles();
  await karteP; renderAlles();
  window.__app = { holeAnsicht, ebenenInfo, store: () => store, waehle, zuruecksetzen, zeigeZug, fokus: () => fokus };

  $("kiHost").classList.add("calcite-mode-dark");
  const assistOpts = {
    live: true, getStore: () => store, zeigeZug: (r) => zeigeZug(r),
    onFehler: (msg) => {
      const hint = $("kiHinweis"); hint.textContent = "KI-Assistent meldet einen Fehler: " + msg + " "; hint.style.color = "var(--rot)";
      const b = h("button", "btn", "Ohne KI weiter"); b.type = "button"; b.addEventListener("click", () => { regelChat($("kiHost"), assistOpts, "REGELBASIERT · OHNE KI · Esri-Assistent hat einen Fehler gemeldet"); hint.textContent = "Regelbasierte Antworten ohne Sprachmodell."; hint.style.color = ""; });
      hint.append(b);
    },
  };
  const form = await baueAssistent($("kiHost"), assistOpts);
  $("kiHinweis").textContent = form === "esri" ? "Esri-KI-Assistent (Beta), Agent „Zuglage“. Antworten nennen den Datenstand; Zahlen stammen aus Berechnungen." : "Regelbasierte Antworten ohne Sprachmodell (der Esri-Assistent konnte nicht starten).";
  setInterval(async () => {
    try { const s = await ladeLive(); if (s.records.length) { store = s; renderAlles(); } } catch (e) { console.warn("[refresh]", e); toast("Aktualisierung fehlgeschlagen, letzter Stand bleibt sichtbar."); }
  }, cfg.refreshS * 1000);
}
boot().catch((e) => { console.error(e); zeigeTor("Fehler beim Start: " + (e?.message || e)); });
