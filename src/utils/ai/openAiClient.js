/**
 * @file openAiClient.js
 * @description Contiens le nécessaire pour interagir avec l'API OpenAI.
 */

// Délai (ms) au-delà duquel la vérification de disponibilité du serveur est considérée comme échouée.
const AI_PROBE_TIMEOUT_MS = 5000;

/**
 * Convertit une valeur en entier strictement positif, sinon renvoie la valeur de repli.
 * @param {unknown} value
 * @param {number|null} fallback
 * @returns {number|null}
 */
function toPositiveIntegerOrFallback(value, fallback = null) {
    if (value === null || value === undefined || value === '') return fallback;
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Si l'URL configurée ne pointe pas sur "localhost"/"127.0.0.1" (déclaré en dur dans le manifest), tente
 * d'obtenir la permission optionnelle correspondante (déclarée via optional_host_permissions).
 *
 * Remarque : cette tentative est "best effort" et non bloquante pour le fonctionnement de
 * l'assistant. D'une part, `chrome.permissions.request` ne peut afficher de prompt qu'à la suite
 * d'un geste utilisateur direct (clic...) : appelée ici au démarrage (sans geste utilisateur), elle
 * échoue silencieusement sans rien demander à l'utilisateur, ce qui est normal. D'autre part, les
 * requêtes fetch faites depuis une page d'extension (ex: le document offscreen) ne sont pas
 * bloquées par l'absence de host_permissions tant que le serveur cible répond avec des en-têtes
 * CORS permissifs (cas habituel de LM Studio/Ollama) : l'assistant peut donc fonctionner même sans
 * cette permission accordée.
 * @param {string} baseUrl - URL de base complète (avec protocole).
 * @returns {Promise<boolean>} true si l'hôte est localhost, ou si la permission est accordée
 */
async function ensureHostPermission(baseUrl) {
    let url;
    try {
        url = new URL(baseUrl);
    } catch (error) {
        console.warn(`[openAiClient] URL de base invalide "${baseUrl}".`);
        return false;
    }
    const host = url.hostname;
    if (host === 'localhost' || host === '127.0.0.1') return true;
    const origin = `${url.protocol}//${host}/*`; // motif d'origine, ex: "https://xxx.openai.azure.com/*"
    // chrome.permissions n'est disponible que dans certaines pages d'extension (ex: options), pas dans
    // les content scripts ni les documents offscreen : dans ces cas, on relaie via le script background
    // (message 'optionalPermissionHandler'), sans dépendre de optionalPermissions.js qui n'est pas
    // toujours chargé dans ces contextes (ex: offscreen.html).
    const hasDirectAccess = typeof chrome !== 'undefined' && !!chrome.permissions;
    const check = hasDirectAccess
        ? (o) => new Promise((resolve) => chrome.permissions.contains({ origins: [o] }, resolve))
        : (o) => new Promise((resolve) => chrome.runtime.sendMessage(
            { action: 'optionalPermissionHandler', command: 'checkOrigin', options: { origin: o } },
            (response) => resolve(response?.hasPermission || false)
        ));
    const request = hasDirectAccess
        ? (o) => new Promise((resolve) => chrome.permissions.request({ origins: [o] }, resolve))
        : (o) => new Promise((resolve) => chrome.runtime.sendMessage(
            { action: 'optionalPermissionHandler', command: 'requestOrigin', options: { origin: o } },
            (response) => resolve(response?.granted || false)
        ));

    try {
        if (await check(origin)) return true;
        const granted = await request(origin);
        if (!granted) {
            console.log(`[openAiClient] Permission optionnelle non accordée pour l'hôte "${host}" (normal en l'absence de geste utilisateur) : l'assistant tentera quand même de s'y connecter.`);
        }
        return granted;
    } catch (error) {
        console.log(`[openAiClient] Impossible de demander la permission pour l'hôte "${host}" :`, error.message || error);
        return false;
    }
}

/**
 * Interroge `/models` sur l'URL de base configurée et renvoie la liste des modèles disponibles
 * (ex: [{model: "qwen3.5:9b"}]), ou null si le serveur ne répond pas correctement.
 * @param {string} baseUrl - URL de base de l'API (ex: "http://localhost:1234/v1").
 * @param {string} [apiKey]
 * @returns {Promise<Array<{model: string}>|null>}
 */
async function fetchAvailableModels(baseUrl, apiKey) {
    const modelsUrl = `${baseUrl}/models`;
    try {
        const response = await fetch(modelsUrl, {
            method: 'GET',
            headers: {
                ...(apiKey && { 'Authorization': 'Bearer ' + apiKey }),
            },
            signal: AbortSignal.timeout(AI_PROBE_TIMEOUT_MS)
        });
        if (!response.ok) {
            console.warn(`[openAiClient] Réponse HTTP ${response.status} (${response.statusText}) sur ${modelsUrl}.`);
            return null;
        }
        const data = await response.json();
        const models = Array.isArray(data?.data) ? data.data.map(m => m.id).filter(Boolean) : [];
        console.log(`[openAiClient] Serveur IA détecté sur ${modelsUrl} (${models.length} modèle(s) : ${models.join(', ') || 'aucun'}).`);
        return models.map(model => ({ model }));
    } catch (error) {
        console.warn(`[openAiClient] Échec de la requête ${modelsUrl} —`, error.name === 'TimeoutError' ? `délai de ${AI_PROBE_TIMEOUT_MS}ms dépassé` : (error.message || error));
        return null;
    }
}

/**
 * (Re)calcule le modèle par défaut à partir du modèle préféré configuré et des modèles
 * effectivement détectés lors du dernier sondage réseau.
 *
 * Si un modèle préféré est explicitement configuré (différent de "auto"), on lui fait confiance
 * tel quel, même s'il n'apparaît pas dans la liste des modèles détectés : certains serveurs (ex:
 * Azure OpenAI) exposent sur `/models` le catalogue complet des modèles disponibles sur la
 * ressource plutôt que les seuls déploiements configurés, dont le nom (ex: nom de déploiement,
 * potentiellement arbitraire) ne figure donc jamais dans cette liste.
 * @param {object} params - Objet aiParams en cours de construction (preferredModel, availableModels déjà renseignés).
 */
function resolveDefaultModel(params) {
    if (params.preferredModel && params.preferredModel !== 'auto') {
        params.defaultModel = params.preferredModel;
        return;
    }
    const modelNames = params.availableModels.map(m => m.model);
    params.defaultModel = modelNames.length > 0 ? modelNames[0] : params.preferredModel;
}

// Noms des options simples (lues via un seul appel groupé à getOptionPromise) et raccourcis de
// prompts affichés dans le chat : 10 réglages texte indépendants (IAassistantPromptShortcut0..9).
const AI_OPTION_KEYS = [
    'IAassistantBaseUrl', 'IAassistantApiKey', 'IAassistantModelName',
    'AIAssistantToolCalling', 'IAassistantMaxToolCalls', 'IAassistantMainSystemPrompt',
    'IAassistantContextLimit', 'IAassistantMaxTokensOutput', 'IAassistantReasoningEffort',
    'IAassistantUseSecondProfile', 'IAassistantBaseUrl2', 'IAassistantApiKey2', 'IAassistantModelName2',
];
const AI_PROMPT_SHORTCUT_KEYS = Array.from({ length: 10 }, (_, index) => `IAassistantPromptShortcut${index}`);

/**
 * Nom de l'option stockant le modèle préféré du profil actif (profil 1 ou 2).
 * @returns {Promise<string>}
 */
async function getActiveModelNameKey() {
    return (await getOptionPromise('IAassistantUseSecondProfile')) ? 'IAassistantModelName2' : 'IAassistantModelName';
}

/**
 * Bascule entre le profil 1 et le profil 2 (serveur/modèle) et invalide le sondage réseau précédent.
 * @param {boolean} useSecond
 */
function setActiveAiProfile(useSecond) {
    lastProbeResult = null;
    return chrome.storage.local.set({ IAassistantUseSecondProfile: !!useSecond });
}

/**
 * Lit (à chaque appel, via un unique appel groupé à getOptionPromise) les options simples de
 * l'assistant, hors sondage réseau.
 * @returns {Promise<object>} Un objet aiParams partiel (sans availableModels/defaultModel/serverStatus).
 */
async function loadAiOptions() {
    const [
        baseUrl1, apiKey1, preferredModel1, toolCalling, maxToolCalls, basicSystemPrompt,
        contextTokenLimit, maxTokensOutput, reasoningEffort,
        useSecondProfile, baseUrl2, apiKey2, preferredModel2, ...promptShortcuts
    ] = await getOptionPromise([...AI_OPTION_KEYS, ...AI_PROMPT_SHORTCUT_KEYS]);

    const baseUrlOption = useSecondProfile ? baseUrl2 : baseUrl1;
    const apiKey = useSecondProfile ? apiKey2 : apiKey1;
    const preferredModel = useSecondProfile ? preferredModel2 : preferredModel1;

    const baseUrl = (baseUrlOption || '').trim().replace(/\/+$/, ''); // URL complète avec protocole, ex: "http://localhost:1234/v1"

    return {
        baseUrl, // URL de base de l'API compatible OpenAI
        apiKey, // Normalement non utilisé, mais bon, autant être propre.
        preferredModel, // Nom du modèle préféré (juste le nom), ex: "qwen3.5:9b", ou "auto"
        toolCalling, // true/false pour activer le function calling
        MAX_TOOL_CALL_DEPTH: toPositiveIntegerOrFallback(maxToolCalls, 5), // Nombre maximum d'allers-retours de function calling avant d'abandonner (évite les boucles infinies)
        contextTokenLimit: toPositiveIntegerOrFallback(contextTokenLimit, 0),
        maxTokensOutput: toPositiveIntegerOrFallback(maxTokensOutput, null),
        reasoningEffort, // "auto"/"minimal"/"low"/"medium"/"high", "auto" = ne pas envoyer le paramètre
        promptShortcuts,
        // Ajout de la date du jour, pour que le modèle sache quelle est la date actuelle.
        basicSystemPrompt: `${basicSystemPrompt}\n\nDate du jour : ${new Date().toISOString()}`,
    };
}

/**
 * Interroge le serveur d'IA et renvoie le résultat (availableModels, serverStatus).
 * @param {string} baseUrl
 * @param {string} apiKey
 * @returns {Promise<object>}
 */
async function probeServer(baseUrl, apiKey) {
    const availableModels = await fetchAvailableModels(baseUrl, apiKey) || [];
    return {
        availableModels, // Liste [{model}] des modèles disponibles
        serverStatus: availableModels.length > 0 ? 'available' : 'unavailable',
    };
}

// Résultat du dernier sondage réseau (coûteux) : seul état conservé d'un appel à l'autre,
// volontairement séparé des options (relues à chaque appel par getAiParams). Jamais rempli
// automatiquement : le sondage (coûteux, et inutile tant qu'un modèle explicite est configuré)
// n'est déclenché qu'à la demande, via recheckServerAvailability() (ouverture de la popover
// d'info du chat, cf. infoButton dans discussionClient.js).
let lastProbeResult = null;

/**
 * Renvoie l'ensemble des paramètres nécessaires à un appel API : les options utilisateur (relues à
 * chaque appel) fusionnées avec le résultat du dernier sondage réseau (absent tant qu'aucun sondage
 * n'a encore été demandé, @see recheckServerAvailability). C'est le seul point d'accès aux
 * paramètres de l'assistant : ni discussionClient.js ni offscreenChatEngine.js ne doivent
 * maintenir leur propre copie de ces valeurs.
 * @returns {Promise<object>}
 */
async function getAiParams() {
    const options = await loadAiOptions();
    const probeResult = lastProbeResult || { availableModels: [], serverStatus: 'unknown' };

    const params = { ...options, ...probeResult };
    resolveDefaultModel(params);
    return params;
}

/**
 * Relance la recherche des modèles disponibles (utile si le serveur n'était pas disponible au
 * démarrage mais est maintenant accessible). Retourne true si au moins un serveur a répondu.
 * @returns {Promise<boolean>} true si le serveur est maintenant disponible
 */
async function recheckServerAvailability() {
    const { baseUrl, apiKey } = await getAiParams();
    const wasUnavailable = lastProbeResult?.serverStatus !== 'available';
    await ensureHostPermission(baseUrl); // best effort, non bloquant (voir ensureHostPermission)
    lastProbeResult = await probeServer(baseUrl, apiKey);

    if (wasUnavailable && lastProbeResult.serverStatus === 'available') {
        console.log("[openAiClient] Serveur LLM détecté après une indisponibilité antérieure");
    } else if (wasUnavailable) {
        console.warn("[openAiClient] Serveur LLM toujours indisponible");
    }

    return lastProbeResult.serverStatus === 'available';
}

/**
 * Teste la disponibilité de l'API du modèle d'IA local (utile pour avertir l'utilisateur si
 * aucun serveur n'est détecté à l'URL configurée, ex: LM Studio/Ollama non démarré).
 * @returns {Promise<boolean>} true si l'API répond, false sinon.
 */
async function testAiApiConnection(modelName) {
    if (modelName === undefined) modelName = (await getAiParams()).defaultModel;
    try {
        const response = await fetch(`${(await getAiParams()).baseUrl}/models`, {
            method: 'GET',
            headers: {
                ...((await getAiParams()).apiKey && { 'Authorization': `Bearer ${(await getAiParams()).apiKey}` }),
            },
            signal: AbortSignal.timeout(AI_PROBE_TIMEOUT_MS)
        });
        return response.ok;
    } catch (error) {
        console.warn("[openAiClient] Test de connexion à l'API échoué :", error.message || error);
        return false;
    }
}

async function openAiClient({
    // --- 1. Le Prompt ---
    messages = [],         // Liste des messages de la conversation (system, user, assistant, tool)
    
    // --- 2. Paramètres de base ---
    model = undefined, // modèle à utiliser (ex: "gpt-4o", "mistral-nemo:12b-instruct-2407-q5_K_M", etc.), par défaut aiParams.defaultModel
    
    // --- 3. Paramètres de Sampling (Ce que vous aviez déjà) ---
    maxTokens = undefined,      // le nombre maximum de tokens à générer dans la réponse (par défaut aiParams.maxTokensOutput, réactualisé à chaque appel). A ajuster à terme, et discuter de mettre un appel de l'API en amont pour requêter le nombre de tokens restants pour ne pas dépasser la limite du modèle.
    reasoningEffort = undefined, // "low"/"medium"/"high" (modèles "reasoning"), ou "auto"/falsy pour ne pas envoyer le paramètre (par défaut aiParams.reasoningEffort, réactualisé à chaque appel)
    temperature = 0.7,     // le degré de créativité (0.0 = très conservateur, 1.0 = très créatif)
    topP = 0.9,            // le pourcentage de probabilité cumulative pour le filtrage des tokens (0.0 à 1.0)
    frequencyPenalty = 0.0,// pénalité pour la fréquence des tokens (0.0 à 2.0, plus élevé = moins de répétition)
    presencePenalty = 0.0, // pénalité pour la présence des tokens (0.0 à 2.0, plus élevé = moins de répétition)
    stop = null,           // séquence(s) de tokens pour arrêter la génération (ex: ["\n", "END"])

    // --- 4. Paramètres "Modernes" et très utiles ---
    stream = false,        // Pour recevoir la réponse mot par mot (SSE)
    responseFormat = null, // Pour forcer le format JSON ({ type: "json_object" })
    seed = null,           // Pour la reproductibilité (same seed = même résultat)

    // --- 5. Function/Tool calling --- @see callableFunctions.js
    tools = null,          // Liste de définitions de fonctions (format OpenAI). Si non fourni et useTools=true, utilise availableFunctions.
    toolChoice = null,     // "auto", "none", ou un objet ciblant une fonction précise
    useTools = true,       // Active le function calling avec le registre availableFunctions (combiné avec l'option utilisateur IAassistantToolCalling)

    // --- 6. Streaming temps réel ---
    onChunk = null,        // Callback appelé à chaque fragment reçu en streaming : ({ contentDelta, reasoningDelta }) => void

    // --- 7. Feedback sur les appels de fonctions ---
    onToolCall = null,     // Callback appelé lors du cycle de vie d'un appel de fonction :
                           // ({ id, name, args, status: 'start'|'success'|'error', result, error }) => void

    // --- 7bis. Avertissement de dépassement de contexte ---
    onWarning = null,      // Callback appelé si le contexte estimé approche/dépasse IAassistantContextLimit :
                           // ({ type: 'context_limit', estimatedTokens, limit, ratio }) => void

    // --- 7ter. Exécution des fonctions ---
    executeToolCall = null, // (name, args) => résultat. Si non fourni, exécute localement via availableFunctions
                             // (cas du content script). Le document offpage fournit ici un exécuteur qui délègue
                             // l'appel au content script de l'onglet concerné (DOM de Weda requis, ex: recoverPatientData).

    // --- 7quater. Chaîne d'outils lancée depuis le code (@see toolChains.js) ---
    chaineInitiale = null, // { nom, entree } : démarrée avant la première requête, comme si le modèle avait appelé son outil d'entrée

    // --- 8. Interne : suivi de la profondeur de récursion (ne pas fournir manuellement) ---
    _toolCallDepth = 0,
    _chaine = null,        // État de la chaîne d'outils en cours (@see toolChains.js)
    _suite = null,         // { chaine, entree } : chaîne à démarrer quand le modèle aura fini de répondre à la précédente

    // --- 9. Annulation ---
    signal = null,         // AbortSignal permettant d'interrompre la requête (et le streaming) en cours
}) {
    // Paramètres réactualisés à chaque appel (options utilisateur susceptibles d'avoir changé depuis le dernier appel).
    if (model === undefined) model = (await getAiParams()).defaultModel;
    if (maxTokens === undefined) maxTokens = (await getAiParams()).maxTokensOutput;
    if (reasoningEffort === undefined) reasoningEffort = (await getAiParams()).reasoningEffort;

    const effectiveStream = stream || !!onChunk;
    const modelArgs = {
        temperature,
        top_p: topP,
        frequency_penalty: frequencyPenalty,
        presence_penalty: presencePenalty,
    };
    const normalizedMaxTokens = toPositiveIntegerOrFallback(maxTokens, null);
    if (normalizedMaxTokens !== null) modelArgs.max_tokens = normalizedMaxTokens;
    if (stop) modelArgs.stop = stop;
    if (effectiveStream) modelArgs.stream = true;
    if (responseFormat) modelArgs.response_format = responseFormat;
    if (seed !== null) modelArgs.seed = seed;
    if (reasoningEffort && reasoningEffort !== 'auto') modelArgs.reasoning_effort = reasoningEffort;
    applyModelSpecificArgChanges(model, modelArgs);

    const apiUrl = (await getAiParams()).baseUrl;

    // Permet de faire un appel simple sans avoir à construire un tableau de messages
    if (typeof messages === 'string') {
        messages = [{ role: "user", content: messages }];
    }

    if (chaineInitiale) {
        ({ messages, chaine: _chaine, suiteEnAttente: _suite } = await handleToolCalls(messageAppelChaine(chaineInitiale), messages, onToolCall, executeToolCall, null, signal));
    }

    // Filtrer uniquement les messages réellement vides (sans contenu ET sans tool_calls),
    // pour ne jamais supprimer un message assistant qui ne contient que des tool_calls (content: null).
    // Le contenu peut aussi être un tableau de parts (format "vision" OpenAI, ex: pièces jointes
    // images) : { type: 'text'|'image_url', ... } — voir buildUserMessageContent dans discussionClient.js.
    const modelMessages = replaceUnsupportedModelImages(model, messages);
    const filteredMessages = modelMessages.filter(msg =>
        msg && (
            (typeof msg.content === 'string' && msg.content.trim()) ||
            (Array.isArray(msg.content) && msg.content.length > 0) ||
            (msg.tool_calls && msg.tool_calls.length > 0) ||
            msg.role === 'tool'
        )
    );

    console.log(`[openAiClient] Envoi de ${filteredMessages.length} messages au modèle ${model} (profondeur tool-call: ${_toolCallDepth})`,
        filteredMessages.map(m => ({ role: m.role, contentLength: m.content?.length || 0 })));

    // Avertir si le contexte estimé approche/dépasse la limite configurée (IAassistantContextLimit).
    // Utile notamment quand le function calling s'enchaîne et gonfle l'historique (résultats d'outils volumineux).
    const contextLimit = Number((await getAiParams()).contextTokenLimit) || 0;
    if (contextLimit > 0) {
        const estimatedTokens = estimateTokens(filteredMessages);
        const ratio = estimatedTokens / contextLimit;
        if (ratio >= 0.8) {
            console.warn(`[openAiClient] Contexte estimé à ${estimatedTokens} tokens (~${Math.round(ratio * 100)}% de la limite de ${contextLimit}).`);
            onWarning?.({ type: 'context_limit', estimatedTokens, limit: contextLimit, ratio, toolCallDepth: _toolCallDepth });
        }
    }

    // Gestion des tools (function calling)
    // seulement si option activée et useTools = true
    const effectiveUseTools = useTools && (await getAiParams()).toolCalling;
    const resolvedTools = tools || (effectiveUseTools ? await listerDefinitionsOutils() : null);

    // Une chaîne d'outils en cours (@see toolChains.js) restreint les outils de cette requête uniquement.
    const politiqueChaine = politiqueEtape(_chaine);

    const requestBody = buildRequestBody({
        messages: filteredMessages,
        model,
        modelArgs,
        resolvedTools: politiqueChaine?.tools ?? resolvedTools,
        toolChoice: politiqueChaine?.toolChoice ?? toolChoice
    });

    console.log("[openAiClient] Requête construite :", requestBody);

    try { // Appel réseau vers l'API OpenAI/Ollama
        const data = await fetchChatCompletion(requestBody, apiUrl, signal, (await getAiParams()).apiKey);

        let responseMessage;

        if (effectiveStream) {
            // Si aucun callback n'est fourni, on renvoie le ReadableStream brut pour un traitement manuel par l'appelant
            if (!onChunk) {
                return data;
            }
            // On consomme le flux SSE en direct, en notifiant onChunk à chaque fragment reçu
            responseMessage = await consumeStream(data, onChunk);
            // On notifie l'appelant de la raison d'arrêt (utile pour diagnostiquer une réponse vide/tronquée)
            onChunk({ finishReason: responseMessage._finishReason });
        } else {
            if (!data?.choices?.[0]?.message) {
                throw new Error("Réponse de l'API invalide : aucun message trouvé dans la réponse.");
            }
            responseMessage = data.choices[0].message;
            const finishReason = data.choices[0].finish_reason;
            if (finishReason === 'length') {
                console.warn('[openAiClient] Le modèle a été interrompu par la limite de tokens (max_tokens atteint) avant de terminer sa réponse.');
            }
        }

        recordAiMetrics({ usage: _chaine?.nom || chaineInitiale?.nom || 'conversation', tokensIn: estimateTokens(filteredMessages), tokensOut: estimateTokens([responseMessage]), toolCalls: (responseMessage.tool_calls || []).map(tc => tc.function?.name) });

        // Gestion du function/tool calling : si le modèle demande à appeler une ou plusieurs fonctions
        // le LLM peut en effet renvoyer un message assistant avec un ou plusieurs tool_calls, qu'il faut exécuter et renvoyer au modèle pour obtenir la réponse finale.
        if (responseMessage.tool_calls && responseMessage.tool_calls.length > 0) {
            console.log(`[openAiClient] Function calls reçus:`, responseMessage.tool_calls.map(tc => ({ name: tc.function?.name, args: tc.function?.arguments })));

            if (_toolCallDepth >= (await getAiParams()).MAX_TOOL_CALL_DEPTH) {
                console.warn(`[openAiClient] Profondeur maximale de function calling atteinte (${(await getAiParams()).MAX_TOOL_CALL_DEPTH}), arrêt de la boucle.`);
                return responseMessage.content || "Désolé, je n'ai pas pu terminer cette action après plusieurs tentatives d'appel de fonctions.";
            }

            const { messages: updatedMessages, chaine, progres, suiteEnAttente } = await handleToolCalls(responseMessage, filteredMessages, onToolCall, executeToolCall, _chaine, signal);

            // On relance un appel avec les résultats des fonctions pour obtenir la réponse finale du modèle
            console.log(`[openAiClient] Re-envoi du contexte avec résultats des fonctions...`);
            return await openAiClient({
                messages: updatedMessages,
                model,
                maxTokens,
                temperature,
                topP,
                frequencyPenalty,
                presencePenalty,
                stop,
                stream,
                responseFormat,
                seed,
                tools: resolvedTools,
                toolChoice,
                useTools,
                reasoningEffort,
                onChunk,
                onToolCall,
                onWarning,
                executeToolCall,
                // Une étape de chaîne menée à terme ne compte pas : seules les tentatives refusées ou hors chaîne consomment la profondeur.
                _toolCallDepth: _toolCallDepth + (progres ? 0 : 1),
                _chaine: chaine,
                _suite: suiteEnAttente || _suite,
                signal
            });
        }

        // Le modèle a fini de répondre à la chaîne précédente (sa synthèse est dans le contexte) : la chaîne en attente démarre.
        if (_suite && !_chaine) {
            console.log(`[openAiClient] Démarrage de la chaîne suivante : ${_suite.chaine}`);
            const { messages: messagesSuite, chaine, suiteEnAttente } = await handleToolCalls(
                messageAppelChaine({ nom: _suite.chaine, entree: _suite.entree }),
                [...filteredMessages, ...(responseMessage.content ? [{ role: 'assistant', content: responseMessage.content }] : [])],
                onToolCall, executeToolCall, null, signal
            );
            return await openAiClient({
                messages: messagesSuite,
                model, maxTokens, temperature, topP, frequencyPenalty, presencePenalty, stop, stream, responseFormat, seed,
                tools: resolvedTools, toolChoice, useTools, reasoningEffort, onChunk, onToolCall, onWarning, executeToolCall,
                _toolCallDepth,
                _chaine: chaine,
                _suite: suiteEnAttente,
                signal
            });
        }

        // Chaîne en cours mais réponse sans tool call (tool_choice ignoré par certains serveurs) : on relance
        // le modèle en lui rappelant l'outil attendu, au lieu de laisser la chaîne s'arrêter en silence.
        const etapeAttendue = etapeCourante(_chaine);
        if (etapeAttendue && (_chaine.relances ?? 0) < 2) {
            _chaine.relances = (_chaine.relances ?? 0) + 1;
            const attendus = etapeAttendue.outils.map(nomOutilEtape).join(', ');
            console.warn(`[openAiClient] Réponse sans tool call pendant la chaîne ${_chaine.nom} : relance (${_chaine.relances}/2), outil attendu : ${attendus}.`);
            return await openAiClient({
                messages: [
                    ...filteredMessages,
                    ...(responseMessage.content ? [{ role: 'assistant', content: responseMessage.content }] : []),
                    { role: 'user', content: `Tu dois appeler maintenant ${attendus} (obligatoire, aucune réponse en texte).` }
                ],
                model, maxTokens, temperature, topP, frequencyPenalty, presencePenalty, stop, stream, responseFormat, seed,
                tools: resolvedTools, toolChoice, useTools, reasoningEffort, onChunk, onToolCall, onWarning, executeToolCall,
                _toolCallDepth: _toolCallDepth + 1,
                _chaine,
                signal
            });
        }

        return responseMessage.content;

    } catch (error) {
        console.error("[openAiClient] Erreur lors de l'appel OpenAI :", error.message || error);
        console.error("[openAiClient] Stack :", error.stack);
        console.error("[openAiClient] Vérifiez que le serveur est accessible sur :", apiUrl);
        throw error;
    }
}

/**
 * ---------------------------------------------------------------------------------------
 * Fonctions support
 */

/**
 * Estimation grossière (mais suffisante pour un avertissement) du nombre de tokens
 * représentés par une liste de messages : ~4 caractères par token, tous champs textuels
 * confondus (contenu, raisonnement, arguments/résultats des tool_calls).
 * @param {Array} messages
 * @returns {number} Nombre de tokens estimé.
 */
function estimateTokens(messages) {
    let charCount = 0;
    // Estimation grossière du coût en tokens d'une image jointe (format 'image_url'), la plupart
    // des modèles vision consommant plusieurs centaines de tokens par image selon sa résolution.
    const ESTIMATED_TOKENS_PER_IMAGE = 500;
    for (const msg of messages) {
        if (typeof msg?.content === 'string') {
            charCount += msg.content.length;
        } else if (Array.isArray(msg?.content)) {
            for (const part of msg.content) {
                if (part?.type === 'text' && typeof part.text === 'string') charCount += part.text.length;
                else if (part?.type === 'image_url') charCount += ESTIMATED_TOKENS_PER_IMAGE * 4; // *4 pour rester homogène avec la division /4 ci-dessous
            }
        }
        if (Array.isArray(msg?.tool_calls)) {
            for (const tc of msg.tool_calls) {
                charCount += tc.function?.name?.length || 0;
                charCount += tc.function?.arguments?.length || 0;
            }
        }
    }
    return Math.ceil(charCount / 4);
}

/**
 * Lit un ReadableStream SSE (Server-Sent Events) renvoyé par l'API en mode streaming,
 * accumule le contenu, le "raisonnement" (reasoning_content / reasoning, exposé par
 * certains modèles type "thinking") et les tool_calls fragmentés, tout en notifiant
 * `onChunk` en temps réel à chaque fragment de texte reçu.
 *
 * @param {ReadableStream} stream - Le corps de la réponse HTTP (response.body).
 * @param {(chunk: {contentDelta?: string, reasoningDelta?: string}) => void} onChunk - Callback appelé à chaque fragment.
 * @returns {Promise<object>} Le message assistant reconstitué : { role, content, reasoning_content, tool_calls }
 */
async function consumeStream(stream, onChunk) {
    const reader = stream.getReader(); // le getReader() permet de lire le flux en chunks (Uint8Array)
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let contentAcc = '';     // Accumulation du contenu complet de la réponse
    let reasoningAcc = '';   // Accumulation du "raisonnement" complet (reasoning_content / reasoning)
    let finishReason = null; // raison d'arrêt renvoyée par le serveur : 'stop', 'length' (tokens épuisés), 'tool_calls', 'content_filter', etc.
    let streamError = null; // erreur explicite envoyée par le serveur en cours de flux (ex: dépassement de la taille de contexte)
    const toolCallsAcc = []; // indexé par la position (index) fournie par l'API

    const processLine = (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') return;

        let json;
        try {
            json = JSON.parse(payload);
        } catch (e) {
            console.warn('[consumeStream] Impossible de parser un chunk SSE :', payload);
            return;
        }

        // Certains serveurs (llama.cpp, LM Studio...) renvoient une erreur (ex: dépassement de la taille de
        // contexte) sous forme d'un événement SSE dédié (`{"error": {...}}`) plutôt qu'un statut HTTP non-200,
        // notamment lorsque l'erreur survient après le début du streaming. Sans cette détection, l'événement
        // était silencieusement ignoré (pas de `choices`) et l'appelant ne recevait qu'un flux vide.
        if (json?.error) {
            streamError = json.error.message || JSON.stringify(json.error);
            console.error('[consumeStream] Erreur renvoyée par le serveur en cours de flux :', json.error);
            return;
        }

        if (json?.choices?.[0]?.finish_reason) {
            finishReason = json.choices[0].finish_reason;
        }

        const delta = json?.choices?.[0]?.delta;
        if (!delta) return;

        // Contenu "normal" de la réponse
        if (typeof delta.content === 'string' && delta.content.length > 0) {
            contentAcc += delta.content;
            onChunk({ contentDelta: delta.content });
        }

        // Raisonnement / "thinking" (nom de champ variable selon les serveurs : reasoning_content, reasoning)
        const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
            reasoningAcc += reasoningDelta;
            onChunk({ reasoningDelta });
        }

        // Accumulation des tool_calls fragmentés (envoyés morceau par morceau)
        if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (!toolCallsAcc[idx]) {
                    toolCallsAcc[idx] = { id: tc.id, type: tc.type || 'function', function: { name: '', arguments: '' } };
                }
                if (tc.id) toolCallsAcc[idx].id = tc.id;
                if (tc.function?.name) toolCallsAcc[idx].function.name += tc.function.name;
                if (tc.function?.arguments) toolCallsAcc[idx].function.arguments += tc.function.arguments;
            }
        }
    };

    // Lecture du flux SSE en continu jusqu'à la fin
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // dernière ligne potentiellement incomplète, conservée pour le prochain chunk

        for (const line of lines) {
            processLine(line);
        }
    }
    // Traiter un éventuel reste dans le buffer
    if (buffer) processLine(buffer);

    // Si le serveur a signalé une erreur explicite en cours de flux (ex: contexte dépassé), on la remonte
    // sous forme d'exception : elle sera affichée telle quelle à l'utilisateur par l'appelant (cf. catch
    // dans discussionClient.js), au lieu d'un message générique "aucune réponse".
    if (streamError) {
        throw new Error(streamError);
    }

    if (finishReason === 'length') {
        console.warn('[consumeStream] Le modèle a été interrompu par la limite de tokens (max_tokens atteint) avant de terminer sa réponse.');
    } else if (finishReason && finishReason !== 'stop' && finishReason !== 'tool_calls') {
        console.warn(`[consumeStream] Arrêt inhabituel du flux, finish_reason = "${finishReason}"`);
    }

    return {
        role: 'assistant', // Le rôle du message final renvoyé au modèle est toujours "assistant"
        content: contentAcc || null,
        ...(reasoningAcc && { reasoning_content: reasoningAcc }),
        ...(toolCallsAcc.length > 0 && { tool_calls: toolCallsAcc.filter(Boolean) }),
        _finishReason: finishReason
    };
}


