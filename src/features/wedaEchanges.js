/**
 * @file wedaEchanges.js
 * @description Fonctionnalités pour la page de messagerie sécurisée Weda Echanges.
 * Gère les améliorations de la messagerie :
 * - Rafraîchissement automatique de la boîte de réception
 * - Décochage automatique des messages IHE_XDM.zip
 * - Permutation titre PJ / corps message
 * 
 * @requires tweaks.js (addTweak)
 * @requires storage.js (getOption)
 * @requires domObserver.js (waitForElement)
 */

// Page Messagerie sécurisée
addTweak("/FolderMedical/WedaEchanges/", "secureExchangeOpenNextAfterImport", function () {
    const getRows = () => [...document.querySelectorAll("#messageList .messageListItem")];
    const getRowKey = row => row.querySelector(".messageLineItem")?.textContent.replace(/\s+/g, " ").trim();
    const queueIsRunning = () => document.querySelector('#whMessageQueueToolbox[data-running="true"]');
    let stopWaiting;

    document.addEventListener("click", event => {
        // Une action dans la liste ou un changement de boîte prend la main sur la navigation.
        if (event.target.closest?.("#weInboxContainer, #inboxToolbar, #whMessageQueueToolbox, .docImportButtons .button.cancel")) {
            stopWaiting?.();
            return;
        }

        const importButton = event.target.closest?.("#messageContainer .docImportButtons button.button.valid");
        if (!importButton || event.defaultPrevented || importButton.disabled || importButton.getAttribute("aria-disabled") === "true"
            || !importButton.getClientRects().length) return;
        stopWaiting?.();
        if (queueIsRunning()) return;

        const rows = getRows();
        const visibleRows = rows.filter(row => row.getClientRects().length);
        const selectedIndex = visibleRows.findIndex(row => row.classList.contains("selected"));
        if (selectedIndex < 0 || selectedIndex === visibleRows.length - 1) return;

        const currentRow = visibleRows[selectedIndex];
        const nextRow = visibleRows[selectedIndex + 1];
        const currentKey = getRowKey(currentRow);
        const nextKey = getRowKey(nextRow);
        if (!currentKey || !nextKey) return;
        const currentCount = rows.filter(row => getRowKey(row) === currentKey).length;

        const observer = new MutationObserver(() => {
            if (queueIsRunning()) {
                stopWaiting?.();
                return;
            }
            const remaining = getRows();
            // Une reconstruction du DOM peut recréer la ligne du courrier en cours.
            if (remaining.includes(currentRow)
                || remaining.filter(row => getRowKey(row) === currentKey).length >= currentCount) return;
            // La liste peut être mise à jour avant la fermeture du formulaire d’import.
            if (importButton.isConnected && importButton.getClientRects().length) return;
            if (remaining.some(row => row.classList.contains("selected"))) {
                stopWaiting?.();
                return;
            }

            const matchingRows = remaining.filter(row => getRowKey(row) === nextKey);
            const successor = matchingRows.length === 1 ? matchingRows[0] : matchingRows.find(row => row === nextRow);
            const line = successor?.querySelector(".messageLineItem");
            if (!line?.getClientRects().length) return;

            stopWaiting?.();
            if (successor.classList.contains("selected")) return;
            line.click();
            recordMetrics({ clicks: 1, drags: 0 });
        });
        const timeout = setTimeout(() => stopWaiting?.(), 10000);
        stopWaiting = () => {
            observer.disconnect();
            clearTimeout(timeout);
            stopWaiting = null;
        };
        observer.observe(document.body, {
            childList: true, subtree: true, attributes: true,
            attributeFilter: ["class", "hidden", "data-running"]
        });
    }, true);
});

