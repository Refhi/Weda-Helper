/**
 * @file ameliPreventionHandler.js
 * @description Récupère les indicateurs "Suivi prévention" de l'espace pro ameli (#778) dans un onglet dédié,
 * réutilisé d'une fois sur l'autre (comme l'onglet Heidi). Aucune donnée n'est stockée : les résultats sont renvoyés
 * à l'onglet Weda demandeur (@see ameliPrevention.js) qui les affiche. Chaque étape est affichée dans le titre de l'onglet.
 *
 * Déroulé : 1) page d'accueil, saisie du NIR + Entrée ; 2) attente du bouton "Suivi prévention" ;
 * 3) navigation vers /ispp/ puis lecture de chaque indicateur (clic, lecture de la carte dépliée).
 */
(function () {
    const AMELI_ORIGIN = "https://espacepro.ameli.fr/*";
    const START_URL = "https://espacepro.ameli.fr/page-accueil-ihm/";
    const PREVENTION_URL = "https://espacepro.ameli.fr/ispp/";
    const TAB_ID_KEY = "ameliPreventionTabId";
    const LOG = "[ameliPrevention]";
    let runInProgress = false;

    // ---------- fonctions injectées dans l'onglet ameli (autonomes : sérialisées par executeScript) ----------

    /**
     * Installe, une fois par chargement de page, les outils partagés par les étapes (window.__wedaHelperTools) :
     * titre verrouillé, attente d'un élément, et attente que la page soit réellement stabilisée
     * (load terminé puis plus aucune mutation du DOM pendant un moment : les sites Vue/Angular s'affichent après load).
     */
    function installTools(title) {
        if (!window.__wedaHelperTools) {
            const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
            const setTitle = (newTitle) => { window.__wedaHelperTitle = newTitle; document.title = newTitle; };
            const waitFor = (find, timeout) => new Promise(resolve => {
                const found = find();
                if (found) return resolve(found);
                const finish = (value) => { observer.disconnect(); clearTimeout(timer); resolve(value); };
                const observer = new MutationObserver(() => { const element = find(); if (element) finish(element); });
                const timer = setTimeout(() => finish(null), timeout);
                observer.observe(document.documentElement, { childList: true, subtree: true });
            });
            const settle = async (quietMs = 1000, maxMs = 15000) => {
                const deadline = Date.now() + maxMs;
                if (document.readyState !== "complete") {
                    await new Promise(resolve => {
                        window.addEventListener("load", resolve, { once: true });
                        setTimeout(resolve, maxMs);
                    });
                }
                let lastMutation = Date.now();
                const observer = new MutationObserver(() => { lastMutation = Date.now(); });
                observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
                while (Date.now() - lastMutation < quietMs && Date.now() < deadline) await sleep(100);
                observer.disconnect();
            };
            window.__wedaHelperTools = { sleep, setTitle, waitFor, settle };
        }
        window.__wedaHelperTools.setTitle(title);
        if (window.__wedaHelperTitleObserver) return;
        const titleElement = document.querySelector("title");
        if (!titleElement) return;
        window.__wedaHelperTitleObserver = new MutationObserver(() => {
            if (document.title !== window.__wedaHelperTitle) document.title = window.__wedaHelperTitle;
        });
        window.__wedaHelperTitleObserver.observe(titleElement, { childList: true, characterData: true, subtree: true });
    }

    /** Étape 1 : saisie du NIR et validation. Renvoie {error: "login"} si le champ n'apparaît pas. */
    async function submitNir(nir, titles) {
        const { sleep, setTitle, waitFor, settle } = window.__wedaHelperTools;
        const findPreventionButton = () => [...document.querySelectorAll("span.amelipro-custom-btn")]
            .find(span => span.textContent.trim() === "Suivi prévention");
        setTitle(titles.nir);
        await settle();
        const input = await waitFor(() => document.querySelector("#patientLogin-form-nir"), 15000);
        if (!input) return { error: "login" };
        await settle(500); // le formulaire peut encore se re-rendre juste après son apparition
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        input.focus();
        setValue.call(input, nir);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(500); // laisse le formulaire prendre en compte la saisie
        for (const type of ["keydown", "keypress", "keyup"]) {
            input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        }
        setTitle(titles.wait);
        // Un Entrée synthétique ne déclenche pas toujours la validation : on clique alors sur le bouton.
        let button = await waitFor(findPreventionButton, 5000);
        if (!button) {
            document.querySelector("#patientLogin-form-nir-btn")?.click();
            button = await waitFor(findPreventionButton, 20000);
        }
        if (!button) return { error: "patient" };
        await settle(1500); // le patient doit être complètement enregistré avant de quitter la page
        return { ok: true };
    }

    /** Étape 3 : lecture de chaque indicateur en cliquant sur son bouton (v-btn) puis en lisant la carte qui apparaît. */
    async function readIndicators(titles) {
        const { sleep, setTitle, waitFor, settle } = window.__wedaHelperTools;
        const cardSelector = ".v-card.my-4.pa-4.d-flex.flex-column";
        const entrySelector = ".mr-2.mb-2.d-inline-flex";
        const cleanText = (element) => (element?.innerText || "").replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n").trim();
        const getCards = () => [...document.querySelectorAll(cardSelector)];
        // Vue re-rend la liste après un clic : on retrouve toujours le bouton à jour plutôt que de garder un noeud périmé
        const getButton = (index) => document.querySelectorAll(entrySelector)[index]?.querySelector("button.v-btn");
        // Clic complet (pointeur puis clic) comme une vraie souris
        const press = (button) => {
            for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
                const EventType = type.startsWith("pointer") ? PointerEvent : MouseEvent;
                button.dispatchEvent(new EventType(type, { bubbles: true, cancelable: true, view: window, button: 0 }));
            }
        };
        // Clique sur le bouton jusqu'à ce qu'une carte nouvelle (ou au texte modifié) apparaisse, puis attend que son texte soit stable
        const openAndRead = async (index) => {
            const before = getCards();
            const beforeTexts = new Map(before.map(card => [card, cleanText(card)]));
            const hasChanged = () => getCards().find(card => !beforeTexts.has(card) || (cleanText(card) && cleanText(card) !== beforeTexts.get(card)));
            let card = null;
            for (let attempt = 0; attempt < 3 && !card; attempt++) {
                const button = getButton(index);
                if (!button) break;
                button.scrollIntoView({ block: "center" });
                press(button);
                card = await waitFor(hasChanged, 5000);
            }
            if (!card) return "";
            let previous = null;
            for (let i = 0; i < 20; i++) {
                const text = cleanText(card);
                if (text && text === previous) return text;
                previous = text;
                await sleep(400);
            }
            return previous || "";
        };

        setTitle(titles.load);
        await settle(1500, 30000); // l'application Angular charge ses données après le load
        const first = await waitFor(() => document.querySelector(entrySelector), 30000);
        if (!first) return { error: "empty" };
        await settle(1500); // laisse finir le peuplement de la liste
        const entries = [...document.querySelectorAll(entrySelector)].map(element => ({
            title: cleanText(element),
            group: cleanText(element.closest("div.mx-8")?.previousElementSibling) || ""
        }));
        const updatedAt = cleanText(document.querySelector("#indicateur-prevention-card-header-right-part p"));
        const items = [];
        for (const [index, entry] of entries.entries()) {
            setTitle(titles.read(index + 1, entries.length));
            const details = await openAndRead(index);
            items.push({ ...entry, details });
            // Replie l'indicateur (second clic) avant de passer au suivant
            const openCards = getCards().length;
            const button = getButton(index);
            if (button && openCards) {
                press(button);
                await waitFor(() => getCards().length < openCards, 3000);
            }
            await settle(500);
        }
        return { ok: true, updatedAt, items };
    }

    // ---------- orchestration ----------

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    function waitForTabLoaded(tabId, timeout = 30000) {
        return new Promise((resolve, reject) => {
            let seenLoading = false;
            const finish = (error) => {
                chrome.tabs.onUpdated.removeListener(listener);
                clearTimeout(timer);
                clearTimeout(sameDocumentTimer);
                error ? reject(error) : resolve();
            };
            const listener = (updatedTabId, changeInfo) => {
                if (updatedTabId !== tabId) return;
                if (changeInfo.status === "loading") seenLoading = true;
                if (changeInfo.status === "complete" && seenLoading) finish();
            };
            const timer = setTimeout(() => finish(new Error("Chargement de la page ameli trop long.")), timeout);
            // Navigation sans rechargement : aucun statut "loading" ne sera émis
            const sameDocumentTimer = setTimeout(async () => {
                const tab = await chrome.tabs.get(tabId).catch(() => null);
                if (!seenLoading && tab?.status === "complete") finish();
            }, 2000);
            chrome.tabs.onUpdated.addListener(listener);
        });
    }

    async function navigate(tabId, url) {
        const loaded = waitForTabLoaded(tabId);
        await chrome.tabs.update(tabId, { url });
        await loaded;
    }

    /** Réutilise l'onglet ameli mémorisé s'il existe encore, sinon en crée un en arrière-plan. */
    async function getTab() {
        const stored = (await chrome.storage.session.get(TAB_ID_KEY))[TAB_ID_KEY];
        const existing = stored !== undefined ? await chrome.tabs.get(stored).catch(() => null) : null;
        if (existing) return existing.id;
        const tab = await chrome.tabs.create({ url: "about:blank", active: false });
        await chrome.storage.session.set({ [TAB_ID_KEY]: tab.id });
        return tab.id;
    }

    const execute = async (tabId, func, args = []) => {
        const results = await chrome.scripting.executeScript({ target: { tabId }, func, args, world: "ISOLATED" });
        return results[0]?.result;
    };

    async function runPrevention(nir, report) {
        const prefix = "Weda-Helper - Prévention : ";
        const tabId = await getTab();

        report(`Ouverture de l'espace pro ameli (étape 1/3)`);
        await navigate(tabId, START_URL);
        await execute(tabId, installTools, [prefix + "connexion (1/3)"]);
        const login = await execute(tabId, submitNir, [nir, {
            nir: prefix + "saisie du NIR (1/3)",
            wait: prefix + "attente du patient (2/3)"
        }]);
        if (login?.error === "login") {
            await execute(tabId, installTools, ["Login Nécessaire"]);
            return { error: "Connexion à l'espace pro ameli nécessaire : connectez-vous dans l'onglet « Login Nécessaire » puis réessayez." };
        }
        if (login?.error) {
            await execute(tabId, installTools, [prefix + "patient introuvable"]);
            return { error: "Le bouton « Suivi prévention » n'est pas apparu : NIR non reconnu ou service indisponible." };
        }

        report("Patient trouvé, chargement du suivi prévention (étape 3/3)");
        await navigate(tabId, PREVENTION_URL);
        await execute(tabId, installTools, [prefix + "chargement (3/3)"]);
        const data = await execute(tabId, readIndicators, [{
            load: prefix + "chargement (3/3)",
            read: (current, total) => `${prefix}lecture ${current}/${total} (3/3)`
        }]);
        if (!data || data.error) {
            await execute(tabId, installTools, [prefix + "aucun indicateur"]);
            return { error: "Aucun indicateur de prévention n'a pu être lu (session ameli expirée ou page modifiée ?)." };
        }
        await execute(tabId, installTools, [prefix + "terminé"]);
        return { data };
    }

    /** Vérifie les prérequis puis lance la récupération sans l'attendre : la suite est envoyée par ameliPreventionUpdate. */
    async function startRun(request, sender) {
        const permissions = { permissions: ["scripting"], origins: [AMELI_ORIGIN] };
        if (!await chrome.permissions.contains(permissions)) {
            return { error: "Activez « Suivi prévention ameli » dans les options de Weda-Helper, puis autorisez l'accès à l'espace pro ameli." };
        }
        if (!/^\d{13}$/.test(request.nir || "")) return { error: "NIR du patient absent ou invalide dans Weda." };
        if (runInProgress) return { error: "Une récupération du suivi prévention est déjà en cours." };
        runInProgress = true;
        const send = (message) => chrome.tabs.sendMessage(sender.tab.id, { action: "ameliPreventionUpdate", ...message }, { frameId: 0 }).catch(() => { });
        // Un appel d'API toutes les 20 s évite l'arrêt du service worker pendant les longues attentes de page
        const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
        (async () => {
            try {
                await send(await runPrevention(request.nir, (status) => send({ status })));
            } catch (error) {
                console.error(LOG, error);
                await send({ error: "Récupération du suivi prévention impossible : " + (error?.message || error) });
            } finally {
                clearInterval(keepAlive);
                runInProgress = false;
            }
        })();
        return { started: true };
    }

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request?.action !== "ameliPreventionStart") return false;
        // Cette passerelle n'accepte que les content scripts Weda de cette extension.
        if (sender.id !== chrome.runtime.id || sender.frameId !== 0
            || !sender.tab || !sender.url?.startsWith("https://secure.weda.fr/")) {
            sendResponse({ error: "Suivi prévention refusé : appel hors de Weda." });
            return false;
        }
        startRun(request, sender).then(sendResponse);
        return true;
    });
})();
