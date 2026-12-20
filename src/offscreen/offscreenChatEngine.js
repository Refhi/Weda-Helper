/**
 * @file offscreenChatEngine.js
 * @description Le "cerveau" du chat IA : orchestre les appels au modèle (openAiClient) et
 * l'historique de conversation, dans un contexte qui survit à la fermeture/au rechargement des
 * onglets et à la mort du service worker de background (mais pas à la fermeture du navigateur :
 * les conversations sont volontairement gardées en mémoire uniquement, pas de persistance disque).
 * L'exécution effective des function calls (ex: recoverPatientData) nécessite en revanche un accès
 * au DOM de la page Weda : elle est donc déléguée au content script de l'onglet concerné, via un
 * aller-retour relayé par le background (@see background/offscreenHandler.js). Aucune interface
 * graphique ici : ce fichier ne fait que de l'orchestration, l'affichage restant la responsabilité
 * du content script (discussionClient.js).
 */

// Délais d'échec (appel d'outil sans réponse de l'onglet, requête sans activité) : options utilisateur,
// lues au démarrage de chaque requête (@see getAiParams : toolCallTimeoutMs, stallTimeoutMs).

// Intervalle des messages 'requestAlive' envoyés à l'onglet demandeur tant que sa requête est en
// file ou en cours : le client en déduit que le moteur est vivant (@see utils/ai/aiRequests.js).
const REQUEST_ALIVE_INTERVAL_MS = 10000;

// Conversations actives, indexées par conversationId : toutes sont des onglets du chat, sans distinction de traitement.
//  - 'chat:<uuid>' : discussion ouverte par l'utilisateur (« + » ou ouverture du chat sur un dossier) ;
//  - 'job:<uuid>'  : demande lancée depuis le code (PDF Parser, analyse de biologie...), éventuellement masquée.
// Un onglet peut être rattaché à un patient (meta.patientId) : ses appels d'outils ne s'exécutent alors que sur la page de ce
// patient (@see utils/ai/offscreenBridge.js) et il n'est affiché que sur les pages de ce patient (@see discussionClient.js).
// Uniquement en mémoire : perdues à la fermeture du navigateur.
const conversations = new Map();

const USER_TAB_PREFIX = 'chat:';
// Nombre d'onglets fermés conservés dans l'historique (consultable pour relire les appels d'outils) : les plus anciens sont supprimés.
const MAX_CLOSED_CONVERSATIONS = 30;
// Nombre d'onglets de demandes du code (terminées) gardés ouverts : les plus anciens passent seuls dans l'historique,
// pour que l'import d'un lot de documents ne noie pas la barre d'onglets.
const MAX_FINISHED_JOB_TABS_OPEN = 6;
// Taille maximale d'une chaîne conservée dans le journal d'affichage (résultats d'outils volumineux tronqués).
const MAX_TIMELINE_STRING_LENGTH = 20000;

/**
 * Requêtes (jobs) connues du moteur, indexées par requestId, de leur mise en file à leur fin.
 * Cycle de vie : 'queued' → 'running' → fin ('success' | 'failed' | 'stalled' | 'aborted' | 'queue_full'),
 * toujours notifiée à l'onglet demandeur par un message 'requestEnd' (@see finishJob).
 */
const jobs = new Map();
/** Requêtes en attente d'un créneau, dans l'ordre d'arrivée. */
const jobQueue = [];
/** Requêtes en cours de traitement ; au plus une par conversation (l'historique est partagé). */
const runningJobs = new Set();

/** Appels de fonction en attente d'une réponse de l'onglet, indexés par callId. */
const pendingToolCalls = new Map();

/**
 * Récupère une conversation, en l'initialisant avec le prompt système de base
 * si elle n'existe pas encore.
 * @returns {Promise<object>} La conversation : { chatHistory, selectedModel, generationController }
 */