addTweak("/FolderMedical/WedaEchanges/", "secureExchangeFaviconCounter", function () {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) return;

    let favicon;
    let originalAttributes;
    let lastCount = null;
    let refreshTimer;

    function refreshFavicon() {
        const list = document.querySelector("#messageList");
        if (!list) {
            if (!favicon) return;
            if (originalAttributes) {
                for (const [name, value] of Object.entries(originalAttributes)) {
                    if (value === null) favicon.removeAttribute(name);
                    else favicon.setAttribute(name, value);
                }
            } else {
                favicon.remove();
            }
            favicon = null;
            lastCount = null;
            return;
        }

        // Comme dans le script d'analyse de courriers, compter les lignes de la liste courante.
        const count = list.querySelectorAll(":scope > div.messageListItem").length;
        if (count === lastCount && favicon?.isConnected) return;

        if (!favicon?.isConnected) {
            favicon = document.querySelector("link[rel~='icon']");
            originalAttributes = favicon ? {
                href: favicon.getAttribute("href"),
                type: favicon.getAttribute("type")
            } : null;
            if (!favicon) {
                favicon = document.createElement("link");
                favicon.rel = "icon";
                document.head.append(favicon);
            }
        }

        const label = count > 99 ? "99+" : String(count);
        const fontSize = label.length === 1 ? 38 : label.length === 2 ? 32 : 24;
        context.clearRect(0, 0, 64, 64);
        context.beginPath();
        context.arc(32, 32, 30, 0, Math.PI * 2);
        context.fillStyle = "#174ea6";
        context.fill();
        context.lineWidth = 3;
        context.strokeStyle = "#ffffff";
        context.stroke();
        context.fillStyle = "#ffffff";
        context.font = `800 ${fontSize}px Arial, sans-serif`;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.fillText(label, 32, label.length > 2 ? 33 : 34);
        favicon.type = "image/png";
        favicon.href = canvas.toDataURL("image/png");
        lastCount = count;
    }

    function scheduleRefresh() {
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => {
            refreshTimer = null;
            refreshFavicon();
        }, 100);
    }

    new MutationObserver(scheduleRefresh).observe(document.body, { childList: true, subtree: true });
    window.addEventListener("focus", scheduleRefresh);
    document.addEventListener("visibilitychange", scheduleRefresh);
    refreshFavicon();
});

addTweak('/FolderMedical/WedaEchanges/', 'secureExchangeAutoRefresh', function () {
    // clique sur reçu pour rafraichir la liste des messages à intervalle régulier
    function clickOnInbox() {
        // Le rafraîchissement périodique ne doit pas refermer un formulaire en cours.
        if (document.querySelector('#whMessageQueueToolbox[data-running="true"]') ||
            document.querySelector("#messageContainer .docImportButtons")?.getClientRects().length) return;
        console.log('[clickOnInbox] je clique sur reçu pour rafraichir la liste des messages');
        var element = document.querySelector('#inboxToolbar > li.inbox.selected > a');
        if (element) {
            element.click();
            recordMetrics({ clicks: 1, drags: 1 });
        }
    }
    setTimeout(function () {
        setInterval(clickOnInbox, 900000);
    }, 30000);
});


addTweak('/FolderMedical/WedaEchanges/', 'secureExchangeUncheckIHEMessage', async function () {
    const titlesString = await getOptionPromise('secureExchangeUncheckSomeTitles');
    const titlesToUncheck = (titlesString || '').split(',').map(s => s.trim()).filter(s => s.length > 0);

    // Comme dans push_valider : change + input avec bubbles pour que Weda prenne bien en compte la modification
    async function uncheck(checkbox) {
        await sleep(2000)
        // Pendant le délai, le PDF a pu recevoir un titre et être sélectionné.
        if (!checkbox?.isConnected || checkbox.dataset.whTitledPdf) return;
        checkbox.checked = false;
        checkbox.dispatchEvent(new Event('change'));
    }

    waitForElement({
        selector: 'we-doc-import',
        callback: function (elements) {
            for (const element of elements) {
                if (!element.className.includes('docImportAttach')) //docImportAttach correspond aux documents joints donc si il n'y a pas cette classe, il s'agit du corps du message
                {
                    let checkbox = element.querySelector('input[type=checkbox]')
                    uncheck(checkbox);
                    recordMetrics({ clicks: 1, drags: 1 });
                } else {
                    let docTitle = element.querySelector('input.docTitle');
                    if (docTitle && titlesToUncheck.some(title => docTitle.value.toUpperCase().startsWith(title.toUpperCase()))) {
                        let checkbox = element.querySelector('input[type=checkbox]')
                        uncheck(checkbox);
                        recordMetrics({ clicks: 1, drags: 1 });
                    }
                }
            }

        }
    });
});

