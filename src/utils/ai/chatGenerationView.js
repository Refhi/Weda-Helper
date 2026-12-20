/**
 * @file chatGenerationView.js
 * @description Fonctions pures d'affichage des événements de génération du chat (appels d'outils, réponses vides),
 * indépendantes de l'état du widget : extraites de discussionClient.js pour l'alléger.
 */

/**
 * Compte récursivement les data URL trouvées dans les tableaux `images` d'un résultat de tool
 * call (@see resolvePdfAttachment, pdfAttachmentHelper.js), pour afficher une puce 🖼️ par image
 * sur la bulle de résultat, comme pour une pièce jointe envoyée par l'utilisateur.
 * @param {*} value
 * @returns {number}
 */
function countImagesInResult(value) {
    if (Array.isArray(value)) return value.reduce((total, item) => total + countImagesInResult(item), 0);
    if (value && typeof value === 'object') {
        if (Array.isArray(value.images)) return value.images.length;
        return Object.values(value).reduce((total, item) => total + countImagesInResult(item), 0);
    }
    return 0;
}

/**
 * Ajoute à la bulle une liste de lignes lisibles produites par `formater`, fonction du registre
 * (`afficherArguments` pour les arguments, `afficherResultat` pour le résultat, ex. calculerVolumeAlcoolPur) :
 * les valeurs saisies par le modèle, et ce qu'il en a obtenu, restent ainsi vérifiables d'un coup d'œil.
 */
function ajouterLignesVisibles(bubble, formater, valeur) {
    if (typeof formater !== 'function') return;
    const liste = document.createElement('ul');
    for (const ligne of formater(valeur ?? {})) {
        const item = document.createElement('li');
        item.textContent = ligne;
        liste.appendChild(item);
    }
    bubble.appendChild(liste);
}

/**
 * Explication affichée quand le modèle s'arrête sans produire de réponse finale.
 * @param {string|null} finishReason - finish_reason renvoyé par le serveur, le cas échéant.
 * @returns {string}
 */
function describeEmptyResponseReason(finishReason) {
    if (finishReason === 'length') {
        return "la limite de tokens (maxTokens) a été atteinte avant la fin de sa réflexion — augmentez maxTokens ou raccourcissez le prompt système/l'historique.";
    } else if (finishReason === 'content_filter') {
        return "la réponse a été bloquée par un filtre de contenu côté serveur.";
    } else if (finishReason) {
        return `le serveur a renvoyé un arrêt inhabituel (finish_reason "${finishReason}"), consultez les logs du serveur hébergeant le LLM pour plus de détails.`;
    } else {
        return "aucune raison d'arrêt n'a été transmise par le serveur (connexion interrompue ?), consultez les logs du serveur hébergeant le LLM pour plus de détails.";
    }
}
