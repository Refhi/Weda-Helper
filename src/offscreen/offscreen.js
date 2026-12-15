/**
 * @file offscreen.js
 * @description Point d'entrée du document offpage (offscreen) chargé par le background pour
 * assurer la permanence du chat IA au sein d'une session : contrairement au service worker, ce
 * document n'est pas tué entre deux messages ni entre deux rechargements d'onglet. Ce fichier se
 * contente d'ouvrir le port vers le background et de distribuer les messages reçus vers le moteur
 * de chat (@see offscreenChatEngine.js).
 */

const OFFSCREEN_PORT_NAME = 'wedaHelper-offscreen';

// Utiliser `let` pour permettre la reconnexion automatique lorsque le service worker
// s'arrête (ce qui arrive après une longue inactivité ou en cours de streaming).
let backgroundPort;

function connectToBackground() {
    backgroundPort = chrome.runtime.connect({ name: OFFSCREEN_PORT_NAME });

    backgroundPort.onMessage.addListener((message) => {
        switch (message.type) {
            case "mailRequest":
                whMailService.run(message);
                break;
            case "mailCancel":
                whMailService.cancel(message.tabId, message.requestId);
                break;
            case 'userMessage':
                processUserMessage(message);
                break;
            case 'toolCallResult':
                resolveToolCall(message);
                break;
            case 'toolCallKeepalive':
                keepaliveToolCall(message);
                break;
            case 'resetChat':
                resetConversation(message.patientId);
                break;
            case 'stopGeneration':
                stopGeneration(message.patientId);
                break;
            case 'setModel':
                setModel(message.patientId, message.model);
                break;
            case 'requestState':
                sendStateSync(message.tabId, message.patientId);
                break;
            case 'tabDisconnected':
                whMailService.cancel(message.tabId);
                rejectPendingToolCallsForTab(message.tabId);
                break;
            default:
                console.warn('[offscreen] Message de type inconnu ignoré :', message);
        }
    });

    backgroundPort.onDisconnect.addListener(() => {
        console.warn('[offscreen] Port avec le background déconnecté, reconnexion...');
        // Le service worker s'est arrêté ; on se reconnecte pour être prêt à recevoir
        // les prochains messages dès qu'il redémarre.
        connectToBackground();
    });
}

// Échanges : même contexte réseau que le chat, sans historique ni appel d'outil.
// Le relais impose l'onglet de retour. Aucun endpoint n'est fourni par la page.
const whMailService = (() => {
    const pending = new Map();

    function cancel(tabId, requestId) {
        for (const task of pending.values()) {
            if (task.tabId === tabId && (!requestId || requestId === task.requestId)) task.controller.abort();
        }
    }

    async function run({tabId, requestId, request}) {
        if (!Number.isInteger(tabId) || !requestId) return;
        // Une nouvelle synthèse (ou son contrôle de modèle) ne doit pas annuler
        // la comparaison du courrier précédent. Un seul appel par type et onglet.
        const schemaName = request?.response_format?.json_schema?.name;
        const history = schemaName === "antecedents_courrier";
        const key = tabId + (!request ? ":modèles:" + requestId : history ? ":atcd" : ":titre");
        pending.get(key)?.controller.abort();
        const controller = new AbortController();
        const task = {controller, requestId, tabId};
        pending.set(key, task);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(request ? 120000 : 8000)]);
        const reply = result => sendToTab(tabId, {type:"mailResult", requestId, ...result});
        try {
            const params = await getAiParams();
            if (!/^http:\/\/(?:localhost|127\.0\.0\.1):1234\/v1$/i.test(params.baseUrl) ||
                !await getOptionPromise("enableIAassistant")) throw new Error("Profil incompatible");
            const headers = params.apiKey ? {Authorization: "Bearer " + params.apiKey} : {};
            const options = {signal, headers, redirect:"error", credentials:"omit", cache:"no-store"};
            let url = new URL("/api/v1/models", params.baseUrl);
            if (request) {
                if (request.stream !== false || request.tools || (!history && schemaName !== "courrier")) {
                    throw new Error("Requête inattendue");
                }
                url = new URL("/v1/chat/completions", params.baseUrl);
                headers["Content-Type"] = "application/json";
                options.method = "POST";
                options.body = JSON.stringify(request);
            }
            const response = await fetch(url, options);
            if (!response.ok) {
                // Ne jamais transmettre le corps d'erreur, qui peut reprendre le courrier.
                const reason = response.status === 408 || response.status === 504 ? "timeout"
                    : response.status === 429 || response.status >= 500 ? "busy" : "rejected";
                if (!controller.signal.aborted) reply({failed:true, reason});
                return;
            }
            const data = await response.json();
            signal.throwIfAborted();
            reply({data});
        } catch (error) {
            reply({failed:true, reason:signal.aborted ? "timeout"
                : error?.name === "SyntaxError" ? "format" : error?.name === "TypeError" ? "unavailable" : "rejected"});
        } finally {
            if (pending.get(key) === task) pending.delete(key);
        }
    }

    return { run, cancel };
})();

connectToBackground();
console.log('[offscreen] Document offpage prêt, port connecté au background');
