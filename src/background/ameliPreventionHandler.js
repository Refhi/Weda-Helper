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
    const AUTH_ORIGIN = "https://authps-espacepro.ameli.fr/*"; // page de connexion, pour faciliter la reconnexion
    const AUTH_PREFIX = "https://authps-espacepro.ameli.fr/";
    const START_URL = "https://espacepro.ameli.fr/page-accueil-ihm/";
    // Toute page de l'espace pro (hors écran de connexion, sur un autre sous-domaine) : la connexion est réussie
    const PRO_SPACE_PREFIX = "https://espacepro.ameli.fr/";
    const PREVENTION_URL = "https://espacepro.ameli.fr/ispp/";
    const TAB_ID_KEY = "ameliPreventionTabId";
    const LOG = "[ameliPrevention]";
    const LOGIN_TIMEOUT = 5 * 60 * 1000;
    const runs = new Map(); // patientKey -> { status, subscribers: Set<tabId Weda> }
    // Fonction de progression de la récupération en cours, par onglet ameli
    const reportsByTab = new Map();

    // Rémanence par patient : chrome.storage.session est en mémoire (effacé à la fermeture du navigateur) et partagé entre onglets
    const CACHE_KEY = "ameliPreventionCache";
    const CACHE_MAX_AGE = 10 * 60 * 60 * 1000;
    // Écritures sérialisées : deux récupérations qui se terminent ensemble s'écraseraient mutuellement (lecture-modification-écriture)
    let cacheWriteQueue = Promise.resolve();
    function saveCache(patientId, entryData) {
        cacheWriteQueue = cacheWriteQueue.catch(() => {}).then(async () => {
            const cache = (await chrome.storage.session.get(CACHE_KEY))[CACHE_KEY] || {};
            for (const id of Object.keys(cache)) if (Date.now() - cache[id].at > CACHE_MAX_AGE) delete cache[id];
            cache[patientId] = { at: Date.now(), ...entryData };
            await chrome.storage.session.set({ [CACHE_KEY]: cache });
        });
        return cacheWriteQueue;
    }
    /** Renvoie {data} si un résultat (y compris « patient non éligible ») est en cache, sinon null. */
    async function readCache(patientId) {
        const entry = (await chrome.storage.session.get(CACHE_KEY))[CACHE_KEY]?.[patientId];
        return entry?.data && Date.now() - entry.at < CACHE_MAX_AGE ? { data: entry.data } : null;
    }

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
        console.log("[ameliPrevention] étape 1 : attente du champ NIR");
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
        console.log("[ameliPrevention] NIR saisi, validation");
        await sleep(500); // laisse le formulaire prendre en compte la saisie
        for (const type of ["keydown", "keypress", "keyup"]) {
            input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
        }
        setTitle(titles.wait);
        // Un Entrée synthétique ne déclenche pas toujours la validation : on clique alors sur le bouton.
        // Budget total de 20 s pour voir apparaître le bouton, sinon échec.
        let button = await waitFor(findPreventionButton, 5000);
        if (!button) {
            document.querySelector("#patientLogin-form-nir-btn")?.click();
            button = await waitFor(findPreventionButton, 15000);
        }
        console.log("[ameliPrevention] bouton Suivi prévention", button ? "apparu" : "absent");
        if (!button) return { error: "patient" };
        await settle(1500); // le patient doit être complètement enregistré avant de quitter la page
        return { ok: true };
    }

    /** Étape 3 : lecture de chaque indicateur en cliquant sur son bouton (v-btn) puis en lisant la carte qui apparaît. */
    async function readIndicators(titles) {
        try {
            return await readIndicatorsUnsafe(titles);
        } catch (error) {
            console.error("[ameliPrevention] exception pendant la lecture :", error);
            return { error: "exception : " + (error?.message || error) };
        }

        async function readIndicatorsUnsafe(titles) {
        const { sleep, setTitle, waitFor, settle } = window.__wedaHelperTools;
        const cardSelector = ".v-card.my-4.pa-4.d-flex.flex-column";
        const entrySelector = ".mr-2.mb-2.d-inline-flex";
        const cleanText = (element) => (element?.innerText || "").replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n").trim();
        const getCards = () => [...document.querySelectorAll(cardSelector)];
        // Vue re-rend la liste après un clic : on retrouve toujours l'élément à jour plutôt que de garder un noeud périmé
        const getEntry = (index) => document.querySelectorAll(entrySelector)[index];
        // Même clic que le test manuel : le bouton interne de l'élément, ou l'élément lui-même s'il n'en a pas
        const press = (entry, label) => {
            const button = entry.querySelector("button");
            console.log(`[ameliPrevention] ${label} : clic sur`, button ? "le bouton interne" : "l'élément (pas de bouton interne)", button || entry);
            (button || entry).click();
        };
        // Un clic, puis attente (5 s max) d'une carte nouvelle ou modifiée ET peuplée ; on lit ensuite son texte une fois stable.
        // Renvoie {details} ou {error} si rien ne s'affiche.
        const openAndRead = async (index, label) => {
            const beforeTexts = new Map(getCards().map(card => [card, cleanText(card)]));
            console.log(`[ameliPrevention] ${label} : ${beforeTexts.size} carte(s) avant le clic`);
            const entry = getEntry(index);
            if (!entry) return { error: "Indicateur introuvable dans la page." };
            press(entry, label);
            await sleep(800); // laisse Vue ouvrir la carte avant de chercher son contenu
            const appeared = () => getCards().find(card => cleanText(card)
                && (!beforeTexts.has(card) || cleanText(card) !== beforeTexts.get(card)));
            const card = await waitFor(appeared, 5000);
            if (!card) {
                console.warn(`[ameliPrevention] ${label} : rien ne s'est affiché en 5 s (${getCards().length} carte(s))`);
                return { error: "Rien ne s'est affiché après le clic (5 s)." };
            }
            console.log(`[ameliPrevention] ${label} : carte apparue et peuplée`);
            // Le contenu peut encore se compléter : on attend qu'il ne bouge plus sur deux lectures consécutives (au plus 6 s)
            let previous = cleanText(card);
            let stable = 0;
            for (let i = 0; i < 15 && stable < 2; i++) {
                await sleep(400);
                const text = cleanText(card);
                stable = text === previous ? stable + 1 : 0;
                previous = text;
            }
            return { details: previous };
        };

        setTitle(titles.load);
        console.log("[ameliPrevention] étape 3 : attente de la stabilisation de /ispp/");
        await settle(1500, 30000); // l'application Angular charge ses données après le load
        console.log("[ameliPrevention] page stabilisée, recherche des indicateurs", entrySelector);
        const progress = (status) => chrome.runtime.sendMessage({ action: "ameliPreventionProgress", status }).catch(() => { });
        const emptyMessage = () => document.querySelector("#indicateur-prevention-card-container .message-absence-indicateurs");
        const first = await waitFor(() => document.querySelector(entrySelector) || emptyMessage(), 30000);
        if (first && !document.querySelector(entrySelector)) {
            console.log("[ameliPrevention] aucun indicateur de prévention à cette date");
            const updatedAt = cleanText(document.querySelector("#indicateur-prevention-card-header-right-part p"));
            return { ok: true, updatedAt, items: [], empty: true };
        }
        if (!first) {
            console.warn("[ameliPrevention] aucun indicateur apparu en 30 s");
            return { error: "empty" };
        }
        await settle(1500); // laisse finir le peuplement de la liste
        const entries = [...document.querySelectorAll(entrySelector)].map(element => ({
            title: cleanText(element),
            group: cleanText(element.closest("div.mx-8")?.previousElementSibling) || ""
        }));
        console.log(`[ameliPrevention] ${entries.length} indicateur(s) trouvé(s) :`, entries.map(entry => `${entry.group} / ${entry.title}`));
        const updatedAt = cleanText(document.querySelector("#indicateur-prevention-card-header-right-part p"));
        console.log("[ameliPrevention] mise à jour :", updatedAt || "(non trouvée)");
        const items = [];
        for (const [index, entry] of entries.entries()) {
            const label = `${index + 1}/${entries.length} « ${entry.title} »`;
            setTitle(`${titles.read} ${index + 1}/${entries.length} (3/3)`);
            progress(`Lecture de l'indicateur ${index + 1}/${entries.length} : ${entry.title}`);
            const { details = "", error } = await openAndRead(index, label);
            console.log(`[ameliPrevention] ${label} : ${error ? "ERREUR " + error : "lu → " + details.slice(0, 80)}`);
            items.push({ ...entry, details, ...(error && { error }) });
            // Replie l'indicateur (second clic) avant de passer au suivant
            const openCards = getCards().length;
            const openedEntry = getEntry(index);
            if (openedEntry && openCards) {
                press(openedEntry, `${label} repli`);
                const closed = await waitFor(() => getCards().length < openCards, 3000);
                console.log(`[ameliPrevention] ${label} : ${closed ? "carte repliée" : "la carte est restée affichée"}`);
            }
            await settle(1200);
        }
        return { ok: true, updatedAt, items };
        }
    }

    // ---------- orchestration ----------

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    /**
     * Navigue et attend la fin du chargement en interrogeant l'état de l'onglet (plus fiable que les évènements
     * onUpdated, qui peuvent manquer lors de redirections). Chaque changement d'état est journalisé.
     */
    async function navigate(tabId, url, { timeout = 45000 } = {}) {
        console.log(LOG, "navigation vers", url);
        await chrome.tabs.update(tabId, { url });
        const start = Date.now();
        let lastState = "";
        let seenLoading = false;
        while (Date.now() - start < timeout) {
            await sleep(300);
            const tab = await chrome.tabs.get(tabId).catch(() => null);
            if (!tab) throw new Error("L'onglet ameli a été fermé.");
            const state = `${tab.status} ${tab.url || tab.pendingUrl || ""}`;
            if (state !== lastState) {
                console.log(LOG, "onglet :", state);
                lastState = state;
            }
            if (tab.status === "loading") seenLoading = true;
            // Sans état "loading" vu, on laisse 1,5 s au navigateur pour démarrer la navigation (évite de lire l'ancienne page)
            if (tab.status === "complete" && (seenLoading || Date.now() - start > 1500)) {
                console.log(LOG, "chargement terminé :", tab.url);
                return;
            }
        }
        throw new Error("Chargement de la page ameli trop long : " + lastState);
    }

    let registryQueue = Promise.resolve();
    /** Modifie le registre patient -> onglet ameli en série : évite que deux patients simultanés s'écrasent mutuellement. */
    function updateRegistry(fn) {
        const result = registryQueue.then(async () => {
            const tabs = (await chrome.storage.session.get(TAB_ID_KEY))[TAB_ID_KEY] || {};
            const value = await fn(tabs);
            await chrome.storage.session.set({ [TAB_ID_KEY]: tabs });
            return value;
        });
        registryQueue = result.catch(() => { });
        return result;
    }

    /** Un onglet ameli dédié par patient : réutilise l'onglet mémorisé pour ce patient s'il existe encore, sinon en crée un en arrière-plan. */
    async function getTab(patientId) {
        return updateRegistry(async (tabs) => {
            const existing = tabs[patientId] !== undefined ? await chrome.tabs.get(tabs[patientId]).catch(() => null) : null;
            if (existing) return existing.id;
            const tab = await chrome.tabs.create({ url: "about:blank", active: false });
            tabs[patientId] = tab.id;
            return tab.id;
        });
    }

    const execute = async (tabId, func, args = []) => {
        console.log(LOG, "exécution dans l'onglet ameli :", func.name);
        const results = await chrome.scripting.executeScript({ target: { tabId }, func, args, world: "ISOLATED" });
        return results[0]?.result;
    };

    async function closeTab(tabId, patientId) {
        reportsByTab.delete(tabId);
        await updateRegistry(async (tabs) => { if (tabs[patientId] === tabId) delete tabs[patientId]; });
        await chrome.tabs.remove(tabId).catch(() => { });
    }

    /** Ferme l'onglet ameli à la fin (y compris après l'attente d'une connexion, réussie ou non). */
    async function runPrevention(nir, patientId, report) {
        const tabId = await getTab(patientId);
        reportsByTab.set(tabId, report);
        console.log(LOG, "onglet ameli", tabId);
        try {
            return await runPreventionInTab(tabId, nir, report);
        } finally {
            await closeTab(tabId, patientId);
        }
    }

    /** Sur la page d'authentification : true si le message « session expirée » est affiché. */
    function isSessionExpired() {
        const msg = document.querySelector("p#auth-error-msg");
        return !!msg && msg.textContent.includes("session a expiré");
    }

    /** Sur la page de connexion : clique une seule fois sur le bouton de validation dès qu'il apparaît (reconnexion facilitée). */
    function clickLoginButton() {
        if (window.__wedaHelperLoginClicked) return Promise.resolve(false);
        return new Promise(resolve => {
            const tryClick = () => {
                const button = document.querySelector("#submit-button-ecps");
                if (!button) return false;
                window.__wedaHelperLoginClicked = true;
                observer.disconnect();
                clearTimeout(timer);
                button.click();
                resolve(true);
                return true;
            };
            const observer = new MutationObserver(tryClick);
            const timer = setTimeout(() => { observer.disconnect(); resolve(false); }, 3000);
            if (!tryClick()) observer.observe(document.documentElement, { childList: true, subtree: true });
        });
    }

    /**
     * Met la récupération en pause sur la page de connexion (titre « 🔑🔒 Login Nécessaire ») et attend que l'espace pro
     * soit de nouveau accessible, quelle que soit la page de retour (accueil, /ispp/...) (LOGIN_TIMEOUT).
     * Renvoie false si le délai est dépassé.
     */
    async function waitForLoginReturn(tabId, report) {
        report("Connexion à l'espace pro ameli nécessaire : connectez-vous dans l'onglet « 🔑🔒 Login Nécessaire » (5 min max)");
        await execute(tabId, installTools, ["🔑🔒 Login Nécessaire"]).catch(() => { });
        const deadline = Date.now() + LOGIN_TIMEOUT;
        while (Date.now() <= deadline) {
            await sleep(300);
            const tab = await chrome.tabs.get(tabId).catch(() => null);
            if (!tab) throw new Error("L'onglet ameli a été fermé.");
            if (tab.url?.startsWith(AUTH_PREFIX)) {
                // Sans l'autorisation du domaine d'authentification, l'injection échoue : l'utilisateur clique alors lui-même
                const expired = await execute(tabId, isSessionExpired).catch(() => false);
                if (expired) {
                    // Session expirée sur la page d'authentification : retour à la première page
                    await navigate(tabId, START_URL).catch(() => { });
                    continue;
                }
                await execute(tabId, clickLoginButton).catch(() => { });
            }
            if (tab.status === "complete" && tab.url?.startsWith(PRO_SPACE_PREFIX)) {
                report("Connexion détectée, reprise de la récupération (étape 1/3)");
                return true;
            }
        }
        return false;
    }

    /**
     * Étape 1 : saisie du NIR. Si la connexion n'est pas établie, la récupération est mise en pause (@see waitForLoginReturn)
     * puis la saisie reprend.
     */
    async function submitNirWithLogin(tabId, nir, prefix, report) {
        await navigate(tabId, START_URL);
        for (;;) {
            let login;
            const currentTab = await chrome.tabs.get(tabId).catch(() => null);
            if (currentTab?.url?.startsWith(AUTH_PREFIX)) {
                // Déjà redirigé vers la page de connexion : inutile d'attendre le champ NIR (15 s)
                login = { error: "login" };
            } else try {
                await execute(tabId, installTools, [prefix + "connexion (1/3)"]);
                login = await execute(tabId, submitNir, [nir, {
                    nir: prefix + "saisie du NIR (1/3)",
                    wait: prefix + "attente du patient (2/3)"
                }]);
            } catch (error) {
                // Page de connexion hors périmètre de l'extension : l'injection échoue tant que l'utilisateur n'est pas connecté
                if (!await chrome.tabs.get(tabId).catch(() => null)) throw new Error("L'onglet ameli a été fermé.");
                login = { error: "login" };
            }
            if (login?.error !== "login") return login;
            if (!await waitForLoginReturn(tabId, report)) return { error: "loginTimeout" };
            // Le retour de connexion peut tomber sur une autre page que l'accueil : on repart toujours de l'accueil
            await navigate(tabId, START_URL);
        }
    }

    async function runPreventionInTab(tabId, nir, report) {
        const prefix = "Weda-Helper - Prévention : ";
        const loginTimeoutError = { error: "Connexion à l'espace pro ameli non effectuée en 5 minutes : réessayez." };

        for (;;) {
            report(`Ouverture de l'espace pro ameli (étape 1/3)`);
            const login = await submitNirWithLogin(tabId, nir, prefix, report);
            if (login?.error === "loginTimeout") return loginTimeoutError;
            if (login?.error) {
                await execute(tabId, installTools, [prefix + "patient introuvable"]);
                return { data: { ineligible: true, items: [], fetchedAt: Date.now() } };
            }

            console.log(LOG, "patient identifié, navigation vers", PREVENTION_URL);
            report("Patient trouvé, chargement du suivi prévention (étape 3/3)");
            await navigate(tabId, PREVENTION_URL);
            const tab = await chrome.tabs.get(tabId).catch(() => null);
            if (!tab) throw new Error("L'onglet ameli a été fermé.");
            if (tab.url?.startsWith(PREVENTION_URL)) break;
            // Connexion perdue entre l'étape 1 et l'étape 3 : pause puis reprise depuis l'étape 1
            console.log(LOG, "redirection vers", tab.url, "(connexion perdue ?)");
            if (!await waitForLoginReturn(tabId, report)) return loginTimeoutError;
        }

        await execute(tabId, installTools, [prefix + "chargement (3/3)"]);
        // Les arguments d'executeScript sont sérialisés : uniquement des données, jamais de fonctions
        const data = await execute(tabId, readIndicators, [{ load: prefix + "chargement (3/3)", read: prefix + "lecture" }]);
        if (!data || data.error) {
            console.warn(LOG, "lecture des indicateurs en échec :", data, "(undefined = exception dans la page, voir sa console)");
            await execute(tabId, installTools, [prefix + "aucun indicateur"]);
            return { error: "Aucun indicateur de prévention n'a pu être lu (session ameli expirée ou page modifiée ?)." };
        }
        console.log(LOG, "terminé :", data.items.length, "indicateurs");
        await execute(tabId, installTools, [prefix + "terminé"]);
        return { data: { ...data, fetchedAt: Date.now() } };
    }

    /** Vérifie les prérequis puis lance la récupération sans l'attendre : la suite est envoyée par ameliPreventionUpdate. */
    async function startRun(request, sender) {
        const permissions = { permissions: ["scripting"], origins: [AMELI_ORIGIN] }; // AUTH_ORIGIN est optionnel : ne pas l'exiger pour ne pas casser les autorisations existantes
        if (!await chrome.permissions.contains(permissions)) {
            return { error: "Activez « Suivi prévention ameli » dans les options de Weda-Helper, puis autorisez l'accès à l'espace pro ameli." };
        }
        const missingAuthPermission = !await chrome.permissions.contains({ origins: [AUTH_ORIGIN] });
        if (!/^\d{15}$/.test(request.nir || "")) return { error: "INS du patient absent dans Weda (identité non qualifiée) : impossible d'interroger Ameli." };
        if (!request.patientId) return { error: "Identifiant du patient introuvable dans la page Weda." };
        const patientKey = String(request.patientId);
        // Récupération déjà en cours pour ce patient (lancée depuis un autre onglet) : on s'y abonne au lieu d'en lancer une seconde
        const existingRun = runs.get(patientKey);
        if (existingRun) {
            existingRun.subscribers.add(sender.tab.id);
            return { started: true, status: existingRun.status, missingAuthPermission };
        }
        const run = { status: "", subscribers: new Set([sender.tab.id]) };
        runs.set(patientKey, run);
        // Diffuse à tous les onglets Weda abonnés ; la récupération continue même si l'onglet initiateur est fermé
        const send = (message) => {
            if (message.status) run.status = message.status;
            return Promise.all([...run.subscribers].map(tabId =>
                chrome.tabs.sendMessage(tabId, { action: "ameliPreventionUpdate", patientId: request.patientId, ...message }, { frameId: 0 })
                    .catch(() => run.subscribers.delete(tabId))));
        };
        // Un appel d'API toutes les 20 s évite l'arrêt du service worker pendant les longues attentes de page
        const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
        (async () => {
            try {
                const result = await runPrevention(request.nir, patientKey, (status) => send({ status }));
                if (result.data) await saveCache(patientKey, { data: result.data }).catch(e => console.error(LOG, "cache", e));
                await send(result);
            } catch (error) {
                console.error(LOG, error);
                const message = String(error?.message || error);
                const notConnected = /Cannot access contents of url|must request permission to access this host|authps-espacepro/i.test(message);
                await send({
                    error: notConnected
                        ? "Récupération du suivi prévention impossible : vous n'êtes pas connecté à Ameli Pro. Connectez-vous à votre espace pro (espacepro.ameli.fr) puis réessayez."
                        : "Récupération du suivi prévention impossible : " + message
                });
            } finally {
                clearInterval(keepAlive);
                runs.delete(patientKey);
            }
        })();
        return { started: true, missingAuthPermission };
    }

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        // Progression envoyée par la page ameli (script injecté par cette extension)
        if (request?.action === "ameliPreventionProgress") {
            if (sender.id === chrome.runtime.id && sender.url?.startsWith(AMELI_ORIGIN.replace(/\*$/, ""))) reportsByTab.get(sender.tab?.id)?.(request.status);
            return false;
        }
        if (request?.action !== "ameliPreventionStart" && request?.action !== "ameliPreventionOpenOptions" && request?.action !== "ameliPreventionGetCache") return false;
        // sender.tab est indispensable : les mises à jour sont renvoyées à l'onglet appelant
        if (!sender.tab) {
            sendResponse({ error: "Suivi prévention : appel sans onglet." });
            return false;
        }
        if (request.action === "ameliPreventionOpenOptions") {
            // L'ancre amène directement à l'option (@see options.js) ; c'est la case de la page d'options qui demande l'autorisation
            chrome.tabs.create({ url: chrome.runtime.getURL("src/ui/options.html#ameliPrevention") });
            sendResponse({ opened: true });
            return false;
        }
        if (request.action === "ameliPreventionGetCache") {
            const key = String(request.patientId);
            const run = runs.get(key);
            if (run) {
                // Récupération en cours : cet onglet reçoit désormais les mêmes mises à jour que l'initiateur
                run.subscribers.add(sender.tab.id);
                sendResponse({ running: true, status: run.status });
                return false;
            }
            readCache(key).then(cached => sendResponse(cached || {}));
            return true;
        }
        startRun(request, sender).then(sendResponse);
        return true;
    });
})();
