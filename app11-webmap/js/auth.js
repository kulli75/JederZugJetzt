// OAuth 2.0 (Benutzer-Anmeldung, Weiterleitung ohne Popup, PKCE per Flow „auto“) – Muster wie arbeit/jost/dev/sdk/public/authentication.js.
// Kein Passwort, kein Token, kein Secret in Dateien: Die Sitzung hält der IdentityManager des SDK. Nur lesender Zugriff.
import { cfg } from "./tools.js";

export async function prepareAuthentication() {
  const [esriConfig, identityManager, OAuthInfo] = await $arcgis.import([
    "@arcgis/core/config.js",
    "@arcgis/core/identity/IdentityManager.js",
    "@arcgis/core/identity/OAuthInfo.js",
  ]);
  esriConfig.portalUrl = cfg.portalUrl;
  esriConfig.applicationName = "Jeder Zug. Jetzt. – Netzkarte (Web Map)";
  identityManager.registerOAuthInfos([new OAuthInfo({ appId: cfg.appId, portalUrl: cfg.portalUrl, popup: false })]);
  const sharing = cfg.portalUrl + "/sharing/rest";
  return {
    async findCredential() {
      try { return await identityManager.checkSignInStatus(sharing); } catch { return null; }
    },
    signIn: () => identityManager.getCredential(sharing), // leitet den Browser zur Anmeldung um
    signOut: () => identityManager.destroyCredentials(),
  };
}

