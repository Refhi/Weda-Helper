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

    // Pour les bilans textuels, certains modèles épuisent la sortie avant
    // de produire le JSON malgré reasoning_effort:"none". L'API native
    // accepte reasoning:"off" mais ne contraint pas elle-même le schéma.
    async function directReport(request, baseUrl, options) {
        const [system, user] = request.messages;
        const schema = request.response_format.json_schema.schema;
        if (request.reasoning_effort !== "none" || typeof user?.content !== "string" ||
            system?.role !== "system" || user.role !== "user" || request.messages.length !== 2 ||
            Object.values(schema.properties).some(p => p.pattern)) return null;
        const body = JSON.stringify({
            model:request.model, input:user.content, temperature:0, stream:false, reasoning:"off",
            integrations:[], store:false, max_output_tokens:request.max_tokens,
            system_prompt:system.content + "\nRéponds uniquement par un objet JSON conforme à ce schéma, sans balises :\n" +
                JSON.stringify(schema)
        });
        const response = await fetch(new URL("/api/v1/chat",baseUrl), {...options, body});
        if ([404,405,501].includes(response.status)) return null;
        if (!response.ok) return {error:response.status};
        const {output,stats} = await response.json();
        options.signal.throwIfAborted();
        if (!Number.isInteger(stats?.total_output_tokens) || stats.total_output_tokens <= 0 ||
            stats.total_output_tokens >= request.max_tokens ||
            !Array.isArray(output) || output.length !== 1 || output[0]?.type !== "message" ||
            typeof output[0].content !== "string") return null;
        let fields;
        // Accepter un bloc JSON complet entouré de balises Markdown, jamais
        // un fragment extrait d'un autre texte ou une balise sans fermeture.
        const content = output[0].content.trim();
        const block = content.match(/^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]+)\r?\n\x60{3}$/i);
        try { fields = JSON.parse(block ? block[1] : content); } catch { return null; }
        if (!fields || Array.isArray(fields) || typeof fields !== "object" ||
            Object.keys(fields).length !== schema.required.length) return null;
        for (const key of schema.required) {
            const rule = schema.properties[key], value = fields[key];
            if (rule.type === "array") {
                if (!Array.isArray(value) || value.length > rule.maxItems || value.some(v => typeof v !== "string")) return null;
            } else if (typeof value !== rule.type || (rule.enum && !rule.enum.includes(value))) return null;
        }
        return {data:{choices:[{finish_reason:"stop", message:{content:JSON.stringify(fields)}}]}};
    }

    async function run({tabId, requestId, request}) {
        if (!Number.isInteger(tabId) || !requestId) return;
        // Une nouvelle synthèse (ou son contrôle de modèle) ne doit pas annuler
        // la comparaison du courrier précédent. Un seul appel par type et onglet.
        const schemaName = request?.response_format?.json_schema?.name;
        const history = schemaName === "antecedents_courrier";
        const lab = schemaName === "commentaire_biologie";
        const key = tabId + (!request ? ":modèles:" + requestId : history ? ":atcd" : lab ? ":bio" : ":titre");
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
                if (request.stream !== false || request.tools || (!history && !lab && schemaName !== "courrier")) {
                    throw new Error("Requête inattendue");
                }
                url = new URL("/v1/chat/completions", params.baseUrl);
                headers["Content-Type"] = "application/json";
                options.method = "POST";
                const text = request.messages?.[1]?.content;
                const report = typeof text === "string" && /^Objet MSSanté\n[^\n]*\b(?:CR|compte[- ]rendu)\s+(?:d['’]examens? biologiques?|de biologie)\b/i.test(text);
                if (lab || (!history && report)) {
                    const direct = await directReport(request, params.baseUrl, options);
                    signal.throwIfAborted();
                    if (direct?.data) return reply(direct);
                    if (direct?.error) return reply({failed:true, reason:failure(direct.error)});
                }
                options.body = JSON.stringify(request);
            }
            const response = await fetch(url, options);
            if (!response.ok) {
                // Ne jamais transmettre le corps d'erreur, qui peut reprendre le courrier.
                if (!controller.signal.aborted) reply({failed:true, reason:failure(response.status)});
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

    function failure(status) {
        return status === 408 || status === 504 ? "timeout" : status === 429 || status >= 500 ? "busy" : "rejected";
    }

    return { run, cancel };
})();

connectToBackground();
console.log('[offscreen] Document offpage prêt, port connecté au background');
