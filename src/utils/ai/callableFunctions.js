/**
 * @file callableFunctions.js
 * @description Fonctions appelables par le modèle d'IA (function/tool calling) et leurs définitions : lecture des données patient, recherche CIM-10, lecture de PDF, contexte de page, etc.
 */
/**
 * Fonction de test appelable par le modèle (function/tool calling).
 * Renvoie simplement une confirmation d'appel avec les arguments reçus.
 */
function testFunction({ testMessage = "aucun message fourni" } = {}) {
    console.log(`[testFunction] Appelée avec argument:`, testMessage);
    return {
        status: "success",
        message: "Fonction de test exécutée avec succès",
        receivedArgument: testMessage,
        timestamp: new Date().toISOString()
    };
}

/**
 * Liste des catégories reconnues par dataScrapper (voir recoverData dans dataScrapper.js).
 */
const DATA_SCRAPPER_CATEGORIES = [
    "consultations",
    "resultatsExamens",
    "courriers",
    "arretsTravail",
    "vaccins",
    "charts",
    "documents",
    "grossesse",
    "etatCivil",
    "antecedents",
    "contacts"
];

// Cache partagé (promesse unique) de l'index de recherche CIM-10 (voir rechercherCim10 ci-dessous).
let _cim10IndexPromise = null;

/**
 * resources/cim10.parquet : base CIM-10 FR PMSI (~19 075 lignes, dont ~18 778 codes exploitables de type "category" ;
 * les ~297 lignes restantes sont des regroupements "chapter"/"block" non assignables à un patient).
 * Colonnes disponibles (seules "code", "label", "type" et "synonymes" sont chargées ici) :
 *   - code (string)              ex. "A00.0"
 *   - label (string)             libellé officiel du diagnostic, ex. "À Vibrio cholerae 01, biovar cholerae"
 *   - type (string)              "chapter" | "block" | "category" (seul "category" est un diagnostic assignable)
 *   - synonymes (liste de string) variantes/termes courants associés au code, également indexés pour la recherche
 *   - depth, lft, rgt, path, inclusion_note, exclusion_note, exclusion_codes, keywords (non chargées ici)
 * Charge et met en cache (une seule fois par content script) un index de recherche floue Fuse.js sur label+synonymes.
 */
async function chargerIndexCim10() {
    if (!_cim10IndexPromise) {
        _cim10IndexPromise = (async () => {
            const { parquetReadObjects } = await import(chrome.runtime.getURL('lib/hyparquet/index.js'));
            const file = await fetch(chrome.runtime.getURL('resources/cim10.parquet')).then(r => r.arrayBuffer());
            const rows = await parquetReadObjects({ file, columns: ['code', 'label', 'type', 'synonymes'] });
            // Seuls les codes "category" sont de véritables diagnostics assignables (chapter/block sont des regroupements).
            const codes = rows.filter(r => r.type === 'category');
            const fuse = new Fuse(codes, {
                keys: [
                    { name: 'label', weight: 0.7 },
                    { name: 'synonymes', weight: 0.3 }
                ],
                threshold: 0.4,
                ignoreLocation: true,
                includeScore: true
            });
            console.log(`[callableFunctions] Base CIM-10 chargée : ${codes.length} codes indexés.`);
            return fuse;
        })();
    }
    return _cim10IndexPromise;
}

/**
 * Le classement Fuse écarte souvent les codes génériques ("..., sans précision") du top N, alors que ce sont
 * ceux qu'il faut préférer. On garde donc le top N, complété par quelques codes génériques du lot élargi.
 */

function selectionnerCandidatsCim10(resultats, limite) {
    const items = resultats.map(r => r.item);
    const retenus = items.slice(0, limite);
    const generiques = items.slice(limite).filter(i => /sans précision|non précisé/i.test(i.label)).slice(0, 3);
    return [...retenus, ...generiques].map(({ code, label }) => ({ code, label }));
}

/**
 * Fonction appelable par le modèle pour rechercher des codes CIM-10 correspondant à un ou plusieurs termes
 * (recherche floue sur le libellé officiel et les synonymes). Accepte `terme` (unique, rétrocompat) et/ou `termes`
 * (lot) afin d'éviter un aller-retour tool-call par diagnostic quand plusieurs codes sont à chercher d'un coup.
 * Ne modifie rien dans Weda : c'est à l'IA d'examiner les résultats retournés et de choisir le code le plus
 * pertinent avant d'appeler traiterAntecedents (action='ajouter'), ou de se rabattre sur un antécédent libre si aucun résultat ne
 * correspond réellement au diagnostic voulu (éviter la sur-précision, ex. ne pas choisir un germe précis non
 * mentionné par l'utilisateur).
 */
async function rechercherCim10({ terme, termes } = {}) {
    const limite = 20;
    const termesAChercher = [...new Set([...(Array.isArray(termes) ? termes : []), terme].filter(Boolean))];
    console.log(`[rechercherCim10] Appelée avec:`, { termesAChercher, limite });
    if (!termesAChercher.length) return { error: "Aucun terme de recherche fourni (utiliser 'terme' ou 'termes')." };
    try {
        const fuse = await chargerIndexCim10();
        // Une recherche floue sur ~19 000 libellés est longue : on rend la main entre deux termes pour ne pas bloquer le thread.
        const resultatsParTerme = [];
        for (const t of termesAChercher) {
            resultatsParTerme.push({
                terme: t,
                resultats: selectionnerCandidatsCim10(fuse.search(t, { limit: Math.max(limite * 8, 60) }), limite)
            });
            await new Promise(resolve => setTimeout(resolve));
        }
        // Un seul terme demandé : renvoie directement la liste des résultats (rétrocompat avec l'ancien format).
        return termesAChercher.length === 1 ? resultatsParTerme[0].resultats : resultatsParTerme;
    } catch (e) {
        console.error("[rechercherCim10] Erreur lors de la recherche :", e);
        return { error: `Erreur lors de la recherche CIM-10 : ${e.message || e}` };
    }
}

/**
 * Libellé officiel d'un code CIM-10 exact (ex. "E66.9" → libellé), ou null si le code est inconnu.
 * @param {string} code
 * @returns {Promise<string|null>}
 */
async function libelleCim10(code) {
    try {
        const fuse = await chargerIndexCim10();
        return fuse.getIndex().docs.find(doc => doc.code === String(code).trim().toUpperCase())?.label ?? null;
    } catch (e) {
        console.warn('[libelleCim10] Erreur lors de la recherche du libellé :', e);
        return null;
    }
}