async function getOrCreateConversation(conversationId, meta = {}) {
    if (conversations.has(conversationId)) return conversations.get(conversationId);

    const aiParams = await getAiParams();
    if (conversations.has(conversationId)) return conversations.get(conversationId); // créée entre-temps par un appel concurrent
    const kind = conversationId.startsWith(USER_TAB_PREFIX) ? 'user' : 'job';
    const now = Date.now();
    const conversation = {
        // Onglet du chat : titre, nature, patient rattaché (id et libellé, null tant qu'aucun), masqué (tâche de fond, jamais
        // listé), fermé (dans l'historique), dernier statut.
        meta: { kind, title: 'Nouvelle discussion', patientId: null, patientLabel: null, hidden: false, closed: false, createdAt: now, updatedAt: now, lastStatus: null, ...meta },
        // Journal d'affichage ordonné ({type:'user'|'assistant'|'toolCall'|'notice'}) : permet de reconstruire l'écran
        // d'une conversation (rechargement, onglet rouvert depuis l'historique), appels d'outils compris.
        timeline: [],
        chatHistory: [{ role: 'system', content: aiParams.basicSystemPrompt }],
        selectedModel: aiParams.defaultModel,
        generationController: null, // AbortController de la génération en cours, pour permettre son arrêt (stopGeneration)
        // Instantané de la génération en cours (reasoning/contenu/appels de fonction), pour qu'un
        // onglet qui se connecte en cours de route (changement d'onglet, rechargement) puisse
        // immédiatement afficher l'état courant plutôt que d'attendre le prochain événement.
        liveGeneration: null
    };
    conversations.set(conversationId, conversation);
    return conversation;
}

/** Réinitialise un onglet : il garde son identité (titre, patient) mais perd son contenu, sa génération éventuelle étant interrompue. */
function resetConversation(conversationId) {
    const conversation = conversations.get(conversationId);
    if (!conversation) return;
    conversation.generationController?.abort();
    conversation.chatHistory.splice(1);
    conversation.timeline.length = 0;
    conversation.liveGeneration = null;
    conversation.meta.lastStatus = null;
    broadcastConversations();
}

function stopGeneration(conversationId) {
    conversations.get(conversationId)?.generationController?.abort();
}

function setModel(conversationId, model) {
    if (!conversationId) return;
    getOrCreateConversation(conversationId).then(conversation => { conversation.selectedModel = model; });
}

/**
 * Renvoie l'état courant d'une conversation à l'onglet demandeur, pour reconstruire l'affichage
 * après un rechargement de page (le content script ne conserve lui-même aucun état).
 */
async function sendStateSync(tabId, conversationId) {
    if (!conversationId) return;
    const conversation = await getOrCreateConversation(conversationId);
    sendToTab(tabId, {
        type: 'stateSync',
        conversationId,
        // Le message système (prompt de base) n'a pas sa place dans l'affichage, on ne renvoie que
        // les tours user/assistant.
        history: conversation.chatHistory.filter(m => m.role !== 'system'),
        timeline: conversation.timeline,
        selectedModel: conversation.selectedModel,
        // Permet à l'onglet qui se connecte de rattraper immédiatement une génération déjà en cours
        // (lancée depuis un autre onglet sur ce même patient).
        liveGeneration: conversation.liveGeneration
    });
}

/** Texte d'un contenu de message utilisateur (les pièces jointes en data URL n'ont pas leur place dans le journal). */
function contentToText(content) {
    return Array.isArray(content) ? content.filter(part => part.type === 'text').map(part => part.text).join('\n') : (content ?? '');
}

/** Copie d'une valeur pour le journal d'affichage : images (data URL) remplacées par une icône, longues chaînes tronquées. */
function sanitizeForTimeline(value, depth = 0) {
    if (typeof value === 'string') {
        if (value.startsWith('data:image/')) return '🖼️';
        return value.length > MAX_TIMELINE_STRING_LENGTH ? `${value.slice(0, MAX_TIMELINE_STRING_LENGTH)}… [tronqué]` : value;
    }
    if (!value || typeof value !== 'object' || depth > 12) return value;
    if (Array.isArray(value)) return value.map(item => sanitizeForTimeline(item, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeForTimeline(item, depth + 1)]));
}

/** Ajoute une entrée au journal d'affichage d'une conversation. */
function recordTimeline(conversation, entry) {
    conversation.timeline.push(entry);
    conversation.meta.updatedAt = Date.now();
}

/** Onglets listés (hors tâches de fond), pour la barre d'onglets et l'historique du chat. */
function listConversationTabs() {
    return [...conversations].filter(([, c]) => !c.meta.hidden).map(([id, c]) => {
        const job = [...jobs.values()].find(j => j.conversationId === id);
        return { id, ...c.meta, state: job ? job.state : 'idle' };
    });
}

