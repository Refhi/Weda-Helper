/**
 * @file floatingPanelLayout.js
 * @description Déplacement et redimensionnement de fenêtres flottantes positionnées dans le viewport.
 * Point d'entrée : createFloatingWindow (puis closeFloatingWindow). Plus bas : les briques internes (drag, resize, géométrie mémorisée).
 */

/**
 * Crée une fenêtre flottante au style harmonisé : barre de titre avec le titre à gauche et une croix de
 * fermeture à droite (optionnelle), déplaçable par la barre de titre et redimensionnable par les bords.
 * Son id est unique (une fenêtre déjà ouverte avec le même id est d'abord fermée) et sert aussi de repère pour
 * mémoriser sa position et sa taille (chrome.storage.local), restaurées à l'ouverture suivante.
 * @param {object} options
 * @param {string} options.id - Identifiant unique : id DOM de la fenêtre et repère de sauvegarde de sa géométrie.
 * @param {string} options.title - Titre affiché dans la barre de titre.
 * @param {boolean} [options.closable=true] - Affiche la croix de fermeture.
 * @param {boolean} [options.resizable=true]
 * @param {number} [options.minWidth=220]
 * @param {number} [options.minHeight=120]
 * @param {{right:number,bottom?:number,top?:number}} [options.defaultPosition] - Position par défaut (distance depuis droite, et depuis bas ou, si `top` est fourni, depuis le haut) quand rien n'est mémorisé.
 *   Ancrée en haut, la fenêtre grandit vers le bas avec son contenu ; ancrée en bas, elle est recalée pour que sa barre de titre reste visible.
 * @param {{width:number|string,height:number|string}} [options.defaultSize] - Taille par défaut (nombre en px ou valeur CSS) ; sinon la fenêtre s'adapte à son contenu.
 * @param {object|null} [options.geometry] - Géométrie imposée à l'ouverture (@see attachPersistentFloatingPanel), à la place de celle mémorisée.
 * @param {number} [options.zIndex=10000]
 * @param {string} [options.className] - Classe(s) CSS ajoutée(s) à la fenêtre.
 * @param {() => boolean} [options.canClose] - Appelé avant la fermeture ; false l'empêche.
 * @param {() => void} [options.onClose] - Appelé à la fermeture (croix ou closeFloatingWindow).
 * @param {boolean} [options.toolbar=false] - Ajoute sous la barre de titre une barre d'outils (toolbarEl) pour les boutons secondaires.
 * @param {HTMLElement} [options.parent=document.body] - Élément où insérer la fenêtre.
 * @param {boolean} [options.hideOnClose=false] - La fermeture masque la fenêtre au lieu de la supprimer : son contenu et ses
 *   références DOM sont conservés, et show() la ré-affiche (ex. chat IA).
 * @param {boolean} [options.startHidden=false] - Fenêtre créée masquée (avec hideOnClose).
 * @param {object} [options.style] - Styles CSS surchargeant ceux de la fenêtre.
 * @param {object} [options.titleBarStyle] - Styles CSS surchargeant ceux de la barre de titre (ex. thème sombre).
 * @param {object} [options.toolbarStyle] - Styles CSS surchargeant ceux de la barre d'outils.
 * @param {object} [options.contentStyle] - Styles CSS surchargeant ceux du conteneur de contenu.
 * @returns {Promise<{element: HTMLElement, content: HTMLElement, titleEl: HTMLElement, toolbarEl: HTMLElement|null, close: () => void, show: () => void, layout: object}>}
 *   content : conteneur (défilant) où placer le contenu de la fenêtre.
 */