/**
 * Construit le corps de la requête (snake_case) attendu par l'API OpenAI/Ollama
 * à partir des paramètres "camelCase" de openAiClient.
 */
function buildRequestBody({
    messages,
    model,
    modelArgs,
    resolvedTools,
    toolChoice
}) {
    const requestBody = {
        model,
        messages,
        ...modelArgs,
    };

    if (resolvedTools && resolvedTools.length > 0) {
        requestBody.tools = resolvedTools;
        if (toolChoice && typeof toolChoice === 'object') {
            // Certains serveurs (LM Studio) n'acceptent que none/auto/required : on restreint les outils
            // à la fonction ciblée et on force un appel d'outil.
            const nom = toolChoice.function?.name;
            const cibles = nom ? resolvedTools.filter(t => t.function?.name === nom) : [];
            if (cibles.length > 0) requestBody.tools = cibles;
            requestBody.tool_choice = "required";
        } else {
            requestBody.tool_choice = toolChoice || "auto";
        }
    }

    return requestBody;
}

/**
 * Effectue l'appel réseau vers l'API de chat completions et gère les erreurs HTTP.
 * Renvoie soit le ReadableStream (si `requestBody.stream` est vrai), soit le JSON parsé de la réponse.
 */
async function fetchChatCompletion(requestBody, apiUrl, signal, apiKey) {
    console.log("[openAiClient] Tentative de connexion à :", `${apiUrl}/chat/completions`);

    const fetchOptions = {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            // Ajouter l'API key seulement si elle existe (certains serveurs locaux n'en ont besoin)
            ...(apiKey && { 'Authorization': `Bearer ${apiKey}` }),
        },
        body: JSON.stringify(requestBody),
        ...(signal && { signal })
    };

    const response = await fetch(`${apiUrl}/chat/completions`, fetchOptions);

    if (!response.ok) {
        let errorMessage = `Erreur API ${response.status}`;
        try {
            const rawBody = await response.text();
            console.error(`[openAiClient] Corps de l'erreur API ${response.status} :`, rawBody);
            try {
                const errorData = JSON.parse(rawBody);
                const err = errorData.error;
                const detail = (typeof err === 'string' ? err : err?.message) || errorData.message;
                errorMessage = detail ? `${errorMessage} : ${detail}` : errorMessage;
            } catch (e) {
                if (rawBody) errorMessage = `${errorMessage} : ${rawBody.slice(0, 500)}`;
            }
        } catch (e) {
            // Si la réponse n'est pas du JSON (ex: erreur HTML du serveur), on garde le message par défaut
        }
        throw new Error(errorMessage);
    }

    if (requestBody.stream) {
        return response.body; // Retourne un ReadableStream à traiter par l'appelant
    }

    return await response.json();
}


