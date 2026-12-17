// Konfiguration Lagezentrum (App 2). KEINE Geheimnisse: die Client-ID einer Benutzer-Anmeldung (OAuth, PKCE) ist oeffentlich.
window.JZJ_CONFIG = {
  portalUrl: "https://sandbox-esridech.maps.arcgis.com",
  appId: "ChkfNvSTgXvk55TS",
  webmapId: "771f4bfaa64f4319aa19e756a2194599",   // WebMap "JZJ Netz-Lagebild" (Netz + Feature Layer der Zugpositionen)
  zuegeLayerTitel: "zugposition",                  // Teilstring (ohne Gross/Klein) des Ebenentitels in der WebMap
  schwellenMin: [3, 6],                            // VORSCHLAG: pünktlich < 3 min, verspätet 3-6 min, stark verspätet ab 6 min
  aktuellMin: 15,                                  // VORSCHLAG: Positionen mit Datenstand älter als 15 min gelten nicht als aktuell (nicht auf Karte, nicht in Kennzahlen)
  refreshS: 5,                                     // Abfrageintervall der Karte und der Panels in Sekunden
  quelle: "gtfs.de (Fahrplan/Echtzeit) · DB InfraGO (Netz), berechnet, keine GPS-Messung"
};