/** Diffuse à tous les onglets du navigateur la liste des onglets du chat (@see listConversationTabs). */
function broadcastConversations() {
    try {
        backgroundPort.postMessage({ type: 'conversationsList', conversations: listConversationTabs(), broadcastAll: true });
    } catch (e) {
        console.warn('[offscreenChatEngine] Port déconnecté, liste des onglets non transmise :', e.message);
    }
}

function sendConversations(tabId) {
    sendToTab(tabId, { type: 'conversationsList', conversations: listConversationTabs() });
}

/** Crée un onglet (ou met à jour le titre/la visibilité d'un existant). */
async function openConversation({ conversationId, title, hidden = false, patientId = null, patientLabel = null }) {
    const conversation = await getOrCreateConversation(conversationId, { ...(title ? { title } : {}), hidden, patientId, patientLabel });
    if (title) conversation.meta.title = title;
    if (patientId && !conversation.meta.patientId) Object.assign(conversation.meta, { patientId, patientLabel });
    conversation.meta.hidden = hidden;
    broadcastConversations();
}

/** Ferme un onglet : sa génération éventuelle est annulée, il reste consultable dans l'historique. */
function closeConversation(conversationId) {
    const conversation = conversations.get(conversationId);
    if (!conversation) return;
    cancelConversationRequests(conversationId);
    conversation.meta.closed = true;
    pruneClosedConversations();
    broadcastConversations();
}

/** Rouvre un onglet fermé depuis l'historique. */
function reopenConversation(conversationId) {
    const conversation = conversations.get(conversationId);
    if (!conversation) return;
    conversation.meta.closed = false;
    broadcastConversations();
}

/** Supprime définitivement un onglet (ouvert ou fermé) et son contenu. */
function deleteConversation(conversationId) {
    const conversation = conversations.get(conversationId);
    if (!conversation) return;
    cancelConversationRequests(conversationId);
    conversations.delete(conversationId);
    broadcastConversations();
}

/** Renvoie le journal d'affichage d'un onglet (sans le créer), pour l'aperçu de l'historique. */
function sendConversationPreview(tabId, conversationId) {
    sendToTab(tabId, { type: 'conversationPreview', conversationId, timeline: conversations.get(conversationId)?.timeline ?? [] });
}

/** Annule les requêtes en file ou en cours d'une conversation. */
function cancelConversationRequests(conversationId) {
    for (const job of [...jobs.values()]) {
        if (job.conversationId === conversationId) cancelRequest(job.requestId);
    }
}

/** Ferme d'office les plus anciens onglets de demandes du code terminées, au-delà de MAX_FINISHED_JOB_TABS_OPEN. */
function autoCloseFinishedJobTabs() {
    const busy = new Set([...jobs.values()].map(job => job.conversationId));
    const finished = [...conversations].filter(([id, c]) => c.meta.kind === 'job' && !c.meta.hidden && !c.meta.closed && !busy.has(id))
        .sort(([, a], [, b]) => a.meta.updatedAt - b.meta.updatedAt);
    for (const [, conversation] of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED_JOB_TABS_OPEN))) conversation.meta.closed = true;
    pruneClosedConversations();
}

/** Supprime les plus anciens onglets fermés au-delà de MAX_CLOSED_CONVERSATIONS. */
function pruneClosedConversations() {
    const closed = [...conversations].filter(([, c]) => c.meta.closed)
        .sort(([, a], [, b]) => a.meta.updatedAt - b.meta.updatedAt);
    for (const [id] of closed.slice(0, Math.max(0, closed.length - MAX_CLOSED_CONVERSATIONS))) conversations.delete(id);
}

/**
 * Envoie un message à un onglet donné, relayé par le background (@see background/offscreenHandler.js).
 */
function sendToTab(tabId, message) {
    try {
        backgroundPort.postMessage({ ...message, tabId });
    } catch (e) {
        console.warn('[offscreenChatEngine] Port déconnecté, message non transmis :', message.type, e.message);
    }
}