/**
 * Remplace récursivement tout tableau `images` (data URL, @see resolvePdfAttachment dans
 * pdfAttachmentHelper.js) par un simple décompte dans le texte JSON du résultat : les data URL
 * elles-mêmes sont de toute façon rejointes séparément en parts `image_url` (@see buildToolResultContent),
 * inutile de les dupliquer en texte brut (coûteux en tokens).
 * @param {*} value
 * @returns {*}
 */
function omitImagesFromToolResult(value) {
    if (Array.isArray(value)) return value.map(omitImagesFromToolResult);
    if (value && typeof value === 'object') {
        const clone = {};
        for (const [key, val] of Object.entries(value)) {
            clone[key] = (key === 'images' && Array.isArray(val))
                ? `[${val.length} page(s) illisible(s) rendue(s) en image(s), jointe(s) ci-dessous]`
                : omitImagesFromToolResult(val);
        }
        return clone;
    }
    return value;
}

/**
 * Parcourt récursivement un résultat de tool call et regroupe chaque tableau `images` (data URL,
 * @see resolvePdfAttachment dans pdfAttachmentHelper.js) rencontré avec un libellé (nom du
 * document si disponible).
 * @param {*} value
 * @param {Array<{label: string, images: string[]}>} [groups]
 * @returns {Array<{label: string, images: string[]}>}
 */