async function createFloatingWindow({
    id,
    title,
    closable = true,
    resizable = true,
    minWidth = 220,
    minHeight = 120,
    defaultPosition = { right: 20, bottom: 20 },
    defaultSize = null,
    geometry,
    zIndex = 10000,
    className = '',
    canClose = () => true,
    onClose = () => {},
    toolbar = false,
    parent = document.body,
    hideOnClose = false,
    startHidden = false,
    style = {},
    titleBarStyle = {},
    toolbarStyle = {},
    contentStyle = {}
}) {
    if (!id) throw new Error('[floatingPanelLayout] createFloatingWindow : id obligatoire.');
    closeFloatingWindow(id);

    const element = document.createElement('div');
    element.id = id;
    if (className) element.className = className;
    Object.assign(element.style, {
        position: 'fixed', right: `${defaultPosition.right}px`,
        ...(defaultPosition.top !== undefined
            ? { top: `${defaultPosition.top}px`, bottom: 'auto' }
            : { bottom: `${defaultPosition.bottom}px` }),
        boxSizing: 'border-box', zIndex: String(zIndex), display: 'flex', flexDirection: 'column',
        maxWidth: '100vw', maxHeight: '90vh', background: '#fff', border: '1px solid #888', borderRadius: '4px',
        font: '12px sans-serif', boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
        // Masquée le temps de restaurer la géométrie mémorisée, pour ne pas la voir "sauter".
        visibility: 'hidden',
        ...style
    });
    if (defaultSize) {
        element.style.width = toCssSize(defaultSize.width);
        element.style.height = toCssSize(defaultSize.height);
    }

    let layout = null;
    const close = () => {
        if (!element.isConnected || !canClose()) return;
        if (hideOnClose) {
            if (element.style.display === 'none') return;
            element.style.display = 'none';
        } else {
            layout?.destroy();
            element.remove();
        }
        onClose();
    };
    const show = () => { element.style.display = style.display || 'flex'; };
    element.addEventListener('wedaHelperCloseWindow', close);

    const { titleBar, titleEl, toolbarEl } = addFloatingTitleBar(element, {
        title, closable, onClose: close, withToolbar: toolbar, style: titleBarStyle, toolbarStyle
    });

    const content = document.createElement('div');
    Object.assign(content.style, { flex: '1 1 auto', minHeight: '0', overflow: 'auto', padding: '8px', ...contentStyle });

    element.appendChild(content);
    parent.appendChild(element);

    layout = attachPersistentFloatingPanel(element, {
        id,
        initialGeometry: geometry,
        dragHandle: titleBar,
        resizable,
        minWidth,
        minHeight,
        fallbackSize: defaultSize && typeof defaultSize.width === 'number' && typeof defaultSize.height === 'number' ? defaultSize : undefined,
        canStartDrag: canStartFloatingDrag
    });
    await layout.ready;
    element.style.visibility = '';
    if (startHidden) element.style.display = 'none';
    return { element, content, titleEl, toolbarEl, close, show, layout };
}

/**
 * Ferme la fenêtre flottante portant cet id (la fenêtre doit avoir été créée par createFloatingWindow).
 * @returns {boolean} true si la fenêtre existait
 */
function closeFloatingWindow(id) {
    const element = document.getElementById(id);
    if (!element) return false;
    element.dispatchEvent(new CustomEvent('wedaHelperCloseWindow'));
    return true;
}

/**
 * Ajoute en tête d'une fenêtre la barre de titre commune : titre à gauche (tronqué par « … » si
 * l'espace manque) et croix de fermeture à droite, toujours visible. Les boutons secondaires vont dans la barre d'outils
 * optionnelle placée dessous (elle passe à la ligne plutôt que de pousser la croix hors champ).
 * @param {HTMLElement} element
 * @param {object} options
 * @param {string} options.title
 * @param {boolean} [options.closable=true]
 * @param {() => void} [options.onClose] - Appelé au clic sur la croix.
 * @param {boolean} [options.withToolbar=false]
 * @param {object} [options.style] - Styles CSS surchargeant ceux de la barre de titre (ex. couleurs d'un thème sombre).
 * @param {object} [options.toolbarStyle] - Styles CSS surchargeant ceux de la barre d'outils.
 * @returns {{titleBar: HTMLElement, titleEl: HTMLElement, closeButton: HTMLButtonElement|null, toolbarEl: HTMLElement|null}}
 */
function addFloatingTitleBar(element, { title, closable = true, onClose = () => {}, withToolbar = false, style = {}, toolbarStyle = {} }) {
    const titleBar = document.createElement('div');
    Object.assign(titleBar.style, {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flex: '0 0 auto',
        padding: '6px 8px', background: '#f0f0f0', borderBottom: '1px solid #ccc', borderRadius: '4px 4px 0 0',
        cursor: 'move', userSelect: 'none', touchAction: 'none', ...style
    });
    const titleEl = document.createElement('span');
    titleEl.textContent = title;
    Object.assign(titleEl.style, {
        fontWeight: 'bold', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
    });
    titleBar.appendChild(titleEl);

    let closeButton = null;
    if (closable) {
        closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.textContent = '✕';
        closeButton.title = 'Fermer';
        closeButton.setAttribute('aria-label', 'Fermer');
        Object.assign(closeButton.style, {
            border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: '14px', lineHeight: '1',
            padding: '2px 4px', flex: '0 0 auto'
        });
        closeButton.addEventListener('click', onClose);
        titleBar.appendChild(closeButton);
    }

    let toolbarEl = null;
    if (withToolbar) {
        toolbarEl = document.createElement('div');
        Object.assign(toolbarEl.style, {
            display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px', flex: '0 0 auto', padding: '4px 8px',
            background: '#f8f8f8', borderBottom: '1px solid #ddd', ...toolbarStyle
        });
    }
    element.prepend(titleBar, ...(toolbarEl ? [toolbarEl] : []));
    return { titleBar, titleEl, closeButton, toolbarEl };
}