addTweak('/FolderMedical/WedaEchanges/', 'swapTitrePJetCorpsMessage', function () {
    // On doit selectionner les éléments avec titre="C'est le titre qu'aura le document dans le dossier patient"
    const selecteurTitres = 'input[title="C\'est le titre qu\'aura le document dans le dossier patient"]';
    waitForElement({
        selector: selecteurTitres,
        callback: function (elements) {
            if (elements.length >= 2) {
                let titreCorpsMessage = elements[0].value;
                let titrePieceJointe = elements[1].value;
                console.log('[swapTitrePJetCorpsMessage] titreCorpsMessage', titreCorpsMessage, 'titrePieceJointe', titrePieceJointe);
                elements[0].value = titrePieceJointe;
                elements[1].value = titreCorpsMessage;
                recordMetrics({ clicks: 4, drags: 4 });
            }
        }
    });
});


// Clic automatique sur "Un patient" à l'ouverture d'un message (clic manuel ou parcours par lot).
addTweak('/FolderMedical/WedaEchanges/', 'autoClickUnPatient', function () {
    const buttonSelector = "#messageContainer .btnImport.importPatient";
    const source = node => node?.matches(".messageBody") ? node.textContent.trim()
        : node?.getAttribute("src") || node?.getAttribute("data") || node?.getAttribute("href");
    function preview() {
        const pane = document.querySelector("#messageContainer");
        const files = Array.from(pane?.querySelectorAll(".messageAttachment") || [], zone =>
            zone.querySelector("iframe, embed, object") || zone.querySelector("a[download][href], a[href*='BinaryData.aspx' i]"));
        if (!files.length) return pane?.querySelector(".messageBody");
        const viewer = files.find(file => file?.matches("iframe, embed, object") && source(file) && source(file) !== "about:blank");
        return viewer || (files.every(file => file?.matches("a[href]")) ? files[0] : null);
    }

    let lastClick = 0;
    document.addEventListener('click', async event => {
        if (event.target.closest?.(buttonSelector)) lastClick++;
        const line = event.target.closest?.('#messageList .messageLineItem');
        if (!line) return;

        const click = ++lastClick;
        const subject = line.querySelector(".subjectRow")?.textContent;
        const isSelected = () => {
            if (line.isConnected) return line.closest(".messageListItem.selected");
            const rows = [...document.querySelectorAll("#messageList .subjectRow")].filter(node => node.textContent === subject);
            return rows.length === 1 && rows[0].closest(".messageListItem.selected");
        };
        const previous = line.closest(".messageListItem.selected") ? null : preview();
        const previousValue = source(previous);
        let bodySince;
        let button;
        await sleep(0); // Laisser le clic de la ligne parvenir à Weda.
        const ready = await waitUntil(() => {
            if (click !== lastClick) return true;
            if (!isSelected()) return false;
            const content = preview();
            const value = source(content);
            if (!value || (value === previousValue && (content === previous || !content.matches(".messageBody")))) return false;
            // Le corps peut apparaître juste avant les pièces jointes.
            if (content.matches(".messageBody")) {
                bodySince ??= Date.now();
                if (Date.now() - bodySince < 600) return false;
            }
            button = document.querySelector(buttonSelector);
            return button?.getClientRects().length && !button.disabled;
        }, { label: "contenu du courrier sélectionné" });
        if (!ready || click !== lastClick || !isSelected() || !button?.isConnected) return;
        button.click();
        recordMetrics({ clicks: 1, drags: 0 });
    }, true);
});