function collectImageGroupsFromToolResult(value, groups = []) {
    if (Array.isArray(value)) {
        value.forEach(item => collectImageGroupsFromToolResult(item, groups));
        return groups;
    }
    if (value && typeof value === 'object') {
        if (Array.isArray(value.images) && value.images.length > 0) {
            groups.push({ label: value.name || value.fileId || value.url || 'document', images: value.images });
        }
        for (const [key, val] of Object.entries(value)) {
            if (key !== 'images') collectImageGroupsFromToolResult(val, groups);
        }
    }
    return groups;
}

/**
 * Construit le contenu d'un message "tool" : une simple chaîne JSON si le résultat ne contient
 * aucune image, ou un tableau de parts au même format "vision" qu'une pièce jointe utilisateur
 * (@see buildUserMessageContent dans discussionClient.js) sinon, pour que le modèle reçoive les
 * images (pages de pdf illisibles rendues en image) directement dans la réponse de l'outil plutôt
 * que via un message séparé.
 * @param {*} fnResult
 * @returns {string|Array}
 */
function buildToolResultContent(fnResult) {
    const textContent = typeof fnResult === 'string' ? fnResult : JSON.stringify(omitImagesFromToolResult(fnResult));
    const imageGroups = typeof fnResult === 'string' ? [] : collectImageGroupsFromToolResult(fnResult);
    if (imageGroups.length === 0) return textContent;

    return [
        { type: 'text', text: textContent },
        ...imageGroups.flatMap(group => [
            { type: 'text', text: `— ${group.label} —` },
            ...group.images.map(dataUrl => ({ type: 'image_url', image_url: { url: dataUrl } }))
        ])
    ];
}