/**
 * Parcourt le résultat de recoverData et remplace, pour chaque pièce jointe dont l'URL a été
 * résolue (attachment.url, voir resolveAttachmentFileIds), le champ url par le texte extrait du
 * pdf (attachment.pdfText), ou par des images de ses pages (attachment.images) si le pdf est un
 * scan sans texte lisible (@see resolvePdfAttachment, pdfAttachmentHelper.js) : le modèle reçoit
 * directement le contenu du document, comme si l'utilisateur le lui avait fourni et confirmé,
 * plutôt qu'un simple lien à rappeler.
 * @param {Object} data - Résultat de recoverData, potentiellement enrichi d'attachment.url
 */
async function lirePiecesJointesPdf(data) {
    for (const attachment of iterateAttachments(data)) {
        if (!attachment.url) continue;
        try {
            const resolved = await resolveAttachmentContent(attachment.url);
            if (resolved.text) attachment.pdfText = resolved.text;
            if (resolved.images.length > 0) attachment.images = resolved.images;
        } catch (e) {
            console.error(`[recoverPatientData] Erreur lors de la lecture du pdf (fileId=${attachment.fileId}) :`, e);
            attachment.pdfText = null;
        } finally {
            delete attachment.url;
        }
    }
}

/**
 * Retrouve, dans un résultat de recoverData, la pièce jointe portant le fileId donné.
 * @param {Object} data
 * @param {string} fileId
 * @returns {Object|null}
 */
function trouverAttachmentParFileId(data, fileId) {
    for (const attachment of iterateAttachments(data)) {
        if (attachment.fileId === fileId) return attachment;
    }
    return null;
}

/**
 * Catégories journalières de Weda dont les journées peuvent contenir des pièces jointes
 * (attachment.fileId), dans lesquelles lireDocumentsJoints retrouve les fileId demandés.
 */
const CATEGORIES_AVEC_PIECES_JOINTES = ["consultations", "resultatsExamens", "courriers", "arretsTravail", "documents"];

/**
 * Fonction appelable par le modèle pour récupérer les données de l'historique du patient
 * actuellement ouvert dans Weda (consultations, résultats d'examens, antécédents, etc.).
 * S'appuie sur recoverData (voir dataScrapper.js). Cette fonction n'est jamais invoquée depuis le
 * document offpage (qui ne charge pas dataScrapper.js) : seul son `definition` y est lu, pour
 * construire la liste des tools envoyée au modèle (@see offscreenChatEngine.js).
 */
async function recoverPatientData({
    categories = ["consultations"],
    dateRange = [],
    lireDocuments = false,
    antecedentsType,
    antecedentsChampDate,
    antecedentsDateRange = [],
    refreshMode = "autoRefresh"
} = {}, patientId = null) {
    // Le chargement complet de l'historique ne concerne que les catégories chronologiques (consultations, courriers...).
    // Pour l'état civil ou les antécédents seuls, il est inutile.
    const aDesCategoriesChronologiques = categories.some(isPaginatedDailyCategory);

    // Une plage d'au plus un mois tient dans les 10 dernières entrées chargées par défaut ; au-delà (ou sans plage), tout l'historique est chargé.
    const { start, end } = resolveDateRange(dateRange);
    const limiteUnMois = new Date(end || Date.now());
    limiteUnMois.setHours(0, 0, 0, 0);
    limiteUnMois.setMonth(limiteUnMois.getMonth() - 1);
    const plageTientDansUnMois = !!start && start >= limiteUnMois;

    const fullPage = aDesCategoriesChronologiques && !plageTientDansUnMois;
    console.log(`[recoverPatientData] Appelée avec:`, { categories, fullPage, dateRange, lireDocuments, antecedentsType, antecedentsChampDate, antecedentsDateRange, patientId });
    try {
        const data = await recoverData({ categories, fullPage, dateRange, debug: false, patientId, resolveAllAttachments: lireDocuments, refreshMode });
        if (lireDocuments) await lirePiecesJointesPdf(data);
        if (data?.antecedents) data.ongletsDisponibles = ((await getOptionPromise('memoriserOngletsAntecedents')) || []).filter(o => o?.titre);
        if (data?.antecedents && (antecedentsType || antecedentsChampDate)) {
            data.antecedents = filtrerAntecedents(data.antecedents, {
                type: antecedentsType,
                champDate: antecedentsChampDate,
                dateRange: antecedentsDateRange
            });
        }
        return compactDataForAI(data);
    } catch (e) {
        console.error("[recoverPatientData] Erreur lors de la récupération des données :", e);
        return { error: `Erreur lors de la récupération des données : ${e.message || e}` };
    }
}


/**
 * Parcourt toutes les iframes présentes dans la page actuelle et renvoie les URLs ressemblant à
 * un pdf (src ou, si accessible, l'URL réellement chargée dans l'iframe une fois le pdf ouvert).
 */
function trouverUrlsPdfDansIframes() {
    const urls = new Set();
    for (const iframe of document.querySelectorAll('iframe')) {
        let url = null;
        try {
            url = iframe.contentWindow?.location?.href;
        } catch (e) { /* iframe cross-origin, inaccessible */ }
        if (!url || url === 'about:blank') url = iframe.src;
        // Le src ne contient pas toujours "pdf" (ex. BinaryData.aspx?id=...) : on se base aussi
        // sur l'id/nom de l'iframe, utilisé par Weda pour ses viewers de pdf.
        const ressembleAUnPdf = /pdf|binarydata|downloadattachment/i.test(url || '')
            || /viewpdfdocumentucform|iframeviewfile/i.test(iframe.id || '');
        if (url && url !== 'about:blank' && ressembleAUnPdf) urls.add(url);
    }
    return [...urls];
}

/**
 * Recherche et lit le contenu de tous les pdf trouvés dans les iframes de la page actuelle
 * (PopUpViewBinaryForm.aspx, ouverte manuellement par l'utilisateur pour visualiser une pièce
 * jointe hors du scraping habituel de recoverPatientData).
 */
