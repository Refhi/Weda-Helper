/**
 * @file aiRequests.js
 * @description Point d'entrée unique de toute demande adressée au chat IA depuis un content script (message saisi
 * par l'utilisateur comme demande lancée depuis le code). Chaque demande reçoit un requestId et renvoie une Promise
 * qui se résout TOUJOURS (jamais de rejet, jamais d'attente infinie) avec un statut explicite :
 *  - 'success'    : terminée ; si `capture` est fourni, l'un des outils attendus a été appelé avec succès (résultat dans `result`) ;
 *  - 'failed'     : le modèle a échoué, a répondu sans appeler l'outil attendu, ou une erreur est survenue (`error`) ;
 *  - 'stalled'    : plus aucune activité (modèle bloqué côté moteur, ou moteur injoignable : `unreachable`) ;
 *  - 'aborted'    : annulée (bouton Stop, @see cancel) ;
 *  - 'queue_full' : refusée car la file d'attente est pleine (option IAassistantMaxQueueSize).
 * Le moteur (@see offscreen/offscreenChatEngine.js) met les demandes en file d'attente selon l'option
 * IAassistantMaxConcurrentRequests ; l'état 'queued'/'running' est remonté via `onState`.
 */

// Silence maximal toléré de la part du moteur avant de le déclarer injoignable : il envoie un 'requestAlive'
// toutes les 10 s tant que la demande est en file ou en cours (@see offscreenChatEngine.js REQUEST_ALIVE_INTERVAL_MS).
const AI_REQUEST_SILENCE_TIMEOUT_MS = 35000;

/** Demandes en attente de leur statut final, indexées par requestId. */
const pendingAiRequests = new Map();

let aiRequestListenerRegistered = false;

function handleAiRequestMessage(message) {
    const pending = pendingAiRequests.get(message?.requestId);
    if (!pending) return;
    if (message.type === 'requestEnd') {
        const { type, ...outcome } = message;
        pending.settle(outcome);
    } else if (['requestQueued', 'requestStarted', 'requestAlive'].includes(message.type)) {
        pending.armWatchdog();
        pending.onState?.({ state: message.state, position: message.position });
    }
}

/**
 * Envoie une demande au chat IA.
 * @param {object} request
 * @param {string|null} request.patientId - Conversation visée (null/0 : conversation non nominative).
 * @param {string|Array} request.content - Contenu du message utilisateur (@see buildUserMessageContent).
 * @param {string} [request.model]
 * @param {{nom: string, entree?: object}} [request.chaine] - Chaîne d'outils à démarrer (@see toolChains.js).
 * @param {string[]} [request.capture] - Outils dont l'appel réussi constitue le résultat : sans appel réussi, la demande échoue.
 * @param {boolean} [request.freshConversation] - Repart d'une conversation vierge au démarrage effectif de la demande.
 * @param {function({state: string, position: number}): void} [request.onState] - Suivi 'queued' / 'running'.
 * @returns {{requestId: string, promise: Promise<{status: string, result?: {name: string, args: object, result: *}, error?: string, content?: string, started: boolean, unreachable?: boolean}>, cancel: function(): void}}
 */
function sendAiRequest({ patientId, content, model, chaine, capture, freshConversation, onState }) {
    if (!aiRequestListenerRegistered) {
        aiRequestListenerRegistered = true;
        onOffscreenMessage(handleAiRequestMessage);
    }
    const requestId = crypto.randomUUID();
    let watchdogId = null;
    let resolvePromise;
    const promise = new Promise(resolve => { resolvePromise = resolve; });

    const pending = {
        onState,
        settle: (outcome) => {
            clearTimeout(watchdogId);
            pendingAiRequests.delete(requestId);
            resolvePromise(outcome);
        },
        armWatchdog: () => {
            clearTimeout(watchdogId);
            watchdogId = setTimeout(() => {
                sendOffscreenMessage({ type: 'cancelRequest', requestId });
                pending.settle({
                    status: 'stalled', started: false, unreachable: true,
                    error: "Le moteur de l'assistant IA ne répond plus (le navigateur l'a peut-être redémarré). Réessayez."
                });
            }, AI_REQUEST_SILENCE_TIMEOUT_MS);
        }
    };
    pendingAiRequests.set(requestId, pending);
    pending.armWatchdog();
    sendOffscreenMessage({ type: 'userMessage', requestId, patientId, model, content, chaine, capture, freshConversation });

    return { requestId, promise, cancel: () => sendOffscreenMessage({ type: 'cancelRequest', requestId }) };
}
