/**
 * @file pdfParserAIExtraction.js
 * @description Complète via l'assistant IA local les champs du PDF Parser (@see features/pdf/pdfParser.js)
 * restés vides après l'analyse regex. L'appel se fait via le chat IA visible (@see discussionClient.js
 * whenChatApiReady/publishChatApi) : un prompt est envoyé "comme si l'utilisateur l'avait tapé",
 * donnant à l'utilisateur la visibilité sur la requête et la réponse, et la réponse attendue est un
 * appel de fonction dédié (renseignerChampsPdfParser, @see callableFunctions.js) plutôt qu'un texte JSON
 * à parser nous-mêmes.
 */

// Champs du PDF Parser éligibles à un complément IA : clé dans extractedData, description utilisée
// dans le prompt, et test de "valeur manquante" déclenchant la tentative.
const PDF_PARSER_AI_FIELDS = [
    { key: 'documentDate', missing: v => !v },
    { key: 'dateOfBirth', missing: v => !v },
    { key: 'nameMatches', missing: v => !v || v.length === 0 },
    { key: 'documentCommentaire', missing: v => !v }
];

// Champs supplémentaires confiés à l'IA lorsque l'option PdfParserAutoAIFullMode est activée. Dans ce mode,
// tous les champs de PDF_PARSER_AI_FIELDS et de cette liste sont systématiquement demandés au modèle, et leur
// valeur remplace celle de l'analyse par mots-clés/regex (jamais conservée en repli : un champ que l'IA ne renseigne
// pas reste vide). Seule aide : la liste des classifications réellement disponibles dans Weda
// (@see features/pdf/pdfParser.js initDocumentTypes, passée en paramètre par l'appelant).
const PDF_PARSER_AI_FULL_MODE_FIELDS = [
    { key: 'documentTitle' },
    { key: 'destinationClass' },
    { key: 'documentType' }
];

// Délai maximum d'attente de la disponibilité du client de chat (désactivé ou non encore chargé) avant d'abandonner
// (@see prepareChatApi). L'attente du résultat d'une demande n'a plus de délai propre : le moteur du chat l'abandonne
// lui-même sur blocage ('stalled', @see offscreenChatEngine.js option IAassistantStallTimeout) et le signale toujours à l'appelant.
const PDF_PARSER_AI_TIMEOUT_MS = 120000;
// Timeout court utilisé quand le mode complet (PdfParserAutoAIFullMode) est activé :
// on souhaite échouer rapidement si l'IA n'est pas disponible.
const PDF_PARSER_AI_QUICK_TIMEOUT_MS = 1000;

// Demandes IA en cours du PDF Parser (@see runChainRequest), pour pouvoir les annuler (@see cancelPendingAIExtraction).
const cancellableAiRequests = new Set();

/**
 * Interrompt l'analyse IA en cours (ex : changement de courrier) : annule les demandes en cours ou en file d'attente,
 * dont l'attente échoue alors avec une AbortError, distincte d'un échec ordinaire pour que rien ne soit mis en cache
 * (@see handleDataExtraction). Retire aussi les verrous "_processing" des échanges sécurisés, ce qui rend périmée
 * l'analyse en cours (@see runEchangesProcessing).
 */
function cancelPendingAIExtraction() {
    Object.keys(sessionStorage).filter(key => key.endsWith('_processing')).forEach(key => sessionStorage.removeItem(key));
    for (const request of cancellableAiRequests) request.cancel();
}

/**
 * Envoie la demande (@see buildChainLauncher) et attend son statut final : la promesse ne reste jamais en suspens
 * (@see sendAiRequest). Une annulation (@see cancelPendingAIExtraction) se traduit par une AbortError.
 * @param {function(): {promise: Promise<object>, cancel: function(): void}} launchRequest
 * @returns {Promise<object>} Le statut final : { status, result, error... }. À l'appelant de traiter les statuts autres que 'success'.
 */
async function runChainRequest(launchRequest) {
    const request = launchRequest();
    cancellableAiRequests.add(request);
    try {
        const outcome = await request.promise;
        if (outcome.status === 'aborted') throw new DOMException('Analyse IA interrompue', 'AbortError');
        return outcome;
    } finally {
        cancellableAiRequests.delete(request);
    }
}