/**
 * Diffuse un message à tous les onglets abonnés à un patient donné (relayé par le background,
 * @see background/offscreenHandler.js), pour que tous les onglets ouverts sur ce patient restent
 * synchronisés en temps réel, quel que soit celui à l'origine de la génération.
 */
function broadcastToConversation(conversationId, message) {
    try {
        backgroundPort.postMessage({ ...message, conversationId, broadcast: true });
    } catch (e) {
        console.warn('[offscreenChatEngine] Port déconnecté, broadcast non transmis :', message.type, e.message);
    }
}

/**
 * Délègue l'exécution d'une fonction (function calling) au content script de l'onglet concerné,
 * seul à disposer du DOM de la page Weda nécessaire (ex: recoverPatientData). Utilisé comme
 * `executeToolCall` d'openAiClient.
 * @returns {Promise<*>} Le résultat renvoyé par le content script.
 */
function executeToolCallOnTab(tabId, name, args, requestId, timeoutMs, conversation, conversationId) {
    // Outil sans besoin du DOM de Weda et coûteux (ex: recherche CIM-10) : exécuté ici, dans l'offpage, plutôt que de figer la page.
    if (availableFunctions[name]?.dansLeMoteur) return Promise.resolve().then(() => availableFunctions[name].execute(args));
    return new Promise((resolve, reject) => {
        const callId = crypto.randomUUID();
        const pending = { tabId, requestId, conversation, resolve, reject, timeoutId: null };

        const armTimeout = () => {
            clearTimeout(pending.timeoutId);
            pending.timeoutId = setTimeout(() => {
                pendingToolCalls.delete(callId);
                reject(new Error(`Délai dépassé en attendant la réponse de l'onglet pour la fonction "${name}"`));
            }, timeoutMs);
        };

        pending.armTimeout = armTimeout;
        armTimeout();
        pendingToolCalls.set(callId, pending);
        // patientId : patient auquel l'onglet est rattaché (null s'il ne l'est pas encore), que la page doit confirmer (@see offscreenBridge.js).
        sendToTab(tabId, { type: 'toolCallRequest', callId, name, args, patientId: conversation.meta.patientId, conversationId, hidden: conversation.meta.hidden });
    });
}

/**
 * Remet à zéro le timer d'un appel de fonction en attente, sur réception d'un keepalive envoyé
 * par le content script pendant l'exécution d'une fonction longue (@see offscreenBridge.js).
 * @param {{callId: string}} message
 */
function keepaliveToolCall({ callId }) {
    const pending = pendingToolCalls.get(callId);
    pending?.armTimeout();
    jobs.get(pending?.requestId)?.touch?.();
}

/**
 * Résout un appel de fonction en attente à partir de la réponse envoyée par le content script.
 * @param {{callId: string, result?: *, error?: string}} message
 */
function resolveToolCall({ callId, result, error, boundPatientId, boundPatientLabel }) {
    const pending = pendingToolCalls.get(callId);
    if (!pending) return; // Réponse tardive (timeout déjà déclenché) ou callId inconnu, on ignore
    clearTimeout(pending.timeoutId);
    pendingToolCalls.delete(callId);
    // Premier outil lié à un patient dans un onglet qui n'en avait pas : l'onglet se rattache à ce patient, définitivement.
    if (boundPatientId && !pending.conversation.meta.patientId) {
        Object.assign(pending.conversation.meta, { patientId: boundPatientId, patientLabel: boundPatientLabel ?? null });
        broadcastConversations();
    }
    if (error) pending.reject(new Error(error));
    else pending.resolve(result);
}

/**
 * Rejette et nettoie tous les appels de fonction en attente pour un onglet fermé/déconnecté,
 * plutôt que de les laisser expirer via le timeout.
 */
function rejectPendingToolCallsForTab(tabId) {
    for (const [callId, pending] of pendingToolCalls) {
        if (pending.tabId !== tabId) continue;
        clearTimeout(pending.timeoutId);
        pending.reject(new Error("L'onglet a été fermé ou a changé de page pendant l'exécution de la fonction"));
        pendingToolCalls.delete(callId);
    }
}