/** Le déplacement par la barre de titre ne doit pas démarrer sur un bouton (croix, outils). */
function canStartFloatingDrag(event) {
    return !event.target.closest('button');
}

/** Valeur CSS d'une dimension : un nombre est en pixels, une chaîne est reprise telle quelle (ex. "min(560px, 100vw)"). */
function toCssSize(value) {
    return typeof value === 'number' ? `${value}px` : value;
}

// --- Briques internes ---

// clientWidth/clientHeight excluent la scrollbar, comme le viewport des éléments position: fixed (contrairement à innerWidth/innerHeight).
function getViewportWidth() {
    return document.documentElement.clientWidth;
}
function getViewportHeight() {
    return document.documentElement.clientHeight;
}

function bindFloatingDragHandle(handleEl, {
    getStartRect,
    applyPosition,
    savePosition,
    suppressClickOnDrag = false,
    canStartDrag = () => true
}) {
    let isDragging = false;
    let pointerStartX = 0;
    let pointerStartY = 0;
    let startRight = 0;
    let startBottom = 0;
    let suppressClick = false;
    let pointerId = null;

    function onPointerMove(event) {
        if (event.pointerId !== pointerId) return;
        // Bouton relâché sans que le pointerup ait été reçu (hors de la page, au-dessus d'un iframe…) : on termine le déplacement
        if (event.buttons === 0) {
            finishDrag();
            return;
        }
        const deltaX = event.clientX - pointerStartX;
        const deltaY = event.clientY - pointerStartY;
        if (!isDragging && (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4)) {
            isDragging = true;
            if (suppressClickOnDrag) suppressClick = true;
        }
        if (isDragging) applyPosition(startRight - deltaX, startBottom - deltaY);
    }

    function stopTracking() {
        if (pointerId !== null && handleEl.hasPointerCapture(pointerId)) handleEl.releasePointerCapture(pointerId);
        document.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('pointerup', onPointerUp);
        document.removeEventListener('pointercancel', onPointerUp);
        pointerId = null;
    }

    function finishDrag() {
        stopTracking();
        if (isDragging) {
            const currentOffset = getStartRect();
            savePosition(applyPosition(currentOffset.right, currentOffset.bottom));
        }
        isDragging = false;
    }

    function onPointerUp(event) {
        if (event.pointerId !== pointerId) return;
        finishDrag();
    }

    function onPointerDown(event) {
        if (event.button !== 0 || pointerId !== null || !canStartDrag(event)) return;
        pointerStartX = event.clientX;
        pointerStartY = event.clientY;
        const offset = getStartRect();
        startRight = offset.right;
        startBottom = offset.bottom;
        suppressClick = false;
        pointerId = event.pointerId;
        // Les événements suivent la souris même si elle sort de la fenêtre ou passe au-dessus d'un iframe
        handleEl.setPointerCapture(pointerId);
        document.addEventListener('pointermove', onPointerMove);
        document.addEventListener('pointerup', onPointerUp);
        document.addEventListener('pointercancel', onPointerUp);
    }

    function onClick(event) {
        if (!suppressClick) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick = false;
    }

    handleEl.addEventListener('pointerdown', onPointerDown);
    if (suppressClickOnDrag) handleEl.addEventListener('click', onClick, true);
    return () => {
        stopTracking();
        handleEl.removeEventListener('pointerdown', onPointerDown);
        if (suppressClickOnDrag) handleEl.removeEventListener('click', onClick, true);
    };
}

