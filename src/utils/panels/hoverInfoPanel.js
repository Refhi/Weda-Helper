/**
 * @file hoverInfoPanel.js
 * @description Panneau d'information affiché au survol d'un élément, à la place d'une infobulle native (title) :
 * contenu HTML ou texte, 8 positions possibles autour de l'élément, rémanence réglable (le panneau reste affiché
 * quelques instants après la sortie de la souris, ce qui laisse le temps de l'atteindre), croix de fermeture,
 * icône "copier le message" et icône "?" qui précise que la bulle est ajoutée par Weda-Helper.
 *
 * @exports attachHoverInfo - Branche le panneau sur un élément (seul symbole global du fichier)
 *
 * @requires floatingPanelLayout.js (getViewportWidth, getViewportHeight)
 * @requires lib/purify.min.js (DOMPurify : nettoyage du contenu HTML)
 */

/**
 * Branche un panneau d'information sur le survol d'un élément.
 * @param {HTMLElement} element - Élément dont le survol affiche le panneau.
 * @param {object} options
 * @param {string|(() => string|null)} options.content - Contenu : texte, ou code HTML si `html` est vrai. Une fonction est
 *   ré-évaluée à chaque affichage (et toutes les `refreshMs` ms tant que le panneau est ouvert) ; un contenu vide n'affiche rien.
 * @param {boolean} [options.html=false] - Interprète `content` comme du HTML (nettoyé par DOMPurify) ; sinon c'est du texte
 *   pur (les retours à la ligne sont conservés).
 * @param {'top'|'top-right'|'right'|'bottom-right'|'bottom'|'bottom-left'|'left'|'top-left'} [options.placement='bottom']
 *   Position du panneau par rapport à l'élément : il se place du côté indiqué ; en diagonale il touche l'angle
 *   correspondant de l'élément.
 * @param {number} [options.hideDelay=200] - Rémanence en ms : délai avant la disparition une fois la souris sortie de l'élément
 *   et du panneau.
 * @param {number} [options.showDelay=0] - Délai en ms avant l'apparition une fois la souris entrée sur l'élément (évite
 *   un clignotement quand la souris ne fait que passer).
 * @param {number} [options.refreshMs=0] - Si > 0 et `content` est une fonction : période de mise à jour du panneau ouvert.
 * @param {string} [options.maxWidth='min(420px, 100vw)'] - Largeur maximale du panneau (valeur CSS).
 * @param {number} [options.zIndex=10002] - z-index du panneau, à augmenter au-dessus d'une fenêtre qui en a un plus élevé.
 * @param {object} [options.contentStyle] - Styles CSS (propriétés camelCase) appliqués au contenu, par exemple une police
 *   à chasse fixe et `whiteSpace: 'pre-wrap'` pour un log.
 * @param {boolean} [options.helpIcon=true] - Affiche l'icône "?" qui explique que la bulle vient de Weda-Helper. Les explications
 *   ont elles-mêmes un "?" (easter egg : 20 niveaux d'imbrication).
 * @param {number} [options.helpDepth=0] - Usage interne : niveau d'imbrication de l'explication.
 * @param {() => void} [options.onHide] - Appelée quand le panneau se ferme.
 * @returns {{show: Function, hide: Function, isVisible: Function, isPointerInside: Function, update: Function, destroy: Function}}
 *   Un élément n'a qu'un panneau : rappeler attachHoverInfo sur le même élément remplace le précédent.
 */
