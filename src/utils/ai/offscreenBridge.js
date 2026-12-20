/**
 * @file offscreenBridge.js
 * @description Communication entre un content script et le document offpage (offscreen), relayée
 * par le background (@see background/offscreenHandler.js). Le "cerveau" du chat (historique,
 * appels au modèle) vit désormais dans l'offpage ; ce fichier fournit les primitives d'envoi/
 * réception de messages, ainsi que l'exécution locale des function calls demandés par l'offpage
 * (celles-ci nécessitent le DOM de la page Weda, @see callableFunctions.js).
 */

const CHAT_PORT_NAME = 'wedaHelper-chat';

let chatPort = null;

// Callbacks enregistrés via onOffscreenMessage : conservés ici (et pas seulement attachés au port
// courant) car un nouveau port est créé à chaque reconnexion (@see connectChatPort), notamment
// après la mort du service worker de background (~30s d'inactivité) qui déconnecte tous les ports
// existants. Sans ça, les écouteurs enregistrés avant la reconnexion seraient perdus silencieusement.
const messageListeners = [];

// Callbacks appelés après une (re)connexion réussie, pour permettre à l'appelant (discussionClient)
// de rejouer 'subscribe'/'requestState' : le service worker qui redémarre perd en mémoire
// l'abonnement de cet onglet (@see background/offscreenHandler.js), il faut donc le refaire.
const reconnectListeners = [];

function connectChatPort() {
    const port = chrome.runtime.connect({ name: CHAT_PORT_NAME });
    port.onMessage.addListener((message) => {
        if (message?.type === 'toolCallRequest') executeRequestedToolCall(message);
        for (const callback of messageListeners) callback(message);
    });
    port.onDisconnect.addListener(() => {
        console.warn('[offscreenBridge] Port avec le document offpage déconnecté, reconnexion...');
        chatPort = null;
        // Reconnexion immédiate (plutôt que d'attendre le prochain envoi utilisateur), pour que les
        // onglets restés inactifs se resynchronisent au plus vite après un redémarrage du service worker.
        getOffscreenChatPort();
    });
    return port;
}

/**
 * Ouvre (ou réutilise) le port de communication avec le document offpage, via le background.
 * Répond automatiquement aux demandes d'exécution de fonction ('toolCallRequest') : c'est le
 * seul type de message géré ici de façon générique, indépendamment de toute logique de chat/UI.
 * @returns {chrome.runtime.Port}
 */
function getOffscreenChatPort() {
    if (chatPort) return chatPort;
    chatPort = connectChatPort();
    for (const callback of reconnectListeners) callback();
    return chatPort;
}

/**
 * Envoie un message à l'offpage (le tabId est ajouté automatiquement par le background relais).
 * @param {object} message
 */
function sendOffscreenMessage(message) {
    getOffscreenChatPort().postMessage(message);
}

/**
 * Enregistre un callback appelé à chaque message reçu de l'offpage (chunks de réponse, événements
 * d'appel de fonction, fin de génération, synchronisation d'état...).
 * @param {(message: object) => void} callback
 */
function onOffscreenMessage(callback) {
    getOffscreenChatPort(); // s'assure que le port est ouvert
    messageListeners.push(callback);
}

/**
 * Enregistre un callback appelé juste après chaque (re)connexion du port offpage, y compris la
 * toute première. Utile pour rejouer 'subscribe'/'requestState' après une reconnexion suite à la
 * mort du service worker de background.
 * @param {() => void} callback
 */
function onOffscreenReconnect(callback) {
    reconnectListeners.push(callback);
    // Si le port existe déjà, sa création n'invoquera pas ce nouveau callback : on le fait nous-mêmes
    // pour l'appel initial. Sinon, connectChatPort() l'invoquera (une seule fois) via getOffscreenChatPort().
    if (chatPort) callback();
    else getOffscreenChatPort();
}