/**
 * Compte les échecs dans le résultat d'un outil : objet ou éléments de tableau portant `success: false` ou un champ `error`.
 */
function compterEchecs(resultat) {
    const elements = Array.isArray(resultat) ? resultat : [resultat];
    return elements.filter(r => r && typeof r === 'object' && (r.success === false || r.error)).length;
}

/**
 * Un échec noyé dans un JSON est trop discret : le modèle annonce parfois un succès malgré tout.
 * On l'encadre donc d'un avertissement explicite, pour tous les outils.
 */
function signalerEchecs(fnName, resultat) {
    const echecs = compterEchecs(resultat);
    if (!echecs) return resultat;
    return {
        AVERTISSEMENT: `ÉCHEC de ${fnName} (${echecs} erreur(s) dans le résultat ci-dessous). Ne dis PAS à l'utilisateur que l'action est réussie ; informe-le de l'échec et de sa cause. Ne relance pas sans qu'il le demande, sauf si la cause est une erreur de ta part (ex. argument invalide).`,
        resultat
    };
}

/**
 * Exécute les function calls demandés par le modèle et construit la liste de messages
 * mise à jour (historique + message assistant contenant les tool_calls + résultats des fonctions).
 * @param {object} responseMessage - Le message renvoyé par le modèle, contenant `tool_calls`.
 * @param {Array} messages - L'historique des messages envoyé lors de l'appel initial.
 * @param {(event: object) => void} [onToolCall] - Callback de feedback appelé à chaque étape (start/success/error).
 * @param {(name: string, args: object) => Promise<*>} [executeToolCall] - Exécuteur des fonctions. Par
 * défaut, exécute localement via availableFunctions (voir callableFunctions.js).
 * @param {object|null} [chaineEnCours] - État de la chaîne d'outils en cours (@see toolChains.js).
 * @param {AbortSignal} [signal] - Interrompt l'enchaînement des étapes mécaniques d'une chaîne.
 * @returns {Promise<{messages: Array, chaine: object|null, progres: boolean}>} Les messages mis à jour, prêts à être
 * renvoyés au modèle, l'état de la chaîne, et si une chaîne a démarré ou avancé d'une étape.
 */