/**
 * Met en file une requête (message utilisateur saisi, ou demande lancée depuis le code) : elle sera
 * traitée dès qu'un créneau est libre (@see pumpJobs), sans jamais être rejetée pour cause d'occupation.
 * Le seul refus possible est une file pleine (option IAassistantMaxQueueSize), signalé par le statut 'queue_full'.
 * @param {{tabId: number, requestId: string, conversationId: string, content: string|Array, model?: string,
 *   chaine?: {nom: string, entree?: object}, capture?: string[]}} message
 * `chaine` : chaîne d'outils à démarrer avant la première requête (@see toolChains.js).
 * `capture` : noms d'outils dont le dernier appel réussi constitue le résultat de la requête. Si fourni, la requête
 * n'est un succès que si l'un d'eux a été appelé avec succès ; son `{ name, args, result }` est renvoyé dans `requestEnd`.
 */
async function enqueueRequest({ tabId, requestId, conversationId, content, model, chaine, capture }) {
    const { maxQueueSize } = await getAiParams();
    const job = {
        requestId, tabId, conversationId, content, model, chaine, capture,
        state: 'queued',
        cancelled: false, stalled: false,
        captured: null,
        controller: null, stallTimerId: null, aliveTimerId: null,
        touch: null
    };
    if (jobQueue.length >= maxQueueSize) {
        sendToTab(tabId, { type: 'requestEnd', requestId, conversationId, status: 'queue_full', started: false, error: `File d'attente de l'assistant IA pleine (${maxQueueSize} requêtes en attente).` });
        return;
    }
    jobs.set(requestId, job);
    jobQueue.push(job);
    job.aliveTimerId = setInterval(() => notifyJobState(job, 'requestAlive'), REQUEST_ALIVE_INTERVAL_MS);
    notifyJobState(job, 'requestQueued');
    broadcastConversations();
    pumpJobs();
}

/** Informe l'onglet demandeur de l'état de sa requête (état + position dans la file). */
function notifyJobState(job, type) {
    const meta = conversations.get(job.conversationId)?.meta;
    // hidden et patientId : permettent à la page de décider d'afficher l'onglet sans attendre la liste des onglets.
    sendToTab(job.tabId, {
        type, requestId: job.requestId, conversationId: job.conversationId, state: job.state, position: jobQueue.indexOf(job) + 1,
        hidden: !!meta?.hidden, patientId: meta?.patientId ?? null
    });
}

/**
 * Démarre les requêtes en attente tant que des créneaux sont libres (option IAassistantMaxConcurrentRequests).
 * Une requête dont la conversation est déjà occupée est laissée en file sans bloquer les suivantes.
 */
async function pumpJobs() {
    const { maxConcurrentRequests } = await getAiParams();
    for (const job of [...jobQueue]) {
        if (runningJobs.size >= maxConcurrentRequests) break;
        if ([...runningJobs].some(running => running.conversationId === job.conversationId)) continue;
        jobQueue.splice(jobQueue.indexOf(job), 1);
        runningJobs.add(job);
        job.state = 'running';
        runJob(job).catch(error => {
            // Filet de sécurité : runJob gère ses erreurs, ceci ne doit jamais arriver.
            console.error('[offscreenChatEngine] Erreur inattendue dans runJob :', error);
            finishJob(job, { status: 'failed', error: error.message || String(error) });
        });
    }
}

/**
 * Annule une requête : retirée de la file si elle n'a pas démarré, sinon sa génération est interrompue.
 * @returns {boolean} true si la requête était connue.
 */
function cancelRequest(requestId) {
    const job = jobs.get(requestId);
    if (!job) return false;
    job.cancelled = true;
    if (job.state === 'queued') {
        jobQueue.splice(jobQueue.indexOf(job), 1);
        finishJob(job, { status: 'aborted', error: 'Requête annulée avant son démarrage.' });
    } else {
        job.controller?.abort();
    }
    return true;
}

/** Annule les requêtes lancées depuis le code (avec `capture`) par un onglet disparu : plus personne n'en attend le résultat. */
function cancelCodeRequestsForTab(tabId) {
    for (const job of [...jobs.values()]) {
        if (job.tabId === tabId && job.capture) cancelRequest(job.requestId);
    }
}