/**
 * Exécute localement la fonction demandée par l'offpage (seul le content script a accès au DOM de
 * Weda nécessaire, ex: recoverPatientData) et renvoie le résultat.
 * @param {{callId: string, name: string, args: object}} request
 */
// Intervalle d'envoi des keepalives pour les fonctions longues (doit être nettement inférieur à
// toolCallTimeoutMs (option IAassistantToolCallTimeout, minimum 15 s) côté offscreenChatEngine pour éviter tout risque d'expiration entre deux pings).
const KEEPALIVE_INTERVAL_MS = 10000;

/**
 * Sur le patient 0 (conversation non nominative), les outils nécessitant un patient utilisent celui
 * choisi dans le PDF Parser (@see features/pdf/pdfParser.js addPatientNameDisplay), sinon 0.
 * @returns {string|number}
 */
function getPdfParserPatientId() {
    return document.querySelector('#pdfParserPatientName')?.dataset.patientId || 0;
}

/**
 * Détermine à chaque besoin le patient concerné, dans l'ordre : barre d'adresse, patient en
 * surbrillance dans la grille d'import, patient du résultat HPRIM affiché, patient sélectionné
 * dans le PDF Parser, sinon 0.
 * @returns {string|number}
 */
function resolveCurrentPatientId() {
    return getCurrentPatientId() || getImportGridPatientId() || getHprimPatientId() || getPdfParserPatientId() || 0;
}

/**
 * Sur la page WedaEchanges, le patient du PDF Parser est affiché avec un délai : on l'attend
 * jusqu'à 2 secondes avant de considérer qu'il n'est pas disponible.
 * @returns {Promise<string|number>}
 */
async function resolveCurrentPatientIdWithWait() {
    const waitMs = 2000, stepMs = 100;
    let id = resolveCurrentPatientId();
    if (id || !location.href.startsWith('https://secure.weda.fr/FolderMedical/WedaEchanges/')) return id;
    for (let t = 0; t < waitMs && !id; t += stepMs) {
        await new Promise(r => setTimeout(r, stepMs));
        id = resolveCurrentPatientId();
    }
    return id;
}

/**
 * Libellé du patient pour l'en-tête des onglets du chat : « NOM Prénom — date de naissance », lu via l'API de Weda
 * (@see getPatientInfo), à défaut le nom affiché dans la page ; jamais le numéro de dossier.
 * @param {string|number} patientId
 * @returns {Promise<string>}
 */
async function getCurrentPatientLabel(patientId) {
    const info = await getPatientInfo(patientId).catch(() => null);
    if (info?.lastName) {
        const name = [info.lastName, info.firstNames].filter(Boolean).join(' ');
        return info.dateOfBirth?.date ? `${name} — ${info.dateOfBirth.date}` : name;
    }
    const pageName = document.querySelector('#pdfParserPatientName')?.textContent
        || document.querySelector('#LabelInfoPatientNom')?.textContent;
    return pageName?.replace(/\s+/g, ' ').trim() || 'Patient (identité indisponible)';
}

/**
 * Exécute localement l'outil demandé. `patientId` est le patient auquel l'onglet du chat est rattaché : pour un outil qui agit
 * sur un dossier (`necessitePatient`), le patient réellement affiché doit être le même, sinon l'appel est REFUSÉ sans rien
 * exécuter (jamais de lecture ni d'écriture sur le dossier d'un autre patient). Un onglet encore sans patient se rattache à
 * celui de la page : `boundPatientId` est alors renvoyé au moteur.
 */