function getFloatingPanelResizeDirection(element, event, threshold = 8) {
    const rect = element.getBoundingClientRect();
    const nearLeft = event.clientX <= rect.left + threshold;
    const nearRight = event.clientX >= rect.right - threshold;
    const nearTop = event.clientY <= rect.top + threshold;
    const nearBottom = event.clientY >= rect.bottom - threshold;
    if (nearTop && nearLeft) return 'nw';
    if (nearTop && nearRight) return 'ne';
    if (nearBottom && nearLeft) return 'sw';
    if (nearBottom && nearRight) return 'se';
    if (nearLeft) return 'w';
    if (nearRight) return 'e';
    if (nearTop) return 'n';
    if (nearBottom) return 's';
    return '';
}

function makeFloatingPanelResizable(element, { minWidth, minHeight, onResizeEnd = () => {} }) {
    const cursors = {
        n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
        ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize'
    };
    let direction = '';
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let startRect = null;
    let previousBodyUserSelect = '';

    function onResizeMove(event) {
        if (event.pointerId !== pointerId || !startRect) return;
        // Bouton relâché sans que le pointerup ait été reçu (hors de la page, au-dessus d'un iframe…) : on termine le redimensionnement
        if (event.buttons === 0) {
            finishResize();
            return;
        }
        const deltaX = event.clientX - startX;
        const deltaY = event.clientY - startY;
        const effectiveMinWidth = Math.min(minWidth, getViewportWidth());
        const effectiveMinHeight = Math.min(minHeight, getViewportHeight());
        let left = startRect.left;
        let top = startRect.top;
        let width = startRect.width;
        let height = startRect.height;
        if (direction.includes('e')) width = Math.min(Math.max(effectiveMinWidth, width + deltaX), getViewportWidth() - left);
        if (direction.includes('s')) height = Math.min(Math.max(effectiveMinHeight, height + deltaY), getViewportHeight() - top);
        if (direction.includes('w')) {
            left = Math.max(0, Math.min(startRect.left + deltaX, startRect.right - effectiveMinWidth));
            width = startRect.right - left;
        }
        if (direction.includes('n')) {
            top = Math.max(0, Math.min(startRect.top + deltaY, startRect.bottom - effectiveMinHeight));
            height = startRect.bottom - top;
        }
        left = Math.min(Math.max(0, left), getViewportWidth() - effectiveMinWidth);
        top = Math.min(Math.max(0, top), getViewportHeight() - effectiveMinHeight);
        element.style.left = `${left}px`;
        element.style.top = `${top}px`;
        element.style.right = 'auto';
        element.style.bottom = 'auto';
        element.style.width = `${Math.min(width, getViewportWidth() - left)}px`;
        element.style.height = `${Math.min(height, getViewportHeight() - top)}px`;
    }

    function stopResize() {
        if (pointerId === null) return;
        if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
        pointerId = null;
        startRect = null;
        direction = '';
        element.classList.remove('wedaHelper-resizing');
        document.body.style.userSelect = previousBodyUserSelect;
        document.removeEventListener('pointermove', onResizeMove);
        document.removeEventListener('pointerup', onResizeUp);
        document.removeEventListener('pointercancel', onResizeUp);
        element.style.cursor = '';
    }

    function finishResize() {
        const finalRect = element.getBoundingClientRect();
        stopResize();
        onResizeEnd(finalRect);
    }

    function onResizeUp(event) {
        if (event.pointerId !== pointerId) return;
        finishResize();
    }

    function onPointerMove(event) {
        if (pointerId === null) element.style.cursor = cursors[getFloatingPanelResizeDirection(element, event)] || '';
    }
    function onPointerLeave() {
        if (pointerId === null) element.style.cursor = '';
    }
    function onPointerDown(event) {
        if (event.button !== 0 || pointerId !== null) return;
        const nextDirection = getFloatingPanelResizeDirection(element, event);
        if (!nextDirection) return;
        event.preventDefault();
        event.stopPropagation();
        direction = nextDirection;
        pointerId = event.pointerId;
        // Les événements suivent la souris même si elle sort de la fenêtre, pour que le pointerup ne soit pas perdu
        element.setPointerCapture(pointerId);
        startX = event.clientX;
        startY = event.clientY;
        startRect = element.getBoundingClientRect();
        element.classList.add('wedaHelper-resizing');
        previousBodyUserSelect = document.body.style.userSelect;
        document.body.style.userSelect = 'none';
        document.addEventListener('pointermove', onResizeMove);
        document.addEventListener('pointerup', onResizeUp);
        document.addEventListener('pointercancel', onResizeUp);
        element.style.cursor = cursors[direction];
    }

    element.addEventListener('pointermove', onPointerMove);
    element.addEventListener('pointerleave', onPointerLeave);
    element.addEventListener('pointerdown', onPointerDown, true);
    return () => {
        stopResize();
        element.removeEventListener('pointermove', onPointerMove);
        element.removeEventListener('pointerleave', onPointerLeave);
        element.removeEventListener('pointerdown', onPointerDown, true);
    };
}

