/**
 * @file discussionClient.js
 * @description Interface du chat IA (widget, bulles, pièces jointes...). L'historique de
 * conversation et l'orchestration des appels au modèle vivent dans le document offpage
 * (@see offscreen/offscreenChatEngine.js), qui survit aux rechargements de page — ce fichier ne
 * conserve donc aucun état de conversation lui-même : il envoie les messages utilisateur via
 * offscreenBridge.js et affiche les événements reçus en retour (chunks, appels de fonction...).
 */
let publishedChatApi = null;
const chatApiWaiters = [];
function whenChatApiReady() {
    if (publishedChatApi) return Promise.resolve(publishedChatApi);
    return new Promise(resolve => chatApiWaiters.push(resolve));
}
function publishChatApi(api) {
    publishedChatApi = api;
    chatApiWaiters.splice(0).forEach(resolve => resolve(api));
}

/**
 * Insertion du chat en bas à droite de la page.
 */
async function addAIChatClient() {
    // Chargé avant l'insertion pour créer le widget directement à sa position sauvegardée.
    const layoutData = await loadChatWidgetLayoutData();
    // Éviter les doublons si déjà injecté
    if (document.getElementById('wedaHelper-chat-widget')) return;

    /**
     * Patient associé à la conversation « maison » de ce chat, déterminé à l'initialisation (le patient affiché ne
     * change pas une fois la page chargée) ; `let` car modifiable via switchToPatient (commande /patient).
     * Sa conversation offpage (@see offscreen/offscreenChatEngine.js) est partagée entre tous les onglets ouverts sur
     * ce même patient.
     */
    let chatPatientId = getCurrentPatientId();

    /** Conversation maison : celle du patient courant ('default' en l'absence de patient identifié). */
    const homeConversationId = () => chatPatientId ?? 'default';

    /**
     * Conversation actuellement affichée : la conversation maison (premier onglet), ou un onglet du chat ('chat:<uuid>'
     * ouvert avec « + », 'job:<uuid>' créé par une demande du code : PDF Parser, résumé de pièce jointe...). Un message
     * saisi, Stop, ↺ ou le choix du modèle visent toujours la conversation affichée.
     */
    let chatConversationId = homeConversationId();
    const isViewingTab = () => chatConversationId !== homeConversationId();

    injectChatWidgetStyles();

    const widget = createChatWidgetElement();

    // --- Logique du chat ---
    // Modèle actuellement sélectionné pour les appels, parmi tous les modèles détectés (getAiParams().availableModels,
    // tous ports actifs confondus). Initialisé au modèle résolu au démarrage (préféré si trouvé, sinon premier disponible),
    // puis mis à jour par l'état de l'offpage (voir handleOffscreenMessage, cas 'stateSync') s'il diffère.
    let selectedModel = (await getAiParams()).defaultModel;
    function getCurrentModel() {
        return selectedModel;
    }


    /**
     * État de la génération en cours (bulles DOM à mettre à jour au fil des événements reçus de
     * l'offpage), ou null en dehors de toute génération. Alimenté par la soumission du formulaire,
     * consommé par handleOffscreenMessage.
     */
    let activeGeneration = null;

    // Passe à true après le premier rendu complet de l'historique (stateSync) : évite qu'un resync
    // ultérieur (déclenché à chaque reconnexion du port, ex: réveil du service worker toutes les
    // ~30s) n'efface les notices système et bulles de réflexion, absentes de l'historique persisté.
    let hasRenderedInitialState = false;

    // Historique des messages tapés par l'utilisateur (repris de l'historique offpage au chargement,
    // puis complété à chaque envoi) : sert à la navigation ↑/↓ dans le champ de saisie et à /set
    // sans texte explicite (reprend alors le dernier message).
    let promptHistory = [];
    // Index courant de navigation dans promptHistory (null = pas en cours de navigation).
    let promptHistoryIndex = null;
    let promptHistoryDraft = ''; // texte en cours de saisie, sauvegardé avant de naviguer dans l'historique


    const chatWindow = widget.querySelector('#wedaHelper-chat-window');
    const chatHeader = widget.querySelector('#wedaHelper-chat-header');
    const chatToggle = widget.querySelector('#wedaHelper-chat-toggle');
    const closeChat = widget.querySelector('#wedaHelper-close-chat');
    const chatForm = widget.querySelector('#wedaHelper-chat-form');
    const chatInput = widget.querySelector('#wedaHelper-chat-input');
    const chatSubmitButton = widget.querySelector('#wedaHelper-chat-submit');
    const chatStopButton = widget.querySelector('#wedaHelper-chat-stop');
    const chatMessages = widget.querySelector('#wedaHelper-chat-messages');
    const chatTabs = widget.querySelector('#wedaHelper-chat-tabs');
    const chatHistoryPanel = widget.querySelector('#wedaHelper-chat-history');
    const infoButton = widget.querySelector('#wedaHelper-info-chat');
    const infoPopover = widget.querySelector('#wedaHelper-info-popover');
    const resetButton = widget.querySelector('#wedaHelper-reset-chat');
    const externalWarning = widget.querySelector('#wedaHelper-external-warning');
    // Avertissement affiché au survol du "!" quand le serveur d'IA est externe (@see attachHoverInfo)
    attachHoverInfo(externalWarning, {
        html: true,
        placement: 'bottom',
        maxWidth: '300px',
        content: `⚠️ Les données échangées avec l'assistant (dont d'éventuelles données de patients) sont envoyées à un serveur externe. Il relève de votre responsabilité de vous assurer que ce serveur est agréé pour l'hébergement de données de santé (HDS). <a href="${chrome.runtime.getURL('src/ui/markdownViewer.html?file=docs/IA-distante-wiki.md')}" target="_blank" rel="noopener noreferrer">Obligations légales et mise en place (wiki)</a>`
    });
    const headerTitle = widget.querySelector('#wedaHelper-header-title');
    const headerModel = widget.querySelector('#wedaHelper-header-model');
    const inputResizeHandle = widget.querySelector('#wedaHelper-input-resize-handle');

    // Ancrage automatique en bas de la conversation : désactivé si l'utilisateur remonte
    // manuellement pour relire un échange, réactivé dès qu'il revient près du bas.
    let stickToBottom = true;
    const STICK_TO_BOTTOM_THRESHOLD = 40; // px de tolérance pour considérer qu'on est "en bas"
    function isNearBottom() {
        return chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight <= STICK_TO_BOTTOM_THRESHOLD;
    }
    chatMessages.addEventListener('scroll', () => {
        stickToBottom = isNearBottom();
    });
    function scrollChatToBottom(force = false) {
        if (force || stickToBottom) {
            chatMessages.scrollTop = chatMessages.scrollHeight;
            stickToBottom = true;
        }
    }
    const fileInput = widget.querySelector('#wedaHelper-file-input');
    const attachFileButton = widget.querySelector('#wedaHelper-attach-file');
    const attachmentsPreview = widget.querySelector('#wedaHelper-attachments-preview');
    const shortcutsPanel = widget.querySelector('#wedaHelper-chat-shortcuts');
    const copyMessageButton = widget.querySelector('#wedaHelper-copy-message-btn');
    const toolResultButton = widget.querySelector('#wedaHelper-tool-result-btn');
    const markdownRenderer = typeof markdownit === 'function'
        ? markdownit({ html: false, linkify: true, breaks: true })
        : null;
    const domPurifyApi = (typeof DOMPurify !== 'undefined' && typeof DOMPurify.sanitize === 'function')
        ? DOMPurify
        : null;

    console.info('[discussionClient] Markdown pipeline init', {
        markdownitAvailable: !!markdownRenderer,
        domPurifyAvailable: !!domPurifyApi
    });

    // Insertion dans le DOM puis application de la géométrie dans le même tick : la bulle n'est jamais peinte à la position par défaut.
    if (document.getElementById('wedaHelper-chat-widget')) return;
    document.body.appendChild(widget);
    setupChatWidgetLayout({ widget, chatWindow, chatHeader, chatToggle, chatInput, inputResizeHandle, initialData: layoutData });

    // --- Gestion des pièces jointes (documents/images envoyés au modèle) ---
    // Extensions/types traités comme du texte brut (extrait puis injecté dans le message,
    // aucune conversion n'est nécessaire côté modèle).
    const ATTACHMENT_TEXT_EXTENSIONS = ['.txt', '.md', '.csv', '.log', '.json'];

    /** Pièces jointes en attente d'envoi avec le prochain message utilisateur. */
    let pendingAttachments = [];

    /**
     * Lit un fichier joint et renvoie la ou les pièces jointes utilisables dans le contenu du
     * message (un fichier peut produire plusieurs pièces jointes, ex: PDF scanné → une image par page) :
     * - image : encodée en data URL (format 'image_url' de l'API, nécessite un modèle vision côté serveur)
     * - PDF : texte extrait, ou pages rendues en images si non lisible (@see resolvePdfAttachment, pdfAttachmentHelper.js)
     * - texte brut (.txt, .md, .csv, .log, .json) : lu tel quel
     * @param {File} file
     * @returns {Promise<Array<{kind: 'image'|'text', name: string, dataUrl?: string, extractedText?: string}>>}
     */
    async function readAttachmentFile(file) {
        const lowerName = file.name.toLowerCase();

        if (file.type.startsWith('image/')) {
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error || new Error('Lecture du fichier image échouée'));
                reader.readAsDataURL(file);
            });
            return [{ kind: 'image', name: file.name, dataUrl }];
        }

        if (lowerName.endsWith('.pdf') || file.type === 'application/pdf') {
            const objectUrl = URL.createObjectURL(file);
            try {
                return pdfAttachmentsFromResolved(await resolvePdfAttachment(objectUrl), file.name);
            } finally {
                URL.revokeObjectURL(objectUrl);
            }
        }

        if (ATTACHMENT_TEXT_EXTENSIONS.some(ext => lowerName.endsWith(ext)) || file.type.startsWith('text/')) {
            const extractedText = await file.text();
            return [{ kind: 'text', name: file.name, extractedText }];
        }

        throw new Error(`Type de fichier non supporté pour "${file.name}" (formats acceptés : PDF, image, texte).`);
    }

    /** Reconstruit l'affichage des puces de pièces jointes en attente d'envoi. */
    function renderAttachmentsPreview() {
        attachmentsPreview.innerHTML = '';
        pendingAttachments.forEach((att, index) => {
            const chip = document.createElement('div');
            chip.classList.add('wedaHelper-attachment-chip');
            const icon = att.kind === 'image' ? '🖼️' : '📄';
            chip.innerHTML = `<span title="${att.name}">${icon} ${att.name}</span>`;
            const removeButton = document.createElement('button');
            removeButton.type = 'button';
            removeButton.textContent = '×';
            removeButton.title = 'Retirer cette pièce jointe';
            removeButton.addEventListener('click', () => {
                pendingAttachments.splice(index, 1);
                renderAttachmentsPreview();
            });
            chip.appendChild(removeButton);
            attachmentsPreview.appendChild(chip);
        });
        attachmentsPreview.classList.toggle('visible', pendingAttachments.length > 0);
    }

    attachFileButton.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', async () => {
        const files = Array.from(fileInput.files || []);
        fileInput.value = ''; // permet de resélectionner le même fichier ensuite
        for (const file of files) {
            try {
                const attachments = await readAttachmentFile(file);
                pendingAttachments.push(...attachments);
            } catch (error) {
                console.warn('[discussionClient] Échec de lecture de la pièce jointe', error);
                const errorBubble = appendMessage('bot', `⚠️ ${error.message}`);
                errorBubble.classList.remove('bot');
                errorBubble.classList.add('tool-call', 'error');
            }
        }
        renderAttachmentsPreview();
    });

    /**
     * Construit le contenu du message utilisateur à partir du texte saisi et des pièces jointes en
     * attente : renvoie une simple chaîne si aucune image n'est jointe (compatibilité maximale),
     * ou un tableau de parts au format "vision" OpenAI ({type: 'text'|'image_url'}) sinon.
     * @param {string} userText
     * @param {Array} attachments
     * @returns {string|Array}
     */
    function buildUserMessageContent(userText, attachments) {
        let textContent = userText;
        for (const att of attachments) {
            if (att.kind === 'text') {
                textContent += `\n\n--- Fichier joint : ${att.name} ---\n${att.extractedText}\n--- Fin du fichier ${att.name} ---`;
            }
        }

        const images = attachments.filter(att => att.kind === 'image');
        if (images.length === 0) return textContent;

        return [
            { type: 'text', text: textContent },
            ...images.map(att => ({ type: 'image_url', image_url: { url: att.dataUrl } }))
        ];
    }


    /**
     * Fonction utilitaire pour construire le contenu HTML de la popover d'informations sur l'état du chat.
     * Relit systématiquement getAiParams() pour refléter les derniers réglages (aucune valeur mise en cache ici).
     */
    async function buildInfoContent() {
        const aiParams = await getAiParams();
        const functionsList = Object.entries(availableFunctions).map(([name, fn]) => {
            const description = fn.definition?.function?.description || '';
            return `<li><strong>${name}</strong>${description ? ' — ' + description : ''}</li>`;
        }).join('');

        const hasModelsList = (aiParams.availableModels?.length || 0) > 0;
        const modelOptions = (aiParams.availableModels || [])
            .filter((m, idx, arr) => arr.findIndex(other => other.model === m.model) === idx) // dédoublonnage
            .map(m => `<option value="${m.model}" ${m.model === selectedModel ? 'selected' : ''}>${m.model}</option>`)
            .join('');

        const useSecond = !!(await getOptionPromise('IAassistantUseSecondProfile'));
        const [url1, url2, model2Pref] = await getOptionPromise(['IAassistantBaseUrl', 'IAassistantBaseUrl2', 'IAassistantModelName2']);
        const [model1Pref] = await getOptionPromise(['IAassistantModelName']);
        const profiles = [
            { num: 1, active: !useSecond, url: url1, model: !useSecond ? selectedModel : model1Pref, key: 'IAassistantModelName' },
            { num: 2, active: useSecond, url: url2, model: useSecond ? selectedModel : model2Pref, key: 'IAassistantModelName2' },
        ];
        const serverSections = profiles.map(p => `
            <div class="wedaHelper-server-section${p.active ? ' active' : ''}">
                <h4>Serveur ${p.num}${p.active ? ' (actif)' : ''}</h4>
                <input ${p.active ? 'id="wedaHelper-model-select" list="wedaHelper-model-options"' : `class="wedaHelper-model-other" data-key="${p.key}"`} value="${p.model || ''}" placeholder="Nom du modèle / déploiement" />
                ${p.active && hasModelsList ? `<datalist id="wedaHelper-model-options">${modelOptions}</datalist>` : ''}
                <pre>${(p.url || '').trim()}</pre>
            </div>`).join('');

        // Toujours une liste déroulante éditable (saisie libre) : certains serveurs (ex: Azure
        // OpenAI) renvoient sur `/models` le catalogue complet plutôt que les seuls déploiements
        // configurés, dont le nom (ex: nom de déploiement) peut donc ne pas y figurer.
        return `
            <button id="wedaHelper-disable-connector" type="button">Désactiver l'Assistant Local</button>
            <h4>Modèle <span title="La liste suggérée peut ne pas correspondre aux modèles réellement déployés (ex: Azure OpenAI expose tout son catalogue, pas vos déploiements). En cas d'échec, tapez manuellement le nom exact du modèle/déploiement.">⚠️</span></h4>
            ${serverSections}
            <h4>Tool Calling</h4>
            <pre>Max. Tool Calling = ${aiParams.MAX_TOOL_CALL_DEPTH}, cf. options Weda-Helper</pre>
            <h4>Prompt système</h4>
            <pre>${aiParams.basicSystemPrompt || '(aucun)'}</pre>
            <h4>Fonctions appelables</h4>
            <ul>${functionsList || '<li>(aucune)</li>'}</ul>
        `;
    }

    resetButton.addEventListener('click', resetConversation);

    // Bascule entre les deux profils serveur/modèle (options IAassistant*2).
    const profileToggle = widget.querySelector('#wedaHelper-profile-toggle');
    async function refreshProfileToggle() {
        const useSecond = await getOptionPromise('IAassistantUseSecondProfile');
        profileToggle.querySelector('.knob').textContent = useSecond ? '2' : '1';
        profileToggle.setAttribute('aria-checked', String(!!useSecond));
        profileToggle.classList.toggle('second', !!useSecond);
    }
    profileToggle.addEventListener('click', async () => {
        const useSecond = await getOptionPromise('IAassistantUseSecondProfile');
        await setActiveAiProfile(!useSecond);
        selectedModel = (await getAiParams()).defaultModel;
        refreshHeaderModel();
        sendOffscreenMessage({ type: 'setModel', conversationId: chatConversationId, model: selectedModel });
        infoPopover.classList.remove('open');
        await refreshProfileToggle();
        await updateExternalWarning();
    });
    refreshProfileToggle();

    /** Affiche le "!" jaune d'avertissement RGPD/HDS uniquement si l'URL configurée n'est pas locale. */
    async function updateExternalWarning() {
        let isExternal = false;
        let externalProviderName = '';
        try {
            const { hostname } = new URL((await getAiParams()).baseUrl);
            isExternal = !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
            // Domaine principal (ex: "xxx.openai.azure.com" -> "azure.com"), hôte complet pour une adresse IP
            const labels = hostname.split('.');
            externalProviderName = /^[\d.]+$/.test(hostname) || labels.length <= 2 ? hostname : labels.slice(-2).join('.');
        } catch (error) {
            isExternal = false;
        }
        externalWarning.classList.toggle('visible', isExternal);
        headerTitle.textContent = isExternal ? `Assistant ${externalProviderName} (Beta)` : 'Assistant Local (Beta)';
    }
    updateExternalWarning();

    /** Affiche à droite du toggle le nom du modèle actuellement utilisé. */
    function refreshHeaderModel() {
        const model = getCurrentModel() || '';
        headerModel.textContent = model;
        headerModel.title = model;
    }
    refreshHeaderModel();

    /**
     * Bascule l'affichage sur une conversation : vide l'écran, s'abonne à ses diffusions et, sauf pour une conversation
     * qui vient d'être créée (`sync: false`, rien à restaurer), en demande l'état pour reconstruire l'affichage.
     * @param {string} conversationId
     * @param {{sync?: boolean}} [options]
     */
    function showConversation(conversationId, { sync = true } = {}) {
        chatConversationId = conversationId;
        endActiveGeneration(); // la bulle en cours appartenait à l'ancienne conversation (une génération en cours dans la nouvelle est rattrapée par stateSync)
        pendingAttachments = [];
        renderAttachmentsPreview();
        chatMessages.innerHTML = '';
        infoPopover.classList.remove('open');
        chatHistoryPanel.classList.remove('open');
        hasRenderedInitialState = !sync;
        sendOffscreenMessage({ type: 'subscribe', conversationId });
        if (sync) sendOffscreenMessage({ type: 'requestState', conversationId });
        renderTabs();
    }

    /** Réinitialise la conversation affichée (bouton ↺ et commande /clear) : l'onglet reste ouvert, vidé de son contenu. */
    function resetConversation() {
        sendOffscreenMessage({ type: 'resetChat', conversationId: chatConversationId });
        pendingAttachments = [];
        renderAttachmentsPreview();
        chatMessages.innerHTML = '';
        infoPopover.classList.remove('open');
    }

    // --- Onglets du chat ---
    // La liste des onglets (ouverts et fermés) appartient au moteur offpage et est partagée par toutes les pages Weda ouvertes :
    // il la diffuse à chaque changement ('conversationsList'). Le premier onglet, la conversation du patient, est implicite.
    let conversationList = [];
    // Onglets déjà vus dans la liste : seul un onglet connu qui disparaît ou se ferme fait revenir à la conversation maison
    // (un onglet tout juste créé n'est pas encore dans la liste, sa création est en cours côté moteur).
    let knownTabIds = new Set();
    const TAB_STATUS_ICONS = { success: '✅', failed: '❌', stalled: '⚠️', aborted: '⏹️' };
    const CHAIN_TITLES = {
        completerDocument: 'Analyse document',
        verifierAntecedentsDepuisDocument: 'Vérif. antécédents',
        renommerPieceJointe: 'Résumé pièce jointe',
        analyserBiologie: 'Analyse biologie'
    };

    /** Icône d'état d'un onglet : en cours, en attente, ou issue de sa dernière requête. */
    function tabStatusIcon(tab) {
        if (tab.state === 'running') return '⚙️';
        if (tab.state === 'queued') return '⏳';
        return TAB_STATUS_ICONS[tab.lastStatus] || '';
    }

    /** Affiche l'onglet demandé (sans effet s'il l'est déjà). */
    function selectTab(conversationId) {
        if (conversationId === chatConversationId) return;
        showConversation(conversationId);
    }

    /** Ouvre une nouvelle discussion indépendante, dans un nouvel onglet. */
    function openNewTab() {
        const conversationId = `chat:${crypto.randomUUID()}`;
        sendOffscreenMessage({ type: 'openConversation', conversationId, title: 'Nouvelle discussion' });
        showConversation(conversationId, { sync: false });
        chatInput.focus();
    }

    /** Ferme un onglet (génération en cours comprise) : il reste consultable dans l'historique. */
    function closeTab(conversationId) {
        sendOffscreenMessage({ type: 'closeConversation', conversationId });
        if (conversationId === chatConversationId) showConversation(homeConversationId());
    }

    /** Supprime définitivement un onglet et son contenu, après confirmation. */
    function deleteTab(conversationId, title) {
        if (!confirm(`Supprimer définitivement l'onglet « ${title} » et tout son contenu ?`)) return;
        sendOffscreenMessage({ type: 'deleteConversation', conversationId });
        if (conversationId === chatConversationId) showConversation(homeConversationId());
    }

    /** Rouvre un onglet fermé depuis l'historique et l'affiche. */
    function reopenTab(conversationId) {
        knownTabIds.delete(conversationId); // évite qu'une liste encore « fermé » en transit ne nous renvoie à la conversation maison
        sendOffscreenMessage({ type: 'reopenConversation', conversationId });
        showConversation(conversationId);
    }

    function createTabElement({ id, label, icon = '', iconState = '', closable = false, title = '' }) {
        const tab = document.createElement('div');
        tab.className = `tab${id === chatConversationId ? ' active' : ''}`;
        tab.title = title || label;
        if (icon) {
            const iconElement = document.createElement('span');
            iconElement.className = `tab-icon ${iconState}`;
            iconElement.textContent = icon;
            tab.appendChild(iconElement);
        }
        const titleElement = document.createElement('span');
        titleElement.className = 'tab-title';
        titleElement.textContent = label;
        tab.appendChild(titleElement);
        tab.addEventListener('click', () => selectTab(id));
        if (closable) {
            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'tab-close';
            close.textContent = '×';
            close.title = 'Fermer (annule la requête en cours ; reste consultable dans l\'historique)';
            close.addEventListener('click', (event) => { event.stopPropagation(); closeTab(id); });
            tab.appendChild(close);
            // Clic droit : suppression définitive.
            tab.addEventListener('contextmenu', (event) => { event.preventDefault(); deleteTab(id, label); });
        }
        return tab;
    }

    function createTabsAction(text, title, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tabs-action';
        button.textContent = text;
        button.title = title;
        button.addEventListener('click', onClick);
        return button;
    }

    /** Redessine la barre d'onglets : conversation du patient, onglets ouverts, « + » et historique. */
    function renderTabs() {
        chatTabs.replaceChildren();
        chatTabs.appendChild(createTabElement({ id: homeConversationId(), label: 'Conversation', title: 'Conversation avec le dossier du patient' }));
        for (const tab of conversationList.filter(c => !c.closed)) {
            const icon = tabStatusIcon(tab);
            chatTabs.appendChild(createTabElement({
                id: tab.id, label: tab.title, icon, iconState: tab.state, closable: true,
                title: `${tab.title}\nClic droit : supprimer définitivement`
            }));
        }
        const closedCount = conversationList.filter(c => c.closed).length;
        chatTabs.appendChild(createTabsAction('+', 'Nouvelle discussion dans un nouvel onglet', openNewTab));
        chatTabs.appendChild(createTabsAction(`🗂${closedCount ? ` ${closedCount}` : ''}`, 'Historique des onglets fermés', () => {
            chatHistoryPanel.classList.toggle('open');
            renderHistoryPanel();
        }));
    }

    /** Liste des onglets fermés : réouverture (pour relire notamment les appels d'outils) ou suppression. */
    function renderHistoryPanel() {
        chatHistoryPanel.replaceChildren();
        const title = document.createElement('div');
        title.className = 'history-title';
        title.textContent = 'Onglets fermés';
        chatHistoryPanel.appendChild(title);
        const closed = conversationList.filter(c => c.closed).sort((a, b) => b.updatedAt - a.updatedAt);
        if (!closed.length) {
            const empty = document.createElement('div');
            empty.className = 'history-empty';
            empty.textContent = 'Aucun onglet fermé.';
            chatHistoryPanel.appendChild(empty);
            return;
        }
        for (const tab of closed) {
            const row = document.createElement('div');
            row.className = 'history-row';
            const label = document.createElement('span');
            label.className = 'history-label';
            label.textContent = `${TAB_STATUS_ICONS[tab.lastStatus] || ''} ${tab.title}`.trim();
            label.title = tab.title;
            const date = document.createElement('span');
            date.className = 'history-date';
            date.textContent = new Date(tab.updatedAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            const openButton = document.createElement('button');
            openButton.type = 'button';
            openButton.textContent = 'Ouvrir';
            openButton.addEventListener('click', () => reopenTab(tab.id));
            const deleteButton = document.createElement('button');
            deleteButton.type = 'button';
            deleteButton.textContent = '🗑';
            deleteButton.title = 'Supprimer définitivement';
            deleteButton.addEventListener('click', () => deleteTab(tab.id, tab.title));
            row.append(label, date, openButton, deleteButton);
            chatHistoryPanel.appendChild(row);
        }
    }

    /** Applique la liste des onglets reçue du moteur. */
    function applyConversationList(conversations) {
        conversationList = conversations;
        const current = conversationList.find(c => c.id === chatConversationId);
        if (isViewingTab() && knownTabIds.has(chatConversationId) && (!current || current.closed)) {
            showConversation(homeConversationId()); // onglet fermé/supprimé depuis une autre page
        }
        knownTabIds = new Set(conversationList.map(c => c.id));
        renderTabs();
        if (chatHistoryPanel.classList.contains('open')) renderHistoryPanel();
    }

    /** Ramène « pas de patient » (null, undefined, '', 0, '0') à null, sinon l'id en chaîne. */
    function normalizePatientId(patientId) {
        const asString = String(patientId ?? '').trim();
        return (!asString || /^0+$/.test(asString)) ? null : asString;
    }

    /**
     * Change le patient associé à ce chat (commande /patient) : la conversation offpage étant indexée par patient, cela
     * revient à basculer sur une autre conversation (nouvelle, ou déjà existante si un autre onglet discute avec ce
     * patient). Un id vide (null, undefined, '', 0 ou '0') désigne le « patient 0 » : la conversation non nominative
     * ('default' côté offpage). Depuis un autre onglet, ramène aussi à la conversation du patient.
     * @param {string|number|null} newPatientId
     * @returns {boolean} false si rien ne change (déjà sur ce patient).
     */
    function switchToPatient(newPatientId) {
        const targetPatientId = normalizePatientId(newPatientId);
        if (targetPatientId === chatPatientId && !isViewingTab()) return false;
        chatPatientId = targetPatientId;
        showConversation(homeConversationId());
        return true;
    }

    /**
     * Reconstruit l'affichage à partir du journal d'affichage renvoyé par l'offpage (voir 'stateSync') : rechargement de
     * page, changement d'onglet ou onglet rouvert depuis l'historique. Les appels d'outils sont rejoués avec leur
     * résultat ; le raisonnement du modèle n'est en revanche pas conservé.
     * @param {Array<{type: string}>} timeline
     */
    function renderTimelineFromState(timeline) {
        chatMessages.innerHTML = '';
        promptHistory = [];
        const replay = { toolCallBubbles: new Map(), loadingMsg: null, contentStarted: false, reasoningMsg: null };
        for (const entry of timeline) {
            if (entry.type === 'user') {
                appendMessage('user', entry.text);
                promptHistory.push(entry.text);
            } else if (entry.type === 'assistant') {
                renderMarkdownInBubble(appendMessage('bot', entry.text), entry.text);
            } else if (entry.type === 'toolCall') {
                applyToolCallEvent(replay, { id: entry.id, name: entry.name, args: entry.args, status: 'start' });
                applyToolCallEvent(replay, entry);
            } else if (entry.type === 'notice') {
                const notice = appendMessage('bot', `⚠️ ${entry.text}`);
                notice.classList.remove('bot');
                notice.classList.add('tool-call', 'error');
            }
        }
        scrollChatToBottom(true);
    }

    // S'abonne auprès du background au patient courant, pour recevoir les diffusions (broadcast)
    // destinées à tous les onglets ouverts sur ce patient (@see background/offscreenHandler.js), et
    // demande l'état actuel de la conversation (peut déjà exister si un autre onglet a discuté avec
    // le même patient, ou si cette page a été rechargée) afin de reconstruire l'affichage (la
    // réponse 'stateSync' est traitée par handleOffscreenMessage). Rejoué à chaque reconnexion du
    // port (@see onOffscreenReconnect dans offscreenBridge.js) : le service worker de background
    // perd en mémoire cet abonnement à chaque redémarrage (~30s d'inactivité), il faut donc le
    // refaire dès que la reconnexion aboutit, sans attendre une action de l'utilisateur.
    onOffscreenReconnect(() => {
        sendOffscreenMessage({ type: 'subscribe', conversationId: chatConversationId });
        sendOffscreenMessage({ type: 'requestState', conversationId: chatConversationId });
        sendOffscreenMessage({ type: 'requestConversations' });
    });
    renderTabs();
    scrollChatToBottom(true); // ouverture du chat : toujours ancré en bas

    // Le textarea insère un saut de ligne par défaut sur Entrée : on force la soumission,
    // sauf si Shift est maintenu (pour permettre les messages multi-lignes).
    chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            chatForm.requestSubmit();
            return;
        }
        // Navigation ↑/↓ dans l'historique des prompts envoyés, uniquement quand le curseur est en
        // tout début (↑) ou toute fin (↓) du texte, pour ne pas gêner l'édition multi-lignes.
        const atStart = chatInput.selectionStart === 0 && chatInput.selectionEnd === 0;
        const atEnd = chatInput.selectionStart === chatInput.value.length && chatInput.selectionEnd === chatInput.value.length;
        if (e.key === 'ArrowUp' && atStart && promptHistory.length) {
            e.preventDefault();
            if (promptHistoryIndex === null) {
                promptHistoryDraft = chatInput.value;
                promptHistoryIndex = promptHistory.length;
            }
            if (promptHistoryIndex > 0) {
                promptHistoryIndex--;
                chatInput.value = promptHistory[promptHistoryIndex];
                chatInput.setSelectionRange(0, 0);
            }
        } else if (e.key === 'ArrowDown' && atEnd && promptHistoryIndex !== null) {
            e.preventDefault();
            if (promptHistoryIndex < promptHistory.length - 1) {
                promptHistoryIndex++;
                chatInput.value = promptHistory[promptHistoryIndex];
            } else {
                promptHistoryIndex = null;
                chatInput.value = promptHistoryDraft;
            }
            chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
        }
    });

    // gestion de l'affichage de la popover d'informations sur l'état du chat
    infoButton.addEventListener('click', async () => {
        const isPopoverOpen = infoPopover.classList.contains('open');
        if (isPopoverOpen) {
            infoPopover.classList.remove('open');
        } else {
            // Relance la recherche des modèles disponibles quand on ouvre la popover
            await recheckServerAvailability().catch(e => console.warn('[discussionClient] Erreur lors du re-check serveur :', e));

            infoPopover.innerHTML = await buildInfoContent();
            infoPopover.classList.add('open');
            bindInfoPopoverActions();
        }
    });

    function bindInfoPopoverActions() {
        const modelSelect = infoPopover.querySelector('#wedaHelper-model-select');
        if (modelSelect) {
            modelSelect.addEventListener('change', async () => {
                selectedModel = modelSelect.value;
                refreshHeaderModel();
                chrome.storage.local.set({ [await getActiveModelNameKey()]: selectedModel }); // enregistre le choix comme modèle préféré du profil actif
                sendOffscreenMessage({ type: 'setModel', conversationId: chatConversationId, model: selectedModel });
                infoPopover.innerHTML = await buildInfoContent();
                bindInfoPopoverActions();
            });
        }

        infoPopover.querySelectorAll('.wedaHelper-model-other').forEach(input => {
            input.addEventListener('change', () => {
                chrome.storage.local.set({ [input.dataset.key]: input.value.trim() || 'auto' });
            });
        });

        const disableConnectorButton = infoPopover.querySelector('#wedaHelper-disable-connector');
        if (disableConnectorButton) {
            disableConnectorButton.addEventListener('click', () => {
                const confirmed = window.confirm("Voulez-vous vraiment désactiver le connecteur IA ? Vous pourrez le réactiver depuis les options avancées de Weda-Helper.");
                if (!confirmed) return;

                chrome.storage.local.set({ enableIAassistant: false }, () => {
                    infoPopover.classList.remove('open');
                    widget.remove();
                });
            });
        }
    }

    /**
     * Positionne la colonne de raccourcis à cheval du bord gauche de la fenêtre de chat (moitié dans,
     * moitié dehors), verticalement centrée : appelée en boucle (requestAnimationFrame) tant que le
     * chat est ouvert, pour suivre le déplacement/redimensionnement de la fenêtre sans dupliquer sa
     * logique de drag/resize.
     */
    function syncShortcutsPanelPosition() {
        const rect = chatWindow.getBoundingClientRect();
        const buttonWidth = 32;
        shortcutsPanel.style.left = `${Math.max(4, rect.left - buttonWidth / 2)}px`;
        shortcutsPanel.style.top = `${rect.top}px`;
        shortcutsPanel.style.right = 'auto';
        shortcutsPanel.style.bottom = 'auto';
        shortcutsPanel.style.height = `${rect.height}px`;
        shortcutsPanel.style.justifyContent = 'center';
    }

    let shortcutsSyncRafId = null;
    function startShortcutsSyncLoop() {
        function loop() {
            syncShortcutsPanelPosition();
            shortcutsSyncRafId = requestAnimationFrame(loop);
        }
        loop();
    }
    function stopShortcutsSyncLoop() {
        if (shortcutsSyncRafId) cancelAnimationFrame(shortcutsSyncRafId);
        shortcutsSyncRafId = null;
    }

    /**
     * Construit les boutons ronds de raccourcis à partir des 10 prompts paramétrés dans les options
     * (@see aiParams.promptShortcuts, réglages "IAassistantPromptShortcut0" à "9"). Un bouton affiche
     * juste son numéro au repos, le texte complet du prompt dans un panneau d'information au survol
     * (@see attachHoverInfo) ; les emplacements vides ne sont pas affichés.
     */
    async function renderShortcutButtons() {
        const { promptShortcuts } = await getAiParams();
        shortcutsPanel.innerHTML = '';
        (promptShortcuts || []).forEach((promptText, index) => {
            if (!promptText?.trim()) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = String(index);
            // Recharge le texte au survol plutôt que de fermer sur la valeur capturée au rendu,
            // pour refléter un raccourci modifié entre-temps depuis un autre onglet/les options.
            let shortcutText = promptText;
            const shortcutHover = attachHoverInfo(button, { content: () => shortcutText, placement: 'right', maxWidth: '260px' });
            button.addEventListener('mouseenter', async () => {
                const { promptShortcuts: freshShortcuts } = await getAiParams();
                shortcutText = freshShortcuts?.[index] ?? promptText;
                shortcutHover.update();
            });
            button.addEventListener('click', () => runPromptShortcut(index));
            shortcutsPanel.appendChild(button);
        });
    }
    renderShortcutButtons();

    /**
     * Envoie le prompt configuré pour le raccourci d'index donné (utilisé par les boutons ronds et
     * les commandes /0 à /9). Renvoie false si l'emplacement est vide ou une génération est en cours.
     * Envoie directement via submitUserMessage plutôt que chatForm.requestSubmit() : ce dernier
     * échoue silencieusement quand il est appelé alors qu'un submit est déjà en cours de traitement
     * (cas de la commande /1, déclenchée depuis le handler 'submit' du formulaire).
     * @param {number} index
     * @returns {Promise<boolean>}
     */
    async function runPromptShortcut(index) {
        const { promptShortcuts } = await getAiParams();
        const promptText = promptShortcuts?.[index];
        if (!promptText?.trim() || activeGeneration) return false;
        const attachmentsForThisMessage = pendingAttachments;
        pendingAttachments = [];
        renderAttachmentsPreview();
        submitUserMessage(promptText, attachmentsForThisMessage);
        return true;
    }


    let isOpen = false;
    function toggleChat() {
        isOpen = !isOpen;
        if (isOpen) {
            chatWindow.classList.add('open');
            updateExternalWarning(); // l'URL a pu être modifiée dans les options depuis le dernier affichage
            chatToggle.style.display = 'none';
            chatInput.focus();
            shortcutsPanel.classList.add('open');
            startShortcutsSyncLoop();
        } else {
            chatWindow.classList.remove('open');
            chatToggle.style.display = 'flex';
            shortcutsPanel.classList.remove('open');
            stopShortcutsSyncLoop();
        }
    }

    chatToggle.addEventListener('click', toggleChat);
    closeChat.addEventListener('click', toggleChat);

    // Ferme le chat avec Echap, comme la plupart des fenêtres flottantes.
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && isOpen) {
            toggleChat();
        }
    });

    // --- Copie d'une bulle au survol ---
    // Un seul bouton flottant suit la bulle survolée plutôt que d'en injecter un par bulle : plusieurs
    // bulles voient leur contenu remplacé directement (textContent/innerHTML) au fil du streaming,
    // ce qui aurait effacé un bouton enfant à chaque mise à jour.
    let hoveredBubbleForCopy = null;
    let hideCopyButtonTimeoutId = null;
    function positionCopyButtonOverBubble(bubble) {
        const rect = bubble.getBoundingClientRect();
        // Ancré en bas à droite de la bulle : reste toujours cliquable même si la bulle dépasse en haut de la fenêtre.
        copyMessageButton.style.top = `${rect.bottom - 24}px`;
        copyMessageButton.style.left = `${rect.right - 24}px`;
        toolResultButton.style.top = copyMessageButton.style.top;
        toolResultButton.style.left = `${rect.right - 48}px`;
    }
    function showCopyButtonForBubble(bubble) {
        clearTimeout(hideCopyButtonTimeoutId);
        hoveredBubbleForCopy = bubble;
        positionCopyButtonOverBubble(bubble);
        copyMessageButton.style.display = 'flex';
        // Le "?" n'existe que pour les bulles d'appel de fonction dont le résultat est connu.
        toolResultButton.style.display = bubble.toolResultText !== undefined ? 'flex' : 'none';
    }
    function scheduleHideCopyButton() {
        clearTimeout(hideCopyButtonTimeoutId);
        // Léger délai pour laisser le temps au pointeur d'atteindre le bouton sans qu'il disparaisse.
        hideCopyButtonTimeoutId = setTimeout(() => {
            copyMessageButton.style.display = 'none';
            toolResultButton.style.display = 'none';
            hoveredBubbleForCopy = null;
        }, 200);
    }

    // Résultat d'un appel de fonction, affiché au survol du "?" (@see attachHoverInfo).
    attachHoverInfo(toolResultButton, {
        content: () => hoveredBubbleForCopy?.toolResultText ?? '',
        placement: 'top-left',
        maxWidth: 'min(420px, calc(100vw - 16px))',
        contentStyle: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', font: '11px/1.4 monospace' }
    });
    toolResultButton.addEventListener('mouseenter', () => clearTimeout(hideCopyButtonTimeoutId));
    toolResultButton.addEventListener('mouseleave', scheduleHideCopyButton);
    chatMessages.addEventListener('mouseover', (event) => {
        const bubble = event.target.closest('.message');
        if (!bubble) return;
        if (bubble === hoveredBubbleForCopy) { clearTimeout(hideCopyButtonTimeoutId); return; }
        showCopyButtonForBubble(bubble);
    });
    chatMessages.addEventListener('mouseout', (event) => {
        const leavingBubble = event.target.closest('.message');
        if (!leavingBubble) return;
        // Ne masque pas si on se dirige vers un autre élément de la même bulle ou vers le bouton lui-même.
        if (event.relatedTarget && (leavingBubble.contains(event.relatedTarget) || event.relatedTarget === copyMessageButton || event.relatedTarget === toolResultButton)) return;
        scheduleHideCopyButton();
    });
    copyMessageButton.addEventListener('mouseenter', () => clearTimeout(hideCopyButtonTimeoutId));
    copyMessageButton.addEventListener('mouseleave', scheduleHideCopyButton);
    copyMessageButton.addEventListener('click', () => {
        if (!hoveredBubbleForCopy) return;
        
        // Copie avec mise en forme (HTML) si le markdown a été rendu, sinon copie du texte brut
        const isMarkdownRendered = hoveredBubbleForCopy.classList.contains('markdown-rendered');
        
        if (isMarkdownRendered) {
            // Copie l'HTML rendu avec mise en forme
            const htmlToCopy = hoveredBubbleForCopy.innerHTML;
            const plainTextToCopy = hoveredBubbleForCopy.textContent;
            
            const blob = new Blob([htmlToCopy], { type: 'text/html' });
            const data = [new ClipboardItem({ 'text/html': blob, 'text/plain': new Blob([plainTextToCopy], { type: 'text/plain' }) })];
            
            navigator.clipboard.write(data).then(() => {
                copyMessageButton.textContent = '✅';
                setTimeout(() => { copyMessageButton.textContent = '📋'; }, 1000);
            }).catch(error => {
                console.warn('[discussionClient] Copie formatée du message impossible, fallback sur texte brut', error);
                // Fallback sur copie texte brut
                navigator.clipboard.writeText(plainTextToCopy).then(() => {
                    copyMessageButton.textContent = '✅';
                    setTimeout(() => { copyMessageButton.textContent = '📋'; }, 1000);
                }).catch(err => console.warn('[discussionClient] Copie du message impossible', err));
            });
        } else {
            // Copie du texte brut si pas de mise en forme
            const textToCopy = hoveredBubbleForCopy.textContent;
            navigator.clipboard.writeText(textToCopy).then(() => {
                copyMessageButton.textContent = '✅';
                setTimeout(() => { copyMessageButton.textContent = '📋'; }, 1000);
            }).catch(error => console.warn('[discussionClient] Copie du message impossible', error));
        }
    });

    function appendMessage(role, text) {
        const msgDiv = document.createElement('div');
        msgDiv.classList.add('message', role === 'user' ? 'user' : 'bot');
        msgDiv.textContent = text;
        chatMessages.appendChild(msgDiv);
        // Un message de l'utilisateur force le réancrage en bas ; un message du bot respecte le décollage manuel.
        scrollChatToBottom(role === 'user');
        return msgDiv;
    }

    /**
     * Rend du markdown en HTML sécurisé dans une bulle bot déjà existante.
     * Le markdown source est conservé dans des data-attributes pour la persistance/relecture.
     * @param {HTMLElement} bubble
     * @param {string} markdownText
     * @returns {boolean}
     */
    function renderMarkdownInBubble(bubble, markdownText) {
        if (!markdownRenderer || !domPurifyApi || typeof markdownText !== 'string') {
            console.warn('[discussionClient] Markdown pipeline indisponible, rendu texte brut conservé', {
                markdownitAvailable: !!markdownRenderer,
                domPurifyAvailable: !!domPurifyApi,
                isStringInput: typeof markdownText === 'string'
            });
            return false;
        }

        try {
            const rawHtml = markdownRenderer.render(markdownText);
            // console.info('[discussionClient] Markdown converti en HTML', {
            //     markdownLength: markdownText.length,
            //     htmlLength: rawHtml.length,
            //     containsTable: /<table[\s>]/i.test(rawHtml)
            // });
            const sanitizedHtml = domPurifyApi.sanitize(rawHtml, { USE_PROFILES: { html: true } });
            // console.info('[discussionClient] HTML sanitise via DOMPurify', {
            //     htmlBeforeSanitizeLength: rawHtml.length,
            //     htmlAfterSanitizeLength: sanitizedHtml.length,
            //     removedCharacters: rawHtml.length - sanitizedHtml.length
            // });
            const tempContainer = document.createElement('div');
            tempContainer.innerHTML = sanitizedHtml;

            tempContainer.querySelectorAll('a').forEach(link => {
                link.setAttribute('target', '_blank');
                link.setAttribute('rel', 'noopener noreferrer');
            });

            bubble.innerHTML = tempContainer.innerHTML;
            bubble.classList.add('markdown-rendered');
            bubble.dataset.messageFormat = 'markdown';
            bubble.dataset.markdownSource = markdownText;
            // console.info('[discussionClient] Bulle assistant rendue en markdown sanitise', {
            //     linksCount: tempContainer.querySelectorAll('a').length,
            //     tablesCount: tempContainer.querySelectorAll('table').length
            // });
            return true;
        } catch (error) {
            console.warn('[discussionClient] Échec du rendu markdown, retour en texte brut.', error);
            return false;
        }
    }

    /**
     * Vérifie la disponibilité de l'API du modèle d'IA local à l'ouverture du chat. Si le
     * serveur n'est pas détecté, affiche un message d'avertissement avec un lien vers le wiki
     * expliquant comment installer une IA locale.
     */
    async function checkAiApiAvailability() {
        const isAvailable = await testAiApiConnection();
        if (isAvailable) return;

        const { baseUrl } = await getAiParams();

        const warningBubble = appendMessage('bot', '');
        warningBubble.classList.remove('bot');
        warningBubble.classList.add('tool-call', 'error');
        warningBubble.innerHTML = `⚠️ Aucune IA détectée à l'adresse ${baseUrl}. Consultez le <a href="https://github.com/Refhi/Weda-Helper/wiki/Installation-d'une-IA-sur-votre-poste,-pour-que-Weda%E2%80%90Helper-s'en-saisisse" target="_blank" rel="noopener noreferrer">wiki d'installation d'une IA locale</a> pour configurer l'assistant. Cliquez sur le ? bleu pour le désactiver.`;
    }
    checkAiApiAvailability();

    /**
     * S'assure qu'un état de génération existe pour afficher les événements reçus de l'offpage :
     * en principe créé par la soumission du formulaire, mais peut aussi être initialisé "à la volée"
     * si un autre onglet ouvert sur le même patient est à l'origine de la génération en cours.
     * @returns {object}
     */
    function ensureActiveGeneration() {
        if (activeGeneration) return activeGeneration;
        const loadingMsg = appendMessage('bot', "L'IA réfléchit...");
        loadingMsg.classList.add('loading');
        chatSubmitButton.style.display = 'none';
        chatStopButton.classList.add('visible');
        activeGeneration = {
            loadingMsg,
            reasoningMsg: null,
            contentStarted: false,
            lastFinishReason: null,
            contextWarningShown: false,
            toolCallBubbles: new Map(), // id -> élément DOM du feedback d'appel de fonction
            accumulatedContent: ''      // texte markdown brut accumulé, rendu à chaque chunk
        };
        return activeGeneration;
    }

    /** Termine l'état de génération courant : réactive le bouton d'envoi, masque le bouton Stop. */
    function endActiveGeneration() {
        activeGeneration = null;
        chatStopButton.classList.remove('visible');
        chatSubmitButton.style.display = '';
    }

    /**
     * Traite les messages reçus de l'offpage (@see offscreen/offscreenChatEngine.js) : fragments de
     * réponse en streaming, événements d'appel de fonction, fin de génération, erreurs et
     * synchronisation d'état. Ignore les messages concernant un autre patient (ex: un autre onglet
     * ouvert sur un patient différent, l'offpage étant partagé entre tous les onglets).
     * @param {object} message
     */
    /**
     * Applique un fragment de réponse en streaming (reasoning/contenu) à l'état de génération
     * courant. Factorisé pour être rejoué tel quel lors d'un rattrapage d'état (stateSync).
     * @param {object} gen
     * @param {{contentDelta?: string, reasoningDelta?: string, finishReason?: string}} chunk
     */
    function applyAssistantChunk(gen, { contentDelta, reasoningDelta, finishReason }) {
        if (finishReason) gen.lastFinishReason = finishReason;

        if (reasoningDelta) {
            if (!gen.reasoningMsg) {
                gen.reasoningMsg = appendMessage('bot', '');
                gen.reasoningMsg.classList.remove('bot');
                gen.reasoningMsg.classList.add('reasoning');
                // Le message de "réflexion" doit apparaître avant la réponse en cours
                chatMessages.insertBefore(gen.reasoningMsg, gen.loadingMsg);
            }
            gen.reasoningMsg.textContent += reasoningDelta;
            scrollChatToBottom();
        }
        if (contentDelta) {
            if (!gen.contentStarted) {
                gen.contentStarted = true;
                gen.accumulatedContent = '';
                gen.loadingMsg.textContent = '';
                gen.loadingMsg.classList.remove('loading');
            }
            gen.accumulatedContent += contentDelta;
            if (!renderMarkdownInBubble(gen.loadingMsg, gen.accumulatedContent)) {
                gen.loadingMsg.textContent = gen.accumulatedContent;
            }
            scrollChatToBottom();
        }
    }

    /**
     * Applique un événement d'appel de fonction (début/succès/erreur) à l'état de génération
     * courant. Factorisé pour être rejoué tel quel lors d'un rattrapage d'état (stateSync).
     * @param {object} gen
     * @param {{id: string, name: string, args: object, status: string, result?: *, error?: string}} event
     */
    function applyToolCallEvent(gen, { id, name, args, status, result, error }) {
        // Une nouvelle étape de raisonnement pourra suivre cet appel : on force une nouvelle bulle.
        gen.reasoningMsg = null;

        if (status === 'start') {
            // Le texte déjà écrit par le modèle avant cet appel reste dans sa bulle, figée à sa place : la suite
            // (outils, puis réponse suivante) s'affiche en dessous au lieu de l'écraser ou de s'y accumuler.
            if (gen.contentStarted) {
                gen.loadingMsg = appendMessage('bot', '');
                gen.loadingMsg.classList.add('loading');
                gen.contentStarted = false;
                gen.accumulatedContent = '';
            }
            const bubble = appendMessage('bot', `🔧 Appel de la fonction "${name}"...`);
            bubble.classList.remove('bot');
            bubble.classList.add('tool-call', 'pending');
            bubble.title = `${name}(${JSON.stringify(args ?? {}, null, 2)})`;
            ajouterLignesVisibles(bubble, availableFunctions[name]?.afficherArguments, args);
            chatMessages.insertBefore(bubble, gen.loadingMsg);
            gen.toolCallBubbles.set(id, bubble);
            return;
        }

        const bubble = gen.toolCallBubbles.get(id);
        if (!bubble) return;

        bubble.classList.remove('pending');
        if (status === 'success') {
            // Affiche une puce 🖼️ par image trouvée dans le résultat (ex: pages de pdf scanné rendues
            // en images par resolvePdfAttachment), comme pour une pièce jointe envoyée par l'utilisateur.
            const imageCount = countImagesInResult(result);
            const imageLabel = imageCount ? ` ${'🖼️'.repeat(Math.min(imageCount, 5))}${imageCount > 5 ? ` (+${imageCount - 5})` : ''}` : '';
            bubble.textContent = `✅ Résultat reçu de "${name}"${imageLabel}`;
            ajouterLignesVisibles(bubble, availableFunctions[name]?.afficherArguments, args);
            ajouterLignesVisibles(bubble, availableFunctions[name]?.afficherResultat, result);
            // Les data URL d'images sont remplacées par une simple icône pour garder un aperçu lisible.
            bubble.toolResultText = typeof result === 'string'
                ? result
                : JSON.stringify(result, (key, value) => (typeof value === 'string' && value.startsWith('data:image/') ? '🖼️' : value), 2);
        } else if (status === 'error') {
            bubble.classList.add('error');
            bubble.textContent = `❌ Échec de l'appel à "${name}"`;
            ajouterLignesVisibles(bubble, availableFunctions[name]?.afficherArguments, args);
            bubble.toolResultText = String(error);
        }
        if (hoveredBubbleForCopy === bubble) showCopyButtonForBubble(bubble);
        scrollChatToBottom();
    }

    function handleOffscreenMessage(message) {
        if (message.type === 'conversationsList') {
            applyConversationList(message.conversations);
            return;
        }
        if (message.conversationId !== chatConversationId && message.type !== 'toolCallRequest') return;

        switch (message.type) {
            case 'stateSync':
                selectedModel = message.selectedModel || selectedModel;
                refreshHeaderModel();
                // Ne reconstruit l'affichage qu'une seule fois (premier chargement / changement de
                // patient) : les resyncs suivants (reconnexion du port) ne doivent pas effacer les
                // notices système et bulles de réflexion déjà affichées, absentes de l'historique persisté.
                if (!hasRenderedInitialState) {
                    hasRenderedInitialState = true;
                    renderTimelineFromState(message.timeline || []);
                }
                if (message.liveGeneration) {
                    // Une génération est déjà en cours (lancée depuis un autre onglet) : on rejoue son
                    // instantané pour rattraper immédiatement l'affichage, sans attendre le prochain événement.
                    const gen = ensureActiveGeneration();
                    for (const toolCall of message.liveGeneration.toolCalls) applyToolCallEvent(gen, toolCall);
                    if (message.liveGeneration.reasoning) applyAssistantChunk(gen, { reasoningDelta: message.liveGeneration.reasoning });
                    if (message.liveGeneration.content) applyAssistantChunk(gen, { contentDelta: message.liveGeneration.content });
                }
                break;

            // Cycle de vie des requêtes : traité par aiRequests.js (@see sendAiRequest), rien à afficher ici.
            case 'requestQueued':
            case 'requestStarted':
            case 'requestAlive':
            case 'requestEnd':
                break;

            case 'assistantWarning': {
                const gen = ensureActiveGeneration();
                const { type, estimatedTokens, limit, ratio } = message.warning || {};
                if (type !== 'context_limit' || gen.contextWarningShown) break;
                gen.contextWarningShown = true;
                const warningBubble = appendMessage('bot', `⚠️ Le contexte estimé de la conversation (~${estimatedTokens} tokens) approche ou dépasse la limite configurée (${limit} tokens, ${Math.round(ratio * 100)}%). Les échanges avec les outils peuvent être tronqués par le serveur : pensez à augmenter la taille du contexte dans votre fournisseur de modèle et/ou réinitialiser la conversation si les réponses deviennent incohérentes. Pensez à mettre à jour les options de Weda-Helper si vous changez la limite de contexte côté serveur.`);
                warningBubble.classList.remove('bot');
                warningBubble.classList.add('tool-call', 'error');
                chatMessages.insertBefore(warningBubble, gen.loadingMsg);
                scrollChatToBottom();
                break;
            }

            case 'assistantChunk':
                applyAssistantChunk(ensureActiveGeneration(), message);
                break;

            case 'toolCallEvent':
                applyToolCallEvent(ensureActiveGeneration(), message);
                break;

            case 'assistantEmpty': {
                // Le modèle s'est arrêté (souvent après une phase de réflexion) sans produire de réponse finale
                const gen = ensureActiveGeneration();
                const finishReason = message.finishReason;
                const reason = describeEmptyResponseReason(finishReason);
                gen.loadingMsg.textContent = `⚠️ Le modèle n'a renvoyé aucune réponse : ${reason}`;
                gen.loadingMsg.classList.remove('loading');
                gen.loadingMsg.classList.add('tool-call', 'error');
                console.warn("[discussionClient] Réponse vide reçue du modèle.", { finishReason });

                if (gen.reasoningMsg) {
                    gen.reasoningMsg.title = "La réflexion s'est arrêtée sans aboutir à une réponse.";
                    gen.reasoningMsg.classList.add('error');
                }
                endActiveGeneration();
                break;
            }

            case 'assistantDone': {
                // Réponse finale reçue : on l'affiche
                const gen = ensureActiveGeneration();
                gen.loadingMsg.textContent = message.content;
                gen.loadingMsg.classList.remove('loading');
                // En streaming, le texte est affiché brut pour éviter les artefacts; on applique
                // le rendu markdown sécurisé une fois la réponse complète reçue.
                renderMarkdownInBubble(gen.loadingMsg, message.content);

                if (message.finishReason === 'stop') {
                    gen.loadingMsg.title = 'Réponse complète';
                } else if (message.finishReason === 'length') {
                    gen.loadingMsg.title = 'Réponse probablement tronquée (limite de tokens atteinte)';
                    const truncatedNotice = appendMessage('bot', '✂️ Cette réponse a été tronquée : la limite de tokens (maxTokens) a été atteinte avant que le modèle ait terminé.');
                    truncatedNotice.classList.remove('bot');
                    truncatedNotice.classList.add('tool-call', 'error');
                    console.warn("[discussionClient] Réponse tronquée : limite de tokens atteinte.", { finishReason: message.finishReason });
                }
                endActiveGeneration();
                break;
            }

            case 'assistantAborted': {
                // Arrêt volontaire via le bouton Stop : le contenu partiel déjà reçu est conservé comme
                // réponse finale de l'assistant, plutôt que d'afficher une erreur.
                const gen = ensureActiveGeneration();
                gen.loadingMsg.classList.remove('loading');
                if (!renderMarkdownInBubble(gen.loadingMsg, message.content)) {
                    gen.loadingMsg.textContent = message.content;
                }
                gen.loadingMsg.title = 'Génération interrompue par l’utilisateur';
                endActiveGeneration();
                break;
            }

            case 'assistantError': {
                // Gestion des erreurs lors de l'appel au modèle (ex: serveur inaccessible, timeout, erreur interne du modèle...)
                const gen = ensureActiveGeneration();
                gen.loadingMsg.textContent = "❌ Erreur : " + message.error;
                gen.loadingMsg.classList.remove('loading');
                gen.loadingMsg.classList.add('tool-call', 'error');
                console.error("[discussionClient] Erreur lors de l'appel au modèle :", message.error);
                endActiveGeneration();
                break;
            }

            default:
                console.warn('[discussionClient] Message offpage de type inconnu ignoré :', message);
        }
    }

    onOffscreenMessage(handleOffscreenMessage);

    chatStopButton.addEventListener('click', stopGeneration);

    /** Arrête la génération en cours (utilisé par le bouton Stop et la commande /stop). */
    function stopGeneration() {
        sendOffscreenMessage({ type: 'stopGeneration', conversationId: chatConversationId });
        currentRequest?.cancel(); // couvre aussi une demande encore en file d'attente
    }

    /** Affiche une bulle neutre d'information système (retour des commandes /...). */
    function showSystemNotice(text) {
        const notice = appendMessage('bot', text);
        notice.classList.remove('bot');
        notice.classList.add('tool-call');
    }

    /** Affiche la liste des commandes / disponibles ainsi que les raccourcis de prompts configurés. */
    async function showHelpMessage(commands) {
        const { promptShortcuts } = await getAiParams();
        const commandsList = Object.entries(commands)
            .map(([name, cmd]) => `• /${name} — ${cmd.description}`)
            .join('\n');
        const configuredShortcuts = (promptShortcuts || [])
            .map((text, index) => (text?.trim() ? `• /${index} — ${text.slice(0, 60)}${text.length > 60 ? '…' : ''}` : null))
            .filter(Boolean)
            .join('\n');
        showSystemNotice(`Commandes disponibles :\n${commandsList}\n\nRaccourcis de prompts configurés :\n${configuredShortcuts || '(aucun)'}`);
    }

    // Contexte fourni à chatSlashCommands.js (@see tryHandleChatSlashCommand) : ce fichier indépendant
    // ne connaît rien du DOM, seulement ces callbacks.
    const slashCommandContext = {
        closeChatWindow: () => { if (isOpen) toggleChat(); },
        resetConversation,
        stopGeneration,
        sendUserPrompt: (text) => submitUserMessage(text, []),
        triggerShortcut: (index) => runPromptShortcut(index),
        showSystemNotice,
        showHelp: showHelpMessage,
        switchPatient: (arg) => {
            if (!arg) { showSystemNotice('Usage : /patient <identifiant patient> (0 pour la conversation non nominative)' +                         ` (conversation attachée à : ${chatPatientId ?? 0} ; patientId utilisé par les tool calls : ${resolveCurrentPatientId()})`); return; }
                        showSystemNotice(`Commande /patient reçue (argument : "${arg}", conversation attachée à : ${chatPatientId ?? 0} ; patientId utilisé par les tool calls : ${resolveCurrentPatientId()}).`);
            const switched = switchToPatient(arg);
            showSystemNotice(switched
                ? (normalizePatientId(arg) ? `Conversation associée au patient ${arg}.` : 'Retour à la conversation non nominative.')
                : `Aucun changement : déjà sur le patient ${arg}.`);
        },
        // Enregistre un raccourci de prompt : /set <index> [texte]. Sans texte, reprend le dernier
        // message envoyé (promptHistory) — pratique pour transformer à la volée un message qu'on vient
        // d'envoyer en raccourci permanent.
        setShortcut: async (arg) => {
            const [indexText, ...rest] = arg.trim().split(/\s+/).filter(Boolean);
            const index = Number(indexText);
            if (!Number.isInteger(index) || index < 0 || index > 9) {
                showSystemNotice('Usage : /set <index 0-9> [texte du prompt] (sans texte, reprend le dernier message envoyé).');
                return;
            }
            const promptText = rest.length ? rest.join(' ') : promptHistory[promptHistory.length - 1];
            if (!promptText?.trim()) {
                showSystemNotice('Aucun texte fourni et aucun dernier message envoyé à utiliser.');
                return;
            }
            await setStorageOption({ [`IAassistantPromptShortcut${index}`]: promptText });
            renderShortcutButtons();
            showSystemNotice(`Raccourci /${index} enregistré : ${promptText.slice(0, 60)}${promptText.length > 60 ? '…' : ''}`);
        },
        // Supprime un raccourci de prompt : /del <index>.
        deleteShortcut: async (arg) => {
            const index = Number(arg.trim());
            if (!Number.isInteger(index) || index < 0 || index > 9) {
                showSystemNotice('Usage : /del <index 0-9>.');
                return;
            }
            const { promptShortcuts } = await getAiParams();
            if (!promptShortcuts?.[index]?.trim()) {
                showSystemNotice(`Le raccourci /${index} est déjà vide.`);
                return;
            }
            await setStorageOption({ [`IAassistantPromptShortcut${index}`]: '' });
            renderShortcutButtons();
            showSystemNotice(`Raccourci /${index} supprimé.`);
        }
    };

    // Dernière demande envoyée par ce chat, pour que le bouton Stop puisse l'annuler même en file d'attente.
    let currentRequest = null;

    /**
     * Envoie effectivement un message utilisateur (bulle + demande au moteur) : factorisé pour être appelé
     * aussi bien depuis la soumission normale du formulaire que depuis une commande / (ex: /poisson) ou
     * une demande lancée depuis le code (@see publishChatApi).
     * @param {string} userText
     * @param {Array} attachmentsForThisMessage
     * @param {{chaine?: {nom: string, entree?: object}, capture?: string[]}} [options]
     * options de la demande (@see sendAiRequest)
     * @returns {{requestId: string, promise: Promise<object>, cancel: function(): void}} suivi de la demande
     */
    function submitUserMessage(userText, attachmentsForThisMessage = [], { chaine, capture } = {}) {
        promptHistory.push(userText);
        promptHistoryIndex = null;
        const attachmentsLabel = attachmentsForThisMessage.length
            ? '\n\n' + attachmentsForThisMessage.map(att => `${att.kind === 'image' ? '🖼️' : '📄'} ${att.name}`).join('\n')
            : '';
        appendMessage('user', userText + attachmentsLabel);
        chatInput.value = ''; // réinitialise le champ de saisie

        const generation = ensureActiveGeneration();
        const request = sendAiRequest({
            conversationId: chatConversationId,
            model: getCurrentModel(),
            content: buildUserMessageContent(userText, attachmentsForThisMessage),
            chaine, capture,
            onState: ({ state, position }) => {
                // Mise en file : l'utilisateur voit que sa demande attend son tour plutôt qu'une réflexion fictive.
                if (activeGeneration !== generation || generation.contentStarted) return;
                if (state === 'queued' && position > 0) generation.loadingMsg.textContent = `⏳ En file d'attente (position ${position})...`;
                else if (generation.loadingMsg.textContent.startsWith('⏳')) generation.loadingMsg.textContent = "L'IA réfléchit...";
            }
        });
        currentRequest = request;
        request.promise.then(outcome => {
            if (currentRequest === request) currentRequest = null;
            // Le moteur n'a rien diffusé pour une demande qui n'a jamais démarré (file pleine, annulée en file) ou qu'il
            // n'a pas pu joindre : on termine l'affichage ici, sinon la bulle de réflexion resterait affichée indéfiniment.
            if (!outcome.started || outcome.unreachable) {
                handleOffscreenMessage({ type: 'assistantError', conversationId: chatConversationId, error: outcome.error || 'Requête annulée.' });
            }
        });
        return request;
    }

    chatForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const userText = chatInput.value.trim();
        if (!userText) return;

        if (await tryHandleChatSlashCommand(userText, slashCommandContext)) {
            chatInput.value = '';
            return;
        }

        // Les pièces jointes en attente (voir readAttachmentFile/buildUserMessageContent) sont
        // consommées ici : le texte affiché à l'utilisateur reste simple, mais le contenu envoyé
        // au modèle inclut le texte extrait des documents et/ou les images en data URL.
        const attachmentsForThisMessage = pendingAttachments;
        pendingAttachments = [];
        renderAttachmentsPreview();
        submitUserMessage(userText, attachmentsForThisMessage);
    });

    // Publie le pont utilisable par d'autres scripts (ex: pdfParserAIExtraction.js) pour envoyer une demande au chat
    // "comme si l'utilisateur l'avait tapée", dans son propre onglet (la conversation de l'utilisateur reste intacte et
    // l'affichage n'est pas déplacé : l'onglet apparaît dans la barre, avec son état). Options : chaine et capture
    // (@see sendAiRequest) ; title (défaut : selon la chaîne) ; visible (défaut true), sinon tâche de fond sans onglet.
    // Renvoie le suivi { requestId, promise, cancel } : la promesse se résout toujours avec un statut explicite
    // (success, failed, stalled, aborted, queue_full).
    publishChatApi({
        request: (text, attachments = [], { chaine, capture, visible = true, title } = {}) => {
            const conversationId = `job:${crypto.randomUUID()}`;
            sendOffscreenMessage({
                type: 'openConversation', conversationId, hidden: !visible,
                title: title ?? CHAIN_TITLES[chaine?.nom] ?? text.replace(/\s+/g, ' ').trim().slice(0, 28)
            });
            return sendAiRequest({
                conversationId, model: getCurrentModel(), capture, chaine,
                content: buildUserMessageContent(text, attachments)
            });
        }
    });
}


addTweak('*', 'enableIAassistant', function () {
    const urlBlacklist = [
        '/FolderMedical/PopUpUploader.aspx',
    ];
    if (urlBlacklist.some(urlPart => window.location.href.includes(urlPart))) {
        // On considère que l'IA n'est pas pertinente sur ces pages
        return;
    }
    // On attend que Weda soit prêt avant d'injecter le chat, pour éviter les conflits avec le chargement de la page.
    waitForWeda({ logWait: 'enableIAassistant' }).then(() => {
        addAIChatClient();
    });
});