function attachHoverInfo(element, {
    content, html = false, placement = 'bottom', hideDelay = 200, showDelay = 0, refreshMs = 0,
    maxWidth = 'min(420px, 100vw)', zIndex = 10002, contentStyle = {}, helpIcon = true, helpDepth = 0, onHide = () => {}
} = {}) {
    const PLACEMENTS = ['top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left', 'top-left'];
    const GAP = 6;
    const OPPOSITE_SIDE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
    const HELP_TEXT = "Cette bulle d'information est ajoutée par Weda-Helper : elle ne fait pas partie de Weda.\n📋 copie son contenu, ✕ la ferme.";
    // Easter egg : les "?" imbriqués. Niveau 1 et 2 : explication normale ; ensuite de plus en plus incrédule
    const SECRET_LEVEL = 20;
    const INCREDULOUS_MESSAGES = [
        "Qu’est-ce que vous faites en fait ?",
        "Il faut vous arrêter là.",
        "Sérieusement, il n'y a rien de plus à lire ici.",
        "Mais... pourquoi vous continuez ?",
        "Vous savez, la première fois était suffisante en fait.",
        "Arrêtez bon sang !!",
        "Vous n'avez vraiment rien d'autre à faire ?",
        "Il y a des patients qui attendent, vous savez.",
        "Même ça ça ne vous arrête pas ?",
        "Vous n’avez donc aucune conscience professionnelle ?",
        "Ça ne mène nulle part, je vous assure.",
        "STOP. Je vous en supplie.",
        "Bon... vous êtes têtu(e).",
        "Yay ! Vous avez gagné !",
        "J’ai dit vous avez gagné.",
        "Je n'y crois pas... encore ?????",
        "...",
        "...",
        "Ok, ok. Vous avez gagné.",
        "Pour de vrai cette fois !"
    ];
    const RICKROLL_HTML = '<a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ" target="_blank">Bien joué, vous avez découvert un secret !!! Cliquez ici pour le découvrir.</a>';
    function helpFor(level) {
        if (level >= SECRET_LEVEL) return { text: RICKROLL_HTML, html: true };
        if (level < 3) return { text: HELP_TEXT, html: false };
        return { text: INCREDULOUS_MESSAGES[Math.min(level - 3, INCREDULOUS_MESSAGES.length - 1)], html: false };
    }

    if (!PLACEMENTS.includes(placement)) {
        throw new Error(`[hoverInfoPanel] placement inconnu : "${placement}" (attendu : ${PLACEMENTS.join(', ')}).`);
    }

    let panel = null;
    let contentElement = null;
    let hideTimer = null;
    let showTimer = null;
    let refreshTimer = null;
    let lastValue = null;
    let helpHandle = null; // explication ouverte depuis l'icône "?" du panneau

    const getValue = () => (typeof content === 'function' ? content() : content);

    /**
     * Position (en px, position: fixed) du panneau autour de l'élément. Un côté qui sortirait de l'écran est inversé
     * quand l'autre côté a la place ; la position finale est de toute façon ramenée dans l'écran.
     */
    function computePosition(anchorRect, panelRect) {
        const viewportWidth = getViewportWidth();
        const viewportHeight = getViewportHeight();
        const positionFor = (vertical, horizontal) => ({
            left: horizontal === 'left' ? anchorRect.left - panelRect.width - GAP
                : horizontal === 'right' ? anchorRect.right + GAP
                    : anchorRect.left + (anchorRect.width - panelRect.width) / 2,
            top: vertical === 'top' ? anchorRect.top - panelRect.height - GAP
                : vertical === 'bottom' ? anchorRect.bottom + GAP
                    : anchorRect.top + (anchorRect.height - panelRect.height) / 2
        });
        let vertical = ['top', 'bottom'].find(side => placement.includes(side)) || null;
        let horizontal = ['left', 'right'].find(side => placement.includes(side)) || null;
        const fitsVertically = (side) => {
            const { top } = positionFor(side, horizontal);
            return top >= 0 && top + panelRect.height <= viewportHeight;
        };
        const fitsHorizontally = (side) => {
            const { left } = positionFor(vertical, side);
            return left >= 0 && left + panelRect.width <= viewportWidth;
        };
        if (vertical && !fitsVertically(vertical) && fitsVertically(OPPOSITE_SIDE[vertical])) vertical = OPPOSITE_SIDE[vertical];
        if (horizontal && !fitsHorizontally(horizontal) && fitsHorizontally(OPPOSITE_SIDE[horizontal])) horizontal = OPPOSITE_SIDE[horizontal];
        const { left, top } = positionFor(vertical, horizontal);
        return {
            left: Math.min(Math.max(0, left), Math.max(0, viewportWidth - panelRect.width)),
            top: Math.min(Math.max(0, top), Math.max(0, viewportHeight - panelRect.height))
        };
    }

    function createButton(label, title, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.title = title;
        button.setAttribute('aria-label', title);
        Object.assign(button.style, {
            border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '12px', lineHeight: '1', padding: '2px 3px'
        });
        button.addEventListener('click', onClick);
        return button;
    }

    function position() {
        if (!panel) return;
        // Élément retiré de la page : son rectangle serait nul et le panneau partirait en haut à gauche
        if (!element.isConnected) {
            hide();
            return;
        }
        const anchorRect = element.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        // Rectangle nul (élément masqué ou panneau pas encore mesurable) : on garde la position précédente
        if ((!anchorRect.width && !anchorRect.height) || (!panelRect.width && !panelRect.height)) return;
        const { left, top } = computePosition(anchorRect, panelRect);
        if (!Number.isFinite(left) || !Number.isFinite(top)) return;
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
    }

    // Ne touche au DOM que si le contenu a changé, pour ne pas perdre une sélection de texte inutilement
    function update() {
        if (!panel) return;
        const value = getValue() ?? '';
        if (value === lastValue) return;
        lastValue = value;
        if (html && typeof DOMPurify !== 'undefined') {
            // Liens : target autorisé (rel imposé ci-dessous) et schéma chrome-extension: accepté (pages de l'extension)
            contentElement.innerHTML = DOMPurify.sanitize(value, {
                ADD_ATTR: ['target'],
                ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|chrome-extension):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i
            });
            contentElement.querySelectorAll('a[target]').forEach(link => { link.rel = 'noopener noreferrer'; });
        } else contentElement.textContent = value;
        position();
    }

    // Le pointeur est sur l'élément, sur le panneau ou sur l'explication "?" ouverte depuis ce panneau
    function isPointerInside() {
        return element.matches(':hover') || !!panel?.matches(':hover') || !!helpHandle?.isPointerInside();
    }

    function hide() {
        // L'explication d'abord : sa fermeture reprogramme une fermeture de ce panneau, annulée juste après
        helpHandle?.destroy();
        helpHandle = null;
        clearTimeout(hideTimer);
        clearTimeout(showTimer);
        clearInterval(refreshTimer);
        window.removeEventListener('scroll', position, true);
        window.removeEventListener('resize', position);
        const wasVisible = !!panel;
        panel?.remove();
        panel = null;
        contentElement = null;
        lastValue = null;
        if (wasVisible) onHide();
    }

    function scheduleHide() {
        clearTimeout(showTimer);
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            if (isPointerInside()) scheduleHide();
            else hide();
        }, hideDelay);
    }

    function onElementEnter() {
        clearTimeout(hideTimer);
        if (panel) return;
        clearTimeout(showTimer);
        if (showDelay > 0) showTimer = setTimeout(show, showDelay);
        else show();
    }

    function show() {
        clearTimeout(hideTimer);
        if (panel || !(getValue() ?? '')) return;

        panel = document.createElement('div');
        panel.className = 'wedaHelper-hoverInfo';
        Object.assign(panel.style, {
            position: 'fixed', left: '0', top: '0', zIndex: String(zIndex), boxSizing: 'border-box',
            maxWidth, maxHeight: '60vh', overflow: 'auto', background: '#fff', color: '#222',
            border: '1px solid #888', borderRadius: '4px', font: '12px sans-serif', boxShadow: '0 2px 8px rgba(0,0,0,0.3)'
        });
        contentElement = document.createElement('div');
        // Marge à droite : la place des icônes (copier, ?, fermer) en haut à droite
        Object.assign(contentElement.style, { padding: '8px 68px 8px 8px', whiteSpace: html ? 'normal' : 'pre-line', ...contentStyle });

        const actions = document.createElement('div');
        Object.assign(actions.style, { position: 'absolute', top: '2px', right: '3px', display: 'flex', gap: '2px' });
        const copyButton = createButton('📋', 'Copier le message', () => {
            navigator.clipboard.writeText(contentElement?.innerText.trim() ?? '').then(() => {
                copyButton.textContent = '✓';
                setTimeout(() => { copyButton.textContent = '📋'; }, 1200);
            }).catch(error => console.warn('[hoverInfoPanel] Copie impossible :', error));
        });
        actions.append(copyButton);
        if (helpIcon) {
            const helpButton = createButton('?', 'À propos de cette bulle', () => {
                if (helpHandle.isVisible()) helpHandle.hide();
                else helpHandle.show();
            });
            const helpLevel = helpDepth + 1;
            const help = helpFor(helpLevel);
            // Fermée, l'explication reprogramme la fermeture de ce panneau si le pointeur l'a quitté
            helpHandle = attachHoverInfo(helpButton, {
                content: help.text, html: help.html, placement: 'bottom', maxWidth: '260px', zIndex: zIndex + 1,
                helpIcon: helpLevel < SECRET_LEVEL, helpDepth: helpLevel, onHide: scheduleHide
            });
            actions.append(helpButton);
        }
        actions.append(createButton('✕', 'Fermer', hide));
        panel.append(contentElement, actions);

        panel.addEventListener('mouseenter', () => clearTimeout(hideTimer));
        panel.addEventListener('mouseleave', scheduleHide);
        document.body.appendChild(panel);
        update();

        window.addEventListener('scroll', position, true);
        window.addEventListener('resize', position);
        refreshTimer = setInterval(() => {
            // L'élément a disparu sans mouseleave : le panneau ne doit pas rester orphelin
            if (!element.isConnected) hide();
            else if (refreshMs > 0 && typeof content === 'function') {
                update();
                position();
            }
        }, refreshMs > 0 && typeof content === 'function' ? refreshMs : 300);
    }

    element.wedaHoverInfo?.destroy();
    element.addEventListener('mouseenter', onElementEnter);
    element.addEventListener('mouseleave', scheduleHide);

    const handle = {
        show,
        hide,
        isVisible: () => !!panel,
        isPointerInside,
        update,
        destroy: () => {
            hide();
            element.removeEventListener('mouseenter', onElementEnter);
            element.removeEventListener('mouseleave', scheduleHide);
            if (element.wedaHoverInfo === handle) delete element.wedaHoverInfo;
        }
    };
    element.wedaHoverInfo = handle;
    return handle;
}