async function lirePdfDepuisIframesPage() {
    const urls = trouverUrlsPdfDansIframes();
    console.log(`[pageContext] Recherche de pdf dans les iframes de la page :`, urls);
    if (!urls.length) return { error: "Aucune iframe contenant un pdf n'a été trouvée sur la page actuelle." };

    const resultats = [];
    for (const url of urls) {
        try {
            const resolved = await resolvePdfAttachment(url);
            const entry = { url };
            if (resolved.text) entry.pdfText = resolved.text;
            if (resolved.images.length > 0) entry.images = resolved.images;
            resultats.push(entry);
        } catch (e) {
            console.error(`[pageContext] Erreur lors de la lecture du pdf (url=${url}) :`, e);
            resultats.push({ url, error: `Erreur lors de la lecture du document : ${e.message || e}` });
        }
    }
    return resultats.length === 1 ? resultats[0] : resultats;
}

/**
 * Extrait, depuis la page HprimForm.aspx (résultat de biologie importé), le tableau structuré des
 * valeurs (#ContentPlaceHolder1_LabelHprimDataStructure) sous forme de lignes {libelle, valeur,
 * unite, min, max}. Se rabat sur le texte brut du compte-rendu (#ContentPlaceHolder1_DivDataHprim)
 * si le tableau est absent ou vide.
 */
function lireResultatsHprim() {
    const table = document.querySelector('#ContentPlaceHolder1_LabelHprimDataStructure table');
    if (table) {
        const lignes = [...table.querySelectorAll('tr')]
            .slice(1) // première ligne = en-têtes (Libellé, Valeur, Unité, Mininum, Maximum)
            .map(tr => {
                const tds = tr.querySelectorAll('td');
                return {
                    libelle: tds[1]?.innerText.trim(),
                    valeur: tds[2]?.innerText.trim(),
                    unite: tds[3]?.innerText.trim(),
                    min: tds[4]?.innerText.trim(),
                    max: tds[5]?.innerText.trim()
                };
            })
            .filter(ligne => ligne.libelle);
        if (lignes.length) return { resultats: lignes };
    }

    const texteBrut = document.querySelector('#ContentPlaceHolder1_DivDataHprim')?.innerText?.trim();
    if (texteBrut) return { compteRendu: texteBrut };

    return { error: "Aucun résultat d'analyse (tableau ou compte-rendu) n'a été trouvé sur la page actuelle." };
}

/**
 * Fonction appelable par le modèle pour récupérer des informations contextuelles propres à la
 * page Weda actuellement affichée (en dehors du dossier patient classique consultable via
 * recoverPatientData), lorsque son contenu dépend de l'URL en cours :
 * - PopUpViewBinaryForm.aspx (visualisation manuelle d'une pièce jointe) : lecture des pdf trouvés
 *   dans les iframes de la page.
 * - HprimForm.aspx (résultat de biologie importé) : tableau structuré des valeurs ou, à défaut,
 *   texte brut du compte-rendu.
 */
async function pageContext() {
    const url = window.location.href;
    console.log(`[pageContext] Appelée, url actuelle :`, url);
    if (url.includes('/FolderMedical/PopUpViewBinaryForm.aspx')) return await lirePdfDepuisIframesPage();
    if (url.includes('/FolderMedical/HprimForm.aspx')) return lireResultatsHprim();
    if (url.includes('/FolderMedical/ConsultationForm.aspx')) return { entete: readConsultationHeader(document), zonesTexte: readConsultationTextZones(document), suivis: readSuiviItems(document) };
    return { error: "Aucune information contextuelle disponible pour la page actuelle." };
}

/**
 * Fonction appelable par le modèle pour lire la transcription de la session Heidi ouverte.
 * Outil exposé uniquement si l'option heidiContextAccess est activée (@see availableFunctions.heidiContext).
 */
async function heidiContext({ tabId } = {}) {
    const url = window.location.href;
    console.log(`[heidiContext] Appelée, url actuelle :`, url);
    try {
        const result = await chrome.runtime.sendMessage({ action: "heidiPageContext", tabId });
        if (window.location.href !== url) return { error: "La page Weda a changé pendant la lecture. Réessayez." };
        return result || { error: "Aucune réponse lors de la lecture de Heidi." };
    } catch (e) {
        return { error: "Impossible de joindre la passerelle Heidi. Rechargez l'extension et la page Weda." };
    }
}

/**
 * Fonction appelable par le modèle pour lire le contenu (texte) d'une ou plusieurs pièces jointes
 * pdf déjà repérées via un appel précédent à recoverPatientData (champ attachment.fileId).
 * `fileId` accepte indifféremment une chaîne unique (éventuellement séparée par des virgules) ou un
 * tableau, pour lire plusieurs documents en un seul appel. Les fileId sont localisés par recoverData
 * lui-même grâce à son cache sessionStorage (voir resolveAttachmentFileIds dans dataScrapper.js).
 */
async function lireDocumentsJoints({ fileId } = {}, patientId = null) {
    let fileIds = fileId;
    if (typeof fileId === 'string') {
        fileIds = fileId.split(',').map(id => id.trim()).filter(Boolean);
    }
    const fileIdsAChercher = [...new Set((Array.isArray(fileIds) ? fileIds : [fileIds]).filter(Boolean))];
    console.log(`[lireDocumentsJoints] Appelée avec:`, { fileIdsAChercher, patientId });
    if (!fileIdsAChercher.length) return { error: "fileId requis." };

    const resultatsParFileId = {};
    try {
        const data = await recoverData({
            categories: CATEGORIES_AVEC_PIECES_JOINTES,
            fullPage: true,
            debug: false,
            patientId,
            resolveAttachmentFileIds: fileIdsAChercher,
        });
        await lirePiecesJointesPdf(data);

        for (const id of fileIdsAChercher) {
            const attachment = trouverAttachmentParFileId(data, id);
            const nom = attachment?.name || attachment?.fileName; // les entrées de la catégorie documents ont fileName et non name
            if (!attachment) {
                console.warn(`[lireDocumentsJoints] Aucun attachment trouvé pour fileId "${id}".`);
                resultatsParFileId[id] = { fileId: id, error: `Document introuvable pour fileId "${id}" : vérifiez qu'il provient bien d'un appel à recoverPatientData sur le patient actuellement ouvert.` };
            } else if (attachment.images?.length) {
                resultatsParFileId[id] = { fileId: id, name: nom, images: attachment.images };
            } else if (!attachment.pdfText) {
                resultatsParFileId[id] = { fileId: id, name: nom, error: `Impossible de récupérer le contenu du document "${nom}" (fileId "${id}") : la résolution de son URL a échoué (voir la console du navigateur pour le détail).${data.avertissement ? ` ${data.avertissement}` : ''}` };
            } else {
                resultatsParFileId[id] = { fileId: id, name: nom, pdfText: attachment.pdfText };
            }
        }
    } catch (e) {
        console.error("[lireDocumentsJoints] Erreur lors de la lecture des documents :", e);
        for (const id of fileIdsAChercher) {
            resultatsParFileId[id] = { fileId: id, error: `Erreur lors de la lecture du document : ${e.message || e}` };
        }
    }

    const resultats = fileIdsAChercher.map(id => resultatsParFileId[id]);
    return resultats.length === 1 ? resultats[0] : resultats;
}

