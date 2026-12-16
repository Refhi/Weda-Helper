/**
 * @file pdfParser.js
 * @description Système complet d'analyse et extraction de données depuis les PDF.
 * Extrait automatiquement les informations des PDF importés :
 * - Date du document
 * - Nom et date de naissance du patient
 * - NIR du patient
 * - Catégorisation automatique (type de document, spécialité, etc.)
 * - Génération automatique de titres
 * - Classification destination (Consultation/Résultats/Courrier)
 * 
 * Utilisé sur les pages d'import (UpLoaderForm) et de messagerie (WedaEchanges).
 * 
 * @requires lib/pdf.mjs (pdfjsLib)
 * @requires lib/ZXing (lecture datamatrix)
 * @requires tweaks.js (addTweak)
 * @requires storage.js (getOption)
 * @requires notifications.js (sendWedaNotif)
 * 
 * @typedef {Object} ExtractedData
 * @property {string} documentDate - Date du document
 * @property {string} dateOfBirth - Date de naissance patient
 * @property {Array<string>} nameMatches - Noms correspondants trouvés
 * @property {Array<string>} nirMatches - NIR correspondants trouvés
 * @property {string} category - Catégorie du document
 * @property {string} destinationClass - Classe de destination (1/2/3)
 */

// IMPORTATION DES MODULES
// -----------------------

/**
 * Import des modules es6, on utise une méthode détournée pour les importer dans le contexte de l'extension
 * (voir https://stackoverflow.com/questions/48104433/how-to-import-es6-modules-in-content-script-for-chrome-extension)
 */


// Import de lib pdf.mjs pour la lecture du texte présent dans un PDF (non permis par pdf-lib)
(async () => {
    const pdfjsLib = await import(chrome.runtime.getURL("lib/pdf.mjs"));
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdf.worker.mjs");
})();

// Imports de lib ZXing pour la lecture des datamatrix
(async () => {
    const ZXing = await import(chrome.runtime.getURL('lib/ZXing/index.min.js'));
    console.log('[pdfParser] ZXing chargé');
})();




// FLUX PRINCIPAL DU SCRIPT
// ------------------------

// 1. Injection du script
// 1.a. Dans la page d'import
addTweak('/FolderMedical/UpLoaderForm.aspx', 'autoPdfParser', function () {
    // 1. Ajout du bouton pour initialiser les catégories
    addDocumentTypesButton();
    // 2. Attente de l'apparition de l'iframe contenant le PDF
    waitForElement({
        // l'id est splité car il y a un chiffre variable au milieu (1 ou 2 selon que l'option
        // "vertical" est cochée ou nondans la fenêtre d'import)
        selector: "[id^='ContentPlaceHolder1_ViewPdfDocumentUCForm'][id$='_iFrameViewFile']",
        callback: processFoundPdfIframeImport
    });
});

// 1.b. Dans la page des Echanges Sécurisés
addTweak('/FolderMedical/WedaEchanges', 'autoPdfParser', function () {
    console.log('[pdfParser] Chargement de la page d\'échanges');
    document.addEventListener("click", watchClassifiedMailES, true);
    // Un clic sur une ligne du courrier (même celle déjà sélectionnée) interrompt l'analyse IA
    // et ferme la recherche patient restée ouverte.
    document.addEventListener("click", showClickedPatient, true);
    document.addEventListener("click", event => {
        if (!event.target.closest?.("#messageList .messageLineItem")) return;
        cancelPendingAIExtraction();
        const cancel = document.querySelector('[id*="FindPatientUcForm"][id$="_ButtonRechercheAnnuler"]');
        if (cancel?.getClientRects().length) cancel.click();
    }, true);
    trackHumanTitleEditsES();
    waitForElement({
        // Ici on déclenche la procédure lors du clic sur le bouton "Un patient".
        selector: ".importPatient",
        callback: function (elements) {
            elements.forEach(function (element) { //Ajout d'un listener sur tous les boutons "Un patient".
                element.addEventListener("click", function () {
                    if (reopeningSearchES.has(element)) return;
                    // Patient déjà sélectionné : on laisse l'utilisateur reprendre la main
                    if (document.querySelector("#pdfParserPatientName")) {
                        console.log("[pdfParser] Patient déjà sélectionné, détection du clic inhibée.");
                        return;
                    }
                    console.log("[pdfParser] Importation du message cliqué, je vais traiter le PDF présent dans l'iframe.");
                    setTimeout(() => processFoundPdfIframeEchanges(false), 500); //Délai pour permettre à la fenetre de recherche de s'afficher
                    
                });
            });
        }
    });

    const takeOver = event => {
        if (event.isTrusted && event.target.closest?.("[id*='FindPatientUcForm'], .importPatient")) manualSearchES++;
    };
    for (const type of ["input", "change", "click"]) document.addEventListener(type, takeOver, true);

    // On ajoute aussi une petite aide : le champ de recherche de patient est décalé vers le bas de l'écran
    waitForElement({
        selector: "#ContentPlaceHolder1_FindPatientUcForm1_PanelFindPatient",
        callback: function () {
            const searchField = document.querySelector("#ContentPlaceHolder1_FindPatientUcForm1_PanelFindPatient");
            if (searchField) {
                const maxHeight = 300;
                // Déplacer l'élément à 300px du bas de l'écran
                const displacement = window.innerHeight - maxHeight;
                searchField.style.position = "fixed";
                searchField.style.top = `${displacement - 50}px`;
                searchField.style.left = "0";
                searchField.style.width = "99%";
                searchField.style.maxHeight = `${maxHeight}px`;
                searchField.style.overflow = "auto"; // Ajoute un défilement si le contenu dépasse
                console.log(`[pdfParser] Champ de recherche de patient décalé vers le bas de ${displacement}px avec une hauteur maximale de ${maxHeight}px`);
            }
        }
    });

    // Et on ajoute un bouton pour réinitialiser les données d'analyse automatique du PDF
    waitForElement({
        selector: ".documentImport",
        callback: function (elements) {
            const mainDiv = elements[0];

            if (mainDiv) {
                const resetButton = document.createElement('button');
                resetButton.innerText = '🔄 WH : Réinitialiser auto-imports';
                resetButton.style.marginLeft = '10px';
                resetButton.title = "Weda-Helper : Réinitialise les données d'analyse automatique du PDF. Utile lorsque vous testez différents mots-clés de classement automatique dans les options."; // Texte lors du survol de la souris
                resetButton.type = 'button'; // Assure que c'est un bouton cliquable
                resetButton.id = 'pdfParserResetButton';
                resetButton.onclick = function () {
                    sessionStorage.clear();
                    console.log("[pdfParser] Toutes les données d'analyse automatique du PDF ont été réinitialisées.");
                    sendWedaNotif({
                        message: "Toutes les données d'analyse automatique du PDF ont été réinitialisées.",
                        type: 'success'
                    });
                };
                mainDiv.appendChild(resetButton);
            }
        }
    });

});

// 1.c. Ajout d’un champ de debug pour le PDF Parser
addTweak('/FolderMedical/UpLoaderForm.aspx', 'debugModePdfParser', function () {
    // Création du champ d’input texte (textarea)
    const debugMode = document.createElement('textarea');
    debugMode.placeholder = "Mode debug PDF Parser";
    debugMode.style.width = "100%";
    debugMode.style.marginTop = "10px";
    debugMode.style.minHeight = "80px"; // ou plus selon le besoin

    // Création du bouton pour lancer le debug
    const debugButton = document.createElement('button');
    debugButton.innerText = 'Lancer le debug';
    debugButton.style.marginTop = "10px";
    debugButton.style.display = "block";

    // Création du champ output (readonly)
    const debugOutput = document.createElement('textarea');
    debugOutput.placeholder = "Résultat du debug";
    debugOutput.style.width = "100%";
    debugOutput.style.marginTop = "10px";
    debugOutput.style.minHeight = "250px";
    debugOutput.readOnly = true;

    // Ajout de la logique du bouton
    debugButton.onclick = async function () {
        const destinations = {
            '1': "Consultation",
            '2': "Résultats d'examens",
            '3': "Courrier"
        };

        const debugValue = debugMode.value;
        const extractedData = await extractRelevantData(debugValue);
        extractedData.readeableDestination = destinations[extractedData.destinationClass] || "Inconnue";
        // Affichage lisible de l'objet
        debugOutput.value = JSON.stringify(extractedData, null, 2);
        console.log("[pdfParser] Mode debug activé avec la valeur : ", debugValue, extractedData);
    };

    // Insertion dans le DOM : textarea, puis bouton, puis output (dans l'ordre)
    document.body.prepend(debugOutput);
    document.body.prepend(debugButton);
    document.body.prepend(debugMode);
});




// Analyses d'import en cours par token de la boucle (@see importLoop.js) : le watchdog se ré-arme tant qu'une
// analyse de la ligne courante n'est pas terminée. Clé null : analyse hors boucle.
const importAnalysesInFlightByToken = new Map();

function countImportAnalysesInFlight(token) {
    return importAnalysesInFlightByToken.get(token ?? null) || 0;
}

function countAllImportAnalysesInFlight() {
    return [...importAnalysesInFlightByToken.values()].reduce((total, count) => total + count, 0);
}

// hashId des PDF en cours d'analyse dans la page d'import : un même PDF n'est jamais analysé deux fois en parallèle.
// Le clic sur un patient provoque un postback qui rafraîchit la grille et relance processFoundPdfIframeImport
// sur le même PDF alors que l'analyse précédente peut ne pas être terminée.
const importAnalysesByHash = new Set();

/**
 * Indique si la boucle d'analyse (importLoop.js) est passée à une autre ligne depuis le démarrage de l'analyse
 * décrite par `source` : l'analyse est alors périmée et ne doit plus toucher au DOM (qui affiche une autre ligne,
 * voire une autre page) ni faire avancer la boucle. Toujours false hors boucle ou si la boucle a été arrêtée.
 * @param {{token: number}|null} source - État de la boucle au démarrage de l'analyse.
 * @returns {boolean}
 */
function isImportAnalysisStale(source) {
    if (!source) return false;
    const state = typeof importLoop !== 'undefined' ? importLoop.getState() : null;
    return !!state && state.token !== source.token;
}

/** A partir de là la procédure suit globalement un enchainement de "roll-over" :
 * - il regarde a chaque étape si les données sont déjà présentes
 * - si elles ne le sont pas, il effectue l'étape demandée, ce qui déclenche un rafraichissement de la page
 * - sinon elles le sont, il passe donc à l'étape suivante
 * - et ainsi de suite jusqu'à la fin de la procédure
 * 
 * Exemple d'objet extractedData :
 * {
 *    documentDate: "01/01/2021",
 *    dateOfBirth: "01/01/2021",
 *    nameMatches: ["DUPONT Jean", "DUPONT Jeanne"],
 *    nirMatches: ["1234567890123", "1234567890124"],
 *    actionLine: "0",
 *    alreadyImported: false,
 *    failedSearches: ["InsSearch", "DateSearch"]
 * }
 */
async function processFoundPdfIframeImport(PDFIframeElements) {
    // État de la boucle au démarrage de cette analyse (@see isImportAnalysisStale)
    const loopState = typeof importLoop !== 'undefined' ? importLoop.getState() : null;
    const source = loopState ? { token: loopState.token, page: loopState.page, index: loopState.index } : null;
    const label = source ? `page ${source.page}, ligne ${source.index}` : 'hors boucle';
    const token = source?.token ?? null;
    const startedAt = Date.now();
    importAnalysesInFlightByToken.set(token, countImportAnalysesInFlight(token) + 1);

    let result;
    try {
        result = await analyzeImportIframe(PDFIframeElements, source);
    } catch (error) {
        console.error(`[pdfParser] Import - Erreur pendant l'analyse (${label}), la boucle n'avancera pas avant le watchdog :`, error);
        throw error;
    } finally {
        importAnalysesInFlightByToken.set(token, countImportAnalysesInFlight(token) - 1);
    }
    const duration = `${Date.now() - startedAt} ms`;
    // Une analyse périmée ne fait jamais avancer la boucle : elle l'a déjà fait (watchdog), avancer à nouveau sauterait une ligne.
    if (result === 'stale' || isImportAnalysisStale(source)) {
        console.warn(`[pdfParser] Import - Analyse périmée (${label}) abandonnée après ${duration}, pas d'avance de la boucle.`);
    } else if (result === 'duplicate') {
        console.log(`[pdfParser] Import - Analyse (${label}) ignorée : ce PDF est déjà en cours d'analyse.`);
    } else if (result === true) {
        console.log(`[pdfParser] Import - Analyse terminée (${label}) en ${duration}.`);
        if (typeof importLoop !== 'undefined') importLoop.advance('analysis-done', source);
    } else {
        console.log(`[pdfParser] Import - Analyse (${label}) en pause après ${duration} : refresh attendu.`);
    }
}

/**
 * Analyse le PDF de la ligne d'import sélectionnée.
 * @param {Element[]} PDFIframeElements
 * @param {{token: number}|null} source - État de la boucle au démarrage (@see isImportAnalysisStale).
 * @returns {Promise<true|false|'stale'|'duplicate'>} true : traitement terminé ; false : un refresh de page est attendu
 *   (l'analyse sera relancée après le rafraîchissement) ; 'stale' : analyse périmée, abandonnée sans toucher au DOM ;
 *   'duplicate' : ce PDF est déjà en cours d'analyse.
 */
async function analyzeImportIframe(PDFIframeElements, source = null) {
    // ===========================================
    // ÉTAPE 1 : Extraction des données du PDF
    // (pas de modification du DOM ni de refresh)
    // ===========================================
    const baseData = await extractBasePdfData(PDFIframeElements);
    if (!baseData) return true;

    const { hashId } = baseData;
    console.log(`[pdfParser] Import - PDF identifié : hashId = ${hashId}, ligne grille ${actualImportActionLine()}`);
    if (isImportAnalysisStale(source)) return 'stale';
    if (importAnalysesByHash.has(hashId)) return 'duplicate';

    importAnalysesByHash.add(hashId);
    try {
        return await analyzeImportPdfData(baseData, source);
    } finally {
        importAnalysesByHash.delete(hashId);
    }
}

async function analyzeImportPdfData(baseData, source) {
    const { urlPDF, fullText, hashId, pdfText, messageBody } = baseData;

    // Ajout d'un bouton de reset du sessionStorage correspondant
    addResetButton(hashId);

    /**Récupération des données déjà extraites pour ce PDF
    * fait doublon emploi avec handleDataExtraction mais nécessaire pour
    * renvoyer de façon précoce vers le champ de recherche si le PDF a déjà été traité
    */
    let extractedData = getPdfData(hashId);

    // Si déjà importé (ou si le commentaire a déjà été rempli par l'IA), on redirige vers le champ de recherche
    const commentFilledByAI = isImportCommentAIGenerated();
    if (extractedData.alreadyImported || commentFilledByAI) {
        console.log(`[pdfParser] Import - Données déjà importées (${extractedData.alreadyImported ? 'cache' : 'commentaire [IA]'}). Redirection vers recherche.`);
        selectFirstPatientOrSearchField();
        if (commentFilledByAI) {
            // L'analyse du document est sautée, mais pas la vérification des antécédents.
            // alreadyImported est mémorisé pour que l'entrée de cache ne soit pas prise pour une extraction complète.
            extractedData.alreadyImported = true;
            setPdfData(hashId, { alreadyImported: true });
            await precheckImportAntecedents(extractedData, fullText, urlPDF, messageBody, hashId, source);
        } else {
            attachImportAntecedentsButton(extractedData, hashId);
        }
        return true;
    }
    
    // Sinon, on extrait les données
    extractedData = await handleDataExtraction(fullText, urlPDF, hashId, { pdfText, messageBody });
    // L'extraction (surtout l'appel IA) est longue : la boucle a pu passer à une autre ligne entre-temps.
    // Les données restent en cache (par hashId) mais le DOM affiche maintenant un autre document.
    if (isImportAnalysisStale(source)) return 'stale';

    // ===========================================
    // ÉTAPE 2 : Recherche et sélection du patient
    // ATTENTION : peut déclencher un refresh de page
    // ===========================================
    const searchResult = handlePatientSearch(extractedData, hashId, { text: pdfText ?? fullText, messageBody });

    // Si un refresh est attendu (changement de mode de recherche ou clic bouton recherche),
    // on stoppe ici. La fonction sera rappelée après le rechargement de page.
    if (searchResult.needsPageRefresh) {
        console.log("[pdfParser] Import - Refresh attendu :", searchResult.message);
        return false;
    }

    // Si échec de la recherche patient, on continue quand même pour remplir le formulaire
    if (!searchResult.patientFound) {
        console.warn("[pdfParser] Import - Patient non trouvé automatiquement :", searchResult.message);
    }

    // ===========================================
    // ÉTAPE 3 : Remplissage du formulaire d'import
    // ===========================================
    await setExtractedDataInForm(extractedData, fullText);
    markDataAsImported(hashId, extractedData);
    recordMetrics({ clicks: 9, drags: 9, keyStrokes: 10 });
    await precheckImportAntecedents(extractedData, fullText, urlPDF, messageBody, hashId, source);

    setTimeout(() => { if (!isImportAnalysisStale(source)) highlightDate(); }, 200);
    return true;
}

/**
 * Indique si le commentaire de la ligne d'import courante commence par "[IA]", c'est-à-dire que le document
 * a déjà été analysé et rempli par l'IA : il n'y a pas lieu de refaire l'analyse (page d'import uniquement).
 * @returns {boolean}
 */
function isImportCommentAIGenerated() {
    const lineNumber = actualImportActionLine();
    if (lineNumber === null) return false;
    const commentInput = document.querySelector(`#ContentPlaceHolder1_FileStreamClassementsGrid_EditBoxGridFileStreamClassementCommentaire_${lineNumber}`);
    return (commentInput?.value || '').trimStart().startsWith('[IA]');
}

/**
 * Pré-vérification des antécédents dans la page d'import (même mécanisme que pour les échanges sécurisés,
 * @see processFoundPdfIframeEchanges) : sans rien modifier, les opérations proposées sont mises en cache par hashId
 * (extractedData.antecedentsDiscordances) et appliquées seulement au clic sur le bouton affiché à côté du lien patient de la ligne.
 * Ne fait rien si aucun patient n'est encore sélectionné ou si l'option est désactivée.
 */
async function precheckImportAntecedents(extractedData, fullText, urlPDF, messageBody, hashId, source = null) {
    if (Array.isArray(extractedData.antecedentsDiscordances)) {
        console.log("[pdfParser] Import - Antécédents déjà vérifiés pour", hashId, ": pas de nouvelle demande à l'IA.");
    } else {
        console.log("[pdfParser] Import - Pas de vérification des antécédents en cache pour", hashId, ":", extractedData.antecedentsDiscordances);
        const result = await checkAntecedentsAgainstDocument(fullText, urlPDF, { messageBody });
        extractedData.antecedentsDiscordances = result;
        if (Array.isArray(result)) setPdfData(hashId, { antecedentsDiscordances: result });
    }
    if (isImportAnalysisStale(source)) return; // le DOM affiche une autre ligne ; le résultat reste en cache
    attachImportAntecedentsButton(extractedData, hashId);
}

/**
 * Affiche le bouton antécédents à côté du lien patient de la ligne d'import, à partir du cache (sans appel à l'IA).
 */
function attachImportAntecedentsButton(extractedData, hashId) {
    const lineNumber = actualImportActionLine();
    const anchor = lineNumber !== null
        ? document.querySelector(`#ContentPlaceHolder1_FileStreamClassementsGrid_LinkButtonFileStreamClassementsGridPatientNom_${lineNumber}`)
        : null;
    addAntecedentsButton(extractedData.antecedentsDiscordances, anchor, hashId);
}