/**
 * Tente de compléter, via l'assistant IA local, les champs non trouvés par l'analyse regex dans
 * `extractedData`. Échoue silencieusement (log uniquement) si l'option est désactivée, le chat IA
 * indisponible, ou la fonction jamais appelée : le PDF Parser continue alors normalement avec les
 * seules données regex.
 * @param {object} extractedData - Données déjà extraites, utilisées pour déterminer les champs manquants (non modifié).
 * @param {string} fullText - Texte complet du PDF, envoyé au modèle si suffisamment lisible.
 * @param {string|null} urlPDF - URL du PDF (@see extractBasePdfData), relue page par page pour envoyer
 * en images (@see discussionClient.js request) les pages dont le texte est absent
 * ou illisible (PDF scanné, police non standard...).
 * @param {string[]|null} [possibleDocumentTypes] - Valeurs de classification réellement disponibles dans
 * Weda (@see features/pdf/pdfParser.js initDocumentTypes), récupérées par l'appelant au moment de l'appel.
 * Utilisée uniquement en mode complet (PdfParserAutoAIFullMode), pour contraindre le champ documentType.
 * @param {{pdfText?: string|null, messageBody?: string|null}} [aiSources] - Texte du PDF et corps du message
 * (échanges sécurisés) séparés : la lisibilité du PDF est évaluée indépendamment du corps du message.
 * @returns {Promise<object>} Les champs complétés par l'IA, objet vide si rien n'a pu être complété.
 */
async function completeExtractedDataWithAI(extractedData, fullText, urlPDF = null, possibleDocumentTypes = null, aiSources = {}) {
    if (!await getOptionPromise('PdfParserAutoAIExtraction')) return {};

    const fullModeEnabled = await getOptionPromise('PdfParserAutoAIFullMode');
    const fieldsToAsk = await listFieldsToAsk(extractedData, fullModeEnabled);
    if (fieldsToAsk.length === 0) return {};

    const chatApi = await prepareChatApi(fullModeEnabled);
    if (!chatApi) return {};

    const sendToChatApi = await buildChainLauncher(chatApi, 'completerDocument', {
        toolName: 'renseignerChampsPdfParser', capture: ['renseignerChampsPdfParser'], fieldsToAsk, fullModeEnabled, fullText, urlPDF, possibleDocumentTypes, messageBody: aiSources.messageBody
    });
    // Mode complet : un champ non renseigné par l'IA est vidé, pour ne pas laisser passer la valeur de l'analyse regex.
    const blankFields = () => fullModeEnabled
        ? Object.fromEntries(fieldsToAsk.map(field => [field.key, field.key === 'nameMatches' ? [] : null]))
        : {};

    let parsedFields;
    try {
        const outcome = await runChainRequest(sendToChatApi);
        if (outcome.status !== 'success') {
            console.warn(`[pdfParserAIExtraction] Échec de la complétion IA (${outcome.status}), poursuite sans ces champs :`, outcome.error);
            return blankFields();
        }
        parsedFields = outcome.result.args;
    } catch (error) {
        if (error.name === 'AbortError') throw error;
        console.warn('[pdfParserAIExtraction] Échec de la complétion IA, poursuite sans ces champs :', error.message || error);
        return blankFields();
    }

    const completedFields = blankFields();
    for (const field of fieldsToAsk) {
        const value = parsedFields?.[field.key];
        if (value === undefined || value === null || value === '') continue;
        if (field.key === 'nameMatches') {
            completedFields[field.key] = [value].flat();
        } else if (field.key === 'documentCommentaire') {
            // Marque le commentaire comme généré par l'IA, pour distinction visuelle dans le formulaire
            completedFields[field.key] = `[IA] ${value}`;
        } else {
            completedFields[field.key] = value;
        }
    }

    console.log('[pdfParserAIExtraction] Champs complétés par l\'IA :', completedFields);
    return completedFields;
}

/**
 * Compare le document aux antécédents du patient actuellement sélectionné (chaîne verifierAntecedentsDepuisDocument),
 * sans rien modifier : les opérations proposées (format de traiterAntecedentsBatch) sont renvoyées pour être appliquées
 * sur demande de l'utilisateur. À appeler une fois la complétion des champs terminée et le patient sélectionné,
 * car la conversation est réinitialisée.
 * @returns {Promise<Array<object>|null>} opérations proposées (vide : aucune différence), null si la vérification n'a pas eu lieu.
 */
async function checkAntecedentsAgainstDocument(fullText, urlPDF = null, { messageBody = null } = {}) {
    if (!await getOptionPromise('verifierEtMettreAJourAntecedents')) return null;
    if (!await resolveCurrentPatientIdWithWait()) {
        console.warn('[pdfParserAIExtraction] Aucun patient sélectionné, vérification des antécédents ignorée.');
        return null;
    }
    const chatApi = await prepareChatApi(false);
    if (!chatApi) return null;

    const sendToChatApi = await buildChainLauncher(chatApi, 'verifierAntecedentsDepuisDocument', {
        fieldsToAsk: [], fullText, urlPDF, messageBody, capture: ['renseignerAntecedentsDiscordances'],
        instructions: "Compare le document ci-dessous avec les antécédents du patient actuel, sans rien modifier. Suis les consignes de chaque étape : les outils à appeler te seront indiqués au fur et à mesure."
    });
    try {
        const outcome = await runChainRequest(sendToChatApi);
        if (outcome.status !== 'success') {
            console.warn(`[pdfParserAIExtraction] Analyse des antécédents abandonnée (${outcome.status}) :`, outcome.error);
            return 'erreur';
        }
        const operations = operationsAPlatVersBatch(outcome.result.args?.operations);
        console.log('[pdfParserAIExtraction] Opérations proposées sur les antécédents :', operations);
        return operations;
    } catch (error) {
        if (error.name === 'AbortError') throw error;
        console.warn('[pdfParserAIExtraction] Échec de la vérification des antécédents :', error.message || error);
        return 'erreur';
    }
}