/**
 * Masse et volume d'alcool pur (éthanol) contenus dans une ou plusieurs boissons : volume × degré / 100
 * (degré en % v/v, °), puis masse = volume d'alcool pur × densité de l'éthanol. Calcul déterministe, pour ne pas
 * laisser le modèle faire l'arithmétique lui-même.
 * Une seule boisson : champs à plat (volume, unite, degre). Plusieurs boissons : tableau `boissons`.
 * @param {{volume?: number|string, unite?: string, degre?: number|string, boissons?: Array<Object>}} args
 * @returns {{boissons: Array<Object>, masseTotaleG: number, volumeTotalMl: number, formule: string}|{boissons: Array<Object>, erreur: string}}
 */
function calculerVolumeAlcoolPur({ volume, unite, degre, boissons } = {}) {
    console.log(`[calculerVolumeAlcoolPur] Appelée avec:`, { volume, unite, degre, boissons });
    const arrondir = (valeur, decimales) => Math.round(valeur * 10 ** decimales) / 10 ** decimales;
    // Densité de l'éthanol pur à 20 °C (g/ml).
    const densiteAlcoolPur = 0.789;
    const formule = "masse (g) = volume (ml) × degré (°) / 100 × 0,789 (densité de l'éthanol à 20 °C)";
    const listeBoissons = Array.isArray(boissons) && boissons.length ? boissons : [{ volume, unite, degre }];
    const resultats = listeBoissons.map(boisson => {
        const { nom, volume: volumeBoisson, unite: uniteBoisson, degre: degreBoisson } = boisson || {};
        const facteurEnMl = { ml: 1, cl: 10, l: 1000 }[String(uniteBoisson).trim().toLowerCase()];
        // Accepte la virgule décimale française (ex. "1,5").
        const volumeNum = Number(String(volumeBoisson).replace(',', '.'));
        const degreNum = Number(String(degreBoisson).replace(',', '.'));
        if (!facteurEnMl) return { nom, error: "Unité de volume non reconnue : utiliser 'ml', 'cl' ou 'L'." };
        if (!(volumeNum > 0)) return { nom, error: "Volume invalide : un nombre strictement positif est requis." };
        if (!(degreNum >= 0 && degreNum <= 100)) return { nom, error: "Degré d'alcool invalide : une valeur comprise entre 0 et 100 (°) est requise." };
        const volumeAlcoolPurMl = volumeNum * facteurEnMl * degreNum / 100;
        return { nom, volumeAlcoolPurMl, masseAlcoolPurG: volumeAlcoolPurMl * densiteAlcoolPur };
    });
    const detail = resultats.map(({ nom, error, volumeAlcoolPurMl, masseAlcoolPurG }) => error
        ? { nom, error }
        : { nom, masseAlcoolPurG: arrondir(masseAlcoolPurG, 2), volumeAlcoolPurMl: arrondir(volumeAlcoolPurMl, 2) });
    // Pas de total tant qu'une boisson est invalide : un total partiel serait trompeur.
    if (resultats.some(r => r.error)) return { boissons: detail, erreur: "Calcul incomplet : corriger les boissons en erreur avant de donner un total." };
    return {
        boissons: detail,
        masseTotaleG: arrondir(resultats.reduce((somme, r) => somme + r.masseAlcoolPurG, 0), 2),
        volumeTotalMl: arrondir(resultats.reduce((somme, r) => somme + r.volumeAlcoolPurMl, 0), 2),
        formule
    };
}

/**
 * Registre des fonctions disponibles pour le modèle, source unique de vérité pour tout nouveau
 * tool :
 * - `definition` : la description au format attendu par l'API OpenAI (tools)
 * - `execute` : l'implémentation JS réellement appelée (nécessite le DOM de la page Weda, donc
 *   uniquement exécutée côté content script)
 */