/**
 * Convertit un rect DOM en distances depuis le bas/droite du viewport.
 * @returns {{right: number, bottom: number}}
 */
function rectToBottomRightOffset(rect) {
    return {
        right: Math.round(getViewportWidth() - rect.right),
        bottom: Math.round(getViewportHeight() - rect.bottom)
    };
}

/**
 * Gère une fenêtre flottante ancrée en bas/droite : déplacement, redimensionnement optionnel et
 * recalage au redimensionnement du viewport. La position est en distance depuis bas/droite pour
 * ne pas "sauter" quand la taille de l'écran change.
 * @param {HTMLElement} element
 * @param {object} options
 * @param {HTMLElement|null} [options.dragHandle] - Élément qui déclenche le déplacement.
 * @param {boolean} [options.resizable=false] - Active le redimensionnement par les bords.
 * @param {number} [options.minWidth=0]
 * @param {number} [options.minHeight=0]
 * @param {{width:number,height:number}} [options.fallbackSize] - Taille utilisée pour clamper si l'élément est masqué.
 * @param {(event: PointerEvent) => boolean} [options.canStartDrag]
 * @param {boolean} [options.suppressClickOnDrag=false]
 * @param {(geometry: {right:number,bottom:number,width:number,height:number}) => void} [options.onChange] - Appelé après un déplacement, un redimensionnement ou un recalage.
 * @returns {{applyGeometry: Function, getGeometry: Function, destroy: Function}}
 */
function attachFloatingPanel(element, {
    dragHandle = null,
    resizable = false,
    minWidth = 0,
    minHeight = 0,
    fallbackSize = { width: 0, height: 0 },
    canStartDrag = () => true,
    suppressClickOnDrag = false,
    onChange = () => {}
} = {}) {
    const getGeometry = () => {
        const rect = element.getBoundingClientRect();
        return {
            ...rectToBottomRightOffset(rect),
            width: Math.round(rect.width),
            height: Math.round(rect.height)
        };
    };

    const setPosition = (right, bottom) => {
        const rect = element.getBoundingClientRect();
        const width = rect.width || element.offsetWidth || fallbackSize.width;
        const height = rect.height || element.offsetHeight || fallbackSize.height;
        const clamped = {
            right: Math.min(Math.max(0, right), Math.max(0, getViewportWidth() - width)),
            bottom: Math.min(Math.max(0, bottom), Math.max(0, getViewportHeight() - height))
        };
        element.style.left = 'auto';
        element.style.top = 'auto';
        element.style.right = `${clamped.right}px`;
        element.style.bottom = `${clamped.bottom}px`;
        return clamped;
    };

    const applyGeometry = (geometry) => {
        if (resizable && geometry.width && geometry.height) {
            element.style.width = `${Math.min(getViewportWidth(), Math.max(minWidth, geometry.width))}px`;
            element.style.height = `${Math.min(getViewportHeight(), Math.max(minHeight, geometry.height))}px`;
        }
        setPosition(geometry.right, geometry.bottom);
        return getGeometry();
    };

    const dragCleanup = dragHandle ? bindFloatingDragHandle(dragHandle, {
        getStartRect: getGeometry,
        applyPosition: setPosition,
        savePosition: () => onChange(getGeometry()),
        suppressClickOnDrag,
        canStartDrag: event => (!resizable || !getFloatingPanelResizeDirection(element, event)) && canStartDrag(event)
    }) : () => {};

    const resizeCleanup = resizable ? makeFloatingPanelResizable(element, {
        minWidth,
        minHeight,
        onResizeEnd: () => {
            const geometry = applyGeometry(getGeometry());
            onChange(geometry);
        }
    }) : () => {};

    const onViewportResize = () => {
        if (!element.style.right || !element.style.bottom || !element.getClientRects().length) return;
        const geometry = applyGeometry(getGeometry());
        onChange(geometry);
    };
    window.addEventListener('resize', onViewportResize);

    // Une fenêtre ancrée en bas/droite grandit vers le haut quand son contenu s'agrandit : sa barre de titre pourrait alors
    // sortir de l'écran. À chaque changement de taille, on la recale (setPosition borne la position pour que tout reste dans
    // le viewport). Les fenêtres ancrées en haut (top défini, voir createFloatingWindow) grandissent vers le bas : rien à faire.
    const sizeObserver = new ResizeObserver(() => {
        if (!element.getClientRects().length || !element.style.right || !element.style.bottom) return;
        if (element.style.top && element.style.top !== 'auto') return;
        const { right, bottom } = getGeometry();
        setPosition(right, bottom);
    });
    sizeObserver.observe(element);

    return {
        applyGeometry,
        getGeometry,
        destroy: () => {
            dragCleanup();
            resizeCleanup();
            sizeObserver.disconnect();
            window.removeEventListener('resize', onViewportResize);
        }
    };
}