async function handleToolCalls(responseMessage, messages, onToolCall, executeToolCall, chaineEnCours = null, signal = null) {
    const runTool = executeToolCall || ((name, args) => {
        if (!availableFunctions[name]) throw new Error(`fonction inconnue "${name}"`);
        return availableFunctions[name].execute(args);
    });

    const updatedMessages = [...messages, responseMessage];
    let chaine = chaineEnCours;
    let progres = false;
    let suiteEnAttente = null; // chaîne à démarrer une fois la réponse du modèle à la chaîne terminée (@see toolChains.js poursuivreChaine)

    // Réponse renvoyée telle quelle au modèle, sans exécuter l'appel (démarrage de chaîne, refus).
    const repondreSansExecuter = (toolCall, fnArgs, contenu, status = 'success') => {
        const fnName = toolCall.function?.name;
        onToolCall?.({ id: toolCall.id, name: fnName, args: fnArgs, status, [status === 'error' ? 'error' : 'result']: contenu });
        updatedMessages.push({ role: "tool", tool_call_id: toolCall.id, name: fnName, content: buildToolResultContent(contenu) });
    };

    for (const toolCall of responseMessage.tool_calls) {
        const fnName = toolCall.function?.name;
        let fnArgs = {};
        let argumentsParseError = null;
        try {
            const rawArguments = toolCall.function?.arguments;
            fnArgs = rawArguments ? JSON.parse(rawArguments) : {};
            console.log(`[handleToolCalls] Parsing arguments pour ${fnName}:`, fnArgs);
        } catch (e) {
            console.error("[handleToolCalls] Impossible de parser les arguments de la fonction :", toolCall.function?.arguments, e);
            argumentsParseError = e;
        }

        onToolCall?.({ id: toolCall.id, name: fnName, args: fnArgs, status: 'start' });

        let fnResult;
        let suiteChaine = null; // consigne de l'étape suivante d'une chaîne, ajoutée au résultat de l'outil
        try {
            // Ne pas exécuter la fonction avec des arguments vides à la place de ceux, illisibles, du modèle :
            // l'erreur lui est renvoyée pour qu'il refasse l'appel avec un JSON valide.
            if (argumentsParseError) throw new Error(`arguments JSON invalides (${argumentsParseError.message}), refais l'appel avec un JSON valide`);
            if (estChaine(fnName)) {
                const demarrage = await demarrerChaine(fnName, fnArgs, runTool, onToolCall, signal);
                chaine = demarrage.chaine;
                suiteEnAttente = demarrage.suiteEnAttente || suiteEnAttente;
                progres = true;
                repondreSansExecuter(toolCall, fnArgs, demarrage.contenu);
                continue;
            }

            if (viseEtapeCourante(chaine, fnName)) {
                const appel = await traiterAppelEtape(chaine, fnName, fnArgs, runTool, onToolCall, signal);
                chaine = appel.chaine;
                if (appel.refus) {
                    console.warn(`[handleToolCalls] Appel de ${fnName} refusé :`, appel.refus);
                    repondreSansExecuter(toolCall, fnArgs, appel.refus, 'error');
                    continue;
                }
                fnResult = appel.resultat;
                suiteChaine = appel.suite;
                suiteEnAttente = appel.suiteEnAttente || suiteEnAttente;
                progres ||= appel.progres;
            } else {
                // Un outil `interne` n'est utilisable que dans l'étape de chaîne qui l'expose : hors de cette étape (ex. appel
                // prématuré, le modèle l'ayant vu cité dans le prompt), l'exécuter court-circuiterait la chaîne.
                if (availableFunctions[fnName]?.interne) throw new Error(`"${fnName}" ne peut pas être appelé maintenant : suis les consignes de l'étape en cours.`);
                console.log(`[handleToolCalls] Exécution de ${fnName}...`);
                fnResult = await runTool(fnName, fnArgs);
            }
            console.log(`[handleToolCalls] Résultat de ${fnName}:`, fnResult);

            onToolCall?.({ id: toolCall.id, name: fnName, args: fnArgs, status: 'success', result: fnResult });
        } catch (e) {
            fnResult = `Erreur lors de l'exécution de la fonction ${fnName} : ${e.message || e}`;
            console.error(`[handleToolCalls] Erreur:`, fnResult);
            onToolCall?.({ id: toolCall.id, name: fnName, args: fnArgs, status: 'error', error: fnResult });
        }

        const resultatSignale = signalerEchecs(fnName, fnResult);
        updatedMessages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            name: fnName,
            content: buildToolResultContent(suiteChaine ? { resultat: resultatSignale, suiteDeLaChaine: suiteChaine } : resultatSignale)
        });
    }

    return { messages: updatedMessages, chaine, progres, suiteEnAttente };
}