const availableFunctions = {
    // Simple fonction de test pour vérifier que le system de function calling fonctionne correctement.
    testFunction: {
        definition: {
            type: "function",
            function: {
                name: "testFunction",
                description: "Fonction de test pour vérifier que le system de function calling fonctionne correctement. Utilise uniquement pour les tests.",
                parameters: {
                    type: "object",
                    properties: {
                        testMessage: {
                            type: "string",
                            description: "Un message texte simple à tester. Exemple: 'Bonjour depuis le modèle'"
                        }
                    },
                    required: [
                        "testMessage"
                    ]
                }
            }
        },
        execute: testFunction
    },
    recoverPatientData: {
        necessitePatient: true, // agit sur le dossier du patient affiché : un onglet rattaché à un autre patient est refusé (@see offscreenBridge.js)
        definition: {
            type: "function",
            function: {
                name: "recoverPatientData",
                description: "Récupère les données de l'historique du patient actuellement ouvert dans Weda (consultations, résultats d'examens, courriers, arrêts de travail, vaccins, courbes de suivi, documents, grossesse, état civil, antécédents, contacts). Utile pour répondre à des questions sur le dossier du patient en cours. Pour la catégorie 'antecedents', antecedentsType/antecedentsChampDate/antecedentsDateRange permettent de filtrer par type (libre/codifié) et/ou par plage de dates sur un champ précis (début, fin, ponctuelle, alerte).",
                parameters: {
                    type: "object",
                    properties: {
                        categories: {
                            type: "array",
                            description: "Categories of data to retrieve. The name is in etatCivil",
                            items: {
                                type: "string",
                                enum: DATA_SCRAPPER_CATEGORIES
                            }
                        },
                        dateRange: {
                            type: "array",
                            description: "Date range filter for relative or absolute dates. For relative ranges, use [number, unit] (all elements as strings) like [\"7\", \"days\"], [\"1\", \"month\"], or [\"1\", \"year\"] to get the last N days/months/years. For absolute dates, use [\"dd/mm/yyyy\", \"dd/mm/yyyy\"] format. A range of one month or less loads only recent entries (fast); longer ranges load entire history (slower). Prefer short ranges when possible.",
                            items: { type: "string" }
                        },
                        lireDocuments: {
                            type: "boolean",
                            description: "If true, also reads the content (pdfText, or images for scanned pdf) of the attachments found within the requested categories and dateRange (consultations, resultatsExamens, courriers, arretsTravail, documents), instead of requiring a separate lireDocumentJoint call. Only a limited number of attachments are read, in display order (limit set in the user options); the result then carries an 'avertissement' message, and the remaining ones can still be read with lireDocumentJoint. Use only when the document contents are really needed, with a short dateRange: it is slow and fills the context.",
                        },
                        antecedentsType: {
                            type: "string",
                            enum: ["libre", "codifie"],
                            description: "Optional filter on antecedents (categories must include 'antecedents') based on their type: 'libre' (free entry, without CIM-10 code) or 'codifie' (with a CIM-10 code). If absent, all types are returned."
                        },
                        antecedentsChampDate: {
                            type: "string",
                            enum: ["debut", "fin", "ponctuelle", "alerte"],
                            description: "Specify which date field of the antecedents to apply antecedentsDateRange to (Début, Fin, date Ponctuelle ou date d'Alerte). Required for antecedentsDateRange to take effect."
                        },
                        antecedentsDateRange: {
                            type: "array",
                            description: "Specify an optional date range filter for antecedents, applied to the field designated by antecedentsChampDate: [startDate, endDate] in the format 'dd/mm/yyyy'. Each bound is optional.",
                            items: { type: "string" }
                        }
                    },
                    required: []
                }
            }
        },
        execute: (args, patientId) => recoverPatientData(args, patientId)
    },
    lireDocumentJoint: {
        necessitePatient: true, // agit sur le dossier du patient affiché : un onglet rattaché à un autre patient est refusé (@see offscreenBridge.js)
        interne: true,
        definition: {
            type: "function",
            function: {
                name: "lireDocumentJoint",
                description: "Read a document, pdf, or other attached files in the patient's record. You MUST Call recoverPatientData first to retrieve the fileId(s).",
                parameters: {
                    type: "object",
                    properties: {
                        fileId: {
                            description: "A single fileId (string) or multiple fileId separated by commas in a string, e.g., '893222115' or '893222115,893222126,893222140'.",
                            type: "string"
                        }
                    },
                    required: ["fileId"]
                }
            }
        },
        execute: ({ fileId } = {}, patientId) => lireDocumentsJoints({ fileId }, patientId)
    },
    pageContext: {
        definition: {
            type: "function",
            function: {
                name: "pageContext",
                description: "Lit le contenu de la page Weda actuellement affichée, hors dossier patient (recoverPatientData). Sur PopUpViewBinaryForm.aspx, lit les PDF des iframes et renvoie {url, pdfText} (ou plusieurs résultats) ; sur HprimForm.aspx, renvoie {resultats: [{libelle, valeur, unite, min, max}]} ou {compteRendu}. Renvoie {error} si la page n'est pas prise en charge.",
                parameters: { type: "object", properties: {}, required: [] }
            }
        },
        execute: () => pageContext()
    },
    // `condition` : l'outil n'est proposé au modèle que si elle renvoie true (@see listerDefinitionsOutils).
    heidiContext: {
        condition: async () => !!(await getOptionPromise('heidiContextAccess')),
        definition: {
            type: "function",
            function: {
                name: "heidiContext",
                description: "Lit la transcription de la session Heidi ouverte et renvoie {source, sessionId, url, transcript, note, avertissement} : transcription brute et note si elle était affichée. Utiliser cet outil pour les demandes fondées sur ce qui a été dit en consultation (courrier, kiné, radiographie, etc.), puis recoverPatientData si le dossier est nécessaire. La concordance session Heidi/patient Weda n'est pas vérifiée automatiquement : faire vérifier toute ambiguïté. Si plusieurs onglets sont ouverts, demander à l'utilisateur lequel utiliser avant de rappeler avec tabId. Une note ne remplace pas une transcription absente ; les champs *Truncated signalent un contenu incomplet. Renvoie {error} en cas d'indisponibilité.",
                parameters: {
                    type: "object",
                    properties: {
                        tabId: {
                            type: "integer",
                            description: "Identifiant d'onglet Heidi renvoyé lors d'un appel précédent. S'il y a plusieurs onglets, demander à l'utilisateur lequel utiliser ; ne jamais choisir au hasard."
                        }
                    },
                    required: []
                }
            }
        },
        execute: (args = {}) => heidiContext(args)
    },
    rechercherCim10: {
        dansLeMoteur: true, // calcul lourd sans besoin du DOM de Weda : exécuté dans l'offpage (@see offscreenChatEngine.js), pour ne pas figer la page
        definition: {
            type: "function",
            function: {
                name: "rechercherCim10",
                description: "Recherche des codes CIM-10 (diagnostics) correspondant à un ou plusieurs termes, par recherche floue sur le libellé officiel et les synonymes. Utiliser 'termes' (tableau) pour chercher plusieurs diagnostics en un seul appel plutôt que d'enchaîner plusieurs appels successifs. Renvoie jusqu'à 20 résultats {code, label} par terme (résultats groupés par terme si 'termes' contient plusieurs entrées).; examiner les résultats et choisir le code le plus pertinent et le moins spécifique que nécessaire (ex. préférer un code 'sans précision' si l'utilisateur n'a donné aucun détail complémentaire). Si aucun résultat ne correspond réellement au diagnostic voulu, se rabattre sur un antécédent libre (action='ajouter' sans searchType).",
                parameters: {
                    type: "object",
                    properties: {
                        terme: {
                            type: "string",
                            description: "Terme médical unique à rechercher, ex. 'pneumonie'. Préférer 'termes' si plusieurs diagnostics sont à chercher."
                        },
                        termes: {
                            type: "array",
                            items: { type: "string" },
                            description: "Liste de termes médicaux à rechercher en un seul appel, ex. ['pneumonie', 'diabète type 2']."
                        }
                    }
                }
            }
        },
        execute: ({ terme, termes } = {}) => rechercherCim10({ terme, termes })
    },
    // `afficherArguments` / `afficherResultat` : formatent les arguments et le résultat de l'appel en lignes lisibles,
    // affichées dans le chat si présents, indépendamment l'un de l'autre (@see discussionClient.js).
    calculerVolumeAlcoolPur: {
        afficherArguments: ({ volume, unite, degre, boissons } = {}) => (Array.isArray(boissons) && boissons.length ? boissons : [{ volume, unite, degre }])
            .map(({ nom, volume, unite, degre }) => `${nom ? `${nom} : ` : ''}${volume ?? '?'} ${unite ?? '?'} à ${degre ?? '?'}°`),
        afficherResultat: ({ boissons = [], masseTotaleG, volumeTotalMl, erreur } = {}) => [
            ...boissons.map(({ nom, error, masseAlcoolPurG, volumeAlcoolPurMl }) => `${nom ? `${nom} : ` : ''}${error ?? `${masseAlcoolPurG} g (${volumeAlcoolPurMl} ml)`}`),
            ...(masseTotaleG !== undefined ? [`Total : ${masseTotaleG} g d'alcool pur (${volumeTotalMl} ml)`] : []),
            ...(erreur ? [erreur] : [])
        ],
        definition: {
            type: "function",
            function: {
                name: "calculerVolumeAlcoolPur",
                description: "Calcule la masse d'alcool pur (éthanol) contenue dans une ou plusieurs boissons, à partir de leur volume et de leur degré (en °, soit % v/v) : volume d'alcool pur = volume × degré / 100, masse = volume d'alcool pur × 0,789 g/ml. Pour une seule boisson, utiliser volume, unite et degre ; pour plusieurs boissons (ex. apéritif, repas, bouteilles mélangées), les lister toutes dans boissons en une seule fois. Renvoie {boissons: [{nom, masseAlcoolPurG, volumeAlcoolPurMl}], masseTotaleG, volumeTotalMl, formule} ou {boissons, erreur}. La réponse doit être donnée en grammes d'alcool pur : reprendre masseTotaleG et boissons[].masseAlcoolPurG tels quels, sans recalculer. Utiliser cet outil plutôt que de calculer soi-même.",
                parameters: {
                    type: "object",
                    properties: {
                        volume: {
                            type: "number",
                            description: "Volume de la solution, exprimé dans l'unité indiquée par 'unite'. Ex. 250 (pour 250 ml)."
                        },
                        unite: {
                            type: "string",
                            enum: ["ml", "cl", "L"],
                            description: "Unité du volume : 'ml', 'cl' ou 'L'."
                        },
                        degre: {
                            type: "number",
                            description: "Degré d'alcool de la solution, en ° (% v/v), entre 0 et 100. Ex. 40 pour une solution à 40°."
                        },
                        boissons: {
                            type: "array",
                            description: "Liste de plusieurs boissons à calculer en un seul appel. Chaque élément porte son propre volume, unite et degre, et un nom facultatif (ex. 'whisky'). Ex. 75 cl à 40° : {nom: 'whisky', volume: 75, unite: 'cl', degre: 40}. Ne pas convertir les unités soi-même.",
                            items: {
                                type: "object",
                                properties: {
                                    nom: { type: "string" },
                                    volume: { type: "number" },
                                    unite: { type: "string", enum: ["ml", "cl", "L"] },
                                    degre: { type: "number" }
                                },
                                required: ["volume", "unite", "degre"]
                            }
                        }
                    },
                    required: []
                }
            }
        },
        execute: ({ volume, unite, degre, boissons } = {}) => calculerVolumeAlcoolPur({ volume, unite, degre, boissons })
    },
    // `interne` : outil réservé aux chaînes d'outils (@see toolChains.js), non proposé directement au modèle.
    traiterAntecedents: {
        necessitePatient: true, // agit sur le dossier du patient affiché : un onglet rattaché à un autre patient est refusé (@see offscreenBridge.js)
        interne: true,
        definition: {
            type: "function",
            function: {
                name: "traiterAntecedents",
                description: "Ajoute, modifie, supprime ou convertit séquentiellement un ou plusieurs antécédents du dossier du patient actuel. Les opérations 'modifier'/'supprimer' déclenchent chacune leur propre confirmation utilisateur avant application. Renvoie un tableau de résultats {action, nomCible, success, message}, dans le même ordre que les opérations fournies.",
                parameters: {
                    type: "object",
                    properties: {
                        operations: {
                            type: "array",
                            description: "Liste ordonnée d'une ou plusieurs opérations à exécuter séquentiellement.",
                            items: {
                                type: "object",
                                properties: {
                                    action: {
                                        type: "string",
                                        enum: ["ajouter", "modifier", "supprimer", "convertirCim10"],
                                        description: "Type d'opération à effectuer."
                                    },
                                    nomCible: {
                                        type: "string",
                                        description: "Requis pour 'modifier'/'supprimer'/'convertirCim10' : nom (ou début du nom) de l'antécédent existant ciblé."
                                    },
                                    codifie: {
                                        type: "boolean",
                                        description: "Optionnel pour 'modifier'/'supprimer' : true pour ne cibler que l'antécédent codifié (CIM-10, code entre crochets dans recoverPatientData), false pour ne cibler que l'antécédent libre. Utile quand deux antécédents portent le même nom. Absent = indifférent. Ignoré pour 'convertirCim10' (cible toujours l'antécédent libre)."
                                    },
                                    data: {
                                        type: "object",
                                        description: "Requis pour 'ajouter'/'modifier'/'convertirCim10' (ignoré pour 'supprimer'). Pour 'convertirCim10' : seul nom (code CIM-10 exact) est utilisé. Pour 'ajouter' : searchType ('CIM10' (à privilégier)/'allergieMolecule'(à privilégier si le nom d'allergie à rechercher semble être un nom de molécule)/'allergiePrinceps' (à privilégier si le nom d'allergie à rechercher semble être un nom commercial), absent = antécédent libre), nom (saisie libre, terme de recherche, ou code CIM-10 exact selon searchType). Pour 'modifier' : seuls les champs fournis sont modifiés. Propriétés communes : onglet (libellé exact de l'onglet cible, ex. 'ANTÉCÉDENTS GYNECOLOGIQUES'), commentaire, dateDebut/dateFin/datePonctuelle/dateAlerte (jj/mm/aaaa), couleur (hexadécimal), validation ('1'=Confirmé,'2'=Hypothétique,'3'=Non confirmé,'4'=Exclu,'5'=Désactivé), lateralite ('0'=non spécifié,'1'=Droite,'2'=Gauche,'3'=D + G), tri (ordre numérique), isImportant, isHeritage, isPrive, isExclureVsm (booléens). Le commentaire est la description de l'antécédent ou de l'allergie, etc.'.",
                                        properties: {
                                            searchType: { type: "string", enum: ["CIM10", "allergieMolecule", "allergiePrinceps"] },
                                            nom: { type: "string", description: "Texte saisi tel quel dans la recherche Weda : pour 'allergieMolecule'/'allergiePrinceps', UNIQUEMENT le nom de la molécule ou du médicament (ex. 'fluoxétine'), sans mot ajouté (pas de 'allergie', ni parenthèses ni précision) ; pour 'CIM10', le code exact ; sinon le libellé de l'antécédent libre." },
                                            onglet: { type: "string", description: "Libellé exact d'un onglet existant, le plus adapté au type d'antécédent. Obligatoire pour 'ajouter'." },
                                            commentaire: { type: "string" },
                                            dateDebut: { type: "string" },
                                            dateFin: { type: "string" },
                                            datePonctuelle: { type: "string" },
                                            dateAlerte: { type: "string" },
                                            couleur: { type: "string" },
                                            validation: { type: "string", enum: ["1", "2", "3", "4", "5"] },
                                            lateralite: { type: "string", enum: ["0", "1", "2", "3"] },
                                            tri: { type: "string" },
                                            isImportant: { type: "boolean" },
                                            isHeritage: { type: "boolean" },
                                            isPrive: { type: "boolean" },
                                            isExclureVsm: { type: "boolean" }
                                        }
                                    }
                                },
                                required: ["action"]
                            }
                        }
                    },
                    required: ["operations"]
                }
            }
        },
        // Référence indirecte : traiterAntecedentsBatch n'existe que côté content script (dataInserterATCD.js),
        // pas dans la page offscreen qui ne fait que lire les `definition` de ce registre.
        execute: ({ operations = [] } = {}, patientId = null) => operations.length ? traiterAntecedentsBatch(operations, { patientId }) : []
    },
    insertWedaDocument: {
        necessitePatient: true, // agit sur le dossier du patient affiché : un onglet rattaché à un autre patient est refusé (@see offscreenBridge.js)
        interne: true,
        definition: {
            type: "function",
            function: {
                name: "insertWedaDocument",
                description: "Crée un nouveau document (consultation, certificat, demande ou courrier) pour le patient actuellement ouvert dans Weda, via un iframe caché, puis l'enregistre. Utile pour rédiger rapidement un document à partir d'un contenu fourni par l'utilisateur.",
                parameters: {
                    type: "object",
                    properties: {
                        target: {
                            type: "string",
                            enum: ["toConsultation", "toCertificat", "toDemande", "toCourrier"],
                            description: "Type de document à créer."
                        },
                        title: {
                            type: "string",
                            description: "Titre du document (champ 'Titre'). Optionnel."
                        },
                        subtitle: {
                            type: "string",
                            description: "Sous-titre du document (champ 'Titre du document'). Optionnel."
                        },
                        content: {
                            type: "string",
                            description: "Contenu texte principal qui sera inséré dans le corps du document. Obligatoire sauf si seuls des suivis sont fournis."
                        },
                        suivis: {
                            type: "array",
                            description: "Uniquement pour target 'toConsultation' : items de suivi (poids, TA, IMC...) à renseigner, chacun sous la forme {label, value, unit}, ex. [{label:'Poids', value:'11', unit:'kg'}]. Les items existants, leurs index et leurs valeurs antérieures (historique) sont lisibles via pageContext (champ suivis) sur la page de consultation. Optionnel.",
                            items: {
                                type: "object",
                                properties: {
                                    label: { type: "string", description: "Libellé de l'item de suivi (ex. 'Poids', 'Taille', 'TA'), tel que renvoyé par pageContext. OBLIGATOIRE : sans lui l'item ne peut pas être retrouvé." },
                                    value: { type: "string", description: "Valeur numérique seule, sans unité (ex. '11')." },
                                    unit: { type: "string", description: "Unité (ex. 'kg'). Optionnel." }
                                },
                                required: ["label", "value"]
                            }
                        }
                    },
                    required: ["target"]
                }
            }
        },
        // Référence indirecte : insertData n'existe que côté content script (dataInserter.js).
        execute: ({ target, title, subtitle, content, suivis } = {}, patientId = null) => insertData(target, { title, subtitle, content, suivis }, { patientId })
    },
    renseignerDocument: {
        necessitePatient: true, // agit sur le dossier du patient affiché : un onglet rattaché à un autre patient est refusé (@see offscreenBridge.js)
        definition: {
            type: "function",
            function: {
                name: "renseignerDocument",
                description: "Renseigne un document joint de l'historique du patient avec les informations déduites de son contenu. Unique fonction à appeler pour cela. Si le message de la demande fournit un fileId, le transmettre. Ex. : renseignerDocument({ fileId: '893222115', documentTitle: 'Compte rendu', documentDate: '01/01/2024', destinationClass: '1', documentType: 'Biologie', documentCommentaire: 'Résumé du document' }).",
                parameters: {
                    type: "object",
                    properties: {
                        fileId: { type: "string", description: "Identifiant de la pièce jointe, ex: '893222115'. Obligatoire (le fournir dès que la demande ou lireDocumentJoint le donne)." },
                        documentDate: { type: "string", description: "Date du document, au format JJ/MM/AAAA." },
                        documentCommentaire: { type: "string", description: "Bref commentaire (1 à 2 phrases) résumant le contenu du document." },
                        documentTitle: { type: "string", description: "Titre complet du document, tel qu'il doit apparaître dans le dossier patient." },
                        destinationClass: { type: "string", enum: ["1", "2", "3"], description: "Emplacement du document : '1' pour Consultation, '2' pour Résultats d'examens, '3' pour Courrier." },
                        documentType: { type: "string", description: "Classification du document dans Weda (ex: 'Biologie', 'Courrier'), parmi les valeurs autorisées indiquées dans le message." }
                    },
                    required: []
                }
            }
        },
        // Référence indirecte : cette fonction n'existe que côté content script (attachmentAIRename.js).
        execute: (args = {}) => renameJoinedDocumentInHistoryTool(args)
    },
    // `interne` : réservé à la chaîne completerDocument (@see toolChainsDefinitions.js), qui l'impose au modèle.
    renseignerChampsPdfParser: {
        interne: true,
        definition: {
            type: "function",
            function: {
                name: "renseignerChampsPdfParser",
                description: "Renseigne les champs du PDF Parser avec les informations déduites du document en cours de traitement.",
                parameters: {
                    type: "object",
                    properties: {
                        documentDate: { type: "string", description: "Date du document, au format JJ/MM/AAAA." },
                        dateOfBirth: { type: "string", description: "Date de naissance du patient, au format JJ/MM/AAAA." },
                        nameMatches: {
                            type: "array",
                            items: { type: "string" },
                            description: "Nom complet (nom et prénom) du patient lui-même, jamais celui d'un médecin, d'un prescripteur ou d'un correspondant."
                        },
                        documentCommentaire: { type: "string", description: "Bref commentaire (1 à 2 phrases) résumant le contenu du document." },
                        documentTitle: { type: "string", description: "Titre complet du document, tel qu'il doit apparaître dans le dossier patient." },
                        destinationClass: { type: "string", enum: ["1", "2", "3"], description: "Emplacement du document : '1' pour Consultation, '2' pour Résultats d'examens, '3' pour Courrier." },
                        documentType: { type: "string", description: "Classification du document dans Weda (ex: 'Biologie', 'Courrier'), parmi les valeurs autorisées indiquées dans le message." }
                    },
                    required: []
                }
            }
        },
        // Les arguments sont récupérés par le moteur du chat (@see offscreenChatEngine.js, option `capture` des requêtes) : rien d'autre à faire.
        execute: () => ({ status: "success" })
    },
    // `interne` : réservé à la chaîne analyserBiologie (@see toolChainsDefinitions.js).
    renseignerAnalyseBiologie: {
        interne: true,
        definition: {
            type: "function",
            function: {
                name: "renseignerAnalyseBiologie",
                description: "Enregistre l'analyse du résultat de biologie en cours de traitement.",
                parameters: {
                    type: "object",
                    properties: {
                        statut: { type: "string", enum: ["normal", "a_surveiller", "urgent"], description: "Gravité globale du résultat." },
                        resume: { type: "string", description: "Synthèse en 1 à 3 phrases du résultat, rédigée selon les consignes de synthèse reçues (ordre de présentation, valeurs à retenir)." },
                        anomalies: {
                            type: "array",
                            description: "Valeurs hors normes ou cliniquement notables (liste vide si aucune).",
                            items: {
                                type: "object",
                                properties: {
                                    libelle: { type: "string" },
                                    valeur: { type: "string", description: "Valeur avec son unité." },
                                    commentaire: { type: "string", description: "Interprétation et conduite à tenir éventuelle." }
                                },
                                required: ["libelle"]
                            }
                        }
                    },
                    required: ["statut", "resume"]
                }
            }
        },
        // Les arguments sont récupérés par le moteur du chat (@see offscreenChatEngine.js, option `capture` des requêtes) : rien d'autre à faire.
        execute: () => ({ status: "success" })
    }
};