/**
 * Parcourt successivement les messages de la messagerie sécurisée pour déclencher
 * l'analyse automatique du PDF (simple +/- IA) sur chacun d'entre eux à la suite.
 *
 * Deux scénarios de sélection des messages à parcourir :
 * - les messages dont la case a été cochée (bouton ▶️, déclenchement manuel)
 * - les messages non lus (bouton 🔁, déclenchement à l'activation puis vérification
 *   toutes les 20 secondes)
 *
 * Il n'y a pas de pause entre deux messages : la boucle ne s'arrête que si le bouton ⏹️ est
 * utilisé. Le remplissage du formulaire (sélection du patient, titre, catégorie...) reste géré
 * par processFoundPdfIframeEchanges ; l'utilisateur garde la main pour valider manuellement
 * chaque message, y compris après coup en revenant dessus dans la liste.
 */
addTweak('/FolderMedical/WedaEchanges/', 'secureExchangeMessageQueue', async function () {
    const AUTO_MODE_STORAGE_KEY = 'secureExchangeMessageQueueAutoEnabled';
    // Émis par pdfParser.js (processFoundPdfIframeEchanges) à la fin du traitement d'un message,
    // qu'il ait réussi, échoué, ou que le PDF ait déjà été importé auparavant.
    const ANALYSIS_DONE_EVENT = 'pdfParserEchangesDone';
    // Garde-fou si l'évènement de fin n'arrive jamais (ex : message sans PDF ni corps de texte exploitable).
    // Large car l'analyse des antécédents (option verifierEtMettreAJourAntecedents) précède l'évènement de fin.
    const ANALYSIS_TIMEOUT = 300000;

    let queueRunning = false;
    let queueShouldStop = false;
    let autoModeEnabled;
    const UNREAD_CHECK_INTERVAL = 20000;

    // --- Gestion du cache de session ---
    function getExtractedEchangesDataKeys() {
        const pdfDataFields = ['documentDate', 'nameMatches', 'alreadyImported', 'antecedentsDiscordances'];
        const keys = [];
        for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            try {
                const data = JSON.parse(sessionStorage.getItem(key));
                if (data && typeof data === 'object' && pdfDataFields.some(field => field in data)) keys.push(key);
            } catch (e) { /* valeur non JSON : ignorée */ }
        }
        return keys;
    }

    function clearExtractedEchangesData() {
        const keys = getExtractedEchangesDataKeys();
        keys.forEach(key => sessionStorage.removeItem(key));
        return keys.length;
    }

    // --- Sélection des messages selon le scénario ---
    function getAllMessages() {
        return Array.from(document.querySelectorAll('.messageListItem'));
    }

    function getCheckedMessages() {
        return getAllMessages().filter(item => item.querySelector('input[type=checkbox]')?.checked);
    }

    function getUnreadMessages() {
        return getAllMessages().filter(item => item.querySelector('.sender.unread'));
    }

    // Attend la fin de l'analyse (évènement), avec un timeout de secours et une sortie rapide si
    // l'utilisateur a cliqué sur Stop entre-temps.
    function waitForAnalysisDone() {
        return new Promise(resolve => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                document.removeEventListener(ANALYSIS_DONE_EVENT, finish);
                clearInterval(stopPollId);
                clearInterval(countdownId);
                clearTimeout(timeoutId);
                updateProgressLabel();
                resolve();
            };
            const stopPollId = setInterval(() => {
                if (queueShouldStop) finish();
            }, 200);
            const deadline = Date.now() + ANALYSIS_TIMEOUT;
            const countdownId = setInterval(() => {
                const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
                updateProgressLabel(undefined, undefined, `⏳ ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`);
            }, 1000);
            const timeoutId = setTimeout(() => {
                console.warn('[secureExchangeMessageQueue] Timeout en attendant la fin de l\'analyse, passage au message suivant.');
                finish();
            }, ANALYSIS_TIMEOUT);
            document.addEventListener(ANALYSIS_DONE_EVENT, finish);
        });
    }

    async function processQueue(selectorFn) {
        if (queueRunning) {
            console.warn('[secureExchangeMessageQueue] Une file est déjà en cours de traitement.');
            return;
        }
        // Weda peut recréer les lignes et décocher toutes les cases dès la première ouverture.
        const keyOf = row => row.querySelector(".messageLineItem")?.textContent.replace(/\s+/g, " ").trim();
        const initialKeys = getAllMessages().map(keyOf);
        const itemsToProcess = selectorFn().map(row => ({ row, key: keyOf(row) }));
        function findItem({ row, key }) {
            if (row.isConnected && keyOf(row) === key) return row;
            if (!key || initialKeys.indexOf(key) !== initialKeys.lastIndexOf(key)) return null;
            const matches = getAllMessages().filter(item => keyOf(item) === key);
            return matches.length === 1 ? matches[0] : null;
        }
        if (itemsToProcess.length === 0) {
            console.log('[secureExchangeMessageQueue] Aucun message à traiter.');
            sendWedaNotif({
                message: "Aucun message à traiter, cochez au moins un message.",
                type: 'info',
                icon: 'info'
            });
            return;
        }

        queueRunning = true;
        queueShouldStop = false;
        // Positions (dans la sélection de départ) des courriers ouverts mais pas encore arrivés au formulaire d'import.
        const positionsToReview = new Set();
        let currentPosition;
        const markCurrentAsPrepared = event => {
            if (event.detail?.prepared) positionsToReview.delete(currentPosition);
        };
        document.addEventListener(ANALYSIS_DONE_EVENT, markCurrentAsPrepared);
        updateToolboxState();
        console.log('[secureExchangeMessageQueue] Démarrage, messages à traiter :', itemsToProcess.length);

        try {
            for (let i = 0; i < itemsToProcess.length; i++) {
                if (queueShouldStop) {
                    console.log('[messageQueue] Arrêt demandé par l\'utilisateur.');
                    break;
                }

                const entry = itemsToProcess[i];
                const item = findItem(entry);
                if (!item) {
                    console.warn('[messageQueue] Message disparu de la liste (liste rafraîchie ?), ignoré.');
                    continue;
                }

                currentPosition = i + 1;
                positionsToReview.add(currentPosition);
                updateProgressLabel(currentPosition, itemsToProcess.length);
                console.log(`[secureExchangeMessageQueue] (${currentPosition}/${itemsToProcess.length}) Clic sur le message :`, item);
                // Le clic doit viser .messageLineItem (le listener Angular n'est pas sur le conteneur)
                const lineItem = item.querySelector('.messageLineItem');
                if (!lineItem) {
                    console.warn('[secureExchangeMessageQueue] .messageLineItem introuvable, message ignoré :', item);
                    continue;
                }
                lineItem.click();
                recordMetrics({ clicks: 1, drags: 0 });

                await waitForAnalysisDone();
                await sleep(300); // laisse le DOM se stabiliser avant de passer au message suivant
            }
        } finally {
            queueRunning = false;
            queueShouldStop = false;
            document.removeEventListener(ANALYSIS_DONE_EVENT, markCurrentAsPrepared);
            if (positionsToReview.size) {
                sendWedaNotif({
                    type: 'info',
                    message: `Courriers à revoir dans la sélection de départ · ${[...positionsToReview].join(', ')}`,
                    duration: 10000
                });
            }
            updateToolboxState();
            console.log('[secureExchangeMessageQueue] File terminée.');
        }
    }

    function stopQueue() {
        queueShouldStop = true;
        cancelPendingAIExtraction();
    }

    function startCheckedQueue() {
        processQueue(getCheckedMessages);
    }

    function startAutoQueueIfUnread() {
        if (!autoModeEnabled || queueRunning || getUnreadMessages().length === 0) return;
        processQueue(getUnreadMessages);
    }

    function setAutoMode(enabled) {
        autoModeEnabled = enabled;
        updateToolboxState();
    }

    async function toggleAutoMode() {
        const enabled = !autoModeEnabled;
        await chrome.storage.local.set({ [AUTO_MODE_STORAGE_KEY]: enabled });
        setAutoMode(enabled);
        if (enabled) startAutoQueueIfUnread();
    }

    // --- Boîte à outils (▶️ cochés / 🔁 auto non lus / ⏹️ stop / 🧹 vider cache) ---
    let playButton, autoButton, stopButton, clearButton, progressLabel;

    let progressText = '';
    function updateProgressLabel(current, total, countdown = '') {
        if (current !== undefined) progressText = `${current}/${total}`;
        if (progressLabel) {
            progressLabel.textContent = countdown ? `${progressText} ${countdown}` : progressText;
        }
    }

    function updateToolboxState() {
        if (!playButton) return;
        playButton.disabled = queueRunning;
        playButton.parentElement.dataset.running = String(queueRunning);
        autoButton.classList.toggle('whQueueAutoActive', autoModeEnabled);
        autoButton.style.backgroundColor = autoModeEnabled ? '#4CAF50' : '';
        autoButton.style.color = autoModeEnabled ? 'white' : '';
        stopButton.disabled = !queueRunning;
        if (clearButton) {
            const cached = getExtractedEchangesDataKeys().length;
            clearButton.disabled = cached === 0;
            clearButton.title = `Weda-Helper : supprime toutes les données extraites (statut « déjà importé », antécédents vérifiés...) pour ré-analyser les messages de zéro. ${cached} message(s) en cache.`;
        }
        if (!queueRunning) {
            progressText = '';
            progressLabel.textContent = '';
        }
    }

    function createToolbox([inboxContainer]) {
        if (document.querySelector('#whMessageQueueToolbox')) return;

        const toolbox = document.createElement('div');
        toolbox.id = 'whMessageQueueToolbox';
        toolbox.style.display = 'flex';
        toolbox.style.flexDirection = 'column';
        toolbox.style.alignItems = 'flex-start';
        toolbox.style.gap = '6px';
        toolbox.style.padding = '4px 8px';
        toolbox.style.marginBottom = '4px';

        playButton = document.createElement('button');
        playButton.type = 'button';
        playButton.innerText = '▶️';
        playButton.title = "Weda-Helper : parcourir et analyser successivement les messages cochés.";
        playButton.onclick = startCheckedQueue;

        autoButton = document.createElement('button');
        autoButton.type = 'button';
        autoButton.innerText = '🔁';
        autoButton.title = "Weda-Helper : analyser automatiquement les messages non lus dès qu'il y en a (à l'activation puis à chaque rafraîchissement de la boîte de réception).";
        autoButton.onclick = toggleAutoMode;

        stopButton = document.createElement('button');
        stopButton.type = 'button';
        stopButton.innerText = '⏹️';
        stopButton.title = "Weda-Helper : arrêter le parcours automatique des messages en cours.";
        stopButton.onclick = stopQueue;
        stopButton.disabled = true;

        clearButton = document.createElement('button');
        clearButton.type = 'button';
        clearButton.innerText = '🧹';
        clearButton.title = "Weda-Helper : Vide toutes les données en cache de pré-analyse. Utile pour ré-analyser les messages de zéro, notamment pour les tests ou si vous avez changé les prompts. Est de toute façon vidé à la fermeture du navigateur.";
        clearButton.onclick = function () {
            const count = clearExtractedEchangesData();
            updateToolboxState();
            sendWedaNotif({ message: `Données extraites supprimées pour ${count} message(s).`, type: 'success' });
        };

        progressLabel = document.createElement('span');
        progressLabel.style.fontSize = '0.85em';
        progressLabel.style.cursor = 'pointer';
        // Clic : termine immédiatement l'attente du message en cours (même effet que l'évènement de fin d'analyse).
        progressLabel.addEventListener('click', () => {
            if (queueRunning) document.dispatchEvent(new CustomEvent(ANALYSIS_DONE_EVENT));
        });
        progressLabel.title = "Weda-Helper : numéro du message en cours / nombre de messages à traiter. ⏳ = temps restant avant l'abandon de l'analyse de CE message (timeout individuel, pas un total) : passé ce délai, on passe au message suivant. Cliquer ici passe immédiatement au message suivant.";

        toolbox.append(playButton, autoButton, stopButton, clearButton, progressLabel);

        inboxContainer.insertAdjacentElement('afterend', toolbox);
        updateToolboxState();

        // Filet de sécurité : la liste Weda peut arriver après le conteneur ou être rechargée
        // sans passer par le rafraîchissement automatique.
        setInterval(startAutoQueueIfUnread, UNREAD_CHECK_INTERVAL);
        // Le cache évolue au fil des analyses (pdfParser.js) : rafraîchissement périodique
        setInterval(updateToolboxState, 2000);
        startAutoQueueIfUnread();
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local' && AUTO_MODE_STORAGE_KEY in changes) {
            setAutoMode(changes[AUTO_MODE_STORAGE_KEY].newValue === true);
        }
    });
    try {
        const stored = await chrome.storage.local.get(AUTO_MODE_STORAGE_KEY);
        autoModeEnabled ??= stored[AUTO_MODE_STORAGE_KEY] === true;
    } catch (error) {
        autoModeEnabled ??= false;
        console.warn('[secureExchangeMessageQueue] Impossible de relire le mode automatique.', error);
    }

    waitForElement({
        selector: '#weInboxContainer',
        justOnce: true,
        triggerOnInit: true,
        callback: createToolbox
    });
});

