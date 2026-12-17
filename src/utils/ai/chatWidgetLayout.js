/**
 * @file chatWidgetLayout.js
 * @description Position, déplacement et redimensionnement du widget de chat IA (bulle flottante
 * et fenêtre), avec persistance de la géométrie (@see discussionClient.js).
 */
/** Identifiants des deux éléments flottants du chat : repères de sauvegarde de leur géométrie (@see attachPersistentFloatingPanel). */
const CHAT_WIDGET_ID = 'wedaHelper-chat-widget';
const CHAT_WINDOW_ID = 'wedaHelper-chat-window';
/** Dimensions minimales autorisées pour la fenêtre de chat (drag/resize par les bords). */
const CHAT_WINDOW_MIN_WIDTH = 260;
const CHAT_WINDOW_MIN_HEIGHT = 200;

// Petit pont KISS exposant quelques actions du chat (envoyer un prompt "comme si l'utilisateur
// l'avait tapé", changer de patient...) aux autres scripts du content script (ex: pdfParserAIExtraction.js),
// sans qu'ils aient à connaître le DOM du widget. Résolu une fois par page, à la fin de addAIChatClient().

/**
 * Charge la géométrie mémorisée de la bulle flottante et de la fenêtre de chat. Les positions sont en distance
 * depuis le bas/droite de l'écran (cohérent quand l'écran change de taille).
 * @returns {Promise<{widget: object|null, window: object|null}>}
 */
async function loadChatWidgetLayoutData() {
    const [widget, chatWindow] = await Promise.all([loadFloatingGeometry(CHAT_WIDGET_ID), loadFloatingGeometry(CHAT_WINDOW_ID)]);
    return { widget, window: chatWindow };
}

/**
 * Active le déplacement de la bulle et de la fenêtre de chat, le redimensionnement de la fenêtre
 * par ses bords et celui du champ de saisie, en restaurant la géométrie sauvegardée.
 */
function setupChatWidgetLayout({ widget, chatWindow, chatHeader, chatToggle, chatInput, inputResizeHandle, initialData }) {
    // La géométrie est préchargée (initialData) et appliquée de façon synchrone, dans le même tick que l'insertion du widget (voir addAIChatClient) : aucune frame peinte à la position par défaut.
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
    if (chatWindow.classList.contains("with-copilot")) setupCopilotHeight(chatWindow);
}

/** La hauteur choisie est celle de la synthèse seule. Le bandeau et les sources sont hors mesure. */
async function setupCopilotHeight(chatWindow) {
    const COPILOT_HEIGHT_KEY = "IAassistantCopilotHeight";
    const summary = chatWindow.querySelector("#wh-summary");
    const messages = chatWindow.querySelector("#wedaHelper-chat-messages");
    if (!summary) return;
    summary.insertAdjacentHTML("afterend", `
        <div id="wedaHelper-copilot-splitter" role="separator" aria-orientation="horizontal"
            aria-label="Hauteur de la synthèse du Copilote" aria-controls="wh-summary wedaHelper-chat-messages" tabindex="0"
            title="Glisser pour ajuster la hauteur de la synthèse. Double-cliquer pour rétablir la hauteur automatique."></div>`);
    const handle = summary.nextElementSibling;
    const settings = await chrome.storage.local.get(COPILOT_HEIGHT_KEY).catch(() => ({}));

    function limits() {
        // Seuls la synthèse et l'historique se partagent cet espace. Le formulaire reste visible.
        const max = summary.offsetHeight + messages.offsetHeight;
        return { min: Math.min(72, max), max };
    }

    function apply(height) {
        messages.classList.remove("show-reply");
        // En butée, le flex adapte la synthèse à la place disponible, même après redimensionnement.
        const fixed = Number.isFinite(height) && height > 0;
        summary.style.height = height === "max" ? "100vh" : fixed ? height + "px" : "";
        summary.style.maxHeight = summary.style.height ? "none" : "";
    }

    function resize(height) {
        const { min, max } = limits();
        const pixels = Math.max(min, Math.min(max, Math.round(height)));
        const actual = pixels > 0 && pixels === max ? "max" : pixels;
        apply(actual);
        return actual;
    }

    function save(height) {
        const change = height === null
            ? chrome.storage.local.remove(COPILOT_HEIGHT_KEY)
            : chrome.storage.local.set({ [COPILOT_HEIGHT_KEY]: height });
        change.catch(() => console.warn('[Copilote] Hauteur non enregistrée.'));
    }

    function reset() {
        apply(null);
        save(null);
    }

    apply(settings[COPILOT_HEIGHT_KEY]);
    bindFloatingDragHandle(handle, {
        // Le gestionnaire de déplacement exprime l'ordonnée à partir du bas de la fenêtre.
        getStartRect: () => ({ right: 0, bottom: getViewportHeight() - summary.offsetHeight }),
        applyPosition: (_, bottom) => resize(getViewportHeight() - bottom),
        savePosition: save
    });
    handle.addEventListener("dblclick", reset);
    handle.addEventListener("keydown", event => {
        const step = event.shiftKey ? 50 : 10;
        switch (event.key) {
            case "ArrowUp": save(resize(summary.offsetHeight - step)); break;
            case "ArrowDown": save(resize(summary.offsetHeight + step)); break;
            case "Home": save(resize(0)); break;
            case "End": save(resize(getViewportHeight())); break;
            case "Enter": reset(); break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[COPILOT_HEIGHT_KEY]) apply(changes[COPILOT_HEIGHT_KEY].newValue);
    });

    // Le flex réduit temporairement la hauteur disponible sans modifier la préférence mémorisée.
    const observer = new ResizeObserver(() => {
        messages.inert = !messages.clientHeight;
        if (!handle.offsetHeight) return;
        const { min, max } = limits();
        const current = summary.offsetHeight;
        handle.setAttribute("aria-valuemin", Math.min(min, current));
        handle.setAttribute("aria-valuemax", Math.max(max, current));
        handle.setAttribute("aria-valuenow", current);
        handle.setAttribute("aria-valuetext", current === max ? "Hauteur maximale" : current + " pixels");
    });
    observer.observe(summary);
    observer.observe(messages);
}