// Variante de traiterAntecedents qui n'applique rien : la chaîne verifierAntecedentsDepuisDocument (@see toolChainsDefinitions.js)
// y consigne les opérations proposées, que le PDF Parser applique ensuite sur demande de l'utilisateur.
// Schéma "à plat" (champs de `data` au même niveau que `action`) : les petits modèles locaux (ex. gemma4) produisent
// souvent des accolades en trop dans les objets imbriqués, ce qui fait échouer l'analyse de l'appel d'outil.
const itemTraiterAntecedents = availableFunctions.traiterAntecedents.definition.function.parameters.properties.operations.items;
availableFunctions.renseignerAntecedentsDiscordances = {
    interne: true,
    definition: {
        type: "function",
        function: {
            name: "renseignerAntecedentsDiscordances",
            description: "Enregistre, sans les appliquer, les opérations qui mettraient à jour les antécédents du patient actuel d'après le document (liste vide s'il n'y a aucune différence). Exemple : renseignerAntecedentsDiscordances({ operations: [ { action: 'ajouter', searchType: 'CIM10', nom: 'J45.9', onglet: 'Antécédents familiaux', commentaire: 'mère' }, { action: 'ajouter', nom: 'sclérose tubéreuse de Bourneville', onglet: 'Antécédents familiaux', commentaire: 'grand-mère paternelle' } ] }). Avec searchType 'CIM10', nom est le CODE recopié parmi les candidats (jamais le libellé) ; sans code candidat, pas de searchType et nom = exactement le terme recherché. onglet = libellé exact d'un onglet de la liste, lien familial dans commentaire.",
            parameters: {
                type: "object",
                properties: {
                    operations: {
                        type: "array",
                        description: "Liste ordonnée d'opérations. Les champs de l'antécédent (searchType, nom, onglet, commentaire...) sont directement dans l'opération.",
                        items: {
                            type: "object",
                            properties: {
                                action: itemTraiterAntecedents.properties.action,
                                nomCible: itemTraiterAntecedents.properties.nomCible,
                                codifie: itemTraiterAntecedents.properties.codifie,
                                ...itemTraiterAntecedents.properties.data.properties
                            },
                            required: ["action"]
                        }
                    }
                },
                required: ["operations"]
            }
        }
    },
    // Les arguments sont récupérés par le moteur du chat (@see offscreenChatEngine.js, option `capture` des requêtes) ;
    // l'appelant les convertit avec operationsAPlatVersBatch.
    execute: () => ({ status: "success" })
};

/** Convertit les opérations à plat de renseignerAntecedentsDiscordances au format de traiterAntecedents / traiterAntecedentsBatch. */
function operationsAPlatVersBatch(operations = []) {
    const champsOperation = ['action', 'nomCible', 'codifie'];
    return operations.map(operation => {
        const { action, nomCible, codifie } = operation || {};
        const data = Object.fromEntries(Object.entries(operation || {}).filter(([cle]) => !champsOperation.includes(cle)));
        return { action, ...(nomCible !== undefined ? { nomCible } : {}), ...(codifie !== undefined ? { codifie } : {}), ...(Object.keys(data).length ? { data } : {}) };
    });
}
