/**
 * @file FWData.js
 * @description Fonction Weda (FW) injectée dans la page Weda : relaie vers le content script, via window.postMessage, les infos exposées par `window.weda` (wedaHelper, capabilities).
 */
// let weda = window.weda || {};
// => weda semble déjà défini ???

let infos = {
    wedaHelper: weda.wedaHelper,
    capabilities: weda.capabilities
}

console.log("FWData.js: infos", infos);
window.postMessage({
    type: "FROM_PAGE",
    payload: infos
}, "*");
