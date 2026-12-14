/**
 * @file consultationPiano.js
 * @description Piano d'observation : compose une observation en cliquant sur des boutons (Présent / Absent / NR…)
 * devant chaque ligne d'un texte source markdown (option consultationPianoSource).
 * Les boutons sont définis par l'option consultationPianoButtons (JSON).
 *
 * Principe : chaque ligne écrite dans l'éditeur est un <div data-wh-piano="clé"> indépendant.
 * L'éditeur est la seule source de vérité : l'utilisateur peut retoucher le texte, ajouter ses propres lignes
 * ou en supprimer sans perturber le piano, qui ne touche qu'aux lignes qu'il a lui-même créées.
 *
 * @requires tweaks.js (addTweak), dom-oberver.js (waitForElement), storage.js (getOptionPromise)
 * @requires consultation.js (getEditorIframeNumber), floatingPanelLayout.js (createFloatingWindow, closeFloatingWindow)
 */

// ---------- 1. Source markdown -> modèle ----------

/**
 * Découpe "Libellé (info-bulle)" ou "Libellé : info-bulle" en { label, commentaire }.
 * Seul le libellé est écrit dans la consultation.
 * Ex. : "Fièvre (> 38°)" → { label: "Fièvre", commentaire: "> 38°" }
 *       "Toux : sèche"   → { label: "Toux", commentaire: "sèche" }
 */