async function executeRequestedToolCall({ callId, name, args, patientId: expectedPatientId }) {
    // Signale régulièrement à l'engine que l'exécution est toujours en cours, afin qu'il remette
    // son timer à zéro (@see offscreenChatEngine.js keepaliveToolCall). Permet aux fonctions
    // lentes (ex: data scrapping) de dépasser le timeout de base sans que celui-ci soit élevé.
    const keepaliveId = setInterval(
        () => sendOffscreenMessage({ type: 'toolCallKeepalive', callId }),
        KEEPALIVE_INTERVAL_MS
    );
    try {
        if (!availableFunctions[name]) throw new Error(`fonction inconnue "${name}"`);
        const currentPatientId = await resolveCurrentPatientIdWithWait();
        let binding = {};
        if (availableFunctions[name].necessitePatient) {
            if (expectedPatientId && String(currentPatientId) !== String(expectedPatientId)) {
                throw new Error(currentPatientId
                    ? `Refusé : cet onglet est rattaché au patient ${expectedPatientId} mais la page affiche le patient ${currentPatientId}. Aucune action n'a été effectuée.`
                    : `Refusé : cet onglet est rattaché au patient ${expectedPatientId} mais aucun patient n'est identifiable sur cette page. Aucune action n'a été effectuée.`);
            }
            if (!expectedPatientId && currentPatientId) {
                binding = { boundPatientId: String(currentPatientId), boundPatientLabel: await getCurrentPatientLabel(currentPatientId) };
            }
        }
        const result = await availableFunctions[name].execute(args, currentPatientId);
        sendOffscreenMessage({ type: 'toolCallResult', callId, result, ...binding });
    } catch (error) {
        sendOffscreenMessage({ type: 'toolCallResult', callId, error: error.message || String(error) });
    } finally {
        clearInterval(keepaliveId);
    }
}

// Requêtes ponctuelles à l'offpage (réponse unique 'xxxResult' portant le même requestId), par requestId
const requetesOffscreenEnCours = new Map();
const REQUETE_OFFSCREEN_TIMEOUT_MS = 20000;
let ecouteurReponsesOffscreenAjoute = false;

/**
 * Envoie une requête à l'offpage et attend sa réponse (message 'xxxResult' avec le même requestId, champ `resultats`).
 * Sert aux calculs lourds qu'on ne veut pas faire dans la page Weda (elle serait figée).
 * @param {string} type type du message (ex. 'rechercheCim10')
 * @param {object} donnees
 * @returns {Promise<*>}
 */
function requeteOffscreen(type, donnees) {
    if (!ecouteurReponsesOffscreenAjoute) {
        // Un seul écouteur, ajouté à la première utilisation
        ecouteurReponsesOffscreenAjoute = true;
        onOffscreenMessage((message) => {
            const attente = message?.requestId && message.type?.endsWith('Result') && requetesOffscreenEnCours.get(message.requestId);
            if (!attente) return;
            requetesOffscreenEnCours.delete(message.requestId);
            clearTimeout(attente.timeoutId);
            attente.resolve(message.resultats);
        });
    }
    return new Promise((resolve, reject) => {
        const requestId = crypto.randomUUID();
        const timeoutId = setTimeout(() => {
            requetesOffscreenEnCours.delete(requestId);
            reject(new Error(`Délai dépassé en attendant la réponse de l'offpage (${type})`));
        }, REQUETE_OFFSCREEN_TIMEOUT_MS);
        requetesOffscreenEnCours.set(requestId, { resolve, timeoutId });
        sendOffscreenMessage({ type, requestId, ...donnees });
    });
}

/**
 * Recherche floue CIM-10 (@see callableFunctions.js rechercherCim10) exécutée dans l'offpage.
 * @param {string} terme
 * @returns {Promise<Array<{code: string, label: string}>>}
 */
async function rechercherCim10HorsPage(terme) {
    const resultats = await requeteOffscreen('rechercheCim10', { terme });
    return Array.isArray(resultats) ? resultats : [];
}

/**
 * Libellés de codes de cotation (CCAM, NGAP courants, IK), cherchés dans l'offpage (@see cotationsDico.js).
 * @param {string[]} codes
 * @returns {Promise<{libelles: Object<string, string>, sourceCcam: string|null}>} les codes inconnus sont absents de `libelles` ;
 *   sourceCcam : version de la CCAM utilisée
 */
async function libellesCotationsHorsPage(codes) {
    return (await requeteOffscreen('libellesCotations', { codes })) || { libelles: {}, sourceCcam: null };
}