/**
 * Bouton "Résumé IA" d'une pièce jointe (@see attachmentAIRename.js) : envoie le document à l'assistant IA avec la
 * même demande que le PDF Parser, mais via la chaîne renommerPieceJointe qui transmet le fileId à renseignerDocument.
 * L'option PdfParserAutoAIExtraction est ignorée (demande explicite de l'utilisateur), PdfParserAutoAIFullMode respectée.
 * Résolue une fois la demande terminée avec succès ; lève une erreur sinon (échec, blocage, file d'attente pleine...).
 * @param {string} fileId
 * @param {string} fullText - Texte extrait du document.
 * @param {string|null} urlPDF - URL du PDF à relire page par page (null pour un contenu texte).
 * @param {string[]|null} possibleDocumentTypes - Classifications autorisées (mode complet uniquement).
 */
async function submitAttachmentToAI(fileId, fullText, urlPDF = null, possibleDocumentTypes = null) {
    const fullModeEnabled = await getOptionPromise('PdfParserAutoAIFullMode');
    // La date de naissance et le nom du patient ne servent pas à renseigner un document : on ne les demande pas.
    const fieldsToAsk = await listFieldsToAsk({}, fullModeEnabled, ['dateOfBirth', 'nameMatches']);
    const chatApi = await prepareChatApi(fullModeEnabled);
    // Demande explicite de l'utilisateur et aucun repli possible : on l'informe (erreur affichée par summarizeAttachment).
    if (!chatApi) throw new Error("Assistant IA indisponible : aucun modèle joignable (vérifiez l'URL et que le serveur est démarré).");

    const sendToChatApi = await buildChainLauncher(chatApi, 'renommerPieceJointe', {
        toolName: 'renseignerDocument', capture: ['renseignerDocument'], fieldsToAsk, fullModeEnabled, fullText, urlPDF, possibleDocumentTypes,
        extraInstructions: `Le fileId du document à renseigner est "${fileId}" : transmets-le à la fonction.`,
        entree: { fileId }
    });
    const outcome = await runChainRequest(sendToChatApi);
    if (outcome.status !== 'success') throw new Error(`L'assistant IA n'a pas renseigné le document (${outcome.status}) : ${outcome.error}`);
    // renseignerDocument signale ses échecs par un champ error dans son résultat, pas par une exception.
    if (outcome.result.result?.error) throw new Error(outcome.result.result.error);
}

/**
 * Champs à demander au modèle : ceux absents de `extractedData` ; en mode complet, tous les champs (la valeur
 * déjà trouvée par l'analyse regex est alors ignorée). `excludedKeys` : champs à ne jamais demander.
 * @returns {Promise<Array<{key: string}>>}
 */
async function listFieldsToAsk(extractedData, fullModeEnabled, excludedKeys = []) {
    const candidates = PDF_PARSER_AI_FIELDS.filter(field => !excludedKeys.includes(field.key));
    if (fullModeEnabled) return candidates.concat(PDF_PARSER_AI_FULL_MODE_FIELDS);
    return candidates.filter(field => field.missing(extractedData[field.key]));
}

/**
 * Renvoie l'API du chat IA prête à recevoir une demande (génération en cours arrêtée, conversation vierge),
 * ou null si l'assistant est désactivé, sans connexion à un modèle, ou indisponible : l'appelant se rabat alors
 * sur l'analyse classique (regex/datamatrix, puis recherche du patient), sans interrompre la manipulation.
 */
