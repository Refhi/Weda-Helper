/**
 * @file hoverInfoPanel.js
 * @description Panneau d'information affiché au survol d'un élément, à la place d'une infobulle native (title) :
 * contenu HTML ou texte, 8 positions possibles autour de l'élément, rémanence réglable (le panneau reste affiché
 * quelques instants après la sortie de la souris, ce qui laisse le temps de l'atteindre), croix de fermeture et
 * icône "copier le message".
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
 * @param {number} [options.refreshMs=0] - Si > 0 et `content` est une fonction : période de mise à jour du panneau ouvert.
 * @returns {{show: Function, hide: Function, update: Function, destroy: Function}}
 */
function attachHoverInfo(element, { content, html = false, placement = 'bottom', hideDelay = 200, refreshMs = 0 } = {}) {
    const PLACEMENTS = ['top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left', 'top-left'];
    const GAP = 6;
    const Z_INDEX = 10002; // au-dessus des fenêtres flottantes (createFloatingWindow : 10000)
    const OPPOSITE_SIDE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

    if (!PLACEMENTS.includes(placement)) {
        throw new Error(`[hoverInfoPanel] placement inconnu : "${placement}" (attendu : ${PLACEMENTS.join(', ')}).`);
    }

    let panel = null;
    let contentElement = null;
    let hideTimer = null;
    let refreshTimer = null;
    let lastValue = null;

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
        const { left, top } = computePosition(element.getBoundingClientRect(), panel.getBoundingClientRect());
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
    }

    // Ne touche au DOM que si le contenu a changé, pour ne pas perdre une sélection de texte inutilement
    function update() {
        if (!panel) return;
        const value = getValue() ?? '';
        if (value === lastValue) return;
        lastValue = value;
        if (html && typeof DOMPurify !== 'undefined') contentElement.innerHTML = DOMPurify.sanitize(value);
        else contentElement.textContent = value;
        position();
    }

    function hide() {
        clearTimeout(hideTimer);
        clearInterval(refreshTimer);
        window.removeEventListener('scroll', position, true);
        window.removeEventListener('resize', position);
        panel?.remove();
        panel = null;
        contentElement = null;
        lastValue = null;
    }

    function scheduleHide() {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hide, hideDelay);
    }

    function show() {
        clearTimeout(hideTimer);
        if (panel || !(getValue() ?? '')) return;

        panel = document.createElement('div');
        panel.className = 'wedaHelper-hoverInfo';
        Object.assign(panel.style, {
            position: 'fixed', left: '0', top: '0', zIndex: String(Z_INDEX), boxSizing: 'border-box',
            maxWidth: 'min(420px, 100vw)', maxHeight: '60vh', overflow: 'auto', background: '#fff', color: '#222',
            border: '1px solid #888', borderRadius: '4px', font: '12px sans-serif', boxShadow: '0 2px 8px rgba(0,0,0,0.3)'
        });
        contentElement = document.createElement('div');
        // Marge à droite : la place des icônes (copier, fermer) en haut à droite
        Object.assign(contentElement.style, { padding: '8px 50px 8px 8px', whiteSpace: html ? 'normal' : 'pre-line' });

        const actions = document.createElement('div');
        Object.assign(actions.style, { position: 'absolute', top: '2px', right: '3px', display: 'flex', gap: '2px' });
        const copyButton = createButton('📋', 'Copier le message', () => {
            navigator.clipboard.writeText(contentElement?.innerText.trim() ?? '').then(() => {
                copyButton.textContent = '✓';
                setTimeout(() => { copyButton.textContent = '📋'; }, 1200);
            }).catch(error => console.warn('[hoverInfoPanel] Copie impossible :', error));
        });
        actions.append(copyButton, createButton('✕', 'Fermer', hide));
        panel.append(contentElement, actions);

        panel.addEventListener('mouseenter', () => clearTimeout(hideTimer));
        panel.addEventListener('mouseleave', scheduleHide);
        document.body.appendChild(panel);
        update();

        window.addEventListener('scroll', position, true);
        window.addEventListener('resize', position);
        if (refreshMs > 0 && typeof content === 'function') {
            refreshTimer = setInterval(() => {
                // L'élément a disparu (ou a été désactivé) sans mouseleave : le panneau ne doit pas rester orphelin
                if (!element.isConnected) hide();
                else {
                    update();
                    position();
                }
            }, refreshMs);
        }
    }

    element.addEventListener('mouseenter', show);
    element.addEventListener('mouseleave', scheduleHide);

    return {
        show,
        hide,
        update,
        destroy: () => {
            hide();
            element.removeEventListener('mouseenter', show);
            element.removeEventListener('mouseleave', scheduleHide);
        }
    };
}