// La corbeille MSSanté peut refuser le déplacement après un classement réussi.
function watchClassifiedMailES(event) {
    const button = event.target.closest?.("#messageContainer .docImportButtons button.button.valid");
    if (!button || event.defaultPrevented || button.disabled) return;
    const patientId = document.querySelector("#pdfParserPatientName")?.dataset.patientId;
    const boxes = document.querySelectorAll("#messageContainer we-doc-import input[type=checkbox]:checked");
    const keys = Array.from(boxes, box => box.closest(".messageAttachment")?.dataset.pdfHashId);
    if (!/^[1-9]\d*$/.test(patientId || "") || !keys.length || keys.some(key => !key)) return;

    const selection = JSON.stringify([patientId, ...keys]);
    const warning = "Weda a signalé un classement suivi d’un échec de mise en corbeille. Vérifiez le dossier avant de réimporter.";
    if (getPdfData(keys[0], "classifiedSelection") === selection &&
        !window.confirm(warning + "\nVoulez-vous vraiment importer ces pièces une deuxième fois ?")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
    }

    // Ignorer les alertes déjà présentes et le texte du courrier lui-même.
    function trashNotices() {
        const selector = "weda-notification-container ng-component, weda-notification-container p, [role=alert], [role=status]";
        const excluded = "#messageList, #messageContainer, .messageBody, .messageAttachment, we-doc-import, #wh-atcd-panel, [contenteditable]";
        return [...document.querySelectorAll(selector)].filter(el => {
            if (el.closest(excluded) || el.querySelector(excluded)) return false;
            const text = el.textContent;
            return text.length < 350 && /courrier classe\s*[.!]\s*le message n['’]a pas pu etre deplace dans la corbeille du serveur mssante\b/i
                .test(text.normalize("NFD").replace(/\p{M}/gu,"").replace(/\s+/g," "));
        });
    }
    const previous = new Set(trashNotices());
    const observer = new MutationObserver(() => {
        if (!trashNotices().some(el => !previous.has(el))) return;
        stop();
        if (sessionStorage.getItem(keys[0])) setPdfData(keys[0], { classifiedSelection: selection });
        sendWedaNotif({ type: "info", message: warning });
    });
    function stop() {
        clearTimeout(timeout);
        observer.disconnect();
        document.removeEventListener("click", onNextClick, true);
    }
    function onNextClick(next) {
        if (next.target.closest?.("#messageList, .docImportButtons, #inboxToolbar")) stop();
    }
    const timeout = setTimeout(stop, 20000);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    document.addEventListener("click", onNextClick, true);
}

/**
 * Signale la fin du traitement d'un message dans les échanges sécurisés (succès, échec ou déjà importé).
 * Permet à wedaEchanges.js d'enchaîner automatiquement sur le message suivant d'une file d'attente
 * (voir le tweak secureExchangeMessageQueue).
 * @param {string|null} hashId - Identifiant du PDF traité (null si aucun PDF n'a pu être extrait).
 */
function notifyEchangesProcessingDone(hashId, prepared = false) {
    console.log("[secureExchangeMessageQueue] Traitement terminé pour hashId =", hashId);
    document.dispatchEvent(new CustomEvent('pdfParserEchangesDone', { detail: { hashId, prepared } }));
}

// Respecter le choix du praticien, y compris au retour sur le même document.

function selectTitledPdfES(zone, hashId, title) {
    if (!title?.trim() || !zone.isConnected || !getPdfAttachmentZonesES().includes(zone)) return;
    const field = zone.querySelector("input.docTitle");
    if (field?.value !== title) return;
    const boxes = field.closest("we-doc-import")?.querySelectorAll("input[type=checkbox]");
    const patient = document.querySelector("#pdfParserPatientName");
    if (boxes?.length !== 1 || boxes[0].disabled || !patient) return;
    const box = boxes[0];
    const patientId = patient.dataset.patientId;
    if (!box.dataset.whTitledPdf) {
        // Seuls les changements humains (isTrusted) sont mémorisés, pas le box.click() du script.
        box.addEventListener("change", event => {
            const { whHashId, whPatientId } = box.dataset;
            if (event.isTrusted && whPatientId) setPdfData(whHashId, { manualImport: { patientId: whPatientId, checked: box.checked } });
        });
    }
    box.dataset.whTitledPdf = "true";
    box.dataset.whHashId = hashId;
    box.dataset.whPatientId = patientId || "";
    const saved = getPdfData(hashId, "manualImport");
    const checked = patientId && saved?.patientId === patientId ? saved.checked : true;
    if (box.checked !== checked) box.click();
}

/**
 * Vérifie, avant la sélection du dossier, que toutes les pièces du message concernent la même personne :
 * même date de naissance, même nom complet, numéros non contradictoires. Les analyses des pièces suivantes
 * restent en cache (@see handleDataExtraction) pour fillAttachmentsES.
 * @param {object} firstData - Données extraites de la première pièce jointe.
 * @returns {Promise<boolean>} - false si une pièce est illisible ou si les identités diffèrent.
 */
async function attachmentsShareIdentityES(firstData) {
    const zones = getPdfAttachmentZonesES();
    if (zones.length < 2) return true;
    const datas = [firstData];
    for (const zone of zones.slice(1)) {
        const baseData = await extractBasePdfData(zone.querySelectorAll('#iFrameViewFile, .mssAttachment embed'), zone);
        if (!baseData?.urlPDF) return false;
        datas.push(await handleDataExtraction(baseData.fullText, baseData.urlPDF, baseData.hashId, { pdfText: baseData.pdfText, messageBody: baseData.messageBody }));
    }
    const names = new Set();
    const numbers = new Set();
    for (const data of datas) {
        if (!data.dateOfBirth || data.dateOfBirth !== firstData.dateOfBirth || !data.nameMatches?.length) return false;
        data.nameMatches.forEach(name => names.add(normalizeString(name).replace(/[’' -]+/g, " ").trim()));
        for (const value of [data.dataMatrix?.INS, data.nirMatches].flat()) {
            const number = String(value || "").replace(/\s/g, "").slice(0, 13);
            if (number.length === 13) numbers.add(number);
        }
    }
    return names.size === 1 && [...names][0].includes(" ") && numbers.size <= 1;
}

/**
 * Remplit le formulaire d'import de chaque pièce jointe PDF du message, en une seule boucle.
 * La première pièce jointe est celle déjà analysée par processFoundPdfIframeEchanges (données fournies
 * en paramètre) ; chacune des suivantes est analysée puis remplie dans sa propre zone.
 * @param {object} firstData - Données extraites de la première pièce jointe.
 * @param {string} firstHashId - Identifiant du PDF de la première pièce jointe.
 */
async function fillAttachmentsES(firstData, firstHashId) {
    const zones = getPdfAttachmentZonesES();
    for (const [index, zone] of zones.entries()) {
        let data = firstData;
        let hashId = firstHashId;
        if (index > 0) {
            const iframes = zone.querySelectorAll('#iFrameViewFile, .mssAttachment embed');
            const baseData = await extractBasePdfData(iframes, zone);
            if (!baseData) continue;
            hashId = baseData.hashId;
            data = await handleDataExtraction(baseData.fullText, baseData.urlPDF, hashId, { pdfText: baseData.pdfText, messageBody: baseData.messageBody });
        }
        await selectDestinationIfNeededES({ destinationNumber: data.destinationClass, attachmentZone: zone, hashId });
        await setTitleIfNeededES(data.documentTitle, zone, hashId);
        await selectDocumentTypeES(data.documentType, zone);
        selectTitledPdfES(zone, hashId, data.documentTitle);
        await setCommentaireIfNeededES(data.documentCommentaire, zone);
        zone.dataset.pdfHashId = hashId;
    }
}

/**
 * Crée le verrou "_processing" d'une analyse de PDF (évite les ré-exécutions pendant son analyse).
 * - acquire(hashId) : prend le verrou du PDF ; renvoie false s'il est déjà pris par une autre analyse.
 * - isLost() : vrai si le verrou pris a été retiré (@see cancelPendingAIExtraction) ou repris par une autre analyse,
 *   c'est-à-dire si l'analyse est interrompue. Faux tant que le verrou n'a pas été pris.
 * - release() : retire le verrou, seulement s'il est encore détenu.
 */
function createProcessingLock() {
    let key = null;
    let owner = null;
    const lock = {
        acquire(hashId) {
            if (sessionStorage.getItem(`${hashId}_processing`)) return false;
            key = `${hashId}_processing`;
            owner = String(Date.now());
            sessionStorage.setItem(key, owner);
            return true;
        },
        isLost: () => key !== null && sessionStorage.getItem(key) !== owner,
        release() { if (key !== null && !lock.isLost()) sessionStorage.removeItem(key); }
    };
    return lock;
}

/**
 * Traite le PDF dans la page des échanges sécurisés.
 * Contrairement à processFoundPdfIframeImport, cette fonction gère les changements DOM
 * en interne via une boucle (pas de rechargement de page complet).
 * 
 * @param {boolean} isINSValidated - Si true, on saute l'étape de recherche patient (INS déjà validé)
 */
async function processFoundPdfIframeEchanges(isINSValidated = false) {
    const processingLock = createProcessingLock();
    try {
        await runEchangesProcessing(isINSValidated, processingLock);
    } catch (error) {
        // Analyse interrompue (verrou retiré ou repris) : la file a déjà changé de courrier.
        if (error?.name === 'AbortError' || processingLock.isLost()) return;
        console.error("[pdfParser] Echanges - Erreur pendant l'analyse, la file reprend la main :", error);
        notifyEchangesProcessingDone(null);
    } finally {
        processingLock.release();
    }
}

async function runEchangesProcessing(isINSValidated, processingLock) {
    console.log("[pdfParser] Echanges - Démarrage avec isINSValidated =", isINSValidated);
    const currentSearch = { row: document.querySelector("#messageList .messageListItem.selected"), manual: manualSearchES };

    // ===========================================
    // ÉTAPE 1 : Extraction des données du PDF
    // ===========================================
    // Analyser la même pièce que celle à laquelle fillAttachmentsES attribuera le titre.
    const zone = getActiveAttachmentZoneES() || document;
    const baseData = await extractBasePdfData(zone.querySelectorAll("#iFrameViewFile, #PanelViewDocument iframe, .mssAttachment embed"), zone);
    if (!baseData) {
        notifyEchangesProcessingDone(null);
        return;
    }

    const { urlPDF, fullText, hashId, pdfText, messageBody } = baseData;

    // Vérifier si ce PDF est en cours de traitement pour éviter les ré-exécutions
    // causées par le rafraîchissement du DOM après un clic patient
    if (!processingLock.acquire(hashId)) {
        console.log("[pdfParser] Echanges - Ce PDF est déjà en cours de traitement, abandon pour éviter les doublons.");
        notifyEchangesProcessingDone(hashId);
        return;
    }

    let extractedData = await handleDataExtraction(fullText, urlPDF, hashId, { pdfText, messageBody });

    // Si déjà importé, redirection vers recherche
    if (extractedData.alreadyImported) {
        console.log("[pdfParser] Données déjà importées pour ce PDF. Arrêt de l'extraction. Renvoi vers le champ de recherche ou le 1er patient de la liste si présent");
        selectFirstPatientOrSearchField();
        sessionStorage.removeItem(`${hashId}_processing`);
        notifyEchangesProcessingDone(hashId);
        return;
    }

    console.log("[pdfParser] Echanges - Données extraites :", extractedData);
    if (!await attachmentsShareIdentityES(extractedData)) {
        sendWedaNotif({ type: "info", message: "Identités des pièces à vérifier avant de sélectionner un dossier." });
        sessionStorage.removeItem(`${hashId}_processing`);
        notifyEchangesProcessingDone(hashId);
        return;
    }

    // ===========================================
    // ÉTAPE 2 : Recherche et sélection du patient
    // Boucle interne car pas de refresh de page
    // ===========================================
    if (!isINSValidated) {
        const MAX_ATTEMPTS = 9; // trois modes de recherche, chacun avec changement de menu, requête et réponse
        let patientSearchSucceeded = false;
        const texts = { text: pdfText ?? fullText, messageBody };

        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            if (processingLock.isLost()) return;
            console.log(`[pdfParser] Echanges - Tentative de recherche patient ${attempt}/${MAX_ATTEMPTS}`);
            const panel = ensureSearchPanelES(currentSearch, extractedData);
            if (panel === "manual") break;
            if (panel === "wait") {
                await new Promise(resolve => setTimeout(resolve, 500));
                continue;
            }

            const searchResult = handlePatientSearch(extractedData, hashId, texts);

            if (searchResult.patientFound) {
                console.log("[pdfParser] Echanges - Patient trouvé :", searchResult.message);
                patientSearchSucceeded = true;
                // Si un refresh est nécessaire, attendre le changement DOM avant de continuer
                if (searchResult.needsPageRefresh) {
                    console.log("[pdfParser] Echanges - Attente changement DOM après clic patient");
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
                break;
            }

            if (searchResult.needsPageRefresh) {
                // Dans les échanges, on attend le changement DOM au lieu d'un refresh complet
                console.log("[pdfParser] Echanges - Attente changement DOM :", searchResult.message);
                await new Promise(resolve => setTimeout(resolve, 1000));
                continue; // Nouvelle tentative
            }

            // Échec définitif (pas de données, ou toutes les méthodes ont échoué)
            console.warn("[pdfParser] Echanges - Recherche patient échouée :", searchResult.message);
            sendWedaNotifAllTabs({
                message: "Recherche patient automatique échouée : " + searchResult.message,
                type: 'undefined',
                icon: 'search_off',
                duration: 10000
            });
            break;
        }

        if (!patientSearchSucceeded) {
            // Marquer le patient pour révision manuelle si la recherche automatique échoue
            reviewPatientES(hashId, extractedData);
            console.warn("[pdfParser] Echanges - Impossible de trouver le patient automatiquement, passage au message suivant.");
            sessionStorage.removeItem(`${hashId}_processing`);
            notifyEchangesProcessingDone(hashId);
            return;
        }
    }

    // ===========================================
    // ÉTAPE 2.A : Vérification de la concordance des antécédents
    // ===========================================
    // Sans rien modifier : les opérations proposées (format de traiterAntecedentsBatch) sont stockées dans
    // extractedData.antecedentsDiscordances et appliquées seulement au clic de l'utilisateur (@see addAntecedentsButton).
    // Déjà vérifié pour ce PDF (données en cache, @see getPdfData) : pas de nouvelle demande à l'IA.
    if (!Array.isArray(extractedData.antecedentsDiscordances)) {
        extractedData.antecedentsDiscordances = await checkAntecedentsAgainstDocument(fullText, urlPDF, { messageBody });
        if (Array.isArray(extractedData.antecedentsDiscordances)) {
            setPdfData(hashId, { antecedentsDiscordances: extractedData.antecedentsDiscordances });
        }
    }

    if (processingLock.isLost()) return;
    // ===========================================
    // ÉTAPE 3 : Remplissage du formulaire d'import
    // ===========================================
    await fillAttachmentsES(extractedData, hashId);
    // Pas de marquage "déjà importé" : dans la messagerie sécurisée, le formulaire
    // n'est pas conservé par Weda si l'on change de patient entre deux.

    // ===========================================
    // ÉTAPE 3.5 : Surveillance des modifications utilisateur
    // ===========================================
    await watchAllFormFieldChangesES();

    // ===========================================
    // ÉTAPE 4 : Focus sur l'élément de validation
    // ===========================================
    const patientLinkButton = document.querySelector("#ContentPlaceHolder1_FindPatientUcForm1_PatientsGridOld_LinkButtonPatientGetNomPrenom_0");
    if (patientLinkButton) {
        console.log("[pdfParser] Mise au focus sur le patient sélectionné");
        patientLinkButton.focus();
        ListTabOrderer(patientLinkButton.id);
        await observeDiseapearance(patientLinkButton);
    }

    if (processingLock.isLost()) return;
    const validationButton = document.querySelector("#messageContainer .button.valid");
    if (validationButton) {
        console.log("[pdfParser] Mise au focus sur le bouton de validation");
        validationButton.focus();
        validationButton.style.outline = '2px solid rgba(255, 255, 255, 0.5)';
        validationButton.style.outlineOffset = '2px';

        // Supprimer l'outline dès interaction utilisateur
        const removeOutline = () => {
            validationButton.style.outline = '';
            validationButton.style.outlineOffset = '';
        };

        validationButton.addEventListener('click', removeOutline, { once: true });
        validationButton.addEventListener('keydown', removeOutline, { once: true });
        validationButton.addEventListener('blur', removeOutline, { once: true });


        sendWedaNotifAllTabs({
            message: "Sélection terminée. Appuyez sur Espace pour valider, Maj+Tab pour corriger.",
            type: 'success',
            icon: 'success'
        });

        // Supprimer #iFrameViewFile du taborder
        const iframe = document.querySelector("#iFrameViewFile");
        if (iframe) {
            iframe.setAttribute("tabindex", "-1");
            console.log("[pdfParser] Suppression de l'iframe du taborder");
        }
    } else {
        console.error("[pdfParser] Bouton de validation introuvable");
    }

    addAntecedentsButton(extractedData.antecedentsDiscordances, validationButton, hashId);
    sessionStorage.removeItem(`${hashId}_processing`);
    notifyEchangesProcessingDone(hashId, Boolean(validationButton?.isConnected));
}

/**
 * Affiche, à côté du bouton de validation, le résultat de la vérification des antécédents : « ✅ » si le document
 * concorde avec le dossier, « ⚠️ » sinon (un clic ouvre le panneau de comparaison).
 * @param {Array<object>|null} operations - Opérations proposées (@see checkAntecedentsAgainstDocument), null si non vérifié.
 * @param {HTMLElement|null} validationButton
 * @param {string} hashId - PDF concerné : une fois appliquées, les opérations sont retirées du cache.
 */
let antecedentsComparePanelController = null;

function addAntecedentsButton(operations, validationButton, hashId) {
    antecedentsComparePanelController?.destroy();
    antecedentsComparePanelController = null;
    document.querySelector('#pdfParserAntecedentsButton')?.remove();
    if (!validationButton || (operations !== 'erreur' && !Array.isArray(operations))) return;

    const button = document.createElement('button');
    button.id = 'pdfParserAntecedentsButton';
    button.type = 'button';
    button.style.marginLeft = '10px';
    // tabindex -1 : ne perturbe pas le focus (Espace valide, Maj+Tab corrige) de l'import.
    button.tabIndex = -1;
    if (operations === 'erreur') {
        button.textContent = 'Antécédents ?';
        button.title = "[Weda-Helper] L'analyse des antécédents par l'IA a échoué : à vérifier manuellement.";
        button.disabled = true;
    } else if (operations.length === 0) {
        button.textContent = 'Antécédents ✅';
        button.title = '[Weda-Helper] Le document concorde avec les antécédents du patient. Cliquer pour les consulter.';
        antecedentsComparePanelController = attachAntecedentsComparePanel(button, []);
    } else {
        const total = operations.length;
        button.textContent = `Antécédents ⚠️ (${total})`;
        button.title = "[Weda-Helper] Cliquer pour comparer aux antécédents existants, choisir les opérations et les valider.";
        antecedentsComparePanelController = attachAntecedentsComparePanel(button, operations, {
            onSelectionChange: count => { button.textContent = `Antécédents ⚠️ (${count}/${total})`; },
            onApply: async selectedOperations => {
                const results = await traiterAntecedentsBatch(selectedOperations, { patientId: await resolveCurrentPatientIdWithWait() });
                const failures = results.filter(result => result?.error);
                if (failures.length) {
                    button.textContent = 'Antécédents ❌';
                    button.title = failures.map(result => result.error).join('\n');
                    return `❌ ${failures.length} échec(s) : ${failures.map(result => result.error).join(' ; ')}`;
                }
                button.textContent = 'Antécédents ✅';
                button.title = '[Weda-Helper] Antécédents mis à jour.';
                setPdfData(hashId, { antecedentsDiscordances: [] });
                return `✅ ${selectedOperations.length} opération(s) appliquée(s).`;
            }
        });
    }
    validationButton.after(button);
}

// Une seule écoute, y compris si Weda remplace les lignes entre la recherche et le clic.
function showClickedPatient(event) {
    const row = event.target.closest?.("[id*='FindPatientUcForm'][id*='_PatientsGrid'] tr");
    const link = row?.querySelector("a[id*='PatientGetNomPrenom_']");
    if (!link || !document.querySelector("#messageContainer .button.valid")) return;
    const birth = row.querySelector("[id*='DateNaissance_']");
    addPatientNameDisplay([link.innerText, birth?.innerText].filter(Boolean).join(" "), link);
}


function addPatientNameDisplay(patientName, patientElement = null) {
    // Ajouter le nom du patient à côté du bouton de validation
    if (document.querySelector("#pdfParserPatientName")) {
        document.querySelector("#pdfParserPatientName").remove();
    }
    const patientNameSpan = document.createElement('span');
    patientNameSpan.innerText = `Vers dossier : ${patientName}`;
    patientNameSpan.style.marginLeft = '10px';
    patientNameSpan.style.cursor = 'pointer';
    patientNameSpan.style.textDecoration = 'underline';
    patientNameSpan.id = 'pdfParserPatientName';
    // Avant l'ajout des raccourcis par patientLink.js, l'identifiant est encore dans le title natif.
    const selectedPatientId = patientElement?.dataset.patientId || patientElement?.title?.match(/^(\d+)\|/)?.[1];
    if (/^[1-9]\d*$/.test(selectedPatientId || "")) {
        patientNameSpan.dataset.patientId = selectedPatientId;
    }
    
    // Si on a l'élément patient avec les UrlParams, on ajoute les raccourcis d'accès
    if (patientElement && patientElement.UrlParams) {
        const urlParams = patientElement.UrlParams;
        
        // Fonction pour ouvrir les notes du patient
        const openPatientNotes = () => {
            const baseUrlNote = `${baseUrl}/FolderMedical/PopUpRappel.aspx?`;
            const url = baseUrlNote + urlParams;
            recordMetrics({ clicks: 2, drags: 2 });
            window.open(url, '_blank');
        };
        
        // Fonction pour ouvrir les antécédents
        const openPatientATCD = () => {
            const baseUrlATCD = `${baseUrl}/FolderMedical/AntecedentForm.aspx?`;
            const url = baseUrlATCD + urlParams;
            recordMetrics({ clicks: 2, drags: 2 });
            window.open(url, '_blank');
        };
        
        // Fonction pour ouvrir le dossier patient
        const openPatientFile = () => {
            const baseUrlPatient = `${baseUrl}/FolderMedical/PatientViewForm.aspx?`;
            const url = baseUrlPatient + urlParams;
            recordMetrics({ clicks: 1, drags: 1 });
            window.open(url, '_blank');
        };
        
        // Ajout des event listeners
        patientNameSpan.title = '[Weda-Helper] Clic pour ouvrir le dossier, clic droit pour les notes, ctrl+clic (ou clic du milieu) pour les antécédents';
        
        // Clic simple : ouvrir le dossier patient
        patientNameSpan.addEventListener('click', function(event) {
            event.preventDefault();
            openPatientFile();
        });
        
        // Clic droit : ouvrir les notes
        patientNameSpan.addEventListener('contextmenu', function(event) {
            event.preventDefault();
            openPatientNotes();
        });
        
        // Clic du milieu ou Ctrl+Clic : ouvrir les antécédents
        patientNameSpan.addEventListener('mousedown', function(event) {
            if (event.button === 1 || (event.ctrlKey && event.button === 0)) {
                event.preventDefault();
                openPatientATCD();
            }
        });
    }
    
    const validationButton = document.querySelector("#messageContainer .button.valid");
    validationButton.insertAdjacentElement('afterend', patientNameSpan)
}



// Fonctions utilitaires
function returnMessageBodyES() {
    // Sélection de l'élément messageBody
    const messageBodyElement = document.querySelector('.messageBody');
    if (messageBodyElement) {
        // Extraction du texte de l'élément
        const messageBodyText = messageBodyElement.innerText.trim();
        console.log("[pdfParser] Texte extrait de messageBody :", messageBodyText);

        return messageBodyText;
    } else {
        console.warn("[pdfParser] Aucun élément messageBody trouvé.");
    }

    return null;
}

/**
 * Repère la méta-zone d'action (.messageAttachment) sur laquelle il faut agir pour les échanges
 * sécurisés : celle contenant le visualiseur pdf effectif, ce qui identifie la pièce jointe PDF
 * concernée par l'extraction (le champ titre n'est plus pré-rempli avec ".pdf" par Weda, il ne peut
 * donc plus servir à ce ciblage).
 * Attention : `.view-pdf-document-uc-form` est présent dans TOUTES les pièces jointes (y compris les
 * .zip ou autres fichiers non-pdf, qui n'affichent qu'un lien de téléchargement statique dans ce même
 * conteneur). Il faut donc exiger la présence d'un visualiseur pdf réel (iframe/embed/object) à
 * l'intérieur pour ne pas matcher la mauvaise pièce jointe.
 * Toutes les fonctions ci-dessous (titre, type, destination, commentaire) doivent scoper leurs
 * recherches à cette zone pour éviter d'agir sur la mauvaise pièce jointe lorsqu'il y en a plusieurs.
 *
 * @returns {Element|null} - Le conteneur `.messageAttachment` ciblé, ou null si aucun ne correspond.
 */
function getPdfAttachmentZonesES() {
    const pdfViewerSelector = "#iFrameViewFile, .mssAttachment embed, object[type='application/pdf']";
    return [...document.querySelectorAll(".messageAttachment")].filter(attachment =>
        // Cherche le viewer PDF directement dans l'attachement (ne pas chercher dans .view-pdf-document-uc-form qui n'existe pas)
        attachment.querySelector(pdfViewerSelector) || getPdfDownloadES(attachment));
}

function getPdfDownloadES(zone) {
    return [...zone.querySelectorAll("a[href][download], a[href*='BinaryData.aspx' i]")].find(link =>
        link.origin === location.origin && /\.pdf$/i.test((link.download || link.textContent).trim()));
}

function getActiveAttachmentZoneES() {
    const zone = getPdfAttachmentZonesES()[0];
    if (zone) return zone;
    console.warn("[pdfParser] Aucune pièce jointe avec un visualiseur pdf effectif trouvée pour cibler la zone d'action.");
    return null;
}

/**
 * Surveille les modifications utilisateur sur les champs du formulaire d'import en messagerie sécurisée.
 * Sauvegarde instantanément les changements dans le sessionStorage associé au hashId du PDF.
 *
 * @param {string} hashId - Identifiant unique du PDF, utilisé comme clé du sessionStorage.
 * @param {HTMLElement} [attachmentZone=getActiveAttachmentZoneES()] - Zone d'attachment contenant les champs.
 */
async function watchFormFieldChangesES(hashId, attachmentZone = getActiveAttachmentZoneES()) {
    if (!hashId || !attachmentZone) {
        console.warn("[pdfParser] watchFormFieldChangesES : hashId ou attachmentZone manquant");
        return;
    }

    const ES_FORM_FIELDS = {
        documentType: {
            selector: "select[title='Attribuer une classification au document']",
            storageKey: 'documentType',
            getValue: (element) => element?.options[element.selectedIndex]?.text || null,
            getDisplayValue: (element) => element?.options[element.selectedIndex]?.text || 'Non sélectionné'
        },
        documentTitle: {
            selector: titleSelectorES(),
            storageKey: 'documentTitle',
            getValue: element => element.value, // Conserver aussi un effacement volontaire.
            getDisplayValue: (element) => element?.value || '(vide)'
        },
        documentCommentaire: {
            selector: "input[placeholder='Commentaire']",
            storageKey: 'documentCommentaire',
            getValue: (element) => element?.value || null,
            getDisplayValue: (element) => element?.value || '(vide)'
        }
    };

    console.log(`[pdfParser] Surveillance des modifications de formulaire pour hashId: ${hashId}`);

    // Surveiller chaque champ défini
    Object.entries(ES_FORM_FIELDS).forEach(([fieldName, fieldConfig]) => {
        const element = attachmentZone.querySelector(fieldConfig.selector);
        if (!element) {
            console.warn(`[pdfParser] Champ ${fieldName} introuvable dans la zone d'attachment`);
            return;
        }

        // Récupérer la valeur initiale
        const initialValue = fieldConfig.getValue(element);
        console.log(`[pdfParser] Surveillance de ${fieldName} - Valeur initiale: ${fieldConfig.getDisplayValue(element)}`);

        // Écouter les changements selon le type d'élément
        if (element.tagName === 'SELECT') {
            element.addEventListener('change', () => {
                const newValue = fieldConfig.getValue(element);
                console.log(`[pdfParser] Modification détectée - ${fieldName}: ${fieldConfig.getDisplayValue(element)}`);
                setPdfData(hashId, { [fieldConfig.storageKey]: newValue });
            });
        } else if (element.tagName === 'INPUT') {
            // Écouter à la fois 'input' (saisie) et 'change' (blur)
            element.addEventListener('input', () => {
                const newValue = fieldConfig.getValue(element);
                console.log(`[pdfParser] Modification détectée (input) - ${fieldName}: ${fieldConfig.getDisplayValue(element)}`);
                setPdfData(hashId, { [fieldConfig.storageKey]: newValue });
            });
            element.addEventListener('change', () => {
                const newValue = fieldConfig.getValue(element);
                console.log(`[pdfParser] Modification détectée (change) - ${fieldName}: ${fieldConfig.getDisplayValue(element)}`);
                setPdfData(hashId, { [fieldConfig.storageKey]: newValue });
            });
        }
    });

    // Surveiller les changements de destination (clics sur les boutons .weImportDocTargets)
    const destinationButtons = attachmentZone.querySelectorAll('.weImportDocTargets');
    if (destinationButtons.length > 0) {
        console.log(`[pdfParser] Surveillance de ${destinationButtons.length} bouton(s) de destination`);
        destinationButtons.forEach(button => {
            button.addEventListener('click', () => {
                // Récupérer la destination sélectionnée via le title du bouton cliqué
                const destinations = {
                    "Ranger dans les consultations": "1",
                    "Ranger dans les résultats d'examens": "2",
                    "Ranger dans les courriers": "3"
                };
                const destinationClass = destinations[button.title] || null;
                if (destinationClass) {
                    console.log(`[pdfParser] Modification détectée - destinationClass: ${button.title} (par utilisateur)`);
                    setPdfData(hashId, { destinationClass: destinationClass, destinationSetByUser: true });
                }
            });
        });
    }
}

/**
 * Surveille les modifications utilisateur sur TOUS les attachements de la messagerie sécurisée.
 * Appelée une seule fois en étape 3.5 pour surveiller aussi bien le premier que les attachements supplémentaires.
 */
async function watchAllFormFieldChangesES() {
    const zones = getPdfAttachmentZonesES();
    console.log(`[pdfParser] Surveillance des modifications pour ${zones.length} pièce(s) jointe(s)`);

    for (const zone of zones) {
        const iframes = zone.querySelectorAll('#iFrameViewFile, .mssAttachment embed');
        const baseData = await extractBasePdfData(iframes, zone);
        if (!baseData) continue;
        const { hashId } = baseData;
        await watchFormFieldChangesES(hashId, zone);
    }
}

/**
 * Sélectionne le bon type de document pour les échanges sécurisés
 */
async function selectDocumentTypeES(documentType, attachmentZone = getActiveAttachmentZoneES()) {
    console.log("[pdfParser] Sélection du type de document :", documentType);
    if (!attachmentZone || !documentType) {
        console.log("[pdfParser] Pas de pièce jointe ciblée ou pas de type de document défini");
        return;
    }
    // Le menu déroulant est le select avec le titre "Attribuer une classification au document"
    const selectElement = attachmentZone.querySelector("select[title='Attribuer une classification au document']");
    if (!selectElement) {
        console.log("[pdfParser] Pas de select trouvé dans la pièce jointe ciblée");
        return;
    }

    // Parcourir les options pour trouver celle qui correspond au documentType
    for (let i = 0; i < selectElement.options.length; i++) {
        const option = selectElement.options[i];
        // On compare en ignorant la casse
        if (option.text.toLowerCase() === documentType.toLowerCase()) {
            // Option trouvée, on la sélectionne
            selectElement.value = option.value;
            selectElement.dispatchEvent(new Event('change'));
            console.log(`[pdfParser] Type de document '${documentType}' sélectionné`);
            return;
        }
    }
    console.warn(`[pdfParser] Aucun type de document correspondant à '${documentType}' trouvé`);

}

/** Sélecteur du champ de titre d'une pièce jointe des échanges sécurisés. */
function titleSelectorES() {
    return "input.docTitle, input[title=\"C'est le titre qu'aura le document dans le dossier patient\"]";
}

/**
 * Mémorise les champs de titre modifiés à la main (événements `isTrusted`, donc pas ceux émis par le script),
 * (attribut data-human-edited) pour que le remplissage automatique ne les écrase plus (@see setTitleIfNeededES).
 */
function trackHumanTitleEditsES() {
    document.addEventListener("input", event => {
        if (event.isTrusted && event.target.matches(titleSelectorES())) event.target.dataset.humanEdited = "true";
    }, true);
}

/**
 * Insère le titre au bon endroit pour les échanges sécurisés
 */
async function setTitleIfNeededES(Titre, attachmentZone = getActiveAttachmentZoneES(), hashId = null) {
    const titleOption = await getOptionPromise('PdfParserAutoTitle');
    console.log("[pdfParser] setTitleIfNeededES avec titleOption", titleOption);
    if (!titleOption) {
        console.log("[pdfParser] Option PdfParserAutoTitle désactivée, pas de titre à mettre");
        return;
    }
    if (!attachmentZone?.isConnected || typeof Titre !== "string") return;
    // Angular peut remplacer le champ au premier événement. Rester dans la même pièce.
    for (let attempt = 0; attempt < 3; attempt++) {
        const input = attachmentZone.querySelector(titleSelectorES());
        if (!attachmentZone.isConnected || input?.disabled || input?.readOnly) return;
        if (input?.dataset.humanEdited) {
            if (hashId) setPdfData(hashId, { documentTitle: input.value });
            return;
        }
        if (input?.value === Titre) return;
        if (input && (input.maxLength < 0 || Titre.length <= input.maxLength)) {
            input.value = Titre;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            if (input.isConnected) input.dispatchEvent(new Event("change", { bubbles: true }));
        }
        await sleep(85);
    }
    if (attachmentZone.isConnected && attachmentZone.querySelector(titleSelectorES())?.value !== Titre) {
        sendWedaNotif({ type: "info", message: "Vérifiez le titre de la pièce jointe. Weda ne l’a pas conservé." });
    }
}

/**
 * Sélectionne la bonne destination d'importation dans les **échanges sécurisés**.
 * Si PdfParserAutoClassification est désactivée mais que l'utilisateur a modifié la destination précédemment,
 * la modification est quand même appliquée.
 */
async function selectDestinationIfNeededES({ destinationNumber, attachmentZone, hashId } = {}) {
    attachmentZone = attachmentZone || getActiveAttachmentZoneES();

    const autoSelectionEnabled = await getOptionPromise('PdfParserAutoClassification');
    console.log("[pdfParser] Auto selection destination enabled:", autoSelectionEnabled);

    // Vérifier si l'utilisateur a modifié la destination manuellement
    let userModifiedDestination = false;
    if (hashId) {
        const savedData = getPdfData(hashId);
        if (savedData?.destinationSetByUser) {
            destinationNumber = savedData.destinationClass;
            userModifiedDestination = true;
            console.log("[pdfParser] User modified destination detected:", destinationNumber);
        }
    }

    // Continuer si l'option auto est activée OU si l'utilisateur a modifié
    if (!autoSelectionEnabled && !userModifiedDestination) {
        return;
    }

    if (!attachmentZone) return;
    // Les destinations possibles sont sélectionnées via des éléments clickables
    const destinations = {
        '1': "Ranger dans les consultations",
        '2': "Ranger dans les résultats d'examens",
        '3': "Ranger dans les courriers"
    };
    // On va cliquer sur l'élément .weImportDocTargets dont le titre est celui de la destination
    const elementACliquer = attachmentZone.querySelector(`.weImportDocTargets[title="${destinations[destinationNumber]}"]`);
    if (elementACliquer) {
        console.log("[pdfParser] Sélection de la destination d'importation :", destinations[destinationNumber]);
        // On va cliquer sur l'élément
        elementACliquer.click();
        return;
    }

    console.error("[pdfParser] Aucune destination d'importation trouvée pour le numéro :", destinationNumber);
}

/**
 * Insère le commentaire dans les échanges sécurisés, dans l'attachment actuellement sélectionné
 * (celui dont la case à cocher est cochée).
 */
async function setCommentaireIfNeededES(commentaire, attachmentZone = getActiveAttachmentZoneES()) {
    if (!commentaire) return;
    if (!attachmentZone) return;
    const commentInput = attachmentZone.querySelector("input[placeholder='Commentaire']");
    if (!commentInput) {
        console.warn("[pdfParser] Champ commentaire introuvable dans l'attachment sélectionné");
        return;
    }
    commentInput.value = commentaire;
    commentInput.dispatchEvent(new Event('change'));
    commentInput.dispatchEvent(new Event('input'));
    console.log("[pdfParser] Commentaire inséré :", commentaire);
}





/**
 * Extrait les données de base communes à partir d'un PDF (url, texte, hash).
 * @param {Element[]} iframesElements - Les éléments DOM contenant l'iframe.
 * @returns {Promise<Object|null>} - Les données de base extraites ou null si échec.
 */
async function extractBasePdfData(iframesElements, zone = document) {
    console.log('[pdfParser] ----------------- Nouvelle boucle --------------------------------');
    // Initialisation des variables
    let urlPDF = null;
    let fullText = null;
    let hashId = null;

    // 1. Trouver l'URL du PDF
    urlPDF = await findPdfUrl(iframesElements, zone);
    if (!urlPDF && zone !== document) return null; // Ne pas substituer le corps à un PDF indisponible.
    if (!urlPDF) {
        console.log("[pdfParser] l'url du PDF n'a pas été trouvée. On va se baser sur le corps du texte.");
        urlPDF = null;
        fullText = returnMessageBodyES();
        hashId = await customHash(fullText, urlPDF);
        const toReturn = { urlPDF, fullText, hashId, pdfText: null, messageBody: fullText };
        console.log("[pdfParser] toReturn", toReturn);
        return toReturn;
    }
    console.log('[pdfParser] urlPDF', urlPDF);

    // 2. Extraire le texte du PDF
    fullText = await extractTextFromPDF(urlPDF);
    const pdfText = fullText;

    // 3. Ajouter le corps du message à la fin du texte du PDF si disponible et si le PDF contient moins de 3 lignes
    const messageBody = returnMessageBodyES();
    if (messageBody) {
        const pdfCharCount = fullText.length;
        if (pdfCharCount < 100) {
            console.log(`[pdfParser] Le PDF ne contient que ${pdfCharCount} caractère(s), ajout du corps du message`);
            fullText += "\n\n=== Corps du message ===\n" + messageBody;
        } else {
            console.log(`[pdfParser] Le PDF contient ${pdfCharCount} caractères, pas d'ajout du corps du message`);
        }
    }

    console.log('[pdfParser] fullText', [fullText]);

    // 4. Créer un identifiant unique pour ce PDF
    if (zone !== document && pdfText.trim().length < 100) {
        // Deux scans peuvent avoir le même texte d'accompagnement, voire aucun texte : on hache le contenu du PDF.
        const digest = await crypto.subtle.digest("SHA-256", await (await loadPdfDocument(urlPDF)).getData());
        hashId = "scan:" + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    } else {
        hashId = await customHash(fullText, urlPDF);
    }


    return { urlPDF, fullText, hashId, pdfText, messageBody };
}
/**
 * Gère l'extraction des données à partir du PDF (texte ou datamatrix).
 * @param {string} fullText - Le texte extrait du PDF.
 * @param {string} urlPDF - L'URL du PDF.
 * @param {string} hashId - L'identifiant unique du PDF.
 * @param {{pdfText: string|null, messageBody: string|null}} [aiSources] - Texte du PDF et corps du message séparés, pour l'IA.
 * @param {boolean} isEchanges - Si true, contexte des échanges sécurisés, sinon import standard.
 * @returns {Promise<Object>} - Les données extraites du PDF.
 */
async function handleDataExtraction(fullText, urlPDF, hashId, aiSources = {}) {
    let dataMatrixReturn = null;
    // Vérification des données déjà extraites pour ce PDF
    let extractedData = getPdfData(hashId);

    if (Object.keys(extractedData).length > 0) {
        console.log("[pdfParser] Données déjà extraites pour ce PDF. Utilisation des données existantes.", extractedData);
        return extractedData;
    } else {
        console.log("[pdfParser] Données non extraites pour ce PDF. Extraction des données.");
        // Extraction des informations pertinentes
        extractedData = await extractRelevantData(fullText);

        // Si on n'a pas de nirMatches, on se rabattra sur la DDN et le nom
        if (!extractedData.nirMatches || extractedData.nirMatches.length === 0) {
            // Si la date de naissance ou le nom n'ont pas été trouvés, on recherche le datamatrix
            if (!extractedData.dateOfBirth || extractedData.nameMatches.length === 0) {
                console.log("[pdfParser] Date de naissance ou nom non trouvée. Recherche du datamatrix.");
                dataMatrixReturn = await extractDatamatrixFromPDF(urlPDF);
                console.log('[pdfParser] dataMatrixReturn', dataMatrixReturn);
                // Aucune écriture dans le cache avant la fin de l'extraction : même minimale ({ alreadyImported: true }),
                // une entrée serait prise pour une extraction terminée par toute analyse concurrente du même PDF.
                if (!dataMatrixReturn) console.log("[pdfParser] Datamatrix non trouvé.");
            }
        }

        // On ajoute les données manquantes par l'ia si nécessaire
        console.log("[pdfParser] Vérification des données manquantes avant complétion IA.");
        // En mode complet (PdfParserAutoAIFullMode), l'IA doit choisir la classification parmi les
        // valeurs réellement disponibles dans le menu déroulant, récupérées ici au moment de l'appel.
        const pdfParserAutoAIExtraction = await getOptionPromise('PdfParserAutoAIExtraction'); // normalement completeExtractedDataWithAI échoue de façon précoce si cette option est désactivée, mais ajouté ici également pour plus de sécurité.
        if (pdfParserAutoAIExtraction) {
            const possibleDocumentTypes = initDocumentTypes();
            const aiCompletedFields = await completeExtractedDataWithAI(extractedData, fullText, urlPDF, possibleDocumentTypes, aiSources);
            Object.assign(extractedData, aiCompletedFields);
            console.log("[pdfParser] Données après complétion IA.", extractedData);
        }

        // Stockage et priorisation des informations pertinentes
        // => le dataMatrix est prioritaire sur les informations extraites du texte
        completeExtractedData(extractedData, dataMatrixReturn);


        console.log('[pdfParser] extractedData', JSON.stringify(extractedData));
        setPdfData(hashId, extractedData);

        return extractedData;
    }
}

/**
 * Récupère les données du PDF en fonction du hash.
 * 
 * @param {string} hashId - L'identifiant unique du hash pour le PDF.
 * @param {string|null} [key=null] - La clé des données à récupérer.
 * 
 * @returns {Object|null} - Les données récupérées depuis le sessionStorage si key est null, sinon la valeur associée à la clé.
 */
function getPdfData(hashId, key = null) {
    if (typeof hashId !== 'string') {
        throw new Error('hashId doit être une chaîne de caractères');
    }

    let storedData = JSON.parse(sessionStorage.getItem(hashId)) || {};
    return key === null ? storedData : (storedData[key] || null);
}

/**
 * Stocke les données du PDF en fonction du hash.
 * 
 * @param {string} hashId - L'identifiant unique du hash pour le PDF.
 * @param {Object} data - Les données à stocker.
 */
function setPdfData(hashId, data) {
    if (typeof hashId !== 'string') {
        throw new Error('hashId doit être une chaîne de caractères');
    }

    if (typeof data !== 'object' || data === null) {
        throw new Error('Les données à stocker doivent être un objet non nul');
    }

    let storedData = JSON.parse(sessionStorage.getItem(hashId)) || {};
    let mergedData = { ...storedData, ...data };
    sessionStorage.setItem(hashId, JSON.stringify(mergedData));
}

// Rechercher quels types de recherche sont possibles
function checkSearchPossibility(searchOptionValue) {
    let dropDownResearch = document.querySelector("[id*='FindPatientUcForm'][id*='_DropDownListRechechePatient']");
    if (!dropDownResearch) {
        console.error("[pdfParser] Le dropdown de recherche n'a pas été trouvé : recherche terminée ?");
        return false;
    }

    let options = dropDownResearch.options;
    for (let i = 0; i < options.length; i++) {
        if (options[i].value === searchOptionValue) {
            return true;
        }
    }
    sendWedaNotif({
        message: `Type de recherche ${searchOptionValue} non disponible. Contactez votre expert pour l'activer. (demandez l'accès aux INS pour votre compte)`,
        type: 'fail'
    });

    return false;
}

/**
 * Gère la recherche et la sélection du patient en fonction des données extraites.
 * 
 * Cette fonction orchestre deux opérations distinctes :
 * 1. lookupPatient() : Configure le champ de recherche et lance la recherche (peut déclencher un refresh)
 * 2. clicPatient() : Sélectionne le bon patient dans la liste des résultats
 * 
 * @param {Object} extractedData - Les données extraites du PDF.
 * @param {Array} extractedData.nirMatches - Les NIR trouvés (priorité 1 et 2 : INS complet puis tronqué).
 * @param {string} extractedData.dateOfBirth - Date de naissance (priorité 3).
 * @param {Array} extractedData.nameMatches - Liste de Noms potentiels pour matcher dans la liste de résultats.
 * @param {Array} extractedData.failedSearches - Méthodes de recherche déjà échouées (évite de les retenter).
 * @param {string} hashId - Identifiant unique du PDF pour persistance des données.
 * @param {{text: string, messageBody: string}} texts - Texte du PDF et corps du message (@see searchProperPatient).
 * 
 * @returns {Object} Résultat de la recherche avec contrat clair :
 * @returns {boolean} patientFound - true si un patient a été trouvé et sélectionné.
 * @returns {boolean} needsPageRefresh - true si un refresh de page/DOM est nécessaire avant de continuer.
 * @returns {string} message - Description de l'état pour le debug.
 */
function handlePatientSearch(extractedData, hashId, texts) {
    console.log("[pdfParser] handlePatientSearch - Début", extractedData);

    // Liste des méthodes de recherche par défaut : INS complet > NIR tronqué > Date de naissance
    let searchPriorities = [
        { type: "InsSearch", data: extractedData.nirMatches?.[0] || null },
        { type: "Nom", data: extractedData.nirMatches?.[0]?.substring(0, 13) || null },
        { type: "Naissance", data: extractedData.dateOfBirth !== formatDate(new Date()) ? extractedData.dateOfBirth : null },
    ];

    // Si une méthode a déjà réussi, la mettre en haut de la liste
    if (extractedData.successfulSearchMethod) {
        const successfulMethod = searchPriorities.find(m => m.type === extractedData.successfulSearchMethod);
        if (successfulMethod) {
            searchPriorities = [
                successfulMethod,
                ...searchPriorities.filter(m => m.type !== extractedData.successfulSearchMethod)
            ];
            console.log(`[pdfParser] Priorisation de la méthode réussie précédemment : ${extractedData.successfulSearchMethod}`);
        }
    }

    if (!Array.isArray(extractedData.failedSearches)) extractedData.failedSearches = [];

    for (const search of searchPriorities) {
        // Ignorer les méthodes déjà échouées (évite la boucle infinie de changement de mode de recherche)
        if (extractedData.failedSearches.includes(search.type)) {
            console.log(`[pdfParser] Méthode ${search.type} ignorée (déjà échouée)`);
            continue;
        }

        // Ignorer les méthodes sans données
        if (!search.data) {
            console.log(`[pdfParser] Méthode ${search.type} ignorée (pas de données)`);
            continue;
        }

        console.log(`[pdfParser] Tentative de recherche par ${search.type} avec :`, search.data);

        // ÉTAPE 1 : Lancer la recherche dans la base
        const mail = location.pathname.includes("/WedaEchanges") ? extractedData : null;
        const lookupResult = lookupPatient(search.type, search.data, mail);
        if (lookupResult.status === "manual") {
            return { patientFound: false, needsPageRefresh: false, message: lookupResult.message };
        }
        console.log(`[pdfParser] lookupPatient(${search.type}) =>`, lookupResult);

        if (lookupResult.status === 'refresh') {
            // Un changement de mode ou un clic sur "Rechercher" a été effectué
            return { patientFound: false, needsPageRefresh: true, message: lookupResult.message };
        }

        if (lookupResult.status !== 'success') {
            // Cette méthode de recherche n'est pas disponible ou a échoué
            console.warn(`[pdfParser] Méthode ${search.type} échouée :`, lookupResult.message);
            continue; // Essayer la méthode suivante
        }

        // ÉTAPE 2 : La recherche est prête, sélectionner le patient dans la liste
        const clicResult = clicPatient(extractedData, texts);
        console.log(`[pdfParser] clicPatient() =>`, clicResult);

        if (clicResult.status === 'success' || clicResult.status === 'continue') {
            // Patient trouvé et cliqué => sauvegarder la méthode réussie pour la prochaine fois
            extractedData.successfulSearchMethod = search.type;
            setPdfData(hashId, extractedData);
            return {
                patientFound: true,
                needsPageRefresh: clicResult.status === 'success',
                message: clicResult.message
            };
        }

        // Échec : patient non trouvé dans la liste avec cette méthode
        console.warn(`[pdfParser] Patient non trouvé avec méthode ${search.type}`);
        extractedData.failedSearches.push(search.type);
        setPdfData(hashId, extractedData);
    }

    // Toutes les méthodes ont été épuisées sans succès
    console.warn("[pdfParser] Aucune méthode de recherche n'a permis de trouver le patient.");
    return {
        patientFound: false,
        needsPageRefresh: false,
        message: 'Aucune donnée valide pour trouver le patient. Recherche manuelle requise.'
    };
}

// Conserver la synthèse en attente sans changer de dossier ni valider l’import.
// L’état vit dans le DOM : le marqueur de chaque ligne porte la fonction d’annulation.
function reviewPatientES(hashId, data) {
    document.querySelectorAll("#messageList .wh-check-patient").forEach(m => m.whAbort?.());
    const row = document.querySelector("#messageList .messageListItem.selected");
    if (!row) return;
    row.querySelector(".wh-check-patient")?.remove();
    const marker = document.createElement("span");
    marker.className = "wh-check-patient";
    marker.textContent = " 👤 À vérifier";
    marker.title = "Contrôler le patient dans la grille Weda.";
    row.append(marker);
    const [zone, other] = getPdfAttachmentZonesES();
    const input = zone?.querySelector("input.docTitle");
    if (other || !data.documentTitle || !input || !data.dateOfBirth || data.nameMatches?.length !== 1) return;
    const initial = input.value;
    const controller = new AbortController();
    marker.whAbort = () => controller.abort();
    const { signal } = controller;
    input.addEventListener("input", () => controller.abort(), { signal });
    document.addEventListener("click", async event => {
        if (event.target.closest?.("#messageList")) return controller.abort();
        const tr = event.target.closest?.("tr");
        const link = tr?.querySelector("a[id*='FindPatientUcForm'][id*='PatientGetNomPrenom_']");
        if (!event.isTrusted || !link) return;
        const id = link.dataset.patientId || link.title.match(/^(\d+)\|/)?.[1];
        const birth = tr.querySelector("[id*='PatienDateNaissance_'], [id*='PatientDateNaissance_']");
        if (!/^[1-9]\d*$/.test(id || "") || birth?.textContent.trim() !== data.dateOfBirth ||
            normalizeString(link.innerText.trim()) !== normalizeString(data.nameMatches[0])) return controller.abort();
        try {
            await sleep(350);
            if (signal.aborted || link.getClientRects().length || !zone.isConnected) return;
            const viewers = zone.querySelectorAll("#iFrameViewFile, #PanelViewDocument iframe, .mssAttachment embed");
            const pdf = await extractBasePdfData(viewers, zone);
            if (signal.aborted || pdf?.hashId !== hashId || !row.isConnected || !row.matches(".selected") ||
                !input.isConnected || input.value !== initial || getPdfAttachmentZonesES().length !== 1 ||
                document.querySelector("#pdfParserPatientName")?.dataset.patientId !== id) return;
            await setTitleIfNeededES(data.documentTitle, zone, hashId);
            if (input.value === data.documentTitle) marker.remove();
        } catch {
            marker.title = "Vérifier le titre sur le document.";
        } finally {
            controller.abort();
        }
    }, { capture: true, signal });
}


// Fonction pour sélectionner le premier patient de la liste ou le champ de recherche
function selectFirstPatientOrSearchField() {
    // On va chercher le premier patient de la liste
    let firstPatient = getPatientsList()[0];
    console.log("[pdfParser] firstPatient", firstPatient);
    if (firstPatient) {
        ListTabOrderer(firstPatient.id);
        PatientSelectEntryListener();
        firstPatient.focus();
    } else {
        // Si aucun patient n'est trouvé, on va chercher le champ de recherche  
        let searchField = document.querySelector("[id^='ContentPlaceHolder1_FindPatientUcForm'][id$='_TextBoxRecherchePatientByDate']");
        console.log("[pdfParser] searchField", searchField);
        if (searchField) {
            searchField.focus();
            searchField.select();
        }
    }
}

// Bouton pour réinitialiser les données d'un PDF
function addResetButton(hashId) {
    // Vérifier si le bouton existe déjà (créé par waitForElement)
    const existingButton = document.querySelector("#pdfParserResetButton");
    if (existingButton) {
        console.log("[pdfParser] Le bouton de réinitialisation existe déjà, modification du comportement.");
        // Ajouter le resetButton existant au nouvel endroit si nécessaire
        let binButtonSelector = "#ContentPlaceHolder1_FileStreamClassementsGrid_DeleteButtonGridFileStreamClassement_" + actualImportActionLine();
        let buttonContainer = document.querySelector(binButtonSelector);
        if (buttonContainer && buttonContainer.parentElement !== existingButton.parentElement) {
            buttonContainer.insertAdjacentElement('afterend', existingButton);
        }
        // Mettre à jour le onclick pour gérer aussi ce cas
        existingButton.onclick = function () {
            sessionStorage.removeItem(hashId);
            console.log("[pdfParser] Données réinitialisées pour le PDF.");
        };
        return;
    }
    
    let resetButton = document.createElement('button');
    resetButton.innerText = '🔄'; // Emoji de réinitialisation
    resetButton.style.marginLeft = '10px';
    resetButton.title = "Weda-Helper : Réinitialiser les données d'analyse automatique du PDF. En cliquant vous pourrez visualiser le log de l’extraction.";
    resetButton.id = "pdfParserResetButton";
    resetButton.onclick = function () {
        sessionStorage.removeItem(hashId);
        console.log("[pdfParser] Données réinitialisées pour le PDF.");
    };
    let binButtonSelector = "#ContentPlaceHolder1_FileStreamClassementsGrid_DeleteButtonGridFileStreamClassement_" + actualImportActionLine();
    let buttonContainer = document.querySelector(binButtonSelector);
    buttonContainer.insertAdjacentElement('afterend', resetButton);
}

// met la date en focus et surbrillance pour faciliter la saisie
function highlightDate() {
    let dateSelector = `#ContentPlaceHolder1_FileStreamClassementsGrid_EditBoxGridFileStreamClassementDate_${actualImportActionLine()}`;
    console.log("[pdfParser] Mise en surbrillance de la date pour faciliter la saisie.");
    document.querySelector(dateSelector).focus();
    document.querySelector(dateSelector).select();
}


// Récupérer la meta-ligne d'action actuelle dans la fenêtre des importations
function actualImportActionLine() {
    const ligneSelectionne = document.querySelector(".grid-selecteditem");
    if (ligneSelectionne) {
        // On cherche ContentPlaceHolder1_FileStreamClassementsGrid_LinkButtonFileStreamClassementsGridPatientNom_0 mais le 0 est variable jusqu'à 9
        let patientADefinirElement = ligneSelectionne.querySelector("[id^='ContentPlaceHolder1_FileStreamClassementsGrid_LinkButtonFileStreamClassementsGridPatientNom_']");
        if (!patientADefinirElement) {
            return null;
        }
        // de là on récupère le dernier chiffre de l'id de l'élément
        let numeroDeLigne = patientADefinirElement.id.match(/\d+$/)[0];
        return numeroDeLigne;
    } else {
        console.log("[pdfParser] Pas de ligne d'action sélectionnée.");
        return null;
    }
}



// marque les données comme déjà importées
function markDataAsImported(hashId, extractedData) {
    console.log("[pdfParser] Marquage des données comme déjà importées pour le PDF avec hashId :", hashId);
    extractedData.alreadyImported = true;
    let extractedDataStr = JSON.stringify(extractedData);
    sessionStorage.setItem(hashId, extractedDataStr);
}


async function setExtractedDataInForm(extractedData, fullText) {
    // Récupère la ligne d'action actuelle
    const ligneAction = actualImportActionLine();

    // Sélecteurs pour les champs du formulaire
    const selectors = {
        documentDate: `#ContentPlaceHolder1_FileStreamClassementsGrid_EditBoxGridFileStreamClassementDate_${ligneAction}`,
        documentType: `#ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementLabelClassification_${ligneAction}`,
        documentTitle: `#ContentPlaceHolder1_FileStreamClassementsGrid_EditBoxGridFileStreamClassementTitre_${ligneAction}`,
        documentAddressedTo: `#ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementUser_${ligneAction}`,
        documentDestinationClass: `#ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementEvenementType_${ligneAction}`,
        documentCommentaire: `#ContentPlaceHolder1_FileStreamClassementsGrid_EditBoxGridFileStreamClassementCommentaire_${ligneAction}` 
    };

    // Récupère les éléments du DOM correspondant aux sélecteurs
    const inputs = {
        documentDate: document.querySelector(selectors.documentDate),
        documentType: document.querySelector(selectors.documentType),
        documentTitle: document.querySelector(selectors.documentTitle),
        documentAddressedTo: document.querySelector(selectors.documentAddressedTo),
        documentDestinationClass: document.querySelector(selectors.documentDestinationClass),
        documentCommentaire: document.querySelector(selectors.documentCommentaire)
    };

    PdfParserAutoTitle = await getOptionPromise('PdfParserAutoTitle')
    PdfParserAutoDate = await getOptionPromise('PdfParserAutoDate')
    PdfParserAutoClassification = await getOptionPromise('PdfParserAutoClassification')

    // Données à insérer dans les champs du formulaire
    const fields = {
        documentDate: PdfParserAutoDate ? extractedData.documentDate : null,
        documentType: extractedData.documentType,
        documentTitle: PdfParserAutoTitle ? extractedData.documentTitle : null,
        documentAddressedTo: extractedData.addressedTo,
        documentDestinationClass: PdfParserAutoClassification ? extractedData.destinationClass : null,
        documentCommentaire: extractedData.documentCommentaire
    };

    console.log('[pdfParser] INtroduction des données dans les champs : ', fields);

    // Parcourt chaque champ et met à jour la valeur si elle existe
    Object.keys(fields).forEach(key => {
        if (fields[key] && inputs[key]) {
            if (key === 'documentDate' && fullText.includes("[WedaAutoParse_documentDate]")) { // Si la date a été détectée par le parseur de Weda, on ne la change pas
                console.log("[pdfParser] La date a déjà été détectée par le parseur de Weda, on ne la change pas");
                return;
            }

            if (key === 'documentType') { // Cas particulier pour le champ documentType
                // Trouver l'option correspondante pour documentType
                const options = inputs[key].options;
                for (let i = 0; i < options.length; i++) {
                    if (options[i].text === fields[key]) {
                        inputs[key].value = options[i].value;
                        break;
                    }
                }
            } else {
                inputs[key].value = fields[key];
            }
            // Déclenche un événement de changement pour chaque champ mis à jour
            inputs[key].dispatchEvent(new Event('change'));
        }
    });
}

/**
 * Choisit dans la grille de résultats le patient correspondant au document : nom et prénom comparés séparément,
 * à date de naissance identique, puis départage des doublons (civilité, nom de naissance, numéro national, cabinet).
 * @param {NodeList} patientElements - Liens nom/prénom de la grille.
 * @param {object} data - Données extraites.
 * @param {{text: string, messageBody: string}} texts - Texte du PDF et corps du message.
 * @returns {Element|null} - Le patient retenu, ou null si le praticien doit trancher.
 */
function searchProperPatient(patientElements, data, texts) {
    const { text, messageBody } = texts;
    const threshold = 50; // ressemblance minimale (%) du nom et du prénom, évaluée séparément
    const words = value => normalizeString(value || "").replace(/[^a-z0-9]+/g, " ").trim();
    const names = [...new Set((data.nameMatches || []).map(words).filter(name => name.includes(" ")))];
    const birth = data.dateOfBirth;
    const dateInText = [...normalizeString(text || "").matchAll(/\b(?:nee? le|date de naissance|ddn)\s*[:=]?\s*(\d\d[./-]\d\d[./-]\d{4})/g)];
    let conflict = dateInText.some(m => m[1].replace(/[.-]/g, "/") !== birth);
    const sex = label => /^(mme|madame|mlle|f)$/.test(label) ? "F" : /^(m|monsieur|mr|h)$/.test(label) ? "M" : "";
    const titles = new Set();
    for (const line of String(text || "").split(/[\r\n]/)) {
        const match = words(line).match(/^(?:patiente? )?(mme|madame|mlle|monsieur|mr|m) (.+)$/);
        if (match && names.some(name => (match[2] + " ").startsWith(name + " "))) titles.add(sex(match[1]));
    }

    // Dans une lettre en texte libre, ne permuter que les groupes délimités
    // par la casse, ou l'identité de l'enfant corroborée par le fichier.
    const dated = [];
    for (const source of [text, messageBody]) {
        const pattern = /\b(monsieur|madame|mr|mme|m\.|enfant)\s+([\p{L}'’ ‐‑-]{3,90}?),?\s+n[ée](?:e|\(e\))?\s+le\s+(\d{1,2}[./-]\d{1,2}[./-]\d{4})\b/giu;
        for (const m of String(source || "").matchAll(pattern)) {
            const before = normalizeString(source.slice(0, m.index).split(/[\n;|]/).pop());
            if (/\b(mere|pere|parent|accompagnant|destinataire|prescripteur|docteur|dr)\b/.test(before)) continue;
            const day = m[3].split(/[./-]/).map(s => s.padStart(2, "0")).join("/");
            if (day !== birth) conflict = true;
            const title = sex(words(m[1]));
            if (title) titles.add(title);
            const reversed = m[2].match(/^(\p{Lu}\p{Ll}+(?:[ '’‐‑-]\p{Lu}\p{Ll}+)*)\s+([\p{Lu}'’ ‐‑-]+)$/u);
            dated.push({ name: words(m[2]), given: words(reversed?.[1]), family: words(reversed?.[2]),
                child: words(m[1]) === "enfant", printed: source === text });
        }
    }

    function similarity(a, b, minSimilarity) {
        if (!a || !b) return 0;
        if (a === b) return 100;
        const size = Math.max(a.length, b.length);
        if (size > 100 || 100 * Math.min(a.length, b.length) < minSimilarity * size) return 0;
        let previous = Array.from({length:b.length + 1}, (_, j) => j), older;
        for (let i = 1; i <= a.length; i++) {
            const current = [i];
            for (let j = 1; j <= b.length; j++) {
                current[j] = Math.min(previous[j] + 1, current[j - 1] + 1,
                    previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                    current[j] = Math.min(current[j], older[j - 2] + 1);
                }
            }
            older = previous;
            previous = current;
        }
        return Math.floor(100 * (size - previous[b.length]) / size);
    }

    // Une colonne masquée ne départage pas deux dossiers. Ne conserver aucun numéro de la grille.
    function comparableNumber(value) {
        const number = String(value || "").replace(/\s/g, "").toUpperCase();
        if (!/^[1278]\d{4}(?:\d\d|2[AB])\d{6}(?:\d\d)?$/.test(number)) return "";
        const base = number.slice(0, 13);
        const key = 97 - Number(base.replace("2A", "19").replace("2B", "18")) % 97;
        return number.length === 13 || key === Number(number.slice(13)) ? base : "";
    }
    const numbers = new Set([data.dataMatrix?.INS, data.nirMatches].flat().map(comparableNumber).filter(Boolean));

    const details = new Map();
    let conflictingNumber = false;
    function compatible(link) {
        const row = link.closest("tr");
        if (!row || numbers.size > 1) return false;
        const cell = key => row.querySelector("[id*='" + key + "_']")?.textContent;
        const number = comparableNumber(cell("PatientSecuriteSocial") || cell("PatientSecuriteSociale"));
        const dob = cell("PatienDateNaissance") || cell("PatientDateNaissance");
        if (dob?.trim().replace(/[.-]/g, "/") !== birth) return false;
        const icon = row.querySelector("img[src*='Sex-Female-icon' i], img[src*='Sex-Male-icon' i]");
        const iconSex = icon?.src.match(/Sex-(Female|Male)-icon/i)?.[1][0].toUpperCase();
        const civility = sex(words(cell("PatientLabelCiviliteText") || cell("PatientCivilite"))) || iconSex;
        if (iconSex && iconSex !== civility) return false;
        if (titles.size && civility && !titles.has(civility)) return false;
        const label = words(link.innerText);
        const maiden = words(cell("PatientNomJeuneFille") || cell("PatientNomNaissance"));
        if (number && numbers.size && !numbers.has(number)) {
            if (names.includes(label)) conflictingNumber = true;
            return false;
        }
        details.set(link, { label, maiden, number, civility, cabinet: words(cell("PatientCabinetInitial")) });
        const last = words(link.innerText.trim().match(/^([\p{Lu}'’\- ]+)\s+(?=\p{Lu}?\p{Ll})/u)?.[1]) ||
            (maiden && label.startsWith(maiden + " ") ? maiden : "");
        if (!last && label.split(" ").length !== 2) return names.every(name => name === label);
        const family = last || label.split(" ")[0];
        const given = label.slice(family.length + 1);
        if (dated.some(p => p.family || p.child || (maiden && maiden !== family && p.name === family + " " + maiden + " " + given))) {
            const accepted = new Set([label, maiden && maiden + " " + given].filter(Boolean));
            const inPdf = name => (" " + words(text) + " ").includes(" " + name + " ");
            for (const p of dated) {
                if (p.family) {
                    if (p.family !== family || (p.given !== given && !(p.given.startsWith(given + " ") && !given.includes(" ") && (!maiden || maiden === family)))) return false;
                    accepted.add(p.family + " " + p.given);
                } else if (p.child && p.name === given + " " + family) {
                    const file = getActiveAttachmentZoneES()?.querySelector("input.docTitle")?.value || "";
                    const original = file.match(/^(?:\d{8,14}[_ ]+)?(.+?)(?:\s*\([^()]*\))?\.pdf$/i)?.[1];
                    if (!p.printed || (!names.includes(label) && words(original) !== label)) return false;
                } else if (maiden && maiden !== family && p.name === family + " " + maiden + " " + given) {
                    if (!p.printed && ![family, maiden, given].every(inPdf)) return false;
                } else if (!accepted.has(p.name)) return false;
                accepted.add(p.name);
            }
            if (!dated.some(p => p.printed) && ![...accepted].some(inPdf) &&
                !(maiden && maiden !== family && [family, maiden, given].every(inPdf))) return false;
            return names.every(n => accepted.has(n));
        }
        // Une seule partie du nom ou du prénom ne doit jamais suffire à elle seule.
        return names.every(name => [family, maiden].some(surname => {
            if (!surname || !given) return false;
            const parts = name.split(" ");
            const split = surname.split(" ").length;
            const first = parts.slice(split).join(" ");
            const other = parts.slice(0, split).join(" ");
            if (first === given && other === surname) return true;
            if (name.endsWith(" " + given)) {
                const source = name.slice(0, -given.length - 1);
                const pair = (source.length > surname.length ? source : surname).split(" ");
                const single = source.length > surname.length ? surname : source;
                if (pair.length === 2 && pair.includes(single) && pair.every(p => p.length >= 3)) return true;
            }
            if (similarity(surname, other, threshold) < threshold) return false;
            const a = given.split(" "), b = first.split(" ");
            if (a.length !== b.length) {
                return surname === other && a[0].length >= 3 &&
                    a.slice(0, b.length).every((part, i) => part === b[i]);
            }
            return a.every((part, i) => similarity(part, b[i], threshold) >= threshold);
        }));
    }

    if (conflict || titles.size > 1 || !names.length || !/^\d\d\/\d\d\/\d{4}$/.test(birth)) return null;
    const rows = [...patientElements].filter(link => link.getClientRects().length);
    if (rows[0]?.closest("table")?.querySelector(".grid-pager a, [href*='Page$']")) return null;
    const count = document.querySelector("[id*='FindPatientUcForm'][id$='_LabelPatientCount']")?.textContent.trim();
    if (/^\d+\b/.test(count) && parseInt(count, 10) !== rows.length) return null;
    const candidates = rows.filter(compatible);
    if (conflictingNumber && candidates.some(link => !details.get(link)?.number)) return null;
    if (candidates.length < 2) return candidates[0] || null;
    // Le cabinet départage uniquement deux exemplaires de la même identité exacte.
    const first = details.get(candidates[0]);
    if (!first.number || !first.maiden || !names.includes(first.label) || !candidates.every(link => {
        const other = details.get(link);
        return other.label === first.label && other.maiden === first.maiden &&
            other.number === first.number && other.civility === first.civility;
    })) return null;
    const local = candidates.filter(link => details.get(link).cabinet === "msp");
    const id = local[0]?.dataset.patientId || local[0]?.title?.split("|")[0];
    return local.length === 1 && /^[1-9]\d*$/.test(id) ? local[0] : null;
}

function clicPatient(extractedData, texts) {
    let patientToClick = searchProperPatient(getPatientsList(), extractedData, texts);
    if (!patientToClick && actualImportActionLine()) { // repli réservé à l'import (pas de ligne d'import dans les échanges)
        // On va tenter le premier patient de la liste
        console.log("[pdfParser] Patient non trouvé, je vais essayer le premier de la liste s'il est seul.");
        const patientList = getPatientsList();
        if (patientList.length === 1) {
            patientToClick = getPatientsList()[0];
        } else if (patientList.length > 1) {
            patientToClick = null;
            return { status: 'error', message: "Plusieurs patients trouvés, impossible de déterminer lequel sélectionner" };
        }
    }
    if (!patientToClick) {
        return { status: 'error', message: "Aucun patient trouvé" };
    }

    let patientToClickName = patientToClick.innerText;
    let patientSelectionneText = selectedPatientName();
    if (patientSelectionneText !== 'Le patient est à définir' && patientSelectionneText !== null) {
        console.log("[pdfParser] Un patient est déjà sélectionné :", patientSelectionneText, "je vérifie si c'est le bon.", patientToClickName);
        // Vérifier que le patient sélectionné est bien celui qu'on cherche
        const normalizedSelected = normalizeString(patientSelectionneText);
        const normalizedToClick = normalizeString(patientToClickName);

        // Comparaison directe entre le patient sélectionné et le patient à cliquer
        const matchesExpectedPatient = normalizedSelected.includes(normalizedToClick) ||
            normalizedToClick.includes(normalizedSelected);

        if (matchesExpectedPatient) {
            console.log("[pdfParser] Le bon patient est déjà sélectionné, arrêt.");
            return { status: 'continue', message: "Le bon patient est déjà sélectionné" };
        } else {
            console.log("[pdfParser] Un patient est sélectionné mais ce n'est pas le bon, on continue");
            // Continuer pour cliquer sur le bon patient
        }
    }

    // Clic sur le bon patient
    let patientToClicSelector = "#" + patientToClick.id;
    // patientToClick.click(); => ne fonctionne pas à cause du CSP en milieu ISOLATED
    if (patientToClick) {
        console.log("[pdfParser] Patient à sélectionner :", patientToClickName, patientToClick);
        clicCSPLockedElement(patientToClicSelector);
        return { status: 'success', message: "Patient trouvé et cliqué" };
    } else {
        console.log("[pdfParser] Patient non trouvé");
        return { status: 'error', message: "Aucun patient trouvé" };
    }
}


// Complète les données d'extractedData avec des informations supplémentaires.
/**
 * Exemple d'objet obtenu après extraction :
 * {
 *     documentDate: "01/01/2021",
 *     dateOfBirth: "01/01/2021",
 *     nameMatches: ["DUPONT Jean", "DUPONT Jeanne"],
 *     actionLine: "0",
 *     alreadyImported: false,
 * }
 */
function completeExtractedData(extractedData, dataMatrixReturn) {
    extractedData.actionLine = actualImportActionLine();
    extractedData.alreadyImported = false;
    extractedData.failedSearches = [];
    if (dataMatrixReturn) { // Cf. parseTextDataMatrix()
        extractedData.dataMatrix = dataMatrixReturn;
        extractedData.dateOfBirth = formatDate(dataMatrixReturn.DateNaissance);
        extractedData.nameMatches = [dataMatrixReturn.Nom + dataMatrixReturn.Prenoms.split(' ')[0]];
        // Tableau comme pour l'extraction par texte (la recherche lit nirMatches[0]) ; INS vide ignoré.
        if (dataMatrixReturn.INS) extractedData.nirMatches = [dataMatrixReturn.INS];
    }
    // Vérifier que les dates ne sont pas identiques
    if (extractedData.documentDate === extractedData.dateOfBirth) {
        extractedData.documentDate = null;
    }
}

// Vérifie si les données d'un pdf ont déjà été extraites
function checkAlreadyExtractedData(hashId) {
    const alreadyExtractedData = JSON.parse(sessionStorage.getItem(hashId));
    if (alreadyExtractedData) {
        return true;
    } else {
        return false;
    }
}


// Renvoie la liste des patients trouvés après recherche
function getPatientsList() {
    // #ContentPlaceHolder1_FindPatientUcForm1_PatientsGridOld_LinkButtonPatientGetNomPrenom_0
    const patientListSelector = "[id^='ContentPlaceHolder1_FindPatientUcForm'][id*='_PatientsGridOld_LinkButtonPatientGetNomPrenom_']";
    const patientElements = document.querySelectorAll(patientListSelector);
    return patientElements;
}

function selectedPatientName() {
    // On va rechercher si un patient est déjà sélectionné dans l'élément #ContentPlaceHolder1_FileStreamClassementsGrid_LinkButtonFileStreamClassementsGridPatientNom_1
    let idPatientSelectedBaseId = '#ContentPlaceHolder1_FileStreamClassementsGrid_LinkButtonFileStreamClassementsGridPatientNom_'
    // On ajoute le niveau de selection actuel au sélecteur
    let actionLineNumber = actualImportActionLine();
    if (!actionLineNumber) { // On est probablement dans le cas des échanges sécurisés
        return null
    }
    let idPatientSelected = idPatientSelectedBaseId + actionLineNumber;
    // On cherche son nom dans l'innerText
    let patientSelectedElement = document.querySelector(idPatientSelected);
    let patientSelectedName = patientSelectedElement.innerText;
    console.log('[pdfParser] patientSelectedName', patientSelectedName);
    return patientSelectedName;
}

// TODO : limiter les variables globales ?
// Conserver uniquement les références DOM de la requête en cours, hors du cache du PDF.
const searchesES = new WeakMap();
const reopeningSearchES = new WeakSet();
let manualSearchES = 0;

// La fermeture du panneau précédent peut arriver pendant le changement de mode.
// Une seule réouverture avant la requête, sans relancer l'analyse de la pièce.
function ensureSearchPanelES(state, mail) {
    if (state.manual !== manualSearchES || state.row !== document.querySelector("#messageList .messageListItem.selected")) return "manual";
    if (document.querySelector("[id*='FindPatientUcForm'][id$='_DropDownListRechechePatient']")?.getClientRects().length) return "ready";
    if (!state.row || searchesES.has(mail) || document.querySelector("#pdfParserPatientName")) return "manual";
    const button = document.querySelector("#messageContainer .importPatient");
    if (state.reopened || !button?.getClientRects().length || button.disabled) return "wait";
    state.reopened = true;
    reopeningSearchES.add(button);
    try { button.click(); } finally { reopeningSearchES.delete(button); }
    return "wait";
}

function lookupInGridES(mail, type, value, input) {
    const prefix = "[id*='FindPatientUcForm']";
    const grid = document.querySelector(prefix + "[id$='_PatientsGridOld'], " + prefix + "[id$='_PatientsGrid']");
    const first = grid?.querySelector("a[id*='PatientGetNomPrenom_']");
    const previous = searchesES.get(mail);
    const waiting = { status: "refresh", message: "Attente de la réponse de Weda" };
    if (previous?.type === type) {
        if (input.value !== value) return { status: "manual", message: "Le champ de recherche a changé." };
        if (document.querySelector(prefix + "[id*='UpdateProgress']")?.getClientRects().length) return waiting;
        // Le champ reste rempli pendant le postback. La ligne précédente peut encore être cliquable.
        if (previous.first?.isConnected || (grid === previous.grid && first === previous.first &&
            (grid || previous.input === input))) return waiting;
        searchesES.delete(mail);
        return { status: "success", message: "Réponse de la grille reçue" };
    }
    const button = document.querySelector(prefix + "[id$='_ButtonRecherchePatient']");
    if (!button || button.disabled) return waiting;
    searchesES.set(mail, { type, grid, first, input });
    input.value = value;
    button.click();
    return waiting;
}

/**
 * Recherche du patient dans la base de données via la date de naissance ou le NIR
 * @param {string} searchType - Type de recherche (InsSearch, DateSearch, NameSearch)
 * @param {string} data - Données à utiliser pour la recherche
 * @returns {Object} - Objet contenant le statut et un message
 * @returns {string} status - Statut de la recherche ('success', 'refresh', 'error', 'searchTypeFail')
 * @returns {string} message - Message décrivant le résultat de la recherche
 */

function lookupPatient(searchType, data, mail = null) {
    if (!isValidSearchType(searchType)) {
        console.error(`[pdfParser] Type de recherche ${searchType} non disponible.`);
        return { status: 'error', message: `Type de recherche ${searchType} non disponible.` };
    }

    // On vérifie que la valeur de recherche est disponible (les comptes secretaire n'ont pas forcément la recherche par INS)
    if (!checkSearchPossibility(searchType)) {
        console.error(`[pdfParser] Type de recherche ${searchType} non disponible.`);
        return { status: 'searchTypeFail', message: `Type de recherche ${searchType} non disponible.` };
    }

    let dropDownResearch = document.querySelector("[id*='FindPatientUcForm'][id*='_DropDownListRechechePatient']");
    if (mail && searchesES.get(mail)?.type === searchType && dropDownResearch.value !== searchType) {
        return { status: "manual", message: "Le mode de recherche a changé." };
    }


    if (dropDownResearch.value !== searchType) {
        console.log(`[pdfParser] Menu de recherche réglé sur ${dropDownResearch.value} alors qu'on souhaite ${searchType} => Changement de valeur du menu déroulant de recherche vers ${searchType} + change event`);
        dropDownResearch.value = searchType;
        dropDownResearch.dispatchEvent(new Event('change'));
        return { status: 'refresh', message: 'Change Search Mode' };

    } else {
        console.log(`[pdfParser] Menu de recherche déjà réglé sur ${searchType}`);
    }

    const inputFields = {
        Naissance: document.querySelector("[id*='FindPatientUcForm'][id*='_TextBoxRecherchePatientByDate']"),
        others: document.querySelector("[id*='FindPatientUcForm'][id*='_TextBoxRecherche']")
    };

    const inputResearch = searchType === "Naissance" ? inputFields.Naissance : inputFields.others;
    if (!inputResearch) {
        console.log(`[pdfParser] Champ de recherche de ${searchType} non trouvé. Arrêt de la recherche de patient.`);
        dropDownResearch.value = "Prenom";
        dropDownResearch.dispatchEvent(new Event('change'));
        return { status: 'refresh', message: `Champ de recherche non réglé sur ${searchType} alors que l'input est pourtant présent => set vers Prenom pour forcer le rafraichissement de la page` };
    }
    if (mail) return lookupInGridES(mail, searchType, data, inputResearch);

    console.log(`[pdfParser] Champ de recherche de ${searchType} trouvé :`, inputResearch, "il contient :", inputResearch.value, "et devrait contenir :", data);
    if (inputResearch.value === data) {
        // Les données de recherche sont déjà présentes, on peut valider la suite de la procédure
        return { status: 'success', message: 'Les données de recherche sont déjà présentes.' };
    } else {
        inputResearch.value = data;
        const searchButton = document.querySelector("[id^='ContentPlaceHolder1_FindPatientUcForm'][id$='_ButtonRecherchePatient']");
        searchButton.click();
        return { status: 'refresh', message: `searchButton clicked avec ${searchType}` };
    }
}

function isValidSearchType(searchType) {
    const searchTypes = {
        Nom: "Recherche d'une fiche patient",
        Prenom: "Recherche exacte par prénom",
        Naissance: "Recherche exacte par date de naissance",
        Covid: "Recherche des patients ayant un formulaire COVID-19",
        DCD: "Recherche des patients DCD",
        NumeroDossier: "Recherche des patients par n° de dossier",
        WithoutRecette: "Recherche des patients sans recette",
        Date: "Recherche d'une fiche patient par date",
        RdV: "Recherche d'une fiche patient par RdV",
        Vac: "Recherche des alarmes, rappels ou vaccins",
        Gro: "Recherche des grossesses en cours",
        CG42952: "Grossesse : 1ère échographie",
        CG42953: "Grossesse : Dépistage sérique de trisomie 21",
        CG42954: "Grossesse : 2ème échographie",
        CG42955: "Grossesse : 3ème échographie",
        CG42956: "Grossesse : Accouchement",
        CG42957: "Grossesse : Début",
        P4P: "Recherche des patients ayant un indicateur ROSP",
        Prioritaire: "Recherche des patients prioritaires",
        NPV: "Recherche des patients NPV",
        StatEtiquette: "Recherche des patients par étiquette",
        NoMTInCab: "Recherche des patients sans MT dans ce cabinet",
        InsSearch: "Recherche par INS"
    };

    // Vérification que searchType fait bien partie des types de recherche
    if (!searchTypes.hasOwnProperty(searchType)) {
        console.error(`Type de recherche ${searchType} non disponible.`);
        return false;
    }
    return true;
}






// Renvoie l'URL du PDF de l'iframe quand elle est chargée 
async function findPdfUrl(iframesElements, zone = document) {
    let iframe = iframesElements[0];
    console.log('[pdfParser/findPdfUrl] iframe', iframe);

    if (!iframe) { // Pas certain que cette partie soit encore utile, mais je laisse dans le doute
        let base64 = zone.querySelector("object[type='application/pdf']"); //Bypass pour les pages Echanges Sécurisés sans iframe PDF
        if (!base64) {
            const download = getPdfDownloadES(zone);
            if (download) return download.href;
            console.warn("[pdfParser] iframe et base64 non trouvés. Arrêt de l'extraction du pdf.");
            return null;
        }
        return base64.data;
    }


    return new Promise((resolve, reject) => {
        let intervalId = setInterval(() => {
            if (iframe.contentWindow) {
                let url = iframe.contentWindow.location.href;

                if (url !== 'about:blank' && url !== null) {
                    clearInterval(intervalId);
                    resolve(url);
                }
            } else if (iframe.src && iframe.src !== 'about:blank') {
                let url = iframe.src;
                clearInterval(intervalId);
                resolve(url);
            }
        }, 100);

        setTimeout(() => {
            clearInterval(intervalId);
            resolve(null);
        }, 5000);
    });
}

// Extraction du texte du PDF (toutes pages concaténées)
async function extractTextFromPDF(pdfUrl) {
    console.log('[pdfParser] Début de l\'extraction du texte du PDF depuis', pdfUrl);
    try {
        const pdf = await loadPdfDocument(pdfUrl);
        return (await extractPageTextsFromPdfDocument(pdf)).join('\n');
    } catch (error) {
        console.warn('[pdfParser] Échec de l\'extraction du texte du PDF :', error);
        return 'échec extraction';
    }
}

/**
 * Charge un document PDF.js depuis une URL (y compris downloadAttachment, qui nécessite les cookies).
 * @param {string} pdfUrl
 */
async function loadPdfDocument(pdfUrl) {
    if (pdfUrl.includes('base64')) { // Pas certain que cette partie soit encore utile, mais je laisse dans le doute
        pdfUrl = pdfUrl.replace('data:application/pdf;base64,', '');
        pdfUrl = atob(pdfUrl);
        return pdfjsLib.getDocument({ data: pdfUrl }).promise;
    } else if (pdfUrl.includes('downloadAttachment')) { // Pour les échanges sécurisés dans certains cas
        console.log('[pdfParser] pdfUrl downloadAttachment détecté');
        return pdfjsLib.getDocument({
            url: pdfUrl,
            withCredentials: true, // Indispensable pour les échanges sécurisés
        }).promise;
    }
    return pdfjsLib.getDocument(pdfUrl).promise;
}

/**
 * Extrait le texte de chaque page d'un document PDF.js (une chaîne par page, vide si la page n'a pas de texte).
 * @param {object} pdf
 * @returns {Promise<string[]>}
 */
async function extractPageTextsFromPdfDocument(pdf) {
    const maxPages = pdf.numPages;
    const pagePromises = [];
    for (var i = 1; i <= maxPages; i++) {
        // console.log("Extracting page" + i + "/" + maxPages);
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const annotations = await page.getAnnotations();

        const textItems = textContent.items;

        let fullText = await extractLines(textItems);

        // Extraction du contenu des champs de formulaire remplis
        annotations.forEach(annotation => {
            if (annotation.subtype === 'Widget' && annotation.fieldType === 'Tx') {
                fullText += `\n${annotation.fieldName}: ${annotation.fieldValue}`;
            }
        });

        // Détection des rectangles colorés (surlignages)
        let detectedMarkers = [];
        try {
            const operatorList = await page.getOperatorList();
            // console.log(`[pdfParser] Page ${i} - Nombre d'opérations: ${operatorList.fnArray.length}`);
            
            let rectCount = 0;
            
            for (let j = 0; j < operatorList.fnArray.length; j++) {
                const fn = operatorList.fnArray[j];
                const args = operatorList.argsArray[j];
                
                // Détection des couleurs RGB suivies de rectangles dans les args suivants
                if (fn === pdfjsLib.OPS.setFillRGBColor && args) {
                    const color = { r: args[0], g: args[1], b: args[2] };
                    
                    // Log détaillé pour chaque couleur non-noire détectée
                    if (!(color.r === 0 && color.g === 0 && color.b === 0)) {
                        // Chercher les coordonnées du rectangle dans les 3 indices suivants
                        let rectCoords = null;
                        for (let offset = 1; offset <= 3; offset++) {
                            const checkArgs = operatorList.argsArray[j + offset];
                            if (Array.isArray(checkArgs) && Array.isArray(checkArgs[0]) && 
                                checkArgs[1] && Array.isArray(checkArgs[1]) && checkArgs[1].length === 4) {
                                rectCoords = checkArgs[1];
                                break;
                            }
                        }
                        
                        if (rectCoords) {
                            rectCount++;
                            // console.log(`[pdfParser] ✓ Rectangle coloré #${rectCount}: RGB(${color.r}, ${color.g}, ${color.b}) à (${rectCoords[0].toFixed(1)}, ${rectCoords[1].toFixed(1)}) - ${rectCoords[2].toFixed(1)}x${rectCoords[3].toFixed(1)}`);
                            
                            // Ajouter le marqueur selon la couleur
                            if (color.r === 0 && color.g === 128 && color.b === 0) {
                                detectedMarkers.push('[WedaAutoParse_doctorName]');
                            } else if (color.r === 255 && color.g === 192 && color.b === 203) {
                                detectedMarkers.push('[WedaAutoParse_documentDate]');
                            } else if (color.r === 255 && color.g === 255 && color.b === 0) {
                                detectedMarkers.push('[WedaAutoParse_nompatient]');
                            }
                        }
                    }
                }
            }
            
            console.log(`[pdfParser] Page ${i} - Total: ${rectCount} rectangle(s) coloré(s)`);
        } catch (error) {
            console.warn(`[pdfParser] Erreur analyse page ${i}:`, error);
        }

        // Ajouter les marqueurs à la fin du texte
        if (detectedMarkers.length > 0) {
            fullText += '\n' + detectedMarkers.join('\n');
        }

        pagePromises.push(fullText);
    }

    const allPageTexts = await Promise.all(pagePromises);
    console.log(`[pdfParser] a extrait ${allPageTexts.length} pages`);

    return allPageTexts;
}


// Extraction des lignes du PDF car sinon le texte extrait est en un seul bloc, ce qui limite les possibilités de parse
async function extractLines(textItems) {
    const inExchanges = location.pathname.includes("/WedaEchanges");
    var pageText = "";
    var currentLine = 0;
    // Tolérance pour détecter une nouvelle ligne (en px)
    // Facilite l'usage du script lorsqu'une OCR a été utilisée un peu de travers
    var tolerance = 4;

    for (var i = 0; i < textItems.length; i++) { // Permet de reconnaître les lignes dans le PDF
        if (Math.abs(currentLine - textItems[i].transform[5]) > tolerance) { // Si la différence est supérieure à la tolérance, on considère une nouvelle ligne
            if (currentLine != 0) {
                pageText += '\n';
            }

            currentLine = textItems[i].transform[5];
        } else if (inExchanges && i && /\S$/.test(pageText) && /^\S/.test(textItems[i].str)) {
            // PDF.js peut restituer deux colonnes espacées sans espace dans les chaînes : ne pas coller nom, prénom et date.
            const prev = textItems[i - 1];
            if (prev.height > 0 && textItems[i].transform[4] - prev.transform[4] - prev.width > prev.height * 0.3) pageText += " ";
        }

        pageText += textItems[i].str;
    }
    return pageText;
}

/**
 * Extrait les données pertinentes d'un texte PDF.
 * 
 * @async
 * @param {string} fullText - Le texte complet extrait du PDF.
 * @param {string} pdfUrl - L'URL du PDF.
 * 
 * @returns {Promise<Object>} Un objet contenant les données extraites.
 * @returns {string|null} extractedData.documentDate - La date du document au format JJ/MM/AAAA.
 * @returns {string|null} extractedData.dateOfBirth - La date de naissance au format JJ/MM/AAAA.
 * @returns {string[]} extractedData.nameMatches - Les noms trouvés dans le document.
 * @returns {string|null} extractedData.documentType - Le type de document (ex: "COURRIER", "IMAGERIE").
 * @returns {string|null} extractedData.documentTitle - Le titre suggéré pour le document.
 * @returns {string[]} extractedData.nirMatches - Les numéros de sécurité sociale (NIR) trouvés.
 * 
 * @example
 * // Exemple d'objet retourné
 * {
 *   documentDate: "15/03/2025",
 *   dateOfBirth: "01/01/1980",
 *   nameMatches: ["DUPONT Jean", "DUPONT J."],
 *   documentType: "COURRIER",
 *   documentTitle: "COURRIER - Cardiologie",
 *   nirMatches: ["123456789012345"]
 * }
 */
async function extractRelevantData(fullText) {
    // Récupérer les patterns d'exclusion de dates depuis les settings
    const excludeDatePatterns = await getOptionPromise('PdfParserExcludeDatePatterns');
    const excludePatternList = excludeDatePatterns
        ? excludeDatePatterns.split('\n').filter(p => p.trim()).map(p => p.trim())
        : [];

    const regexPatterns = {
        dateRegexes: [
            /[0-9]{2}[\/\-.][0-9]{2}[\/\-.][0-9]{4}/g, // Match dates dd/mm/yyyy ou dd-mm-yyyy
            /([0-9]{1,2})\s+(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+([0-9]{4})/gi // Match dates comme "28 novembre 2024"
        ],
        dateOfBirthRegexes: [
            /(?:né\(e\) le|date de naissance:|date de naissance :|née le|né le)[\s\S]([0-9]{2}[\/\-.][0-9]{4})/gi // Match la date de naissance
        ],
        nameRegexes: [
            /(?:Mme|Madame|Monsieur|M\.) (.*?)(?: \(| né| - né)/gi, // Match pour les courriers, typiquement "Mr. XXX né le"
            /(?:Nom de naissance : |Nom : |Nom de naiss\.: )(.*?)(?:\n|$)/gim, // Match pour les CR d'imagerie, typiquement "Nom : XXX \n" ou "Nom : XXX"
            /(?<=(?:MME|Mme|Madame|Monsieur|MR)\s+)([A-Za-z\s]+)(?=\s|$)/gi, // Match pour les courriers, typiquement "Mme XXX", "Madame XXX", "Monsieur XXX"
            /([A-Z]+[a-z]+)(?:\s)?Né(?:e)? le/g,  // Support des deux genres "Né le" et "Née le"
            /_?Nom\s*d[e']\s*(?:usage|naissance)\s*([A-Z]+)/g, // Nom de naissance ou nom d'usage avec ou sans espace
            /Enfant ([A-Z\s]+)(?:\s|$)/g,  // Modification pour capturer plusieurs mots majuscules
            /(?:née|né)\s+([A-Z][A-Za-z]+\s+[A-Z][A-Za-z]+)(?=\s+le)/g, // Match pour les courriers, typiquement "né XXX XXX le"
            /Nometprénomdenaissance:([A-Z]+[a-z]+)/g, // Match pour les courriers, typiquement "Nometprénomdenaissance: XXX"
        ],
        documentDateRegexes: [
            /, le (\d{2}[\/\-.]\d{2}[\/\-.]\d{4})/gi // Match pour les dates dans les courriers
        ],
        /** 
         * Les NIR sont des numéros de sécurité sociale, ils sont composés de 15 chiffres
         * et commencent par 1 ou 2. Ils sont souvent écrits sans espace, mais peuvent aussi
         * dans le cadre des arrêts de travail être écrits comme ceci :
         * 1 8 8 0 1 1 2 1 2 3 4 5 6
         * NOM PRENOM
         * 8 (un chiffre)
         * 7 8 (la clé)
         */
        nirRegexes: [
            /\b[12]\d{14}\b/g, // Match pour le NIR, un nombre de 15 chiffres commençant par 1 ou 2
            /((1|2)(\s\d){12})\n[\s\S]*?\n8\n(\d \d)/gm,
            /\b[12]\d{12}\s\d{2}\b/g // Si la clé est séparée par un espace
        ]
    };

    const categoryExtractorsOptions = {
        specialite: "PdfParserAutoSpecialiteDict",
        imagerie: "PdfParserAutoImagerieDict",
        region: "PdfParserAutoRegionDict",
        lieu: "PdfParserAutoLieuDict",
        typeCR: "PdfParserAutoTypeCRDict",
        custom1: "PdfParserAutoCustom1Dict",
        custom2: "PdfParserAutoCustom2Dict",
        custom3: "PdfParserAutoCustom3Dict"
    };

    sessionStorage.setItem('logExtraction', ""); // Pour debug
    // Masquer les phrases-types à exclure avant toute recherche de date (ex: "Loi du 6 janvier 1940")
    const textForDateSearch = maskExcludedPatterns(fullText, excludePatternList);

    // Dates et NIR : recherche via regex pur et priorisation
    let dateMatches = await extractDates(textForDateSearch, regexPatterns.dateRegexes);

    const documentDate = await determineDocumentDate(textForDateSearch, dateMatches, regexPatterns.documentDateRegexes);
    const dateOfBirth = determineDateOfBirth(textForDateSearch, dateMatches, regexPatterns.dateOfBirthRegexes);
    const nirMatches = extractNIR(fullText, regexPatterns.nirRegexes);

    // Noms : recherche via contexte des mots avant/après et place théorique dans le document
    const nameMatches = extractNames(fullText, regexPatterns.nameRegexes);
    const addressedTo = await extractAddressedTo(fullText); // Retourne l'id du choix du dropdown

    // Catégorisation générale : recherche via contexte et heuristiques
    const destinationClass = await extractDestinationClass(fullText); // 1-consultation, 2-résultat d’examen ou 3-courrier
    const documentType = await determineDocumentType(fullText); // type de document (ex: compte rendu, ordonnance selon la liste d’import de l’utilisateur

    // Extraction en parallèle des caractéristiques basées sur les options
    const specialite = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.specialite);
    const imagerie = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.imagerie);
    const region = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.region);
    const lieu = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.lieu);
    const typeCR = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.typeCR);
    const doctorName = extractDoctorName(fullText);
    const custom1 = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.custom1);
    const custom2 = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.custom2);
    const custom3 = await extractCategoryFromOptions(fullText, categoryExtractorsOptions.custom3);



    // ASSEMBLAGE DES DONNÉES EXTRAITES
    // =================================
    let extractedData = {
        documentDate: documentDate ? formatDate(documentDate) : null,
        dateOfBirth: dateOfBirth ? formatDate(dateOfBirth) : null,
        nameMatches: nameMatches,
        documentType: documentType,
        documentTitle: null,
        documentCommentaire: null, // Non extrait pour l'instant, sera rempli par l'outil d'IA
        nirMatches: nirMatches,
        addressedTo: addressedTo,
        destinationClass: destinationClass,
        // Caractéristiques spécialisées
        specialite: specialite,
        imagerie: imagerie,
        region: region,
        lieu: lieu,
        typeCR: typeCR,
        doctorName: doctorName,
        custom1: custom1,
        custom2: custom2,
        custom3: custom3
    };

    // Titrage
    extractedData.documentTitle = await buildTitle(extractedData);

    const resetButtonExists = document.querySelector("#pdfParserResetButton");
    if (!resetButtonExists) {
        console.warn("[pdfParser] erreur : le bouton de réinitialisation n'existe pas");
    } else {
        console.log("[pdfParser] Le bouton de réinitialisation existe.");
        const logToShow = sessionStorage.getItem('logExtraction');
        // resetButtonExists.title += "\n\n=== Log d'extraction ===\n" + logToShow;
        addLogMessageOnMouseOver("#pdfParserResetButton", "\n\n=== Log d'extraction ===\n" + logToShow);
    }




    return extractedData;
}

function addLogMessageOnMouseOver(elementSelector, message) {
    const element = document.querySelector(elementSelector);
    if (!element) {
        console.warn(`[pdfParser] Élément non trouvé pour l'ajout du log : ${elementSelector}`);
        return;
    }
    attachHoverInfo(element, {
        content: message.trim(),
        placement: 'bottom',
        maxWidth: '80vw',
        contentStyle: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'monospace' }
    });
    console.log(`[pdfParser] Popup de log ajoutée à l'élément : ${elementSelector}`);
}

/**
 * Extrait la catégorie d'un document à partir de règles de correspondance utilisateur.
 *
 * @param {string} fullText - Le texte complet du PDF à analyser.
 * @param {string} optionSelector - Clé de l'option (dans le stockage) contenant les règles de classification au format JSON.
 * @param {string[]} possibleCats - Tableau des catégories possibles (ex : ["COURRIER", "IMAGERIE"]).
 * @param {boolean} [perfectRuleMatchingNeeded=false] - Si true, exige que toutes les catégories/règles soient strictement cohérentes avec possibleCats.
 *
 * Le format attendu pour la configuration est un tableau de tableaux :
 * [
 *   ["LABORATOIRE/BIO", ["BIOCEANE", "LABORATOIRE"]],
 *   ["Arrêt de travail", ["avis d’arrêt de travail"]],
 *   ["LABORATOIRE", ["mots-clés moins spécifiques"]],
 *   ["IMAGERIE", ["autresmots-clés moins spécifiques"]]
 * ]
 *
 * - Chaque sous-tableau contient : [nom_catégorie, [liste de mots-clés]]
 * - L’ordre du tableau définit la priorité de détection.
 * - Une même catégorie peut apparaître plusieurs fois avec des mots-clés différents.
 *
 * @returns {string|null} - La première catégorie trouvée (selon l’ordre des règles) ou null si aucune correspondance.
 */
async function extractCategoryFromOptions(fullText, optionSelector, possibleCats = null, perfectRuleMatchingNeeded = false) {
    // Dictionnaire des noms d'options pour les wildcards
    const wildcardOptionsDict = {
        'PdfParserAutoSpecialiteDict': '[specialite]',
        'PdfParserAutoImagerieDict': '[imagerie]',
        'PdfParserAutoRegionDict': '[region]',
        'PdfParserAutoLieuDict': '[lieu]',
        'PdfParserAutoTypeCRDict': '[typeCR]',
        'PdfParserAutoCategoryDict': '[category]',
        'PdfParserAutoCustom1Dict': '[custom1]',
        'PdfParserAutoCustom2Dict': '[custom2]',
        'PdfParserAutoCustom3Dict': '[custom3]',
        'PdfParserAutoDestinationClassDict': "Destination de classement"
    };
    // console.log("[pdfParser] Extraction de la catégorie à partir des options", optionSelector);
    // 1 - récupérer le tableau via getOption et le convertir en format exploitable
    // On utilise un tableau de tableaux pour permettre de parcourir les types de documents par ordre de spécificité
    // Et de mettre plusieurs fois la même clé, avec des valeurs de moins en moins exigeantes
    let categoryMatchingRules = await getOptionPromise(optionSelector);
    categoryMatchingRules = properArrayOfCategoryMatchingRules(categoryMatchingRules);
    // console.log("[pdfParser] Règles de correspondance pour l'extraction de catégorie :", categoryMatchingRules);
    if (categoryMatchingRules === false) {
        console.warn("[pdfParser] Règles de correspondance invalides pour l'extraction de catégorie.");
        dealWithInvalidRules(optionSelector);
        return null;
    }

    // 2 - Vérifier que toutes les options présentes dans categoryMatchingRules sont bien présente dans possibleCats
    // et vice-versa si une correspondance parfaite est nécessaire
    if (possibleCats && !matchingRulesAreLegit(categoryMatchingRules, possibleCats, perfectRuleMatchingNeeded)) {
        console.warn("[pdfParser] Les règles de correspondance ne correspondent pas aux catégories possibles.");
        dealWithInvalidRules(optionSelector);
        return null;
    }

    // 3 - parcourir chaque ligne de règle et confronter les mots/phrases-clés.
    // En cas de match, faire un return de la catégorie retrouvée
    return lookForMatch(fullText, categoryMatchingRules);


    function lookForMatch(fullText, categoryMatchingRules) {
        let toBeReturned = null;
        let toBeLogged = null;
        let extractionLog = sessionStorage.getItem('logExtraction') || "";
        // Normaliser le texte complet une seule fois
        const normalizedFullText = normalizeString(fullText);

        for (const [type, keywords] of categoryMatchingRules) {
            // Séparer les mots-clés d'inclusion et d'exclusion
            const inclusionKeywords = keywords.filter(keyword => !keyword.startsWith('-'));
            const exclusionKeywords = keywords.filter(keyword => keyword.startsWith('-')).map(keyword => keyword.substring(1));
            let lineNumber = null;

            for (const keyword of inclusionKeywords) {
                // Ignorer les mots-clés vides
                if (!keyword || keyword.trim() === '') {
                    continue;
                }

                // Si le keyword est *, on valide automatiquement
                if (keyword.trim() === '*') {
                    lineNumber = '*'; // Ligne arbitraire pour l'astérisque
                    if (!toBeReturned) {
                        toBeReturned = type;
                        toBeLogged = `${wildcardOptionsDict[optionSelector]} : ${type} validé par défaut car présence de "${keyword}" (wildcard match)`;
                    } else {
                        toBeLogged = `      ↳ autre correspondance non retenue pour ${type}, car présence de "${keyword}" (wildcard match)`;
                    }
                    console.log("[pdfParser]" + optionSelector + toBeLogged);
                    extractionLog += toBeLogged + "\n";
                    continue; // Passer au keyword suivant sans faire de regex
                }

                // Normaliser le mot-clé
                const normalizedKeyword = normalizeString(keyword);

                // Remplacer les espaces par \s* pour permettre les espaces optionnels
                const regex = new RegExp(normalizedKeyword.replace(/\s+/g, '\\s*'), 'i');
                const match = normalizedFullText.match(regex);

                if (match) {
                    // Vérifier les exclusions avec le texte normalisé
                    const matchIndex = match.index;
                    const matchLength = match[0].length;

                    let isExcluded = false;

                    for (const exclusionKeyword of exclusionKeywords) {
                        const normalizedExclusionKeyword = normalizeString(exclusionKeyword);
                        const contextSize = normalizedExclusionKeyword.length;

                        const contextStart = Math.max(0, matchIndex - contextSize);
                        const contextEnd = Math.min(normalizedFullText.length, matchIndex + matchLength + contextSize);
                        const contextText = normalizedFullText.substring(contextStart, contextEnd);

                        const exclusionRegex = new RegExp(normalizedExclusionKeyword.replace(/\s+/g, '\\s*'), 'i');
                        if (exclusionRegex.test(contextText)) {
                            toBeLogged = `${wildcardOptionsDict[optionSelector]} : match trouvé pour "${keyword}" mais exclu par "${exclusionKeyword}" dans le contexte`;
                            console.log("[pdfParser]" + optionSelector + toBeLogged);
                            extractionLog += toBeLogged + "\n";
                            isExcluded = true;
                            break;
                        }
                    }

                    if (!isExcluded) {
                        lineNumber = fullText.substr(0, match.index).split("\n").length;
                        if (!toBeReturned) {
                            toBeReturned = type;
                            toBeLogged = `${wildcardOptionsDict[optionSelector]} trouvé : ${type}, car présence de "${keyword}" en ligne ${lineNumber}`;
                        } else {
                            toBeLogged = `      ↳ autre correspondance non retenue pour ${type}, car présence de "${keyword}" en ligne ${lineNumber}`;
                        }
                        console.log("[pdfParser]" + optionSelector + toBeLogged);
                        extractionLog += toBeLogged + "\n";

                    }
                }
            }
        }

        if (toBeReturned) {
            sessionStorage.setItem('logExtraction', extractionLog); // Pour debug
            return toBeReturned;
        }

        // Si on arrive ici, c'est qu'aucune correspondance n'a été trouvée

        toBeLogged = `${wildcardOptionsDict[optionSelector]} : aucune correspondance trouvée`;
        console.log("[pdfParser]" + optionSelector + toBeLogged);
        extractionLog += toBeLogged + "\n";
        sessionStorage.setItem('logExtraction', extractionLog); // Pour debug
        return null;
    }


    function dealWithInvalidRules(optionSelector) {
        // la réponse à apporter va varier selon le type d’options
        const invalidRulesDictionary = {
            "PdfParserAutoCategoryDict": handleDocumentTypesConsent,
        };

        // on gère d’abord les cas de figure connus
        const invalidRuleHandler = invalidRulesDictionary[optionSelector];
        if (invalidRuleHandler) {
            invalidRuleHandler();
            return;
        }

        // on gère ensuite les cas génériques
        sendWedaNotifAllTabs({
            message: `Des règles de correspondance invalides ont été détectées pour ${optionSelector}. Merci de les vérifier dans les options de Weda-Helper.`,
            type: "undefined",
            icon: "error"
        });
    }

    /**
     * Vérifie si les règles de correspondance sont légitimes par rapport aux catégories possibles.
     * @param {Array} categoryMatchingRules - Règles de correspondance au format [[catégorie, [mots-clés]], ...]
     * @param {Array} possibleCats - Catégories possibles au format [catégorie1, catégorie2, ...]
     * @param {boolean} perfectRuleMatchingNeeded - Si true, exige une correspondance parfaite
     * @returns {boolean} - True si les règles sont valides
     */
    function matchingRulesAreLegit(categoryMatchingRules, possibleCats, perfectRuleMatchingNeeded = false) {
        // Validation des paramètres d'entrée
        if (!Array.isArray(categoryMatchingRules)) {
            console.error(`[pdfParser] categoryMatchingRules doit être un tableau ${categoryMatchingRules}`);
            return false;
        }

        if (!Array.isArray(possibleCats)) {
            console.error(`[pdfParser] possibleCats doit être un tableau ${possibleCats}`);
            return false;
        }

        // Vérifier que toutes les catégories des règles sont dans possibleCats
        const ruleCategories = categoryMatchingRules.map(rule => rule[0]);
        const uniqueRuleCategories = [...new Set(ruleCategories)];

        for (const category of uniqueRuleCategories) {
            if (!possibleCats.includes(category)) {
                console.warn(`[pdfParser] Catégorie '${category}' des règles n'est pas dans les catégories possibles`);
                return false;
            }
        }

        // Si correspondance parfaite requise, vérifier que toutes les catégories possibles sont couvertes
        if (perfectRuleMatchingNeeded) {
            for (const possibleCat of possibleCats) {
                if (!uniqueRuleCategories.includes(possibleCat)) {
                    console.warn(`[pdfParser] Catégorie possible '${possibleCat}' n'est pas couverte par les règles`);
                    return false;
                }
            }
        }

        return true;
    }
}


// Extraction du médecin à qui est adressé le document
async function extractAddressedTo(fullText) {
    // D'abord récupérer la liste des médecins accessible
    const doctorsSelect = document.querySelector('#ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementUser_0');
    if (!doctorsSelect) {
        console.log("[pdfParser] Liste des médecins non trouvée");
        return null;
    }

    // Récupérer la liste des médecins sous forme d'un tableau d'objets avec leurs noms et IDs
    const doctors = Array.from(doctorsSelect.options).map(option => {
        // Extraction du nom et prénom du format "NOM Prénom (Dr.)"
        const fullName = option.text.trim();
        const nameParts = fullName.match(/^([A-Z\-]+)\s+([^(]+)/);

        return {
            id: option.value,
            fullName: fullName,
            lastName: nameParts ? nameParts[1].trim() : '',
            firstName: nameParts ? nameParts[2].trim() : '',
            text: option.text
        };
    });

    console.log("[pdfParser] Liste des médecins disponibles:", doctors);

    // Recherche dans le texte pour chaque médecin
    for (const doctor of doctors) {
        // Normaliser les noms du médecin
        const normalizedLastName = normalizeString(doctor.lastName);
        const normalizedFirstName = normalizeString(doctor.firstName.split('-')[0]);
        const normalizedFullText = normalizeString(fullText);

        // Créer différentes variations pour la recherche
        const patterns = [
            // Format NOM Prénom (tolère des caractères entre les deux)
            new RegExp(`${normalizedLastName}[\\s\\S]{0,5}${normalizedFirstName}`, 'i'),

            // Format Prénom NOM (tolère des caractères entre les deux)
            new RegExp(`${normalizedFirstName}[\\s\\S]{0,5}${normalizedLastName}`, 'i'),

            // Recherche seulement le nom de famille s'il est assez distinctif (>= 5 caractères)
            ...(normalizedLastName.length >= 5 ? [new RegExp(`\\b${normalizedLastName}\\b`, 'i')] : []),

            // Recherche seulement le prénom s'il est assez distinctif (>= 5 caractères)
            ...(normalizedFirstName.length >= 5 ? [new RegExp(`\\b${normalizedFirstName}\\b`, 'i')] : [])
        ];

        // Tester chaque pattern sur le texte normalisé
        for (const pattern of patterns) {
            if (pattern.test(normalizedFullText)) {
                console.log(`[pdfParser] Médecin trouvé dans le texte: ${doctor.fullName} avec le pattern ${pattern}`);
                return doctor.id;
            }
        }
    }

    console.log("[pdfParser] Aucun médecin destinataire identifié dans le texte");
    return null;
}

/**
 * Extrait la classe de destination d'un document à partir du texte complet.
 * Utilise extractCategoryFromOptions avec les règles configurées dans les options.
 * 
 * @param {string} fullText - Le texte complet du PDF à analyser.
 * @returns {Promise<string>} - L'ID de la destination détectée ('1', '2', ou '3').
 */
async function extractDestinationClass(fullText) {
    // Les trois destinations possibles 
    const destinations = {
        '1': "Consultation",
        '2': "Résultats d'examens",
        '3': "Courrier"
    };

    // Les destinations possibles avec leurs IDs
    const possibleDestinations = ['1', '2', '3'];

    try {
        // Utiliser extractCategoryFromOptions pour faire la classification
        const detectedDestination = await extractCategoryFromOptions(
            fullText,
            'PdfParserAutoDestinationClassDict',
            possibleDestinations,
            true // perfectRuleMatchingNeeded = true car nous définissons toutes les destinations
        );

        // Si aucune destination n'est détectée, privilégier "Consultation" par défaut
        const selectedDestination = detectedDestination || '1';

        console.log(`[pdfParser] Classe de destination détectée: ${destinations[selectedDestination]} (ID: ${selectedDestination})`);
        return selectedDestination;

    } catch (error) {
        console.error('[pdfParser] Erreur lors de la classification de destination:', error);

        // Retourner "Consultation" par défaut en cas d'erreur
        console.log('[pdfParser] Classe de destination par défaut: Consultation (ID: 1)');
        return '1';
    }
}


// Extraction du datamatrix des pages du PDF
async function extractDatamatrixFromPDF(pdfUrl) {
    if (!pdfUrl) { return null }
    const pdf = await pdfjsLib.getDocument(pdfUrl).promise;
    const numPages = pdf.numPages;
    const pagesToCheck = numPages === 1 ? [1] : [1, numPages]; // Vérifie la première et la dernière page, ou juste la première si une seule page

    const pages = [];
    for (const pageNum of pagesToCheck) {
        const page = await pdf.getPage(pageNum);
        pages.push(page);
    }

    const pageData = await extractDatamatrixFromPage(pages);
    return pageData || null;
}

async function renderPagesToCanvases(PDFpages) {
    const canvases = [];

    for (const PDFpage of PDFpages) {
        const viewport = PDFpage.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        canvas.height = viewport.height;
        canvas.width = viewport.width;

        await PDFpage.render({ canvasContext: context, viewport: viewport }).promise;
        canvases.push(canvas);
    }

    return canvases;
}

function generateBinaryBitmap(canvas) {
    const luminanceSource = new ZXing.HTMLCanvasElementLuminanceSource(canvas, false);
    const hybridBinarizer = new ZXing.HybridBinarizer(luminanceSource);
    return new ZXing.BinaryBitmap(hybridBinarizer);
}

function generateHints() {
    const hints = new Map();
    // const formats = [ZXing.BarcodeFormat.QR_CODE, ZXing.BarcodeFormat.DATA_MATRIX/*, ...*/]; // on pourrait faire évoluer les types nécessaires
    const formats = [ZXing.BarcodeFormat.DATA_MATRIX/*, ...*/]; // Pour l'instant uniquement les datamatrix
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, formats);
    return hints;
}

class DatamatrixHeatMap {
    constructor() {
        this.storageKey = 'datamatrix_heatmap';
        this.heatMap = {};
    }

    async load() {
        return new Promise((resolve) => {
            chrome.storage.local.get(this.storageKey, (result) => {
                this.heatMap = result[this.storageKey] || {};
                resolve();
            });
        });
    }

    async save() {
        return new Promise((resolve) => {
            chrome.storage.local.set({ [this.storageKey]: this.heatMap }, resolve);
        });
    }

    async addHit(coordinates) {
        if (!this.heatMap[coordinates]) {
            this.heatMap[coordinates] = 0;
        }
        this.heatMap[coordinates]++;
        await this.save();
    }

    getHotSpots() {
        return Object.entries(this.heatMap)
            .sort(([, a], [, b]) => b - a)
            .map(([coords]) => coords);
    }
}

function createSubCanvas(canvas, x, y, squareSize) {
    const subCanvas = document.createElement('canvas');
    subCanvas.width = squareSize;
    subCanvas.height = squareSize;
    const subContext = subCanvas.getContext('2d');
    subContext.drawImage(canvas, x, y, squareSize, squareSize, 0, 0, squareSize, squareSize);
    return subCanvas;
}

async function extractDatamatrixFromPage(PDFpages) {
    const heatMap = new DatamatrixHeatMap();
    await heatMap.load();
    const canvases = await renderPagesToCanvases(PDFpages);
    const hints = generateHints();
    const reader = new ZXing.MultiFormatReader();
    let passCount = 0;
    const uniqueId = Date.now();
    console.time(`[pdfParser] Datamatrix Extraction Time ${uniqueId}`);

    const decodeSubCanvas = async (subCanvas, coordinates, source = 'scan') => {
        passCount++;
        const binaryBitmap = generateBinaryBitmap(subCanvas);
        try {
            const result = reader.decode(binaryBitmap, hints);
            if (result) {
                console.log(`[pdfParser] Datamatrix trouvé: ${coordinates}`);
                await heatMap.addHit(coordinates);
                console.timeEnd(`[pdfParser] Datamatrix Extraction Time ${uniqueId}`);
                console.log(`[pdfParser] Trouvé après ${passCount} passes (source: ${source})`);
                const dataUrl = visualizeBinaryBitmap(binaryBitmap);
                console.log(`[pdfParser] Datamatrix trouvé: ${dataUrl}`);
                return { ...formatDecodeResult(result), source };
            }
        } catch (error) { /* Ignorer les erreurs */ }
        return null;
    };

    // Test des zones chaudes
    for (const coordinates of heatMap.getHotSpots()) {
        console.log(`[pdfParser] Test de la zone chaude: ${coordinates}`);
        const [canvasIndex, x, y, squareSize] = coordinates.split(',').map(Number);
        if (canvasIndex >= canvases.length) continue;

        const result = await decodeSubCanvas(
            createSubCanvas(canvases[canvasIndex], x, y, squareSize),
            coordinates,
            'heatmap'
        );
        if (result) { return result }
    }

    // Balayage classique
    for (const [coordinates, subCanvas] of generateSubCanvases(canvases)) {
        const result = await decodeSubCanvas(subCanvas, coordinates, 'scan');
        if (result) return result;
    }

    console.timeEnd(`[pdfParser] Datamatrix Extraction Time ${uniqueId}`);
    console.log(`[pdfParser] Nombre de passes: ${passCount}`);
    console.warn('[pdfParser] No datamatrix found');
    return null;
}

function* generateSubCanvases(canvases) {
    // Ces paramètres effectuent un balayage d'un pdf standard en plusieurs passes
    const initialSquareSize = 360; // Taille initiale plus grande
    const reductionSize = 80; // Réduction de la taille à chaque passe
    const minSquareSize = 280; // Taille minimale des carrés
    let offset = 0;

    for (let canvasIndex = 0; canvasIndex < canvases.length; canvasIndex++) {
        const canvas = canvases[canvasIndex];
        // J'ai neutralisé la réduction de taille pour des questions de performances
        // for (let squareSize = initialSquareSize; squareSize >= minSquareSize; squareSize -= reductionSize) {
        // offset = Math.floor(squareSize / 2);
        offset = Math.floor(initialSquareSize / 2);
        let squareSize = initialSquareSize;
        for (let y = 0; y < canvas.height; y += offset) {
            for (let x = 0; x < canvas.width; x += offset) {
                const coordinates = `${canvasIndex},${x},${y},${squareSize}`;
                // console.log(`[pdfParser] Génération de la sous-canvas: ${coordinates}`);
                yield [coordinates, createSubCanvas(canvas, x, y, squareSize)];
            }
        }
        // }
    }
}

function displaySubCanvases(subCanvases) {
    const newWindow = window.open('', '_blank');
    newWindow.document.write('<html><head><title>SubCanvases</title></head><body>');
    newWindow.document.write('<h1>SubCanvases</h1>');

    for (const [coordinates, subCanvas] of Object.entries(subCanvases)) {
        const binaryBitmap = generateBinaryBitmap(subCanvas);
        const dataURL = visualizeBinaryBitmap(binaryBitmap);
        newWindow.document.write(`<div style="display:inline-block; margin:10px;">`);
        newWindow.document.write(`<p>${coordinates}</p>`);
        newWindow.document.write(`<img src="${dataURL}" alt="SubCanvas at ${coordinates}"/>`);
        newWindow.document.write(`</div>`);
    }

    newWindow.document.write('</body></html>');
    newWindow.document.close();
}


function parseTextDataMatrix(text) {
    const result = {};

    // Regex pour extraire les informations
    const insRegex = /S1(\d{15})/;
    const oidRegex = /S2([\d.]+)/;
    const prenomsRegex = /S3([A-Z\s]+)/;
    const nomRegex = /S4([A-Z]+)/;
    const sexeRegex = /S5([A-Z])/;
    const dateNaissanceRegex = /S6(\d{2}-\d{2}-\d{4})/;
    const codeLieuNaissanceRegex = /S7(\d{5})/;

    // Extraction des informations
    const insMatch = text.match(insRegex);
    const oidMatch = text.match(oidRegex);
    const prenomsMatch = text.match(prenomsRegex);
    const nomMatch = text.match(nomRegex);
    const sexeMatch = text.match(sexeRegex);
    const dateNaissanceMatch = text.match(dateNaissanceRegex);
    const codeLieuNaissanceMatch = text.match(codeLieuNaissanceRegex);

    if (insMatch) result.INS = insMatch[1];
    if (oidMatch) result.OID = oidMatch[1];
    if (prenomsMatch) result.Prenoms = prenomsMatch[1].trim();
    if (nomMatch) result.Nom = nomMatch[1];
    if (sexeMatch) result.Sexe = sexeMatch[1];
    if (dateNaissanceMatch) result.DateNaissance = dateNaissanceMatch[1];
    if (codeLieuNaissanceMatch) result.CodeLieuNaissance = codeLieuNaissanceMatch[1];

    return result;
}


/**
 * Formate le résultat décodé du datamatrix et renvoie les données pertinentes dans un format plus lisible.
 * 
 * Specifications techniques issues de https://industriels.esante.gouv.fr/sites/default/files/media/document/ANS_Datamatrix_INS_v2.2.pdf (fev. 2022 p6-9)
 * IS - Matricule INS.
 *      Taille Min.: 15, Taille Max.: 15, Type: Alphanumérique
 * S1 - OID.
 *      Taille Min.: 19, Taille Max.: 20, Type: Alphanumérique
 * S2 - Liste des prénoms de naissance.
 *      Taille Min.: 1, Taille Max.: 100, Type: Alphanumérique
 * S3 - Nom de naissance.
 *      Taille Min.: 1, Taille Max.: 100, Type: Alphanumérique
 * S4 - Sexe.
 *      Taille Min.: 1, Taille Max.: 1, Type: Alphanumérique, Format: M ou F
 * S5 - Date de naissance.
 *      Taille Min.: 10, Taille Max.: 10, Type: Alphanumérique, Format: JJ-MM-AAAA
 * S7 - Code lieu de naissance.
 *      Taille Min.: 5, Taille Max.: 5, Type: Alphanumérique
 */
function formatDecodeResult(result) {
    // Split the text into relevant parts
    // Exemple : "ISO010000000000000000000000S1123456789012345S21.2.250.1.213.1.4.8S3JOHN DOES4SMITHS5MS601-01-1990S799999"
    const text = result.getText();
    const parsedText = parseTextDataMatrix(text);
    // console.log('[pdfParser] parsedText', parsedText);

    // Convertir la date de naissance en objet Date si elle est présente
    if (parsedText.DateNaissance) {
        const dateParts = parsedText.DateNaissance.split('-');
        if (dateParts.length === 3) {
            parsedText.DateNaissance = new Date(dateParts[2], dateParts[1] - 1, dateParts[0]);
        } else {
            parsedText.DateNaissance = null;
        }
    }
    return parsedText;
}

function visualizeBinaryBitmap(binaryBitmap) {
    const canvasForBitmap = document.createElement('canvas');
    canvasForBitmap.width = binaryBitmap.getWidth();
    canvasForBitmap.height = binaryBitmap.getHeight();
    const contextForBitmap = canvasForBitmap.getContext('2d');
    const imageData = contextForBitmap.createImageData(canvasForBitmap.width, canvasForBitmap.height);
    const blackMatrix = binaryBitmap.getBlackMatrix();
    for (let y = 0; y < canvasForBitmap.height; y++) {
        for (let x = 0; x < canvasForBitmap.width; x++) {
            const offset = (y * canvasForBitmap.width + x) * 4;
            const pixelValue = blackMatrix.get(x, y) ? 0 : 255;
            imageData.data[offset] = pixelValue; // R
            imageData.data[offset + 1] = pixelValue; // G
            imageData.data[offset + 2] = pixelValue; // B
            imageData.data[offset + 3] = 255; // A
        }
    }
    contextForBitmap.putImageData(imageData, 0, 0);

    const dataUrl = canvasForBitmap.toDataURL();
    return dataUrl;
}

async function determineDocumentType(fullText) {
    // Vérifier que tous les types de documents sont bien définis
    const possibleDocumentTypes = initDocumentTypes();

    // Si possibleDocumentTypes est undefined (cas des échanges sécurisés)
    // on retourne null pour éviter l'erreur
    if (!possibleDocumentTypes) {
        console.error('[pdfParser] Liste des types de documents non disponible');
        return null;
    }

    return extractCategoryFromOptions(fullText, 'PdfParserAutoCategoryDict', possibleDocumentTypes, true);
}

// Fonction pour initialiser les catégories possibles de classification
function initDocumentTypes() {
    // on va d'abord sélectionner le menu contenant les catégories de classification
    let dropDownCats = document.querySelector("#ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementLabelClassification_0");
    // Si l'élément n'existe pas, on est probablement dans les échanges sécurisés donc on va essayer de le trouver ailleurs
    if (!dropDownCats) {
        dropDownCats = document.querySelector("select[title='Attribuer une classification au document']");
        console.log('[pdfParser] dropDownCats ES', dropDownCats);
    }
    if (!dropDownCats) {
        console.warn('[pdfParser] Impossible de trouver le menu déroulant des catégories de classification.');
        // alert('[pdfParser] Pour initialiser les catégories, vous devez avoir au moins un document en attente de classification.');
        return;
    }
    const options = dropDownCats.options;

    // Créer un tableau pour stocker les catégories (simple tableau de chaînes)
    const categories = [];

    // Parcourir les options et ajouter les catégories au tableau
    for (let i = 0; i < options.length; i++) {
        const option = options[i];
        if (option.value !== "0") { // Ignorer l'option par défaut
            categories.push(option.text); // Ajouter seulement le nom de la catégorie
        }
    }

    console.log('[pdfParser] Catégories possibles de classification:', categories);
    return categories;
}

// Stockage des différentes catégories de classification dans le chrome local storage
function storeDocumentTypes(categories) {
    getOption('PdfParserAutoCategoryDict', (PdfParserAutoCategoryDict) => {
        console.log('[pdfParser] Catégories de classification existantes:', PdfParserAutoCategoryDict);
        let existingCategories = PdfParserAutoCategoryDict ? JSON.parse(PdfParserAutoCategoryDict) : [];

        // Transformer les catégories simples en format [catégorie, []] si nécessaire
        const formattedCategories = categories.map(category => {
            // Si c'est déjà un tableau avec le bon format, le garder tel quel
            if (Array.isArray(category) && category.length === 2 && Array.isArray(category[1])) {
                return category;
            }
            // Sinon, créer le format attendu avec un tableau vide de mots-clés
            return [category, []];
        });

        // Ajouter les nouvelles catégories
        formattedCategories.forEach(category => {
            if (!existingCategories.some(existingCategory => existingCategory[0] === category[0])) {
                existingCategories.push(category);
            }
        });

        // Supprimer les catégories qui ne sont pas dans la variable
        existingCategories = existingCategories.filter(existingCategory =>
            formattedCategories.some(category => category[0] === existingCategory[0])
        );

        const updatedCategories = JSON.stringify(existingCategories);

        chrome.storage.local.set({ 'PdfParserAutoCategoryDict': updatedCategories }, function () {
            console.log('[pdfParser] Catégories de classification mises à jour:', updatedCategories);
            // Contrôle de ce qui a été stocké
            chrome.storage.local.get('PdfParserAutoCategoryDict', function (result) {
                console.log('[pdfParser] Catégories de classification stockées:', result.PdfParserAutoCategoryDict);
            });
        });
    });
}

// gestion du consentement de l'utilisateur pour l'initialisation des catégories de classification
function handleDocumentTypesConsent() {
    if (confirm("Initialiser les catégories de classification ? Pensez ensuite à compléter les mots-clés dans les options de l'extension.")) {
        const categories = initDocumentTypes();
        console.log('[pdfParser] Catégories de classification initialisées:', categories);
        storeDocumentTypes(categories);
    }
}

// Ajout d'un bouton à côté de #ContentPlaceHolder1_ButtonExit pour initialiser les catégories de classification
function addDocumentTypesButton() {
    console.log('[pdfParser] Ajout du bouton pour initialiser les catégories de classification');
    const exitButton = document.querySelector("#ContentPlaceHolder1_ButtonExit");
    const initButton = document.createElement('button');

    // Style du bouton
    initButton.style.padding = '5px';
    initButton.style.border = 'none';
    initButton.style.background = 'none';
    initButton.style.cursor = 'pointer';
    initButton.style.position = 'relative';

    // Ajouter l'icône d'engrenage
    const icon = document.createElement('span');
    icon.textContent = '⚙️';
    initButton.appendChild(icon);

    // Ajouter le titre pour afficher le texte au survol
    initButton.title = 'Initialiser les catégories de classification. Cette action est nécessaire une seule fois à la première utilisation puis si vous modifiez les catégories.';

    initButton.onclick = handleDocumentTypesConsent;
    exitButton.parentNode.insertBefore(initButton, exitButton);
}




async function buildTitle(caracteristics) {
    // Récupérer le format de titre depuis les options et le formater
    let titleFormat = await getOptionPromise('PdfParserAutoTitleFormat');
    titleFormat = properArrayOfCategoryMatchingRules(titleFormat);


    // Chercher le format correspondant au type de document
    let selectedFormat = null;

    // D'abord chercher une correspondance exacte avec le type de document
    for (const [category, format] of titleFormat) {
        if (category === caracteristics.documentType) {
            selectedFormat = format;
            break;
        }
    }

    // Si pas trouvé, chercher un format générique (*)
    if (!selectedFormat) {
        for (const [category, format] of titleFormat) {
            if (category === '*') {
                selectedFormat = format;
                break;
            }
        }
    }

    // Si toujours pas trouvé, envoyer une erreur à l’utilisateur
    if (!selectedFormat) {
        console.error('[pdfParser] Aucun format de titre trouvé pour le type de document:', caracteristics.documentType);
        sendWedaNotifAllTabs({
            message: 'Aucun format de titre trouvé pour le type de document: ' + caracteristics.documentType + ', vous devez définir au moins une ligne * dans les options de weda-helper.',
            icon: 'error',
            type: 'undefined'
        });
        return "";
    }

    // Remplacer les variables dans le format
    let documentTitle = selectedFormat[0];
    console.log('[pdfParser] Format de titre sélectionné:', documentTitle);

    // Variables disponibles avec leurs valeurs
    const variables = {
        '[specialite]': caracteristics.specialite || '',
        '[imagerie]': caracteristics.imagerie || '',
        '[region]': caracteristics.region || '',
        '[lieu]': caracteristics.lieu || '',
        '[typeCR]': caracteristics.typeCR || '',
        '[doctorName]': caracteristics.doctorName || '',
        '[category]': caracteristics.documentType || '',
        '[custom1]': caracteristics.custom1 || '',
        '[custom2]': caracteristics.custom2 || '',
        '[custom3]': caracteristics.custom3 || '',
    };

    // Remplacer chaque variable par sa valeur
    for (const [variable, value] of Object.entries(variables)) {
        documentTitle = documentTitle.replace(new RegExp(escapeRegExp(variable), 'g'), value);
    }

    // Nettoyer le titre : supprimer les espaces multiples et les séparateurs en trop
    documentTitle = cleanTitle(documentTitle);

    console.log('[pdfParser] Titre du document déterminé:', documentTitle, "caractéristiques:", caracteristics);

    return documentTitle;
}

/**
 * Échappe les caractères spéciaux pour utilisation dans une RegExp
 * @param {string} string - La chaîne à échapper
 * @returns {string} - La chaîne échappée
 */
function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Nettoie le titre en supprimant les espaces multiples, les séparateurs orphelins, etc.
 * @param {string} title - Le titre à nettoyer
 * @returns {string} - Le titre nettoyé
 */
function cleanTitle(title) {
    return title
        // Supprimer les espaces multiples
        .replace(/\s+/g, ' ')
        // Supprimer les séparateurs orphelins au début ou à la fin
        .replace(/^[\s\-–—:,]+|[\s\-–—:,]+$/g, '')
        // Supprimer les séparateurs multiples
        .replace(/[\s]*[\-–—:,][\s]*[\-–—:,]+[\s]*/g, ' - ')
        // Supprimer les parenthèses vides
        .replace(/\(\s*\)/g, '')
        // Nettoyer les espaces autour des parenthèses
        .replace(/\s+\(/g, ' (')
        .replace(/\(\s+/g, '(')
        .replace(/\s+\)/g, ')')
        // Supprimer les espaces en début et fin
        .trim();
}

/**
 * Vérifie si un nom de médecin détecté correspond au médecin connecté
 * @param {string} detectedName - Le nom détecté dans le PDF
 * @param {string} connectedDoctorName - Le nom du médecin connecté
 * @returns {boolean} - true si c'est le même médecin, false sinon
 */
function isConnectedDoctor(detectedName, connectedDoctorName) {
    if (!connectedDoctorName) return false;
    
    // Normaliser les deux noms pour la comparaison
    const normalizedDetected = normalizeString(detectedName);
    const normalizedConnected = normalizeString(connectedDoctorName);
    
    // Vérifier si c'est une correspondance exacte
    if (normalizedDetected === normalizedConnected) {
        return true;
    }
    
    // Extraire les mots du nom connecté (en ignorant les titres)
    const connectedWords = normalizedConnected
        .replace(/\b(dr\.?|docteur|professeur|pr\.?)\s+/gi, '')
        .split(/\s+/)
        .filter(word => word.length > 2); // Ignorer les initiales
    
    // Vérifier si tous les mots significatifs du médecin connecté sont présents dans le nom détecté
    const allWordsPresent = connectedWords.every(word => 
        normalizedDetected.includes(word)
    );
    
    return allWordsPresent && connectedWords.length >= 2;
}

function extractDoctorName(fullText) {
    // Diviser le texte en lignes pour analyser ligne par ligne
    const normalizedFullText = normalizeString(fullText);
    const lines = normalizedFullText.split('\n');
    const originalLines = fullText.split('\n'); // Garder les lignes originales pour préserver la casse

    // Récupérer le nom du médecin connecté pour l'ignorer
    const connectedDoctorName = getConnectedDoctorName();
    if (connectedDoctorName) {
        console.log(`[pdfParser] Médecin connecté: ${connectedDoctorName} - sera ignoré lors de la détection`);
    }

    // Patterns simplifiés pour les noms de médecins, sans distinction de casse
    const doctorPatterns = [
        // Format "Dr" ou "Docteur" suivi de 1-4 mots (pour nom/prénom potentiellement composés)
        // Détail de la regex :
        // (?:dr\.?|docteur|professeur|pr\.?) - Groupe non-capturant pour "Dr" (avec point optionnel), "Docteur", "Professeur" ou "Pr" (avec point optionnel)
        // \s+ - Un ou plusieurs espaces blancs
        // ( - Début du groupe de capture principal
        //   (?:[A-Z]\.?\s*)* - Zéro ou plusieurs initiales : lettre majuscule, point optionnel, espaces optionnels (ex: "B. " ou "A.C. ")
        //   [A-ZÀ-ÿ] - Première lettre du nom principal (majuscule, avec accents français)
        //   [A-Za-zÀ-ÿ\-]+ - Reste du nom principal (lettres avec accents et traits d'union, ex: "Anne-Claire")
        //   (?:\s+[A-ZÀ-ÿ][A-Za-zÀ-ÿ\-]+)* - Zéro ou plusieurs noms/prénoms supplémentaires (même format)
        // ) - Fin du groupe de capture
        // /i - Flag insensible à la casse
        //
        // Exemples de correspondances :
        // "Dr. B. AUBERT" → "B. AUBERT"
        // "Professeur Anne-Claire Vançon" → "Anne-Claire Vançon"
        // "Pr François Müller" → "François Müller"
        /((?:dr\.?|docteur|professeur|pr\.?)\s+(?:[A-Z]\.?\s*)*[A-ZÀ-ÿ][A-Za-zÀ-ÿ\-]+(?:\s+[A-ZÀ-ÿ][A-Za-zÀ-ÿ\-]+)*)/i
    ];

    // Parcourir toutes les lignes
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        const originalLine = originalLines[i]; // Ligne originale avec la casse préservée

        if (isAnAddress(line)) continue; // Passer à la ligne suivante si c'est une adresse

        // console.log(`[pdfParser] Analyse de la ligne ${i}:`, line);

        for (const pattern of doctorPatterns) {
            const match = line.match(pattern);
            const originalMatch = originalLine.match(pattern); // Chercher aussi dans la ligne originale
            if (match && match[1] && originalMatch && originalMatch[1]) {
                const vicinityCheckNumber = 4;
                // Vérifier s'il y a une autre occurrence dans les x lignes précédentes et suivantes
                let hasOtherOccurrence = false;

                // Vérifier les x lignes précédentes
                for (let j = Math.max(0, i - vicinityCheckNumber); j < i; j++) {
                    const prevLine = lines[j];
                    if (isAnAddress(prevLine)) continue; // Passer à la ligne suivante si c'est une adresse
                    for (const checkPattern of doctorPatterns) {
                        if (checkPattern.test(prevLine)) {
                            hasOtherOccurrence = true;
                            break;
                        }
                    }
                    if (hasOtherOccurrence) {
                        // console.log(`[pdfParser] Autre occurrence trouvée dans les lignes précédentes : ${prevLine}, ligne ${j}`);
                    }
                }

                // Vérifier les x lignes suivantes si pas encore trouvé d'occurrence
                if (!hasOtherOccurrence) {
                    for (let j = i + 1; j <= i + vicinityCheckNumber && j < lines.length; j++) {
                        const nextLine = lines[j];
                        if (isAnAddress(nextLine)) continue; // Passer à la ligne suivante si c'est une adresse
                        for (const checkPattern of doctorPatterns) {
                            if (checkPattern.test(nextLine)) {
                                hasOtherOccurrence = true;
                                break;
                            }
                        }
                        if (hasOtherOccurrence) {
                            //console.log(`[pdfParser] Autre occurrence trouvée dans les lignes suivantes : ${nextLine}, ligne ${j}`);
                        }
                    }
                }

                // Si pas d'autre occurrence trouvée dans les x lignes précédentes ET suivantes, vérifier ce nom
                if (!hasOtherOccurrence) {
                    const doctorName = originalMatch[1].trim();
                    
                    // Vérifier si ce n'est pas le médecin connecté
                    if (connectedDoctorName && isConnectedDoctor(doctorName, connectedDoctorName)) {
                        console.log(`[pdfParser] Nom de médecin trouvé mais ignoré (médecin connecté): ${doctorName} dans la ligne ${i}`);
                        continue; // Passer au pattern suivant ou à la ligne suivante
                    }
                    
                    console.log(`[pdfParser] Nom de médecin trouvé: ${doctorName} dans la ligne ${i}`);
                    return doctorName; // Utiliser la version originale avec la casse préservée
                }
            }
        }
    }

    return null;



    function isAnAddress(line) {
        // vérifier qu’il ne s’agisse pas non plus d’une rue, avenue etc
        const streetPatterns = [
            /\b(rue|avenue|boulevard|impasse|chemin|place|cedex)\b/i
        ];

        for (const streetPattern of streetPatterns) {
            if (streetPattern.test(line)) {
                hasOtherOccurrence = true;
                // console.log(`[pdfParser] cette ligne semble être une adresse : ${line}`);
                return true;
            }
        }

        return false;
    }
}

/**
 * Normalise un texte pour une recherche flexible en supprimant les espaces multiples, 
 * sauts de ligne, et caractères de contrôle
 * @param {string} text - Le texte à normaliser
 * @returns {string} Le texte normalisé
 */
function normalizeTextForSearch(text) {
    return text
        .replace(/[\n\r\t]+/g, ' ')  // Remplacer sauts de ligne et tabs par un espace
        .replace(/\s+/g, ' ')         // Remplacer les espaces multiples par un seul espace
        .trim();                      // Supprimer les espaces de début et fin
}

/**
 * Masque les occurrences des phrases-types à exclure dans le texte, pour que les dates qu'elles contiennent
 * (ex: "Loi du 6 janvier 1940") ne soient jamais extraites, sans affecter les dates situées ailleurs dans le document
 * @param {string} fullText - Le texte complet du PDF
 * @param {string[]} excludePatternList - Liste des phrases-types à exclure
 * @returns {string} Le texte avec les phrases-types remplacées par un marqueur explicite
 */
function maskExcludedPatterns(fullText, excludePatternList) {
    if (!excludePatternList || excludePatternList.length === 0) {
        return fullText;
    }

    let maskedText = fullText;
    for (const pattern of excludePatternList) {
        if (!pattern || !pattern.trim()) continue;
        // Tolérer des espaces/sauts de ligne variables entre les mots du pattern
        const flexiblePattern = escapeRegExp(pattern.trim()).replace(/\s+/g, '\\s+');
        const regex = new RegExp(flexiblePattern, 'gi');
        maskedText = maskedText.replace(regex, `[phrase supprimée car exclue par les filtres de WH]`);
    }

    return maskedText;
}

// Extraction des dates du texte
async function extractDates(fullText, dateRegexes) {
    let matches = [];
    const today = new Date();

    for (const regex of dateRegexes) {
        const dateStrings = fullText.match(regex) || [];
        const parsedDates = await Promise.all(dateStrings.map(async dateString => {
            const date = await parseDate(dateString);
            return date <= today ? date : null;
        }));
        matches = matches.concat(parsedDates.filter(date => date !== null));
    }

    return matches;
}

// Fonction auxiliaire pour chercher directement la date dans le texte
function findDateInText(fullText, dateRegexes) {
    for (const regex of dateRegexes) {
        const matches = fullText.matchAll(regex);
        for (const match of matches) {
            if (match[1]) {
                return parseDate(match[1]); // On récupère le groupe du Regex
            }
        }
    }
    return null;
}

// Détermination de la date du document
async function determineDocumentDate(fullText, dateMatches, documentDateRegexes) {
    let documentDate = null;
    // On cherche la date la plus récente, ce qui correspond souvent à la date du document
    for (const date of dateMatches) {
        if (!documentDate || documentDate < date) {
            documentDate = date;
        }
    }
    // On peut aussi chercher directement la date du document
    const directDate = findDateInText(fullText, documentDateRegexes);
    if (directDate) {
        documentDate = directDate;
    }

    return documentDate;
}

// Détermination de la date de naissance
function determineDateOfBirth(fullText, dateMatches, dateOfBirthRegexes) {
    let dateOfBirth = null;
    // Recherche prioritaire dans .messageClassement s'il existe
    const messageClassementElement = document.querySelectorAll('.messageClassement');
    messageClassementElement.forEach((element) => {
        // On ne prend que si le innerText commence par "Patient :"
        if (!element.innerText.startsWith('Patient :')) {
            return;
        }
        console.log('[pdfParser] Recherche de la date de naissance dans', element);
        // On cherche un élément au format 01/01/2000
        const dateRegex = /\d{1,2}\/\d{1,2}\/\d{4}/; // Format dd/mm/yyyy
        const dateMatch = element.innerText.match(dateRegex);
        if (dateMatch) {
            console.log('[pdfParser] Date de naissance trouvée dans .messageClassement:', dateMatch);
            return dateMatch;
        }
    });
    // Si pas de date trouvée dans .messageClassement, on continue avec les dates extraites
    // On cherche la date la plus ancienne, ce qui correspond souvent à la date de naissance
    for (const date of dateMatches) {
        if (!dateOfBirth || dateOfBirth > date) {
            dateOfBirth = date;
        }
    }
    // Mais on peut aussi chercher directement la date de naissance
    const directDate = findDateInText(fullText, dateOfBirthRegexes);
    if (directDate) {
        dateOfBirth = directDate;
    }

    return dateOfBirth;
}

// Extraction du NIR du texte
function extractNIR(fullText, nirRegexes) {
    function flattenNIR(result) {
        // Vérifie si result est bien composé d'au moins 5 éléments
        if (result.length < 5) {
            return "";
        }
        const nir = result[1].replace(/\s+/g, ''); // Supprimer les espaces du NIR
        const cle = result[4].replace(/\s+/g, ''); // Supprimer les espaces de la clé
        return nir + cle;
    }
    // console.log('[pdfParser] extractNIR', nirRegexes);
    let matches = [];
    let result = [];
    for (const regex of nirRegexes) {
        result = regex.exec(fullText);
        if (result) {
            // console.log('[pdfParser] NIR result', result, "de longueur", result.length);
            // Le nir a été trouvé d'un bloc
            if (result.length === 1) {
                // console.log('[pdfParser] NIR matches une seule entrée', matches);
                matches = matches.concat(fullText.match(regex) || []);
            } else { // Le nir a été trouvé en plusieurs blocs dans un arrêt de travail
                matches = matches.concat(flattenNIR(result));
            }
        }
    }
    console.log('[pdfParser] NIR matches', matches);
    return matches;
}

// Extraction des noms du texte
function extractNames(fullText, nameRegexes) {
    const nameMatches = [];

    // 1. Recherche prioritaire dans l'élément .messageClassement s'il existe
    const messageClassementElement = document.querySelectorAll('.messageClassement');
    messageClassementElement.forEach((element) => {
        console.log('[pdfParser] Recherche du nom du patient dans', element);
        // On ne prend que si le innerText commence par "Patient :"
        if (!element.innerText.startsWith('Patient :')) {
            return;
        }
        // On retire 'Patient :' et on ne garde que le texte qu'on envoie dans fullText
        let patientText = element.innerText.replace('Patient :', '').trim();
        // On retire une éventuelle date à la fin
        const dateRegex = /\d{1,2}\/\d{1,2}\/\d{4}$/; // Format dd/mm/yyyy
        const dateMatch = patientText.match(dateRegex);
        if (dateMatch) {
            patientText = patientText.replace(dateRegex, '').trim();
        }
        console.log('[pdfParser] patientText', patientText);
        nameMatches.push(patientText);
        return nameMatches;
    });

    // 2. Si aucun nom n'est trouvé dans .messageClassement, procéder avec la méthode habituelle
    for (const regex of nameRegexes) {
        let nameMatchesIterator = fullText.matchAll(regex);
        for (const match of nameMatchesIterator) {
            nameMatches.push(match[1]);
        }
    }

    return nameMatches;
}

// Fonction modifiée pour analyser les dates avec mois en toutes lettres
async function parseDate(dateString) {
    // Mapping des noms de mois en français vers leurs numéros
    const moisEnFrancais = {
        'janvier': 1, 'février': 2, 'mars': 3, 'avril': 4, 'mai': 5, 'juin': 6,
        'juillet': 7, 'août': 8, 'septembre': 9, 'octobre': 10, 'novembre': 11, 'décembre': 12
    };

    // Détecter si c'est une date avec le mois en toutes lettres
    const dateTextuelle = /([0-9]{1,2})\s+(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+([0-9]{4})/i.exec(dateString);
    let rechercheDateAlphabetique = await getOptionPromise('PdfParserDateAlphabetique');
    if (dateTextuelle && rechercheDateAlphabetique) {
        const jour = parseInt(dateTextuelle[1], 10);
        const mois = moisEnFrancais[dateTextuelle[2].toLowerCase()];
        const annee = parseInt(dateTextuelle[3], 10);

        // Vérification des plages valides
        if (jour < 1 || jour > 31 || !mois || annee < 1900 || annee > 9999) {
            return null;
        }

        const date = new Date(annee, mois - 1, jour);

        // Vérification que la date est valide
        if (date.getDate() !== jour || date.getMonth() !== mois - 1 || date.getFullYear() !== annee) {
            return null;
        }

        const minDate = new Date(1900, 0, 1);
        const today = new Date();

        if (date < minDate || date > today) {
            return null;
        }

        return date;
    } else {
        // Format standard dd/mm/yyyy ou dd-mm-yyyy
        const parts = dateString.split(/[\/\-.]/);
        const day = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10);
        const year = parseInt(parts[2], 10);

        // Vérification des plages valides pour jour, mois et année
        if (day < 1 || day > 31 || month < 1 || month > 12 || year < 1900 || year > 9999) {
            return null; // Retourne null pour une date invalide
        }

        const date = new Date(year, month - 1, day);

        // Vérification que la date est valide (par exemple, 30 février n'existe pas)
        if (date.getDate() !== day || date.getMonth() !== month - 1 || date.getFullYear() !== year) {
            return null; // Retourne null pour une date invalide
        }

        const minDate = new Date(1900, 0, 1); // 1er janvier 1900
        const today = new Date();

        if (date < minDate || date > today) {
            return null; // Retourne null si la date n'est pas dans la plage valide
        }

        return date;
    }
}

function formatDate(date) {
    // Vérifier si date est bien un objet Date
    if (!(date instanceof Date) || isNaN(date)) {
        console.warn('[pdfParser] formatDate a reçu une valeur non valide:', date);
        return null;
    }
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
}

// Fonction de hachage personnalisée pour générer un identifiant unique à partir du texte du PDF
// Assez basique, mais largement suffisant pour nos besoins
async function pdfBlob(urlPDF) {
    const response = await fetch(urlPDF);
    const blob = await response.blob();
    return blob;
}

async function customHash(str, urlPDF) {
    // console.time('customHash'); // Démarrer le chronomètre

    if (str.length < 10) {
        str = await pdfBlob(urlPDF); // Attendre la promesse
        console.log('[pdfParser] je demande un hash basé sur le blob du pdf');
        // ça prend environs 20ms pour un pdf de 300ko
    }

    const FNV_PRIME = 0x01000193;
    const FNV_OFFSET_BASIS = 0x811c9dc5;

    let hash = FNV_OFFSET_BASIS;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = (hash * FNV_PRIME) >>> 0; // Convertir en entier non signé 32 bits
    }

    // console.timeEnd('customHash'); // Arrêter le chronomètre et afficher le temps écoulé
    // console.log('[pdfParser] hash', hash.toString(16)); // Afficher le hash en hexadécimal
    return hash.toString(16); // Retourner en chaîne hexadécimale
}



function properArrayOfCategoryMatchingRules(rawOptionOutput) {
    let jsonOptionOutput = rawOptionOutput;
    // normalement le raw est au format json
    if (typeof rawOptionOutput === "string") {
        try {
            jsonOptionOutput = JSON.parse(rawOptionOutput);
        } catch (error) {
            console.error("[pdfParser] Erreur lors de l'analyse du JSON pour les règles de correspondance :", rawOptionOutput, error);
            return false;
        }
    }

    // si le tableau est vide, on renvoie un tableau vide
    if ((Array.isArray(jsonOptionOutput) && jsonOptionOutput.length === 0) || !jsonOptionOutput) {
        return [];
    }

    // On s'assure que le format est un tableau de tableaux
    if (!Array.isArray(jsonOptionOutput)) {
        console.warn("[pdfParser] Format inattendu pour les règles de correspondance, attendu un tableau et j’ai reçu :", jsonOptionOutput, "pour rawOptionOutput :", rawOptionOutput);
        return false;
    }

    // On s’assure que chaque règle a bien un mot-clé et une catégorie
    if (jsonOptionOutput.some(rule => !Array.isArray(rule) || rule.length !== 2)) {
        console.warn("[pdfParser] Certaines règles de correspondance sont invalides, elles seront ignorées.");
        jsonOptionOutput = jsonOptionOutput.filter(rule => Array.isArray(rule) && rule.length === 2);
    }

    return jsonOptionOutput;
}


/**
 * Normalise une chaîne de caractères en remplaçant les accents et caractères spéciaux
 * @param {string} str - La chaîne à normaliser
 * @returns {string} - La chaîne normalisée
 */
function normalizeString(str) {
    if (!str || typeof str !== 'string') return str;

    return str
        // Normalisation Unicode (décompose les caractères accentués)
        .normalize('NFD')
        // Supprime les marques diacritiques (accents)
        .replace(/[\u0300-\u036f]/g, '')
        // Normalise les ligatures
        .replace(/œ/g, 'oe')
        .replace(/Œ/g, 'OE')
        .replace(/æ/g, 'ae')
        .replace(/Æ/g, 'AE')
        .replace(/ß/g, 'ss')
        // Normalise les apostrophes et guillemets
        .replace(/[''`´]/g, "'")
        .replace(/[""«»]/g, '"')
        // Normalise les tirets
        .replace(/[–—]/g, '-')
        // Normalise les espaces (espaces insécables, etc.)
        .replace(/[\u00A0\u2000-\u200B\u2028\u2029]/g, ' ')
        .toLowerCase()
        .trim();
}