// Les réglages du chat restent indépendants de ceux de la synthèse.
// Un flux interrompu, un raisonnement seul ou une sortie coupée ne remplacent jamais le cache.
async function requestCopilotSummary({ model, content, copilot, signal }) {
    const params = await getAiParams();
    if (!isLocalAiServer(params.baseUrl) || params.baseUrl !== copilot.server) throw new Error("profil local modifié");
    const lmStudio = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):1234\/v1$/i.test(params.baseUrl);
    const maxTokens = lmStudio ? 8192 : params.maxTokensOutput;
    let finish, thinking = false;
    const run = reasoningEffort => openAiClient({
        messages: [{ role: "system", content: copilot.prompt }, { role: "user", content }],
        model, localOnly: true, expectedServer: params.baseUrl, useTools: false,
        temperature: 0.15, maxTokens, reasoningEffort, signal,
        onChunk: chunk => {
            if (chunk.finishReason) finish = chunk.finishReason;
            if (chunk.reasoningDelta) thinking = true;
        }
    });
    let text;
    try {
        text = await run("none");
    } catch (e) {
        signal.throwIfAborted();
        // Un seul essai de compatibilité, uniquement pour un paramètre explicitement refusé.
        if (!e.unsupportedReasoning) throw e;
        finish = undefined;
        thinking = false;
        text = await run("auto");
    }
    signal.throwIfAborted();
    if (finish === "stop" && text?.trim()) return { text: text.trim() };

    // Le moteur de LM Studio peut encore consommer le budget en raisonnement.
    // Demander une nouvelle réponse directe sans historique, sans outil et sans stockage.
    if (lmStudio && (finish === "length" || (finish === "stop" && thinking))) {
        const active = await getAiParams();
        signal.throwIfAborted();
        if (active.baseUrl !== params.baseUrl || active.preferredModel !== params.preferredModel) throw new Error("profil modifié");
        const body = {
            model, input: content, system_prompt: copilot.prompt, stream: false,
            reasoning: "off", max_output_tokens: maxTokens, temperature: 0.15, integrations: [], store: false
        };
        const endpoint = new URL("/api/v1/chat", active.baseUrl);
        const { output, stats } = await fetchChatCompletion(body, endpoint, signal, active.apiKey, true);
        signal.throwIfAborted();
        const tokens = stats?.total_output_tokens;
        if (Number.isInteger(tokens) && tokens > 0 && tokens < maxTokens && output?.length === 1 &&
            output[0].type === "message" && typeof output[0].content === "string" && output[0].content.trim()) {
            return { text: output[0].content.trim() };
        }
    }
    if (!finish) return { error: "Flux interrompu avant confirmation de fin. Relancez l’analyse." };
    if (finish === "length") return { error: thinking && !text?.trim()
        ? "Le modèle a épuisé sa sortie en raisonnement, sans produire de synthèse."
        : "Synthèse coupée à la limite de sortie du modèle. Essayez un prompt plus court." };
    if (finish === "stop") return { error: "Le modèle n’a fourni aucun texte de synthèse." };
    return { error: "Le modèle a interrompu la synthèse sans la terminer." };
}
