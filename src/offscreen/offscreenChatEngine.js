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

// Délai avant d'abandonner un appel de fonction resté sans réponse de l'onglet (ex: page bloquée).
// Un onglet fermé/qui navigue déclenche un rejet immédiat via rejectPendingToolCallsForTab, ce
// timeout ne couvre donc que le cas d'un onglet resté ouvert mais qui ne répond jamais.
// Les fonctions longues (ex: data scrapping) évitent ce timeout en envoyant des keepalives
// périodiques (@see offscreenBridge.js executeRequestedToolCall), qui le remettent à zéro.
const TOOL_CALL_TIMEOUT_MS = 20000;

// Délai sans aucune activité (chunk, événement d'outil, keepalive) au bout duquel une requête en cours
// est abandonnée avec le statut 'stalled'. Le compteur repart à zéro à chaque activité : une réponse
// longue mais régulière n'est jamais interrompue, seul un blocage l'est.
const STALL_TIMEOUT_MS = 120000;

// Intervalle des messages 'requestAlive' envoyés à l'onglet demandeur tant que sa requête est en
// file ou en cours : le client en déduit que le moteur est vivant (@see utils/ai/aiRequests.js).
const REQUEST_ALIVE_INTERVAL_MS = 10000;

// Conversations actives, indexées par patientId (une seule conversation par patient, partagée
// entre tous les onglets ouverts sur ce patient), plus une conversation "default" en l'absence de
// patient identifié. Uniquement en mémoire : perdues à la fermeture du navigateur.
const conversations = new Map();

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

function getConversationKey(patientId) {
    return patientId || 'default';
}

/**
 * Récupère la conversation d'un patient donné, en l'initialisant avec le prompt système de base
 * si elle n'existe pas encore.
 * @returns {Promise<object>} La conversation : { chatHistory, selectedModel, generationController }
 */
async function getOrCreateConversation(patientId) {
    const key = getConversationKey(patientId);
    if (conversations.has(key)) return conversations.get(key);

    const aiParams = await getAiParams();
    const conversation = {
        chatHistory: [{ role: 'system', content: aiParams.basicSystemPrompt }],
        selectedModel: aiParams.defaultModel,
        generationController: null, // AbortController de la génération en cours, pour permettre son arrêt (stopGeneration)
        // Instantané de la génération en cours (reasoning/contenu/appels de fonction), pour qu'un
        // onglet qui se connecte en cours de route (changement d'onglet, rechargement) puisse
        // immédiatement afficher l'état courant plutôt que d'attendre le prochain événement.
        liveGeneration: null
    };
    conversations.set(key, conversation);
    return conversation;
}

function resetConversation(patientId) {
    conversations.delete(getConversationKey(patientId));
}

function stopGeneration(patientId) {
    conversations.get(getConversationKey(patientId))?.generationController?.abort();
}

function setModel(patientId, model) {
    getOrCreateConversation(patientId).then(conversation => { conversation.selectedModel = model; });
}

/**
 * Renvoie l'état courant d'une conversation à l'onglet demandeur, pour reconstruire l'affichage
 * après un rechargement de page (le content script ne conserve lui-même aucun état).
 */