function pianoSplitLabel(text) {
    const cut = text.search(/\s*\(|\s:\s/);
    const label = (cut < 0 ? text : text.slice(0, cut)).replace(/[\s?:]+$/, "");
    const commentaire = cut < 0 ? "" : text.slice(cut).replace(/^\s*[(:]\s*|\)\s*$/g, "");
    return { label, commentaire };
}

/**
 * Chaque ligne du texte source devient un jeton. Les lignes sans type reconnu sont ignorées.
 * Ex. : "# Symptômes"            → { type: "titre", text: "Symptômes" }
 *       "Signes fonctionnels :"  → { type: "type_section", text: "Signes fonctionnels :" }
 *       "  - Thoracique"         → { type: "item", indent: 2, text: "Thoracique" }
 */
function pianoTokenize(markdown) {
    return markdown.split(/\r?\n/).map(raw => {
        const titre = raw.match(/^#+\s*(.+?)\s*$/);
        if (titre) return { type: "titre", text: titre[1] };
        const item = raw.match(/^(\s*)[-*]\s+(.+?)\s*$/);
        if (item) return { type: "item", indent: item[1].length, text: item[2] };
        const typeSection = raw.trim();
        return /:$/.test(typeSection) ? { type: "type_section", text: typeSection } : null;
    }).filter(Boolean);
}

/**
 * @returns {{sections: {titre: string, entries: object[]}[], entries: Map<number, object>}}
 * entry = { key, kind: "head" | "item", label, commentaire, head (clé du sous-titre parent ou null) }
 * Ex. : le texte suivant
 *   # Symptômes
 *   Signes fonctionnels :
 *   - Toux
 *   - Fièvre (> 38°)
 *   - Douleurs
 *     - Thoracique
 *     - Abdominale
 * donne une section "Symptômes" avec :
 *   1 head "Signes fonctionnels" (head null)
 *   2 item "Toux" (head 1)
 *   3 item "Fièvre" commentaire "> 38°" (head 1)
 *   4 head "Douleurs" (head 1), car il a des sous-éléments
 *   5 item "Thoracique" (head 4)
 *   6 item "Abdominale" (head 4)
 */
function parsePianoSource(markdown) {
    const sections = [];
    const entries = new Map();
    let section = null;
    let typeSectionHead = null; // sous-titre introduit par une ligne "xxx :" hors liste
    let stack = []; // sous-titres issus de l'imbrication de la liste : { indent, key }

    function addEntry(kind, text, head) {
        const entry = { key: entries.size + 1, kind, head, ...pianoSplitLabel(text) };
        entries.set(entry.key, entry);
        section.entries.push(entry);
        return entry;
    }

    const tokens = pianoTokenize(markdown);
    tokens.forEach((token, i) => {
        if (token.type === "titre") {
            section = { titre: token.text, entries: [] };
            sections.push(section);
            typeSectionHead = null;
            stack = [];
        } else if (!section) {
            return;
        } else if (token.type === "type_section") {
            typeSectionHead = addEntry("head", token.text, null).key;
            stack = [];
        } else {
            // ferme les sous-titres de même niveau ou plus profonds que cet élément
            while (stack.length && stack[stack.length - 1].indent >= token.indent) stack.pop();
            const head = stack.length ? stack[stack.length - 1].key : typeSectionHead;
            const next = tokens[i + 1];
            // un élément suivi d'éléments plus indentés devient un sous-titre (non cliquable)
            if (next && next.type === "item" && next.indent > token.indent) {
                stack.push({ indent: token.indent, key: addEntry("head", token.text, head).key });
            } else {
                addEntry("item", token.text, head);
            }
        }
    });
    return { sections, entries };
}

// ---------- 2. Texte produit ----------

function pianoLowerFirst(text) {
    return text.replace(/^\p{Lu}(?!\p{Lu})/u, c => c.toLowerCase());
}

/** Jetons : {item} = libellé, {de} = "de " ou "d'" selon l'initiale du libellé */
function renderPianoTemplate(template, label) {
    const item = pianoLowerFirst(label);
    const de = /^[aeiouyàâéèêëîïôûœh]/i.test(item) ? "d'" : "de ";
    return template.replace(/\{de\}/g, de).replace(/\{item\}/g, item)
        .replace(/\{:\}/g, ":").replace(/\{,\}/g, ",").trim();
}

function pianoHeadText(entry) {
    return `${pianoLowerFirst(entry.label)} :`;
}

// ---------- 3. Lignes dans l'éditeur ----------

function pianoFindSlot(doc, key) {
    return doc.body.querySelector(`[data-wh-piano="${key}"]`);
}

function pianoInsertSlot(doc, slot, key) {
    const slots = Array.from(doc.body.querySelectorAll("[data-wh-piano]"));
    const next = slots.find(s => Number(s.dataset.whPiano) > key);
    if (next) next.before(slot);
    else if (slots.length) slots[slots.length - 1].after(slot);
    else doc.body.append(slot);
    // Le <br> seul laissé en début de champ par l'éditeur n'a plus lieu d'être une fois une ligne ajoutée
    const leading = Array.from(doc.body.childNodes).find(n => n.nodeType !== Node.TEXT_NODE || n.textContent.trim());
    if (leading?.nodeName === "BR") leading.remove();
}

/** Crée ou remplace la ligne `key` ; un texte vide la supprime. keepText : ne pas écraser une ligne existante. */
function pianoWriteSlot(doc, key, text, state, keepText = false) {
    let slot = pianoFindSlot(doc, key);
    if (!text) {
        if (slot) slot.remove();
        return;
    }
    if (slot && keepText) return;
    if (!slot) {
        slot = doc.createElement("div");
        slot.dataset.whPiano = key;
        pianoInsertSlot(doc, slot, key);
    }
    slot.dataset.whState = state;
    slot.textContent = text;
}

/** Le sous-titre n'existe que si au moins une de ses lignes existe */
function pianoSyncHead(doc, model, headKey) {
    if (headKey === null) return;
    const hasLine = Array.from(model.entries.values())
        .some(e => e.kind === "item" && e.head === headKey && pianoFindSlot(doc, e.key));
    pianoWriteSlot(doc, headKey, hasLine ? pianoHeadText(model.entries.get(headKey)) : "", 0, true);
}

// ---------- 4. Éditeur ciblé ----------

let pianoLastEditor = null;
const pianoWatchedDocs = new WeakSet();

function getPianoEditors() {
    return Array.from(document.querySelectorAll("iframe")).filter(iframe =>
        (iframe.id.includes("EditorConsultation") || iframe.id.includes("EditorZoneUserTextInEvement"))
        && iframe.contentDocument && iframe.contentDocument.body);
}

function getPianoTarget() {
    const editors = getPianoEditors();
    return editors.includes(pianoLastEditor) ? pianoLastEditor : editors[0];
}

function watchPianoEditors(onChange) {
    getPianoEditors().forEach(iframe => {
        if (pianoWatchedDocs.has(iframe.contentDocument)) return;
        pianoWatchedDocs.add(iframe.contentDocument);
        iframe.contentDocument.addEventListener("focusin", () => {
            pianoLastEditor = iframe;
            onChange();
        });
    });
}

// ---------- 5. Panneau ----------

const PIANO_PANEL_ID = "WHPianoPanel";
const pianoNrChoices = new Map(); // choix sans texte (ex. NR) : rien dans l'éditeur pour s'en souvenir

function getPianoChoice(doc, key) {
    const slot = pianoFindSlot(doc, key);
    return slot ? Number(slot.dataset.whState) : pianoNrChoices.get(key);
}

function applyPianoChoice(model, buttons, entry, index) {
    const iframe = getPianoTarget();
    if (!iframe) return;
    const doc = iframe.contentDocument;
    const cancel = getPianoChoice(doc, entry.key) === index;
    const text = cancel ? "" : renderPianoTemplate(buttons[index].template, entry.label);
    pianoWriteSlot(doc, entry.key, text, index);
    pianoNrChoices.delete(entry.key);
    if (!cancel && !text) pianoNrChoices.set(entry.key, index);
    pianoSyncHead(doc, model, entry.head);
    recordMetrics({ clicks: 1, drags: 1 });
}

function refreshPianoPressed(panel, targetLabelEl) {
    const iframe = getPianoTarget();
    if (!iframe) return;
    const editors = getPianoEditors();
    targetLabelEl.textContent = `Zone ${getEditorIframeNumber(iframe, editors)}`;
    panel.querySelectorAll(".wh-piano-row").forEach(row => {
        const choice = getPianoChoice(iframe.contentDocument, Number(row.dataset.key));
        row.querySelectorAll(".wh-piano-btn").forEach(btn => {
            btn.setAttribute("aria-pressed", String(Number(btn.dataset.index) === choice));
            btn.style.background = Number(btn.dataset.index) === choice ? "#cfe8ff" : "#fff";
        });
    });
}

function renderPianoSection(section, buttons) {
    const sectionEl = document.createElement("section");
    const titre = document.createElement("h4");
    titre.textContent = section.titre;
    titre.style.cssText = "margin:10px 0 4px;padding-bottom:2px;border-bottom:1px solid #ccc;";
    sectionEl.append(titre);
    const body = sectionEl;
    const itemsByHead = new Set(section.entries.filter(e => e.kind === "item").map(e => e.head));
    section.entries.forEach(entry => {
        if (entry.kind === "head") {
            if (!itemsByHead.has(entry.key)) return;
            const head = document.createElement("div");
            head.textContent = entry.label;
            head.style.cssText = "font-weight:bold;margin:8px 0 2px;";
            body.append(head);
            return;
        }
        const row = document.createElement("div");
        row.className = "wh-piano-row";
        row.dataset.key = entry.key;
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", entry.label);
        row.style.cssText = "display:flex;align-items:center;gap:4px;margin:2px 0;";
        const label = document.createElement("span");
        label.textContent = entry.label;
        label.title = entry.commentaire;
        label.style.cssText = "flex:1;";
        row.append(label);
        buttons.forEach((button, index) => {
            const el = document.createElement("button");
            el.type = "button";
            el.className = "wh-piano-btn";
            el.dataset.index = index;
            el.textContent = button.label;
            el.title = `${button.label} (touche ${index + 1})`;
            el.style.cssText = "cursor:pointer;padding:2px 6px;border:1px solid #888;border-radius:3px;";
            row.append(el);
        });
        body.append(row);
    });
    return sectionEl;
}

function pianoFocusButton(row, column) {
    if (!row) return;
    const buttons = row.querySelectorAll(".wh-piano-btn");
    (buttons[column] || buttons[buttons.length - 1]).focus();
}

function handlePianoKey(event, panel, model, buttons, closePanel) {
    if (event.ctrlKey || event.altKey || event.metaKey) return; // laisse passer Ctrl+K et les raccourcis Weda-Helper
    if (event.key === "Escape") {
        event.preventDefault();
        closePanel();
        return;
    }
    const nav = event.target.closest(".wh-piano-nav");
    if (nav && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        const items = Array.from(panel.querySelectorAll(".wh-piano-nav"));
        items[items.indexOf(nav) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
        return;
    }
    const btn = event.target.closest(".wh-piano-btn");
    if (!btn) return;
    const rows = Array.from(panel.querySelectorAll(".wh-piano-row"));
    const row = btn.closest(".wh-piano-row");
    const column = Number(btn.dataset.index);
    const rowIndex = rows.indexOf(row);
    const digit = Number(event.key);
    const moves = {
        ArrowDown: () => pianoFocusButton(rows[rowIndex + 1], column),
        ArrowUp: () => pianoFocusButton(rows[rowIndex - 1], column),
        ArrowRight: () => pianoFocusButton(row, column + 1),
        ArrowLeft: () => pianoFocusButton(row, Math.max(column - 1, 0))
    };
    if (moves[event.key]) {
        event.preventDefault();
        moves[event.key]();
    } else if (digit >= 1 && digit <= buttons.length) {
        event.preventDefault();
        row.querySelectorAll(".wh-piano-btn")[digit - 1].click();
        pianoFocusButton(rows[rowIndex + 1] || row, digit - 1);
    }
}

function closePianoPanel() {
    closeFloatingWindow(PIANO_PANEL_ID);
}

function focusPianoTarget() {
    const iframe = getPianoTarget();
    if (iframe) iframe.contentWindow.focus();
}

async function openPianoPanel() {
    let model, buttons;
    try {
        model = parsePianoSource(await getOptionPromise("consultationPianoSource"));
        // format TYPE_JSON : [[libellé, [template]], ...]
        buttons = JSON.parse(await getOptionPromise("consultationPianoButtons"))
            .map(([label, templates]) => ({ label, template: templates[0] || "" }));
        if (!buttons.length) throw new Error("liste de boutons vide");
    } catch (e) {
        console.warn("[consultationPiano] Options invalides :", e);
        alert("Piano : options invalides (voir les options de Weda-Helper).\n" + e.message);
        return;
    }
    if (!model.sections.length) {
        alert("Piano : aucune section « # titre » trouvée dans le texte source (voir les options de Weda-Helper).");
        return;
    }

    // Fenêtre flottante standard : déplaçable, redimensionnable, position et taille mémorisées
    const { element, content: panel } = await createFloatingWindow({
        id: PIANO_PANEL_ID,
        title: "Piano d'observation",
        defaultPosition: { right: 20, bottom: 80 },
        defaultSize: { width: 380, height: 520 },
        minWidth: 280,
        onClose: focusPianoTarget
    });
    element.setAttribute("role", "dialog");

    const targetLabel = document.createElement("div");
    targetLabel.title = "Zone de texte alimentée (la dernière zone où vous avez cliqué)";
    targetLabel.style.cssText = "font-weight:bold;margin-bottom:6px;";

    const nav = document.createElement("nav");
    nav.setAttribute("aria-label", "Sections du piano");
    nav.style.cssText = "flex:0 0 auto;display:flex;flex-direction:column;gap:2px;padding-right:6px;border-right:1px solid #ccc;";
    const body = document.createElement("div");
    body.style.cssText = "flex:1;min-width:0;overflow:auto;padding-left:6px;";
    const navButtons = [];
    const sectionEls = [];
    let pinnedIndex = null; // section choisie par clic : gardée en surbrillance jusqu'à une action manuelle de défilement
    const highlightNav = index => navButtons.forEach((button, i) => {
        const active = i === index;
        button.style.background = active ? "#cfe8ff" : "#f6f6f6";
        button.style.fontWeight = active ? "bold" : "normal";
        if (active) button.setAttribute("aria-current", "true");
        else button.removeAttribute("aria-current");
    });
    const updateNavFromScroll = () => {
        if (pinnedIndex !== null) return;
        const limit = body.getBoundingClientRect().top + 8;
        const index = sectionEls.reduce((found, el, i) => el.getBoundingClientRect().top <= limit ? i : found, 0);
        highlightNav(index);
    };
    model.sections.forEach((section, index) => {
        const sectionEl = renderPianoSection(section, buttons);
        body.append(sectionEl);
        sectionEls.push(sectionEl);
        const navButton = document.createElement("button");
        navButton.type = "button";
        navButton.className = "wh-piano-nav";
        navButton.textContent = section.titre;
        navButton.style.cssText = "cursor:pointer;text-align:left;padding:2px 6px;border:1px solid #aaa;border-radius:3px;background:#f6f6f6;";
        navButton.addEventListener("click", () => {
            pinnedIndex = index;
            highlightNav(index);
            const top = body.scrollTop + sectionEl.getBoundingClientRect().top - body.getBoundingClientRect().top;
            body.scrollTo({ top, behavior: "smooth" });
            sectionEl.querySelector(".wh-piano-btn")?.focus({ preventScroll: true });
        });
        navButtons.push(navButton);
        nav.append(navButton);
    });
    body.addEventListener("scroll", updateNavFromScroll);
    ["wheel", "pointerdown", "keydown"].forEach(type => body.addEventListener(type, () => {
        pinnedIndex = null;
    }, true));

    const layout = document.createElement("div");
    layout.style.cssText = "display:flex;flex:1;min-height:0;height:100%;";
    layout.append(nav, body);
    panel.style.cssText += "display:flex;flex-direction:column;overflow:hidden;";
    panel.append(targetLabel, layout);

    const refresh = () => refreshPianoPressed(panel, targetLabel);
    element.addEventListener("keydown", event => handlePianoKey(event, panel, model, buttons, closePianoPanel));
    panel.addEventListener("click", event => {
        const btn = event.target.closest(".wh-piano-btn");
        if (!btn) return;
        applyPianoChoice(model, buttons, model.entries.get(Number(btn.closest(".wh-piano-row").dataset.key)), Number(btn.dataset.index));
        refresh();
    });

    watchPianoEditors(refresh);
    refresh();
    updateNavFromScroll();
    panel.querySelector(".wh-piano-btn")?.focus();
}

function togglePianoPanel() {
    if (!closeFloatingWindow(PIANO_PANEL_ID)) openPianoPanel();
}

addTweak("/FolderMedical/ConsultationForm.aspx", "consultationPiano", function () {
    waitForElement({
        selector: "#ButtonSave",
        triggerOnInit: true,
        observerId: "consultationPiano",
        callback: function (elements) {
            if (document.querySelector("#ButtonPianoWedaHelper")) return;
            const saveButton = elements[0];
            const pianoButton = document.createElement("input");
            pianoButton.type = "button";
            pianoButton.id = "ButtonPianoWedaHelper";
            pianoButton.value = "Piano";
            pianoButton.title = "Composer l'observation en cliquant sur des boutons (ajouté par Weda-Helper)";
            pianoButton.className = saveButton.className;
            pianoButton.style.cssText = saveButton.style.cssText;
            pianoButton.style.cursor = "pointer";
            pianoButton.style.marginLeft = "4px";
            pianoButton.onclick = togglePianoPanel;
            const anchor = document.querySelector("#ButtonLintWedaHelper") || saveButton;
            anchor.insertAdjacentElement("afterend", pianoButton);
        }
    });
});
