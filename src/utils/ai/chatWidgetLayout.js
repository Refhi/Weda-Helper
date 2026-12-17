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

    // La barre latérale conserve la position et la taille mémorisées du chat flottant.
    if (!chatWindow.classList.contains("with-copilot")) attachPersistentFloatingPanel(chatWindow, {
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