/** Termine une requête : libère son créneau, notifie l'onglet demandeur (statut final), puis relance la file. */
function finishJob(job, { status, error = null, content = null, finishReason = null }) {
    if (!jobs.delete(job.requestId)) return; // déjà terminée
    clearTimeout(job.stallTimerId);
    clearInterval(job.aliveTimerId);
    runningJobs.delete(job);
    const started = job.state === 'running';
    job.state = status;
    sendToTab(job.tabId, {
        type: 'requestEnd', requestId: job.requestId, conversationId: job.conversationId, status, started, error, content, finishReason,
        result: job.captured
    });
    const conversation = conversations.get(job.conversationId);
    if (conversation) {
        conversation.meta.lastStatus = status;
        conversation.meta.updatedAt = Date.now();
        // Demande du code menée à son terme (outil attendu appelé avec succès) : son onglet n'a plus d'utilité, il est archivé
        // (consultable dans l'historique). Un échec reste ouvert pour être examiné.
        if (conversation.meta.kind === 'job' && job.capture && status === 'success') conversation.meta.closed = true;
        // Tâche de fond (jamais affichée) : rien à consulter, on ne garde pas sa conversation.
        if (conversation.meta.hidden && ![...jobs.values()].some(other => other.conversationId === job.conversationId)) {
            conversations.delete(job.conversationId);
        }
    }
    autoCloseFinishedJobTabs();
    broadcastConversations();
    pumpJobs();
}

/**
 * Exécute une requête : interroge le modèle (streaming, function calling délégué à l'onglet) et diffuse la
 * progression aux onglets du patient au fur et à mesure (relais par le background).
 */
