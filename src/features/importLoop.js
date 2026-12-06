/**
 * @file importLoop.js
 * @description Boucle d'analyse des imports en attente (page UpLoaderForm) avant validation manuelle.
 * Clique tour à tour sur les liens ..._PatientNom_0 à _7 puis sur la page suivante.
 * Tout le code est dans la fonction d'entrée setupImportLoop : le seul symbole global est `importLoop`, son API
 * publique, utilisée par pdfParser.js (importLoop.advance() lorsqu'il a fini d'analyser une ligne, importLoop.getState()
 * pour savoir quelle ligne est en cours).
 *
 * @exports importLoop - { getState, advance }
 */

const importLoop = (function setupImportLoop() {
    // BOUCLE D'ANALYSE DES IMPORTS EN ATTENTE
    // ---------------------------------------
    // Parcourt les lignes _0 à _7 de chaque page de la grille puis passe à la page suivante.
    // L'état est conservé dans sessionStorage pour survivre aux rafraîchissements de page.
    const IMPORT_LOOP_KEY = 'WH_importLoop';
    const IMPORT_LOOP_LAST_ROW = 7;
    const IMPORT_LOOP_WATCHDOG_MS = 5000;
    // Plafond d'attente d'une même ligne, même si une analyse y est toujours en cours (filet de sécurité contre un blocage)
    const IMPORT_LOOP_MAX_WAIT_MS = 120000;

    // Watchdog en cours : { token, deadline, rearms, timerId } (null si aucun), lu par le panneau d'information du bouton stop
    let importLoopWatchdog = null;

    function getImportLoopState() {
        try { return JSON.parse(sessionStorage.getItem(IMPORT_LOOP_KEY)); } catch (e) { return null; }
    }

    function setImportLoopState(state) {
        if (state) sessionStorage.setItem(IMPORT_LOOP_KEY, JSON.stringify(state));
        else sessionStorage.removeItem(IMPORT_LOOP_KEY);
        updateImportLoopUI();
    }

    // Met à jour l'état des boutons et l'indicateur de progression
    function updateImportLoopUI() {
        const playButton = document.getElementById('pdfParserLoopPlay');
        const stopButton = document.getElementById('pdfParserLoopStop');
        const progress = document.getElementById('pdfParserLoopProgress');
        const clearButton = document.getElementById('pdfParserLoopClear');
        if (clearButton) {
            const cached = getExtractedDataKeys().length;
            clearButton.disabled = cached === 0;
            clearButton.title = `Weda-Helper : supprime toutes les données extraites (statut « déjà importé », antécédents vérifiés...) pour ré-analyser les imports de zéro. ${cached} dossier(s) en cache.`;
        }
        if (!playButton || !stopButton || !progress) return;
        const state = getImportLoopState();
        playButton.disabled = !!state;
        stopButton.disabled = !state;
        progress.textContent = state
            ? `Page ${state.page}, ligne ${Math.max(state.index, 0) + 1}/${IMPORT_LOOP_LAST_ROW + 1}`
            : '';
    }

    // Contenu du panneau d'information du bouton stop : compteurs du watchdog (délai avant passage forcé, ré-armements)
    // et attente maximale sur la ligne
    function getStopHoverContent() {
        let text = "Weda-Helper : arrête l'analyse automatique des imports.";
        const state = getImportLoopState();
        if (state && importLoopWatchdog && importLoopWatchdog.token === state.token) {
            const remaining = Math.max(0, importLoopWatchdog.deadline - Date.now());
            const waited = Date.now() - importLoopWatchdog.token;
            text += `\nWatchdog : ${(remaining / 1000).toFixed(1)} s avant passage forcé à la ligne suivante (ré-armé ×${importLoopWatchdog.rearms})`
                + `\nAttente sur cette ligne : ${Math.round(waited / 1000)} s / ${IMPORT_LOOP_MAX_WAIT_MS / 1000} s maximum`;
        }
        return text;
    }

    function clearImportLoopWatchdog() {
        clearTimeout(importLoopWatchdog?.timerId);
        importLoopWatchdog = null;
    }

    /**
     * Arme le watchdog de la ligne `token` : sans fin d'analyse au bout de IMPORT_LOOP_WATCHDOG_MS, on passe à la
     * suivante. Tant qu'une analyse de cette ligne est encore en cours (@see countImportAnalysesInFlight), le watchdog
     * est ré-armé au lieu d'avancer, pour ne pas sauter une ligne en cours d'analyse (appel IA long), jusqu'à
     * IMPORT_LOOP_MAX_WAIT_MS.
     */
    function armImportLoopWatchdog(token, rearms = 0) {
        clearTimeout(importLoopWatchdog?.timerId);
        const timerId = setTimeout(() => onImportLoopWatchdog(token, rearms), IMPORT_LOOP_WATCHDOG_MS);
        importLoopWatchdog = { token, deadline: Date.now() + IMPORT_LOOP_WATCHDOG_MS, rearms, timerId };
    }

    function onImportLoopWatchdog(token, rearms) {
        const current = getImportLoopState();
        if (!current || current.token !== token) return;
        const waited = Date.now() - token;
        const inFlight = typeof countImportAnalysesInFlight === 'function' ? countImportAnalysesInFlight(token) : 0;
        if (inFlight > 0 && waited < IMPORT_LOOP_MAX_WAIT_MS) {
            console.log(`[pdfParser] Boucle : watchdog ré-armé (${rearms + 1}), analyse de la page ${current.page}, ligne ${current.index} encore en cours après ${waited} ms.`);
            armImportLoopWatchdog(token, rearms + 1);
            return;
        }
        console.warn(`[pdfParser] Boucle : WATCHDOG - ${waited} ms sans fin d'analyse pour page ${current.page}, ligne ${current.index} (${inFlight} analyse(s) en cours). Passage forcé à la ligne suivante.`);
        advanceImportLoop('watchdog');
    }

    function stopImportLoop(message) {
        clearImportLoopWatchdog();
        setImportLoopState(null);
        console.log("[pdfParser] Boucle d'analyse terminée :", message);
        sendWedaNotif({ message: "Analyse des imports : " + message, type: 'success' });
    }

    function getImportLink(index) {
        return document.querySelector(`#ContentPlaceHolder1_FileStreamClassementsGrid_LinkButtonFileStreamClassementsGridPatientNom_${index}`);
    }

    async function goToNextImportPage(state) {
        const currentPage = document.querySelector('.grid-pager span');
        const nextLink = currentPage && currentPage.nextElementSibling && currentPage.nextElementSibling.tagName === 'A'
            ? currentPage.nextElementSibling : null;
        if (!nextLink) {
            stopImportLoop("toutes les pages ont été parcourues.");
            return;
        }
        const previousPage = currentPage.textContent;
        state.index = -1;
        state.page = (state.page || 1) + 1;
        setImportLoopState(state);
        clicCSPLockedElement('.grid-pager span + a');
        // Seul #ContentPlaceHolder1_UpdatePanelClassementGrid est rafraîchi : on attend le changement de page
        for (let i = 0; i < 50; i++) {
            await new Promise(r => setTimeout(r, 200));
            const span = document.querySelector('.grid-pager span');
            if (span && span.textContent !== previousPage && getImportLink(0)) {
                advanceImportLoop('page-change');
                return;
            }
        }
        stopImportLoop("échec du changement de page.");
    }

    /**
     * Passe à la ligne suivante de la grille d'import.
     * @param {string} reason - Origine de l'appel, pour le debug : 'start', 'analysis-done', 'watchdog' ou 'page-change'.
     * @param {{token: number, page: number, index: number}|null} [source] - Pour 'analysis-done' : état de la boucle
     *   au moment où l'analyse a démarré (permet de repérer une analyse terminée après que la boucle a déjà avancé).
     */
    function advanceImportLoop(reason = 'inconnu', source = null) {
        const state = getImportLoopState();
        if (!state) return;
        clearImportLoopWatchdog();
        // Filet de sécurité : une analyse périmée n'appelle normalement plus advanceImportLoop (@see isImportAnalysisStale)
        if (reason === 'analysis-done' && source && source.token !== state.token) {
            console.warn(`[pdfParser] Boucle : DOUBLE AVANCE - fin d'une analyse de la page ${source.page}, ligne ${source.index} alors que la boucle est déjà sur la page ${state.page}, ligne ${state.index} : une ligne va être sautée.`);
        }
        state.index += 1;
        if (state.index > IMPORT_LOOP_LAST_ROW || !getImportLink(state.index)) {
            console.log(`[pdfParser] Boucle : pas de ligne ${state.index} (${reason}), passage à la page suivante.`);
            goToNextImportPage(state);
            return;
        }
        const token = Date.now();
        state.token = token;
        setImportLoopState(state);
        console.log(`[pdfParser] Boucle d'analyse : page ${state.page}, ligne ${state.index} (suite à : ${reason})`);
        const link = getImportLink(state.index);
        // Si rien ne se passe après le clic, on passe à la suivante (@see armImportLoopWatchdog)
        armImportLoopWatchdog(token);
        console.log(`[pdfParser] Clic sur le lien d'import : page ${state.page}, ligne ${state.index}`, link);
        clicCSPLockedElement(`#${link.id}`);
    }

    // Clés sessionStorage des données extraites (une entrée par hashId de PDF)
    function getExtractedDataKeys() {
        const pdfDataFields = ['documentDate', 'nameMatches', 'alreadyImported', 'antecedentsDiscordances'];
        const keys = [];
        for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key === IMPORT_LOOP_KEY) continue;
            try {
                const data = JSON.parse(sessionStorage.getItem(key));
                if (data && typeof data === 'object' && pdfDataFields.some(field => field in data)) keys.push(key);
            } catch (e) { /* valeur non JSON : ignorée */ }
        }
        return keys;
    }

    // Supprime toutes les données extraites, renvoie le nombre d'entrées supprimées
    function clearExtractedData() {
        const keys = getExtractedDataKeys();
        keys.forEach(key => sessionStorage.removeItem(key));
        console.log(`[pdfParser] Nettoyage du cache : ${keys.length} entrée(s) supprimée(s), ${getExtractedDataKeys().length} restante(s).`);
        updateImportLoopUI();
        return keys.length;
    }

    // Vrai si la boucle ou une analyse est active : elle réécrirait son cache après un nettoyage
    function importAnalysesRunning() {
        return !!getImportLoopState() || (typeof countAllImportAnalysesInFlight === 'function' && countAllImportAnalysesInFlight() > 0);
    }

    function addImportLoopButton() {
        waitForElement({
            selector: '#ContentPlaceHolder1_UpdatePanelClassementGrid',
            triggerOnInit: true,
            callback: function () {
                if (document.getElementById('pdfParserLoopButton')) return;
                const grid = document.querySelector('#ContentPlaceHolder1_UpdatePanelClassementGrid');
                const container = document.createElement('div');
                container.id = 'pdfParserLoopButton';
                const makeButton = (label, title, onclick) => {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.innerText = label;
                    button.title = title;
                    button.style.marginRight = '5px';
                    button.onclick = onclick;
                    return button;
                };
                container.appendChild(makeButton('▶️',
                    "Weda-Helper : analyse automatiquement chaque import en attente avant validation manuelle.",
                    function () {
                        setImportLoopState({ index: -1, page: 1 });
                        advanceImportLoop('start');
                    }));
                container.appendChild(makeButton('⏹️',
                    '', // pas d'infobulle native : le panneau d'information (@see attachHoverInfo) la remplace
                    function () { stopImportLoop("arrêtée manuellement."); }));
                container.appendChild(makeButton('🧹',
                    "Weda-Helper : Vide toutes les données en cache de pré-analyse. Utile pour ré-analyser les imports de zéro, notamment pour les tests ou si vous avez changé les prompts. Est de toute façon vidé à la fermeture du navigateur.",
                    function () {
                        const running = importAnalysesRunning();
                        const count = clearExtractedData();
                        sendWedaNotif({
                            message: `Données extraites supprimées pour ${count} import(s).` + (running ? " Attention : une analyse est en cours, arrêtez la boucle (⏹️) avant de nettoyer, sinon elle réécrira son cache." : ''),
                            type: running ? 'undefined' : 'success'
                        });
                    }));
                const progress = document.createElement('span');
                progress.id = 'pdfParserLoopProgress';
                container.appendChild(progress);
                container.children[0].id = 'pdfParserLoopPlay';
                container.children[1].id = 'pdfParserLoopStop';
                container.children[2].id = 'pdfParserLoopClear';
                attachHoverInfo(container.children[1], { content: getStopHoverContent, placement: 'bottom', refreshMs: 200 });
                grid.parentNode.insertBefore(container, grid);
                updateImportLoopUI();
                // Le cache évolue au fil des analyses (pdfParser.js) : rafraîchissement périodique
                setInterval(updateImportLoopUI, 2000);
            }
        });
    }

    addTweak('/FolderMedical/UpLoaderForm.aspx', 'autoPdfParser', function () {
        addImportLoopButton();
    });

    return { getState: getImportLoopState, advance: advanceImportLoop };
})();