async function prepareChatApi(fullModeEnabled) {
    // Assistant IA désactivé : le client de chat n'est jamais publié, inutile d'attendre son timeout.
    if (!await getOptionPromise('enableIAassistant')) {
        console.warn('[pdfParserAIExtraction] Assistant IA désactivé, poursuite sans complétion IA.');
        return null;
    }

    // Aucun serveur/modèle joignable : inutile d'attendre le chat ni le délai du modèle. On renvoie null (même en
    // mode complet) pour que l'appelant se rabatte sur l'analyse classique (regex/datamatrix) sans interrompre la manip.
    if (!await recheckServerAvailability().catch(() => false)) {
        console.warn('[pdfParserAIExtraction] Aucune connexion détectée avec un modèle IA : repli sur l\'analyse classique.');
        return null;
    }

    const waitTimeout = fullModeEnabled ? PDF_PARSER_AI_QUICK_TIMEOUT_MS : PDF_PARSER_AI_TIMEOUT_MS;
    const chatApi = await Promise.race([
        whenChatApiReady(),
        new Promise(resolve => setTimeout(() => resolve(null), waitTimeout))
    ]);
    if (!chatApi) {
        console.warn('[pdfParserAIExtraction] Client de chat IA indisponible (désactivé ou non chargé), repli sur l\'analyse classique.');
        return null;
    }

    // Chaque demande repart d'une conversation vierge (option freshConversation de la demande, @see buildLauncherWithDocument),
    // au moment où elle démarre réellement : sans cela l'historique (et les pièces jointes) des documents précédents
    // resterait dans le contexte envoyé au modèle. Aucun stop()/reset ici : ils tueraient une demande déjà en cours.
    return chatApi;
}

/**
 * Construit le prompt et les pièces jointes de la demande, puis renvoie la fonction qui lance la chaîne d'outils
 * (@see toolChainsDefinitions.js). `entree` est transmise à la chaîne ; `toolName` est l'outil que le modèle doit appeler.
 * @returns {Promise<function(): void>}
 */
async function buildChainLauncher(chatApi, chainName, { toolName, capture, fieldsToAsk, fullModeEnabled, fullText, urlPDF, possibleDocumentTypes, messageBody = null, extraInstructions = '', entree = {}, instructions: customInstructions = null }) {
    const instructions = customInstructions ?? await buildFieldInstructions({ toolName, fieldsToAsk, fullModeEnabled, possibleDocumentTypes, extraInstructions });
    return buildLauncherWithDocument(chatApi, chainName, { instructions, capture, fieldsToAsk, fullText, urlPDF, messageBody, entree });
}

/** Prompt demandant au modèle de renseigner les champs de `fieldsToAsk` via l'outil `toolName`. */
async function buildFieldInstructions({ toolName, fieldsToAsk, fullModeEnabled, possibleDocumentTypes, extraInstructions }) {
    const basePrompt = await getOptionPromise('PdfParserAutoAIExtractionPrompt');
    const fieldDescriptions = await getOptionPromise(fieldsToAsk.map(field => `PdfParserAIDesc_${field.key}`));
    const fieldsDescription = fieldsToAsk.map((field, i) => `- "${field.key}" : ${fieldDescriptions[i]}`).join('\n');
    const categorizationContext = (fullModeEnabled && possibleDocumentTypes?.length)
        ? `\n\nValeurs autorisées pour "documentType" : ${possibleDocumentTypes.join(', ')}.`
        : '';
    const extraContext = extraInstructions ? `\n\n${extraInstructions}` : '';
    return `${basePrompt}${categorizationContext}${extraContext}\n\nPour répondre, appelle OBLIGATOIREMENT la fonction ${toolName}. Les dates DOIVENT être au format JJ/MM/AAAA. Voici les champs à compléter :\n${fieldsDescription}`;
}

/** Joint le document (texte, ou pages en images s'il n'est pas lisible) aux consignes et renvoie la fonction qui lance la chaîne. */
async function buildLauncherWithDocument(chatApi, chainName, { instructions, capture, fieldsToAsk, fullText, urlPDF, messageBody, entree }) {
    // Pages sans texte lisible (PDF scanné, police non standard...) : elles partent en images avec les
    // pages lisibles en texte (@see resolvePdfAttachment), pour laisser le modèle les analyser lui-même.
    let resolvedPdf = null;
    if (urlPDF) {
        try {
            resolvedPdf = await resolvePdfAttachment(urlPDF);
        } catch (error) {
            console.warn('[pdfParserAIExtraction] Lecture page par page du PDF impossible, envoi du texte extrait seul :', error);
        }
    }
    let sendToChatApi;
    if (resolvedPdf?.images.length > 0) {
        const bodyContext = messageBody
            ? `\n\n--- Corps du message accompagnant le PDF ---\n${messageBody}\n--- Fin du corps du message ---`
            : '';
        const attachments = pdfAttachmentsFromResolved(resolvedPdf, 'document.pdf');
        sendToChatApi = () => chatApi.request(instructions + bodyContext, attachments, { chaine: { nom: chainName, entree }, capture, freshConversation: true });
    } else {
        const prompt = `${instructions}\n\n--- Texte du document ---\n${fullText}\n--- Fin du texte du document ---`;
        sendToChatApi = () => chatApi.request(prompt, [], { chaine: { nom: chainName, entree }, capture, freshConversation: true });
    }

    console.log('[pdfParserAIExtraction] Demande à l\'IA, champs :', fieldsToAsk.map(f => f.key));
    return sendToChatApi;
}


