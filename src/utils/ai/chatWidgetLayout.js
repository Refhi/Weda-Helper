/**
 * @file chatWidgetLayout.js
 * @description Position, déplacement et redimensionnement du widget de chat IA (bulle flottante
 * et fenêtre), avec persistance de la géométrie (@see discussionClient.js).
 */
/** Identifiants des deux éléments flottants du chat : repères de sauvegarde de leur géométrie (@see attachPersistentFloatingPanel). */
const CHAT_WIDGET_ID = 'wedaHelper-chat-widget';
const CHAT_WINDOW_ID = 'wedaHelper-chat-window';
const COPILOT_WIDTH_KEY = "IAassistantCopilotWidth";
/** Dimensions minimales autorisées pour la fenêtre de chat (drag/resize par les bords). */
const CHAT_WINDOW_MIN_WIDTH = 260;
const CHAT_WINDOW_MIN_HEIGHT = 200;

// Petit pont KISS exposant quelques actions du chat (envoyer un prompt "comme si l'utilisateur
// l'avait tapé", changer de patient...) aux autres scripts du content script (ex: pdfParserAIExtraction.js),
// sans qu'ils aient à connaître le DOM du widget. Résolu une fois par page, à la fin de addAIChatClient().

/**
 * Charge la géométrie mémorisée de la bulle flottante et de la fenêtre de chat. Les positions sont en distance
 * depuis le bas/droite de l'écran (cohérent quand l'écran change de taille).
 * @returns {Promise<{widget: object|null, window: object|null, copilotWidth?: number}>}
 */
async function loadChatWidgetLayoutData() {
    const [widget, chatWindow, settings] = await Promise.all([
        loadFloatingGeometry(CHAT_WIDGET_ID), loadFloatingGeometry(CHAT_WINDOW_ID),
        chrome.storage.local.get([COPILOT_WIDTH_KEY]).catch(() => ({}))
    ]);
    return {
        widget, window: chatWindow,
        copilotWidth: settings[COPILOT_WIDTH_KEY]
    };
}

/** Le bord gauche du Copilote se déplace seul. Sa distance au bord droit est la largeur du volet. */
function setupCopilotWidth(chatWindow, savedWidth) {
    const handle = chatWindow.querySelector("#wedaHelper-copilot-resize");
    const defaultWidth = 460;
    const validWidth = width => Number.isFinite(width) && width >= 320 ? width : defaultWidth;
    let preferred = validWidth(savedWidth);

    function apply(width) {
        const max = Math.max(1, getViewportWidth() - 32); // Colonne de raccourcis du chat.
        const min = Math.min(320, max);
        const actual = Math.min(max, Math.max(min, Math.round(width)));
        chatWindow.style.width = actual + "px";
        chatWindow.classList.toggle("copilot-narrow", actual < 400);
        handle.setAttribute("aria-valuemin", min);
        handle.setAttribute("aria-valuemax", max);
        handle.setAttribute("aria-valuenow", actual);
        handle.setAttribute("aria-valuetext", actual + " pixels");
        return actual;
    }

    function save(width) {
        preferred = validWidth(width);
        apply(preferred);
        chrome.storage.local.set({ [COPILOT_WIDTH_KEY]: preferred }).catch(() => {
            console.warn("[Copilote] Largeur non enregistrée.");
        });
    }

    apply(preferred);
    bindFloatingDragHandle(handle, {
        getStartRect: () => ({ right: chatWindow.offsetWidth, bottom: 0 }),
        applyPosition: apply,
        savePosition: save
    });
    handle.addEventListener("dblclick", () => save(defaultWidth));
    handle.addEventListener("keydown", event => {
        const step = event.shiftKey ? 50 : 10;
        switch (event.key) {
            case "ArrowLeft": save(apply(chatWindow.offsetWidth + step)); break;
            case "ArrowRight": save(apply(chatWindow.offsetWidth - step)); break;
            case "Home": save(320); break;
            case "End": save(apply(getViewportWidth())); break;
            case "Enter": save(defaultWidth); break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
    });
    // Une fenêtre momentanément plus petite ne doit pas écraser la largeur choisie.
    window.addEventListener("resize", () => apply(preferred));
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[COPILOT_WIDTH_KEY]) return;
        preferred = validWidth(changes[COPILOT_WIDTH_KEY].newValue);
        apply(preferred);
    });
}

/**
 * Active le déplacement de la bulle et de la fenêtre de chat, le redimensionnement de la fenêtre
 * par ses bords et celui du champ de saisie, en restaurant la géométrie sauvegardée.
 */
function setupChatWidgetLayout({ widget, chatWindow, chatHeader, chatToggle, chatInput, inputResizeHandle, initialData }) {
    // La géométrie est préchargée (initialData) et appliquée de façon synchrone, dans le même tick que l'insertion du widget (voir addAIChatClient) : aucune frame peinte à la position par défaut.
    if (chatWindow.classList.contains("with-copilot")) setupCopilotWidth(chatWindow, initialData.copilotWidth);
    attachPersistentFloatingPanel(widget, {
        id: CHAT_WIDGET_ID,
        initialGeometry: initialData.widget,
        dragHandle: chatToggle,
        suppressClickOnDrag: true
    });

    attachPersistentFloatingPanel(chatWindow, {
        id: CHAT_WINDOW_ID,
        initialGeometry: initialData.window,
        dragHandle: chatHeader,
        resizable: true,
        minWidth: CHAT_WINDOW_MIN_WIDTH,
        minHeight: CHAT_WINDOW_MIN_HEIGHT,
        fallbackSize: { width: 380, height: 500 },
        canStartDrag: event => !event.target.closest('button')
    });

    function makeTopLeftResizable(handleEl, targetEl, { minHeight, maxHeight = Infinity }) {
        handleEl.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const startY = e.clientY;
            const startHeight = targetEl.offsetHeight;

            function onMouseMove(moveEvent) {
                const deltaY = startY - moveEvent.clientY;
                targetEl.style.height = `${Math.min(maxHeight, Math.max(minHeight, startHeight + deltaY))}px`;
            }
            function onMouseUp() {
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);
            }
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        });
    }

    makeTopLeftResizable(inputResizeHandle, chatInput, { minHeight: 36, maxHeight: 160 });
}