async function runJob(job) {
    const { conversationId, tabId, requestId } = job;
    const conversation = await getOrCreateConversation(conversationId);
    if (job.model) conversation.selectedModel = job.model;
    const { stallTimeoutMs, toolCallTimeoutMs } = await getAiParams();

    conversation.chatHistory.push({ role: 'user', content: job.content });
    const userText = contentToText(job.content);
    recordTimeline(conversation, { type: 'user', text: userText });
    // Premier message d'une discussion ouverte avec « + » : il en devient le titre.
    if (conversation.meta.kind === 'user' && conversation.meta.title === 'Nouvelle discussion') {
        conversation.meta.title = userText.replace(/\s+/g, ' ').trim().slice(0, 28) || conversation.meta.title;
    }
    const controller = new AbortController();
    conversation.generationController = controller;
    conversation.liveGeneration = { reasoning: '', content: '', toolCalls: [] };
    job.controller = controller;
    if (job.cancelled) controller.abort();

    // Chien de garde : aucune activité pendant stallTimeoutMs = requête bloquée, on l'abandonne.
    job.touch = () => {
        clearTimeout(job.stallTimerId);
        job.stallTimerId = setTimeout(() => {
            job.stalled = true;
            controller.abort();
        }, stallTimeoutMs);
    };
    job.touch();
    notifyJobState(job, 'requestStarted');
    broadcastConversations();

    let accumulatedContent = ''; // Permet, en cas d'arrêt volontaire, de conserver le texte déjà généré
    let lastFinishReason = null;
    let outcome;

    try {
        const finalContent = await openAiClient({
            messages: conversation.chatHistory,
            model: conversation.selectedModel,
            tools: await listerDefinitionsOutils(),
            chaineInitiale: job.chaine,
            signal: controller.signal,
            executeToolCall: (name, args) => executeToolCallOnTab(tabId, name, args, requestId, toolCallTimeoutMs, conversation, conversationId),
            onChunk: (chunk) => {
                job.touch();
                if (chunk.contentDelta) {
                    accumulatedContent += chunk.contentDelta;
                    conversation.liveGeneration.content += chunk.contentDelta;
                }
                if (chunk.reasoningDelta) conversation.liveGeneration.reasoning += chunk.reasoningDelta;
                if (chunk.finishReason) lastFinishReason = chunk.finishReason;
                broadcastToConversation(conversationId, { type: 'assistantChunk', requestId, ...chunk });
            },
            onToolCall: (event) => {
                job.touch();
                if (event.status === 'start') {
                    conversation.liveGeneration.reasoning = ''; // une nouvelle bulle de raisonnement pourra suivre
                    // Le texte précédant l'appel est figé côté client : la bulle suivante repart de zéro.
                    conversation.liveGeneration.content = '';
                    accumulatedContent = '';
                }
                if (event.status === 'success' && job.capture?.includes(event.name)) {
                    job.captured = { name: event.name, args: event.args, result: event.result };
                }
                if (event.status !== 'start') {
                    recordTimeline(conversation, {
                        type: 'toolCall', id: event.id, name: event.name, status: event.status,
                        args: sanitizeForTimeline(event.args), result: sanitizeForTimeline(event.result), error: event.error
                    });
                }
                const toolCalls = conversation.liveGeneration.toolCalls;
                const index = toolCalls.findIndex(t => t.id === event.id);
                if (index === -1) toolCalls.push({ ...event });
                else toolCalls[index] = { ...toolCalls[index], ...event };
                broadcastToConversation(conversationId, { type: 'toolCallEvent', requestId, ...event });
            },
            onWarning: (warning) => broadcastToConversation(conversationId, { type: 'assistantWarning', requestId, warning })
        });

        if (!finalContent || !finalContent.trim()) {
            // Le modèle s'est arrêté sans produire de réponse finale (limite de tokens, filtre de
            // contenu...) : on retire le message utilisateur pour permettre de reformuler proprement.
            conversation.chatHistory.pop();
            recordTimeline(conversation, { type: 'notice', text: "Le modèle n'a renvoyé aucune réponse." });
            broadcastToConversation(conversationId, { type: 'assistantEmpty', requestId, finishReason: lastFinishReason });
            outcome = job.captured
                ? { status: 'success', finishReason: lastFinishReason }
                : { status: 'failed', error: "Le modèle n'a renvoyé aucune réponse.", finishReason: lastFinishReason };
        } else {
            conversation.chatHistory.push({ role: 'assistant', content: finalContent });
            recordTimeline(conversation, { type: 'assistant', text: finalContent });
            broadcastToConversation(conversationId, { type: 'assistantDone', requestId, content: finalContent, finishReason: lastFinishReason });
            const manquant = job.capture && !job.captured
                ? `Le modèle a terminé sans appeler avec succès ${job.capture.join(' ou ')}.`
                : null;
            outcome = manquant
                ? { status: 'failed', error: manquant, content: finalContent, finishReason: lastFinishReason }
                : { status: 'success', content: finalContent, finishReason: lastFinishReason };
        }
    } catch (error) {
        if (error.name === 'AbortError' && job.stalled) {
            conversation.chatHistory.pop();
            const message = `Aucune activité depuis ${stallTimeoutMs / 1000} s : requête abandonnée.`;
            recordTimeline(conversation, { type: 'notice', text: message });
            broadcastToConversation(conversationId, { type: 'assistantError', requestId, error: message });
            outcome = { status: 'stalled', error: message };
        } else if (error.name === 'AbortError' && accumulatedContent.trim()) {
            // Arrêt volontaire (bouton Stop) : le contenu partiel déjà généré est conservé comme réponse.
            conversation.chatHistory.push({ role: 'assistant', content: accumulatedContent });
            recordTimeline(conversation, { type: 'assistant', text: accumulatedContent });
            broadcastToConversation(conversationId, { type: 'assistantAborted', requestId, content: accumulatedContent });
            outcome = { status: 'aborted', content: accumulatedContent };
        } else if (error.name === 'AbortError') {
            conversation.chatHistory.pop();
            recordTimeline(conversation, { type: 'notice', text: 'Génération interrompue.' });
            broadcastToConversation(conversationId, { type: 'assistantError', requestId, error: 'Génération interrompue.' });
            outcome = { status: 'aborted', error: 'Génération interrompue.' };
        } else {
            conversation.chatHistory.pop(); // retire le message utilisateur pour permettre de reformuler/réessayer
            console.error('[offscreenChatEngine] Erreur lors du traitement du message utilisateur :', error);
            recordTimeline(conversation, { type: 'notice', text: `Erreur : ${error.message || String(error)}` });
            broadcastToConversation(conversationId, { type: 'assistantError', requestId, error: error.message || String(error) });
            outcome = { status: 'failed', error: error.message || String(error) };
        }
    } finally {
        // Ne touche à l'état de la conversation que s'il est toujours le nôtre (un reset a pu la remplacer).
        if (conversation.generationController === controller) {
            conversation.generationController = null;
            conversation.liveGeneration = null;
        }
    }
    finishJob(job, outcome);
}