async function sendStateSync(tabId, patientId) {
    const conversation = await getOrCreateConversation(patientId);
    sendToTab(tabId, {
        type: 'stateSync',
        patientId,
        // Le message système (prompt de base) n'a pas sa place dans l'affichage, on ne renvoie que
        // les tours user/assistant.
        history: conversation.chatHistory.filter(m => m.role !== 'system'),
        selectedModel: conversation.selectedModel,
        // Permet à l'onglet qui se connecte de rattraper immédiatement une génération déjà en cours
        // (lancée depuis un autre onglet sur ce même patient).
        liveGeneration: conversation.liveGeneration
    });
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
function broadcastToPatient(patientId, message) {
    try {
        backgroundPort.postMessage({ ...message, patientId, broadcast: true });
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
function executeToolCallOnTab(tabId, name, args, patientId, requestId) {
    return new Promise((resolve, reject) => {
        const callId = crypto.randomUUID();
        const pending = { tabId, requestId, resolve, reject, timeoutId: null };

        const armTimeout = () => {
            clearTimeout(pending.timeoutId);
            pending.timeoutId = setTimeout(() => {
                pendingToolCalls.delete(callId);
                reject(new Error(`Délai dépassé en attendant la réponse de l'onglet pour la fonction "${name}"`));
            }, TOOL_CALL_TIMEOUT_MS);
        };

        pending.armTimeout = armTimeout;
        armTimeout();
        pendingToolCalls.set(callId, pending);
        // patientId transmis pour que le content script vérifie qu'il correspond au dossier réellement ouvert (@see offscreenBridge.js).
        sendToTab(tabId, { type: 'toolCallRequest', callId, name, args, patientId });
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
function resolveToolCall({ callId, result, error }) {
    const pending = pendingToolCalls.get(callId);
    if (!pending) return; // Réponse tardive (timeout déjà déclenché) ou callId inconnu, on ignore
    clearTimeout(pending.timeoutId);
    pendingToolCalls.delete(callId);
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
 * @param {{tabId: number, requestId: string, patientId: string|null, content: string|Array, model?: string,
 *   chaine?: {nom: string, entree?: object}, capture?: string[], freshConversation?: boolean}} message
 * `chaine` : chaîne d'outils à démarrer avant la première requête (@see toolChains.js).
 * `capture` : noms d'outils dont le dernier appel réussi constitue le résultat de la requête. Si fourni, la requête
 * n'est un succès que si l'un d'eux a été appelé avec succès ; son `{ name, args, result }` est renvoyé dans `requestEnd`.
 * `freshConversation` : repart d'une conversation vierge au démarrage effectif de la requête (et non à sa mise en file).
 */
async function enqueueRequest({ tabId, requestId, patientId, content, model, chaine, capture, freshConversation }) {
    const { maxQueueSize } = await getAiParams();
    const job = {
        requestId, tabId, patientId, content, model, chaine, capture, freshConversation,
        key: getConversationKey(patientId),
        state: 'queued',
        cancelled: false, stalled: false,
        captured: null,
        controller: null, stallTimerId: null, aliveTimerId: null,
        touch: null
    };
    if (jobQueue.length >= maxQueueSize) {
        sendToTab(tabId, { type: 'requestEnd', requestId, patientId, status: 'queue_full', started: false, error: `File d'attente de l'assistant IA pleine (${maxQueueSize} requêtes en attente).` });
        return;
    }
    jobs.set(requestId, job);
    jobQueue.push(job);
    job.aliveTimerId = setInterval(() => notifyJobState(job, 'requestAlive'), REQUEST_ALIVE_INTERVAL_MS);
    notifyJobState(job, 'requestQueued');
    pumpJobs();
}

/** Informe l'onglet demandeur de l'état de sa requête (état + position dans la file). */
function notifyJobState(job, type) {
    sendToTab(job.tabId, { type, requestId: job.requestId, patientId: job.patientId, state: job.state, position: jobQueue.indexOf(job) + 1 });
}

/**
 * Démarre les requêtes en attente tant que des créneaux sont libres (option IAassistantMaxConcurrentRequests).
 * Une requête dont la conversation est déjà occupée est laissée en file sans bloquer les suivantes.
 */
async function pumpJobs() {
    const { maxConcurrentRequests } = await getAiParams();
    for (const job of [...jobQueue]) {
        if (runningJobs.size >= maxConcurrentRequests) break;
        if ([...runningJobs].some(running => running.key === job.key)) continue;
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
        type: 'requestEnd', requestId: job.requestId, patientId: job.patientId, status, started, error, content, finishReason,
        result: job.captured
    });
    pumpJobs();
}

/**
 * Exécute une requête : interroge le modèle (streaming, function calling délégué à l'onglet) et diffuse la
 * progression aux onglets du patient au fur et à mesure (relais par le background).
 */
async function runJob(job) {
    const { patientId, tabId, requestId } = job;
    if (job.freshConversation) resetConversation(patientId);
    const conversation = await getOrCreateConversation(patientId);
    if (job.model) conversation.selectedModel = job.model;

    conversation.chatHistory.push({ role: 'user', content: job.content });
    const controller = new AbortController();
    conversation.generationController = controller;
    conversation.liveGeneration = { reasoning: '', content: '', toolCalls: [] };
    job.controller = controller;
    if (job.cancelled) controller.abort();

    // Chien de garde : aucune activité pendant STALL_TIMEOUT_MS = requête bloquée, on l'abandonne.
    job.touch = () => {
        clearTimeout(job.stallTimerId);
        job.stallTimerId = setTimeout(() => {
            job.stalled = true;
            controller.abort();
        }, STALL_TIMEOUT_MS);
    };
    job.touch();
    notifyJobState(job, 'requestStarted');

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
            executeToolCall: (name, args) => executeToolCallOnTab(tabId, name, args, patientId, requestId),
            onChunk: (chunk) => {
                job.touch();
                if (chunk.contentDelta) {
                    accumulatedContent += chunk.contentDelta;
                    conversation.liveGeneration.content += chunk.contentDelta;
                }
                if (chunk.reasoningDelta) conversation.liveGeneration.reasoning += chunk.reasoningDelta;
                if (chunk.finishReason) lastFinishReason = chunk.finishReason;
                broadcastToPatient(patientId, { type: 'assistantChunk', requestId, ...chunk });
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
                const toolCalls = conversation.liveGeneration.toolCalls;
                const index = toolCalls.findIndex(t => t.id === event.id);
                if (index === -1) toolCalls.push({ ...event });
                else toolCalls[index] = { ...toolCalls[index], ...event };
                broadcastToPatient(patientId, { type: 'toolCallEvent', requestId, ...event });
            },
            onWarning: (warning) => broadcastToPatient(patientId, { type: 'assistantWarning', requestId, warning })
        });

        if (!finalContent || !finalContent.trim()) {
            // Le modèle s'est arrêté sans produire de réponse finale (limite de tokens, filtre de
            // contenu...) : on retire le message utilisateur pour permettre de reformuler proprement.
            conversation.chatHistory.pop();
            broadcastToPatient(patientId, { type: 'assistantEmpty', requestId, finishReason: lastFinishReason });
            outcome = job.captured
                ? { status: 'success', finishReason: lastFinishReason }
                : { status: 'failed', error: "Le modèle n'a renvoyé aucune réponse.", finishReason: lastFinishReason };
        } else {
            conversation.chatHistory.push({ role: 'assistant', content: finalContent });
            broadcastToPatient(patientId, { type: 'assistantDone', requestId, content: finalContent, finishReason: lastFinishReason });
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
            const message = `Aucune activité depuis ${STALL_TIMEOUT_MS / 1000} s : requête abandonnée.`;
            broadcastToPatient(patientId, { type: 'assistantError', requestId, error: message });
            outcome = { status: 'stalled', error: message };
        } else if (error.name === 'AbortError' && accumulatedContent.trim()) {
            // Arrêt volontaire (bouton Stop) : le contenu partiel déjà généré est conservé comme réponse.
            conversation.chatHistory.push({ role: 'assistant', content: accumulatedContent });
            broadcastToPatient(patientId, { type: 'assistantAborted', requestId, content: accumulatedContent });
            outcome = { status: 'aborted', content: accumulatedContent };
        } else if (error.name === 'AbortError') {
            conversation.chatHistory.pop();
            broadcastToPatient(patientId, { type: 'assistantError', requestId, error: 'Génération interrompue.' });
            outcome = { status: 'aborted', error: 'Génération interrompue.' };
        } else {
            conversation.chatHistory.pop(); // retire le message utilisateur pour permettre de reformuler/réessayer
            console.error('[offscreenChatEngine] Erreur lors du traitement du message utilisateur :', error);
            broadcastToPatient(patientId, { type: 'assistantError', requestId, error: error.message || String(error) });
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
