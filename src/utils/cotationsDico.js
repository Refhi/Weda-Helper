/**
 * @file cotationsDico.js
 * @description Libellés des actes de cotation, chargés dans l'offpage (comme la base CIM-10, @see callableFunctions.js) car
 * le dictionnaire CCAM est volumineux (~8 300 actes, resources/ccam.json, généré depuis le fichier officiel CNAM
 * ccam-v85-vf_0.xls). Format : { source: "CNAM - CCAM version 85 …", actes: { code: libellé } }. Les codes NGAP courants et les indemnités kilométriques sont décrits par une petite
 * table locale, la CCAM ne les contenant pas.
 * Appelé par offscreen.js (message 'libellesCotations') ; côté page : rechercherLibellesCotationsHorsPage (offscreenBridge.js).
 */

let _ccamPromise = null;

/** Charge (une seule fois) le dictionnaire CCAM { source, actes: { code: libellé } }. */
function chargerDicoCcam() {
    if (!_ccamPromise) {
        _ccamPromise = fetch(chrome.runtime.getURL('resources/ccam.json'))
            .then(reponse => reponse.json())
            .catch(error => {
                console.warn('[cotationsDico] Dictionnaire CCAM indisponible :', error);
                return { source: null, actes: {} };
            });
    }
    return _ccamPromise;
}

/** Codes NGAP fréquents (hors CCAM). */
const LIBELLES_NGAP = {
    G: 'Consultation du médecin généraliste',
    VG: 'Visite à domicile du médecin généraliste',
    APC: 'Avis ponctuel de consultant',
    TCG: 'Téléconsultation du médecin généraliste',
    MCG: 'Majoration de coordination généraliste',
};

/**
 * Libellé d'un code de cotation : CCAM (ex. "HBQK002"), NGAP courant (ex. "VG") ou indemnité kilométrique ("9IK").
 * @returns {string|null} null si le code est inconnu
 */
function libelleCotation(code, actesCcam) {
    const propre = String(code).trim().toUpperCase();
    const km = propre.match(/^(\d+)IK$/);
    if (km) return `Indemnités kilométriques (${km[1]} km)`;
    if (LIBELLES_NGAP[propre]) return LIBELLES_NGAP[propre];
    const codeCcam = propre.match(/[A-Z]{4}\d{3}/)?.[0];
    return (codeCcam && actesCcam[codeCcam]) || null;
}

/**
 * @param {string[]} codes
 * @returns {Promise<{libelles: Object<string, string>, sourceCcam: string|null}>} libellé de chaque code connu (les inconnus
 *   sont absents), et la référence de la version CCAM utilisée
 */
async function libellesCotations(codes) {
    const ccam = await chargerDicoCcam();
    const libelles = {};
    for (const code of new Set(codes)) {
        const libelle = libelleCotation(code, ccam.actes);
        if (libelle) libelles[code] = libelle;
    }
    return { libelles, sourceCcam: ccam.source };
}