/**
 * Panneau des antécédents dans la messagerie (bouton #pdfParserAntecedentsButton, voir antecedentsComparePanel.js) :
 * - le panneau s'ouvre automatiquement à l'ajout du bouton ;
 * - à son ouverture, le détail du message (we-message-details) est réduit à gauche d'une place de la largeur du
 *   panneau, qui s'y affiche. La place est rendue à la fermeture (@see attachAntecedentsComparePanel).
 */
addTweak('/FolderMedical/WedaEchanges/', 'antecedentsPanelPlaceInMessagerie', function () {
    const LOG_PREFIX = '[antecedentsPanelPlaceInMessagerie]';
    const PANEL_PLACE_WIDTH = 560;
    antecedentsPanelPlaceProvider = button => {
        const details = button.closest('we-message-details');
        if (!details) return null;
        const previousMarginLeft = details.style.marginLeft;
        const before = details.getBoundingClientRect();
        details.style.marginLeft = `${PANEL_PLACE_WIDTH}px`;
        const rect = details.getBoundingClientRect();
        const geometry = {
            right: Math.round(getViewportWidth() - rect.left),
            bottom: Math.round(getViewportHeight() - rect.bottom),
            width: PANEL_PLACE_WIDTH,
            height: Math.round(rect.height)
        };
        console.log(LOG_PREFIX, 'Place libérée', { gaucheAvant: before.left, gaucheAprès: rect.left, géométrie: geometry });
        return {
            geometry,
            release: () => {
                details.style.marginLeft = previousMarginLeft;
                console.log(LOG_PREFIX, 'Place rendue');
            }
        };
    };

    // Ouverture automatique : le bouton est recréé à chaque analyse, le panneau s'ouvre donc à chaque ajout.
    waitForElement({
        selector: '#pdfParserAntecedentsButton',
        callback: buttons => buttons.forEach(button => {
            if (button.disabled || !button.isConnected) return;
            if (document.getElementById(ATCD_PANEL_ID)) {
                console.log(LOG_PREFIX, 'Bouton Antécédents ajouté : panneau déjà ouvert');
                return;
            }
            console.log(LOG_PREFIX, 'Bouton Antécédents ajouté : ouverture automatique du panneau');
            button.click();
        })
    });

    // Le bouton disparaît au changement de courrier : le panneau est alors fermé comme par ✖ (la place est rendue).
    new MutationObserver(() => {
        if (!document.getElementById(ATCD_PANEL_ID) || document.querySelector('#pdfParserAntecedentsButton')) return;
        console.log(LOG_PREFIX, 'Bouton Antécédents retiré : fermeture du panneau');
        closeFloatingWindow(ATCD_PANEL_ID);
    }).observe(document.body, { childList: true, subtree: true });
});
