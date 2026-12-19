// Konfiguration Netzkarte (Variante der App Pulse). KEINE Geheimnisse: Die Client-ID einer Benutzer-Anmeldung (OAuth 2.0, PKCE) ist öffentlich.
// Werte stammen aus arbeit/lku/apps-gemeinsam/config.js (gleiche Sandbox-Organisation, gleiche registrierte App-ID).
// Redirect-URIs in ArcGIS Online (Client-ID): http://localhost:5173/ und https://kulli75.github.io/JederZugJetzt/app10-netzkarte/ -> lokal Start mit apps-gemeinsam\app_starten.ps1 app10-netzkarte
window.PULSE_CONFIG = {
  portalUrl: "https://sandbox-esridech.maps.arcgis.com",
  appId: "ChkfNvSTgXvk55TS",
  zuegeItemId: "81181cba9ebf4b9ca07a9c6b2c6c485e", // Item JZJ_Zugpositionen_StoreLatest (Feature Layer, Layer 0)
  schwellenMin: [3, 6],          // VORSCHLAG (Team): pünktlich < 3 min, leicht verspätet 3–6 min, stark verspätet ab 6 min
  aktuellMin: 15,                // VORSCHLAG: Daten älter als 15 min gelten als veraltet
  haltKoordinatenAusLayer: true, // Schalter: Haltkoordinaten aus dem Zug-Layer (last_stop_lon/lat, next_stop_lon/lat), falls vorhanden, statt der Schätzung
  refreshS: 10,                  // Abfrageintervall Live-Daten in Sekunden
  mindestZuegeLinie: 3,          // Linie erscheint im Ranking erst ab so vielen Zügen mit Verspätungswert
  mindestZuegeAbschnitt: 2,      // Abschnitt erscheint bei den Hotspots erst ab so vielen Zügen
  // Netzlinien (von lku genannt, Layer-IDs und Felder UNGEPRÜFT, werden zur Laufzeit per layer.fields gelesen und in der Konsole ausgegeben):
  netzServiceUrl: "https://services-eu1.arcgis.com/a0sEkylFYspuWdKh/arcgis/rest/services/DB_Netz/FeatureServer", // nur mit Anmeldung („Token Required“)
  netzItemId: "771f4bfaa64f4319aa19e756a2194599",   // Portal-Item in sandbox-esridech: Layer oder Web Map (Typ unbekannt, wird zur Laufzeit erkannt)
  quelle: "Fahrplan und Echtzeit: gtfs.de/DELFI e.V. (CC BY 4.0 / CC BY-SA 4.0) · Linienverlauf: OpenStreetMap-Mitwirkende (ODbL) · Netz: DB InfraGO (CC BY 4.0)"
};

