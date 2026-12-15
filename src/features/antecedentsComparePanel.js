/**
 * @file antecedentsComparePanel.js
 * @description Panneau affiché au clic sur le bouton « Antécédents » du PDF Parser (@see addAntecedentsButton) :
 * compare les antécédents existants du patient aux opérations proposées par l'IA
 * (ajouter = vert, modifier = orange, supprimer = rouge) et permet de valider ou non chacune d'elles.
 *
 * @requires pdfParser.js (resolveCurrentPatientIdWithWait via offscreenBridge.js, libelleCim10)
 * @requires callableFunctions.js (recoverPatientData)
 * @requires floatingPanelLayout.js
 */

const ATCD_PANEL_STYLE_ID = 'wh-atcd-panel-style';
const ATCD_PANEL_ID = 'wh-atcd-panel';
/** Place du panneau selon la page, renseignée par un addTweak (messagerie) : (button) => {geometry, release} | null. */
let antecedentsPanelPlaceProvider = null;

function injectAntecedentsPanelStyle() {
    if (document.getElementById(ATCD_PANEL_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = ATCD_PANEL_STYLE_ID;
    style.textContent = `
        .wh-atcd-panel { color: #222; font-size: 13px; text-align: left; }
        .wh-atcd-panel h4 { margin: 8px 0 4px; padding: 2px 6px; font-size: 11px; font-weight: bold; text-transform: uppercase;
            background: #dde6f2; color: #1d3f6e; border: 1px solid #a0a0a0; border-radius: 3px; }
        .wh-atcd-icon { width: 20px; text-align: center; flex: none; }
        .wh-atcd-title { font-size: 10pt; }
        .wh-atcd-code { color: #a0a0a0; margin-left: 4px; }
        .wh-atcd-date { margin-left: 6px; font-weight: bold; }
        .wh-atcd-date.debut { color: #000; font-weight: normal; }
        .wh-atcd-date.ponctuelle { color: #006000; }
        .wh-atcd-date.fin { color: #555; font-weight: normal; }
        .wh-atcd-date.alerte { color: #ff0000; }
        .wh-atcd-desc { font-size: x-small; color: #333; white-space: pre-line; }
        .wh-atcd-toolbar { display: flex; gap: 6px; align-items: center; position: sticky; top: 0; background: #fff; padding-bottom: 4px; }
        .wh-atcd-row { display: flex; gap: 6px; align-items: flex-start; padding: 3px 4px; margin: 2px 0; border: 1px solid #e0e0e0; border-left: 4px solid transparent; border-radius: 5px; }
        .wh-atcd-row.existing { color: #000; }
        .wh-atcd-row.ajouter { background: #e6f7e6; border-left-color: #2e9e2e; }
        .wh-atcd-row.modifier { background: #fff3da; border-left-color: #e69500; }
        .wh-atcd-row.supprimer { background: #fde4e4; border-left-color: #d32f2f; }
        .wh-atcd-row.supprimer .wh-atcd-title { text-decoration: line-through; }
        .wh-atcd-row.refused { opacity: .45; }
        .wh-atcd-details { font-size: 12px; color: #444; white-space: pre-line; }
        .wh-atcd-tag { font-weight: bold; margin-right: 4px; }
    `;
    document.head.appendChild(style);
}

function normalizeAtcdText(text) {
    return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

/** Opération → intitulé de l'antécédent existant visé (modifier / supprimer). */
function atcdOperationTarget(op) {
    return op.nomCible || op.data?.nom || '';
}

function atcdItemMatchesOperation(item, op) {
    const target = normalizeAtcdText(atcdOperationTarget(op));
    if (!target) return false;
    return normalizeAtcdText(item.titre) === target || normalizeAtcdText(item.cim10Code) === target;
}

function isNewSurgeryES(op) {
    const section = normalizeAtcdText(op.data?.onglet);
    return op.action === "ajouter" && (!op.data?.searchType || op.data.searchType === "CIM10") &&
        /\bchir(?:urgie|urgicale?s?|urgicaux)?\b/.test(section) && !/familia|allerg/.test(section);
}

async function atcdOperationDetails(op) {
    const name = op.data?.nom || op.nomCible || '';
    const label = /^[A-Z]\d{2}(\.\d+)?$/i.test(name) && typeof libelleCim10 === 'function' ? await libelleCim10(name) : null;
    const { nom, searchType, onglet, ...changes } = op.data || {};
    const details = Object.entries(changes).filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => k === "datePonctuelle" && isNewSurgeryES(op) ? `Date de l’intervention · ${v}` : `${k} : ${v}`);
    if (op.action === 'modifier' && nom && nom !== op.nomCible) details.unshift(`nouveau nom : ${nom}`);
    return { name, label, details };
}

const ATCD_DATE_LABELS = { debut: 'Début', fin: 'Fin', ponctuelle: '', alerte: 'Alerte' };

/** Icône de l'onglet, à la manière de Weda (pathologie, divers, allergie). */
function atcdSectionIcon(sectionTitle) {
    const title = normalizeAtcdText(sectionTitle);
    if (title.includes('allerg')) return '🟠';
    if (title.includes('divers')) return '📋';
    return '🩺';
}

/** Titre, code gris, dates colorées puis description en petit, comme dans le volet médical de Weda. */
function buildExistingAtcdContent(item, op) {
    const wrapper = document.createElement('div');
    const title = document.createElement('span');
    title.className = 'wh-atcd-title';
    title.textContent = item.titre;
    wrapper.appendChild(title);
    if (item.cim10Code) {
        const code = document.createElement('span');
        code.className = 'wh-atcd-code';
        code.textContent = `[${item.cim10Code}]`;
        wrapper.appendChild(code);
    }
    Object.entries(ATCD_DATE_LABELS).filter(([key]) => item.dates?.[key]).forEach(([key, label]) => {
        const date = document.createElement('span');
        date.className = `wh-atcd-date ${key}`;
        date.textContent = `${label ? `${label} : ` : ''}${item.dates[key]}`;
        wrapper.appendChild(date);
    });
    if (item.description) {
        const description = document.createElement('div');
        description.className = 'wh-atcd-desc';
        description.textContent = item.description;
        wrapper.appendChild(description);
    }
    return wrapper;
}

function makeAtcdRow(className) {
    const row = document.createElement('div');
    row.className = `wh-atcd-row ${className}`;
    return row;
}

/**
 * Attache le panneau de comparaison à un bouton : un clic l'ouvre ou le ferme.
 * @param {HTMLElement} button
 * @param {Array<object>} operations - Opérations proposées (format de traiterAntecedentsBatch).
 * @param {object} [options]
 * @param {function(): Promise<string|number>} [options.getPatientId]
 * @param {function(number): void} [options.onSelectionChange] - Appelé avec le nombre d'opérations retenues.
 * @param {function(Array<object>): Promise<string>} [options.onApply] - Appelé par « Valider la sélection » avec les opérations
 *   retenues ; renvoie le message de résultat à afficher.
 * @param {function(HTMLElement): ({geometry: object, release: function(): void}|null)} [options.getPlacement] - Appelé à chaque ouverture avec le bouton ;
 *   renvoie la géométrie (@see attachFloatingPanel) où placer le panneau, et la fonction qui libère cette place à sa fermeture.
 *   Par défaut, la place fournie par antecedentsPanelPlaceProvider ; null : géométrie mémorisée.
 * @returns {{getSelectedOperations: function(): Array<object>, destroy: function(): void}}
 */
function attachAntecedentsComparePanel(button, operations, { getPatientId = resolveCurrentPatientIdWithWait, onSelectionChange = () => { }, onApply = null, getPlacement = () => antecedentsPanelPlaceProvider?.(button) ?? null } = {}) {
    injectAntecedentsPanelStyle();
    const selected = new Set(operations.map((_, index) => index));
    let panel = null;
    let hideTimer = null;
    let existingPromise = null;
    let applying = false;
    let validateButton = null;
    let releasePlacement = null;
    const checkboxes = [];

    const refreshValidateButton = () => {
        if (validateButton) validateButton.disabled = applying || selected.size === 0;
    };
    const notify = () => {
        refreshValidateButton();
        onSelectionChange(selected.size);
    };

    const setAll = (value) => {
        selected.clear();
        if (value) operations.forEach((_, index) => selected.add(index));
        checkboxes.forEach((checkbox, index) => {
            checkbox.checked = value;
            checkbox.closest('.wh-atcd-row')?.classList.toggle('refused', !value);
        });
        notify();
    };

    const makeOperationCheckbox = (index) => {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = selected.has(index);
        checkbox.addEventListener('change', () => {
            if (checkbox.checked) selected.add(index); else selected.delete(index);
            checkbox.closest('.wh-atcd-row')?.classList.toggle('refused', !checkbox.checked);
            notify();
        });
        checkboxes[index] = checkbox;
        return checkbox;
    };

    const loadExisting = () => {
        existingPromise ??= (async () => {
            try {
                // patientId est le 2e argument de recoverPatientData, pas une option
                const res = await recoverPatientData({ categories: ['antecedents'], refreshMode: 'noRefresh' }, await getPatientId());
                if (res?.error) throw new Error(res.error);
                return res?.antecedents || [];
            } catch (error) {
                console.warn('[antecedentsComparePanel] Antécédents existants indisponibles :', error);
                return null;
            }
        })();
        return existingPromise;
    };

    const buildContent = async (isCurrent) => {
        const content = document.createDocumentFragment();

        const toolbar = document.createElement('div');
        toolbar.className = 'wh-atcd-toolbar';
        const status = document.createElement('span');
        status.className = 'wh-atcd-details';
        const validateSelection = document.createElement('button');
        validateButton = validateSelection;
        validateSelection.type = 'button';
        validateSelection.textContent = '✔ Valider la sélection';
        validateSelection.title = "Applique au dossier du patient toutes les opérations cochées";
        validateSelection.addEventListener('click', async () => {
            if (!onApply || applying || !selected.size) return;
            applying = true;
            validateSelection.disabled = true;
            cancelAll.disabled = true;
            status.textContent = 'Application en cours…';
            try {
                status.textContent = await onApply(operations.filter((_, index) => selected.has(index)));
            } catch (error) {
                status.textContent = `❌ ${error.message || error}`;
            }
            applying = false;
            hide(1500);
        });
        const cancelAll = document.createElement('button');
        cancelAll.type = 'button';
        cancelAll.textContent = '✖ Tout annuler';
        cancelAll.title = 'Décoche toutes les propositions et ferme le panneau';
        cancelAll.addEventListener('click', () => { setAll(false); hide(0); });
        const legend = document.createElement('span');
        legend.textContent = '🟩 ajouter  🟧 modifier  🟥 supprimer';
        toolbar.append(validateSelection, cancelAll, legend, status);
        refreshValidateButton();
        content.appendChild(toolbar);

        const existing = await loadExisting();
        const details = await Promise.all(operations.map(atcdOperationDetails));
        if (!isCurrent()) return null;
        const handled = new Set();

        const sections = [];
        const addToSection = (title) => {
            let section = sections.find(s => normalizeAtcdText(s.title) === normalizeAtcdText(title));
            if (!section) {
                section = { title: title || 'Autres', items: [] };
                sections.push(section);
            }
            return section;
        };
        // Afficher d'abord tous les ajouts, regroupés par onglet, puis le dossier existant.
        const additionsBySection = new Map();
        operations.forEach((op, index) => {
            if (op.action !== 'ajouter') return;
            const section = addToSection(op.data?.onglet);
            if (!additionsBySection.has(section)) additionsBySection.set(section, []);
            additionsBySection.get(section).push(index);
        });
        sections.push(...(existing || []).map(section => ({ title: section.titre, items: section.items || [] })));

        if (existing === null) {
            const warning = document.createElement('div');
            warning.textContent = '⚠️ Antécédents existants indisponibles : seules les propositions sont affichées.';
            content.appendChild(warning);
        }

        let previousTitle;
        sections.forEach(section => {
            const additions = additionsBySection.get(section) || [];
            if (!section.items.length && !additions.length) return;
            const title = document.createElement('h4');
            title.textContent = section.title;
            if (normalizeAtcdText(section.title) !== previousTitle) content.appendChild(title);
            previousTitle = normalizeAtcdText(section.title);

            section.items.forEach(item => {
                const index = operations.findIndex((op, i) => op.action !== 'ajouter' && !handled.has(i) && atcdItemMatchesOperation(item, op));
                const op = index >= 0 ? operations[index] : null;
                if (op) handled.add(index);
                const row = makeAtcdRow(op ? op.action : 'existing');
                if (op) {
                    row.appendChild(makeOperationCheckbox(index));
                    if (!selected.has(index)) row.classList.add('refused');
                }
                const icon = document.createElement('div');
                icon.className = 'wh-atcd-icon';
                icon.textContent = atcdSectionIcon(section.title);
                row.appendChild(icon);
                const text = buildExistingAtcdContent(item, op);
                if (op) {
                    const tag = document.createElement('span');
                    tag.className = 'wh-atcd-tag';
                    tag.textContent = op.action === 'supprimer' ? '🗑 À supprimer :' : '✏️ À modifier :';
                    text.prepend(tag);
                    if (op.action === 'supprimer') text.querySelector('.wh-atcd-title').style.textDecoration = 'line-through';
                    if (details[index].details.length) {
                        const extra = document.createElement('div');
                        extra.className = 'wh-atcd-details';
                        extra.textContent = `→ ${details[index].details.join('\n→ ')}`;
                        text.appendChild(extra);
                    }
                }
                row.appendChild(text);
                content.appendChild(row);
            });

            additions.forEach(index => {
                const row = makeAtcdRow('ajouter');
                row.appendChild(makeOperationCheckbox(index));
                if (!selected.has(index)) row.classList.add('refused');
                const text = document.createElement('div');
                const tag = document.createElement('span');
                tag.className = 'wh-atcd-tag';
                tag.textContent = '➕ À ajouter :';
                const name = document.createElement('span');
                name.className = 'wh-atcd-title';
                name.textContent = `${details[index].name}${details[index].label ? ` — ${details[index].label}` : ''}`;
                text.append(tag, name);
                if (details[index].details.length) {
                    const extra = document.createElement('div');
                    extra.className = 'wh-atcd-details';
                    extra.textContent = details[index].details.join('\n');
                    text.appendChild(extra);
                }
                row.appendChild(text);
                content.appendChild(row);
            });
        });

        // Modifier / supprimer dont l'antécédent n'a pas été retrouvé dans la liste existante
        const orphans = operations.map((op, index) => index).filter(index => operations[index].action !== 'ajouter' && !handled.has(index));
        if (orphans.length) {
            const title = document.createElement('h4');
            title.textContent = 'Antécédent visé introuvable';
            content.appendChild(title);
            orphans.forEach(index => {
                const op = operations[index];
                const row = makeAtcdRow(op.action);
                row.appendChild(makeOperationCheckbox(index));
                if (!selected.has(index)) row.classList.add('refused');
                const text = document.createElement('div');
                text.textContent = `${op.action} ${atcdOperationTarget(op)}${details[index].details.length ? ` : ${details[index].details.join(', ')}` : ''}`;
                row.appendChild(text);
                content.appendChild(row);
            });
        }
        return content;
    };

    const closePanel = () => {
        if (panel) closeFloatingWindow(ATCD_PANEL_ID);
    };
    // Appelé à la fermeture de la fenêtre, quelle qu'en soit la cause (✕, closePanel, closeFloatingWindow).
    const onPanelClosed = () => {
        clearTimeout(hideTimer);
        releasePlacement?.();
        releasePlacement = null;
        panel = null;
        validateButton = null;
        checkboxes.length = 0;
    };
    const hide = (delay = 0) => {
        clearTimeout(hideTimer);
        if (delay > 0) hideTimer = setTimeout(closePanel, delay);
        else closePanel();
    };

    const show = async () => {
        if (panel) {
            closePanel();
            return;
        }
        if (document.getElementById(ATCD_PANEL_ID)) return;
        // Place demandée à cette ouverture (ex. messagerie), imposée à la place de la géométrie mémorisée.
        const placement = getPlacement(button);
        releasePlacement = placement?.release ?? null;
        // Sans place imposée ni géométrie mémorisée, le panneau s'ouvre sous le bouton.
        const width = Math.min(560, getViewportWidth());
        const height = Math.min(500, getViewportHeight() * 0.65);
        const rect = button.getBoundingClientRect();
        const left = Math.max(0, Math.min(rect.left, getViewportWidth() - width));
        const top = Math.max(0, Math.min(rect.bottom + 2, getViewportHeight() - height));
        const { element, content: body } = await createFloatingWindow({
            id: ATCD_PANEL_ID,
            title: 'Antécédents',
            className: 'wh-atcd-panel',
            zIndex: 100000,
            minWidth: 260,
            minHeight: 200,
            defaultSize: { width: 'min(560px, 100vw)', height: 'min(500px, 65vh)' },
            defaultPosition: { right: Math.round(getViewportWidth() - left - width), bottom: Math.round(getViewportHeight() - top - height) },
            geometry: placement?.geometry,
            canClose: () => !applying,
            onClose: onPanelClosed
        });
        // Fermée pendant la création (ex. changement de courrier) : onPanelClosed a déjà tout nettoyé.
        if (!element.isConnected) return;
        panel = element;
        body.textContent = 'Chargement des antécédents…';
        try {
            const content = await buildContent(() => panel === element);
            if (panel === element && content) body.replaceChildren(content);
        } catch (error) {
            console.error('[antecedentsComparePanel] Erreur de chargement du panneau :', error);
            if (panel === element) body.textContent = 'Impossible de charger les antécédents.';
        }
    };

    button.addEventListener('click', show);

    return {
        getSelectedOperations: () => operations.filter((_, index) => selected.has(index)),
        destroy: () => {
            button.removeEventListener('click', show);
            clearTimeout(hideTimer);
            if (panel) {
                // Fermeture forcée, même pendant une application en cours
                applying = false;
                closePanel();
            }
        }
    };
}