//----------------------------------------------------------------------------------------
// Fenêtres flottantes : persistance par identifiant, et fenêtre standardisée
//----------------------------------------------------------------------------------------
/** Préfixe de la clé de stockage où sont mémorisées position et taille d'une fenêtre (suivi de son id). */
const FLOATING_WINDOW_GEOMETRY_KEY_PREFIX = 'floatingWindowGeometry_';

/** Une géométrie mémorisée est exploitable si right/bottom sont des nombres, et width/height absents ou strictement positifs. */
function isValidFloatingGeometry(geometry) {
    if (!geometry || !Number.isFinite(geometry.right) || !Number.isFinite(geometry.bottom)) return false;
    const hasSize = geometry.width !== undefined || geometry.height !== undefined;
    return !hasSize || (Number.isFinite(geometry.width) && Number.isFinite(geometry.height) && geometry.width > 0 && geometry.height > 0);
}

/**
 * Charge la géométrie mémorisée pour l'id d'une fenêtre.
 * @returns {Promise<{right:number,bottom:number,width?:number,height?:number}|null>} null si rien (ou rien de valide) n'est mémorisé
 */
async function loadFloatingGeometry(id) {
    const key = FLOATING_WINDOW_GEOMETRY_KEY_PREFIX + id;
    try {
        const geometry = (await chrome.storage.local.get(key))[key];
        return isValidFloatingGeometry(geometry) ? geometry : null;
    } catch (error) {
        console.error(`[floatingPanelLayout] Erreur de chargement de la géométrie de "${id}" :`, error);
        return null;
    }
}

function saveFloatingGeometry(id, geometry) {
    return chrome.storage.local.set({ [FLOATING_WINDOW_GEOMETRY_KEY_PREFIX + id]: geometry })
        .catch(error => console.error(`[floatingPanelLayout] Erreur de sauvegarde de la géométrie de "${id}" :`, error));
}

/**
 * Comme attachFloatingPanel, mais position et taille sont mémorisées et restaurées d'après l'identifiant de la fenêtre.
 * @param {HTMLElement} element
 * @param {object} options - Mêmes options que attachFloatingPanel, plus :
 * @param {string} options.id - Identifiant unique de la fenêtre, repère de sauvegarde de sa géométrie.
 * @param {object|null} [options.initialGeometry] - Géométrie à appliquer immédiatement (et de façon synchrone) à la place de celle
 *   mémorisée : soit préchargée (@see loadFloatingGeometry, pour éviter tout affichage à la position par défaut), soit imposée
 *   (ex. place réservée). null : position par défaut. Si absent, la géométrie mémorisée est chargée puis appliquée.
 * @returns {{applyGeometry: Function, getGeometry: Function, destroy: Function, ready: Promise<void>}}
 *   ready : résolue quand la géométrie initiale est appliquée.
 */
function attachPersistentFloatingPanel(element, { id, initialGeometry, onChange = () => {}, ...options }) {
    if (!id) throw new Error('[floatingPanelLayout] attachPersistentFloatingPanel : id obligatoire.');
    const layout = attachFloatingPanel(element, {
        ...options,
        onChange: geometry => {
            saveFloatingGeometry(id, geometry);
            onChange(geometry);
        }
    });
    const applyInitial = geometry => {
        // La fenêtre a pu être fermée pendant le chargement
        if (geometry && element.isConnected) layout.applyGeometry({ ...layout.getGeometry(), ...geometry });
    };
    let ready;
    if (initialGeometry !== undefined) {
        applyInitial(initialGeometry);
        ready = Promise.resolve();
    } else {
        ready = loadFloatingGeometry(id).then(applyInitial);
    }
    return { ...layout, ready };
}
