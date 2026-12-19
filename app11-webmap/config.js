// Konfiguration Netzkarte (Web Map). KEINE Geheimnisse: Die Client-ID einer Benutzer-Anmeldung (OAuth 2.0, PKCE) ist öffentlich.
// Werte stammen aus arbeit/lku/apps-gemeinsam/config.js (gleiche Sandbox-Organisation, gleiche registrierte App-ID).
// Redirect-URIs in ArcGIS Online (Client-ID): http://localhost:5173/ (lokal) und https://kulli75.github.io/JederZugJetzt/app11-webmap/
// -> die zweite Adresse MUSS lku noch beim Client registrieren, sonst klappt die Anmeldung auf GitHub Pages nicht.
window.PULSE_CONFIG = {
  portalUrl: "https://sandbox-esridech.maps.arcgis.com",
  appId: "ChkfNvSTgXvk55TS",
  // Web Map "JZJ Züge nach Zoomstufe" (angelegt mit arbeit/lku/webmap-zuege/webmap_zuege.py, in einer Gruppe geteilt).
  // Nur Mitglieder dieser Gruppe können sie in der App öffnen. Die Darstellung (Heatmap, Cluster, Kapseln, Arcade, Popups) kommt aus der Web Map.
  webMapId: "2b4534cb04684ea3965444330d2cb4eb",
  zuegeItemId: "81181cba9ebf4b9ca07a9c6b2c6c485e", // Item JZJ_Zugpositionen_StoreLatest (Feature Layer, Layer 0): Quelle für Kennzahlen, Listen, Assistent
  schwellenMin: [3, 6],          // VORSCHLAG (Team): pünktlich < 3 min, leicht verspätet 3–6 min, stark verspätet ab 6 min (gilt für Kennzahlen; die Web Map hat ihre eigenen Schwellen im Arcade)
  aktuellMin: 15,                // VORSCHLAG: Daten älter als 15 min gelten als veraltet
  refreshS: 10,                  // Abfrageintervall der Kennzahlen/Listen in Sekunden (die Karte aktualisiert sich selbst über die Web Map)
  stufeHeat: 4_000_000,          // Rückfall, falls die Web Map keine Maßstabsgrenzen liefert (VORSCHLAG, wie webmap_zuege.py)
  stufeKapsel: 1_000_000,
  mindestZuegeLinie: 3,          // Linie erscheint im Ranking erst ab so vielen Zügen mit Verspätungswert
  mindestZuegeAbschnitt: 2,      // Abschnitt erscheint bei den Hotspots erst ab so vielen Zügen
  quelle: "Fahrplan und Echtzeit: gtfs.de/DELFI e.V. (CC BY 4.0 / CC BY-SA 4.0) · Netz: DB InfraGO (CC BY 4.0)"
};
