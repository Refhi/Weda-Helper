/**
 * @file consultationPiano.js
 * @description Piano d'observation : compose une observation en cliquant sur des boutons (Présent / Absent / NR…)
 * devant chaque ligne d'un texte source markdown (option consultationPianoSource), et des boutons plus discrets
 * (Affiché / Caché…) devant ses titres (# à ########) et ses type_section (lignes « xxx : »).
 * Les boutons de chaque type de ligne sont décrits par l'option consultationPianoButtons (un bloc par type).
 *
 * Principe : chaque ligne écrite dans l'éditeur est un <div data-wh-piano="clé"> indépendant.
 * L'éditeur est la seule source de vérité : l'utilisateur peut retoucher le texte, ajouter ses propres lignes
 * ou en supprimer sans perturber le piano, qui ne touche qu'aux lignes qu'il a lui-même créées.
 *
 * @requires tweaks.js (addTweak), domObserver.js (waitForElement), storage.js (getOptionPromise)
 * @requires consultation.js (getEditorIframeNumber), floatingPanelLayout.js (createFloatingWindow, closeFloatingWindow)
 * @requires hoverInfoPanel.js (attachHoverInfo)
 */

// ---------- 1. Source markdown et boutons -> modèle ----------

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
 * "libellé : texte inséré" → { label, template, isDefault, raw } (null s'il n'y a pas de libellé ; raw = la ligne telle qu'écrite).
 * Un « * » après le libellé ("Affiché* : {item}") désigne le bouton par défaut du bloc.
 */
function pianoParseButton(line) {
    const cut = line.indexOf(":");
    const rawLabel = (cut < 0 ? line : line.slice(0, cut)).trim();
    const label = rawLabel.replace(/\s*\*$/, "");
    return label ? { label, template: cut < 0 ? "" : line.slice(cut + 1).trim(), isDefault: label !== rawLabel, raw: line } : null;
}

/**
 * Sépare les boutons personnalisés placés en fin de ligne, entre crochets et séparés par « | ».
 * Ex. : "Fièvre [Oui : - {item} | Non : - pas {de}{item}]"
 *       → { text: "Fièvre", buttons: [{ label: "Oui", template: "- {item}" }, { label: "Non", template: "- pas {de}{item}" }] }
 * buttons vaut null sans crochets (ou s'ils sont vides) : la ligne garde alors les boutons de son type.
 */
function pianoExtractButtons(text) {
    const match = text.match(/^(.*?)\s*\[([^\]]*)\]$/);
    if (!match) return { text, buttons: null };
    const buttons = match[2].split("|").map(part => pianoParseButton(part.trim())).filter(Boolean);
    return { text: match[1], buttons: buttons.length ? buttons : null };
}

/**
 * Chaque ligne du texte source devient un jeton. Les lignes sans type reconnu sont ignorées.
 * Ex. : "## Symptômes"           → { type: "titre", level: 2, text: "Symptômes", buttons: null }
 *       "Signes fonctionnels :"  → { type: "type_section", text: "Signes fonctionnels :", buttons: null }
 *       "  - Thoracique"         → { type: "item", indent: 2, text: "Thoracique", buttons: null }
 */
function pianoTokenize(markdown) {
    return markdown.split(/\r?\n/).map(raw => {
        const titre = raw.match(/^(#{1,8})(?!#)\s*(.+?)\s*$/);
        const source = raw.trim();
        if (titre) return { type: "titre", level: titre[1].length, source, ...pianoExtractButtons(titre[2]) };
        const item = raw.match(/^(\s*)[-*]\s+(.+?)\s*$/);
        if (item) return { type: "item", indent: item[1].length, source, ...pianoExtractButtons(item[2]) };
        const typeSection = pianoExtractButtons(source);
        return /:$/.test(typeSection.text) ? { type: "type_section", source, ...typeSection } : null;
    }).filter(Boolean);
}

/**
 * @returns {{sections: {titre: string, entries: object[]}[], entries: Map<number, object>}}
 * entry = { key, kind: "titre" | "type_section" | "item", level (titres seulement), label, commentaire,
 *           source (la ligne telle qu'écrite dans le texte source), buttons (boutons personnalisés de la ligne, ou null), ancestors (clés des titres et type_section englobants, du plus haut au plus bas) }
 * section = un titre du plus haut niveau présent dans le source. entries = ses lignes dans l'ordre du texte,
 * son propre titre en premier, titres de niveau inférieur et type_section compris.
 * Ex. : le texte suivant
 *   # Symptômes
 *   Signes fonctionnels :
 *   - Toux
 *   - Fièvre (> 38°)
 *   - Douleurs
 *     - Thoracique
 *     - Abdominale
 *   ## Examen
 *   - Fièvre
 * donne une section "Symptômes" avec :
 *   1 titre "Symptômes" (niveau 1)
 *   2 type_section "Signes fonctionnels" (ancestors [1])
 *   3 item "Toux" (ancestors [1, 2])
 *   4 item "Fièvre" commentaire "> 38°" (ancestors [1, 2])
 *   5 type_section "Douleurs" (ancestors [1, 2]), car il a des sous-éléments
 *   6 item "Thoracique" (ancestors [1, 2, 5])
 *   7 item "Abdominale" (ancestors [1, 2, 5])
 *   8 titre "Examen" (niveau 2, ancestors [1])
 *   9 item "Fièvre" (ancestors [1, 8])
 */
function parsePianoSource(markdown) {
    const sections = [];
    const entries = new Map();
    const tokens = pianoTokenize(markdown);
    const topLevel = Math.min(...tokens.filter(t => t.type === "titre").map(t => t.level));
    let section = null;
    let titres = []; // titres englobants : { level, key }
    let typeSection = null; // type_section introduit par une ligne "xxx :" hors liste
    let stack = []; // type_section issus de l'imbrication de la liste : { indent, key }

    function addEntry(kind, token, ancestors, level) {
        const entry = { key: entries.size + 1, kind, level, ancestors, source: token.source, buttons: token.buttons, ...pianoSplitLabel(token.text) };
        entries.set(entry.key, entry);
        section.entries.push(entry);
        return entry;
    }
    const currentAncestors = () => [...titres.map(t => t.key), ...(typeSection ? [typeSection] : []), ...stack.map(s => s.key)];

    tokens.forEach((token, i) => {
        if (token.type === "titre") {
            if (token.level === topLevel) {
                section = { titre: pianoSplitLabel(token.text).label, entries: [] };
                sections.push(section);
                titres = [];
            } else if (!section) {
                return;
            }
            typeSection = null;
            stack = [];
            while (titres.length && titres[titres.length - 1].level >= token.level) titres.pop();
            titres.push({ level: token.level, key: addEntry("titre", token, currentAncestors(), token.level).key });
        } else if (!section) {
            return;
        } else if (token.type === "type_section") {
            typeSection = null;
            stack = [];
            typeSection = addEntry("type_section", token, currentAncestors()).key;
        } else {
            // ferme les type_section de même niveau ou plus profonds que cet élément
            while (stack.length && stack[stack.length - 1].indent >= token.indent) stack.pop();
            const ancestors = currentAncestors();
            const next = tokens[i + 1];
            // un élément suivi d'éléments plus indentés devient un type_section (sans ligne de boutons « item »)
            if (next && next.type === "item" && next.indent > token.indent) {
                stack.push({ indent: token.indent, key: addEntry("type_section", token, ancestors).key });
            } else {
                addEntry("item", token, ancestors);
            }
        }
    });
    return { sections, entries };
}

/**
 * Attribue `block` au type de ligne désigné par l'en-tête `spec`. Pour les titres, un bloc plus précis (moins de niveaux)
 * l'emporte sur un bloc plus large quel que soit l'ordre ; à précision égale, le dernier l'emporte.
 * `widths` mémorise, par niveau de titre, le nombre de niveaux du bloc retenu.
 */
function pianoAssignBlock(buttons, widths, spec, block) {
    if (spec === ":") {
        buttons.type_section = block;
    } else if (/^[-*]$/.test(spec)) {
        buttons.item = block;
    } else {
        const range = spec.match(/^(#{1,8})(?:\s*-\s*(#{1,8}))?$/);
        if (!range) throw new Error(`en-tête de bloc inconnu : ${spec}`);
        const from = range[1].length;
        const to = (range[2] || range[1]).length;
        for (let level = from; level <= to; level++) {
            if (widths[level] !== undefined && widths[level] < to - from + 1) continue;
            buttons.titre[level] = block;
            widths[level] = to - from + 1;
        }
    }
}

/**
 * Texte de l'option consultationPianoButtons → boutons de chaque type de ligne ({ label, template }).
 * Une ligne "libellé : texte inséré" = un bouton. Les boutons sont regroupés en blocs, chacun introduit par un en-tête
 * (les crochets sont facultatifs) :
 *   (aucun, en début de texte) ou [-]   → lignes (item)
 *   ## ou [##], # - ### ou [# - ###]    → titres de ces niveaux (le nombre de # donne le niveau)
 *   : ou [:]                            → type_section
 * Un « * » après le libellé d'un bouton le déclare par défaut pour son bloc ("Affiché* : {item}").
 * Un type sans bloc n'a pas de boutons. Pour les titres, le bloc le plus précis l'emporte (## avant # - ########,
 * quel que soit l'ordre) ; sinon le dernier bloc.
 * L'ancien format JSON [[libellé, [template]], …] est lu comme un bloc de lignes.
 * @returns {{item: object[], type_section: object[], titre: Object<number, object[]>}}
 *   (bouton = { label, template, isDefault, raw (ligne telle qu'écrite), header (en-tête de son bloc, tel qu'écrit) })
 */
function parsePianoButtons(text) {
    const buttons = { item: [], type_section: [], titre: {} };
    if (/^\s*\[\s*\[|^\s*\[\s*\]\s*$/.test(text)) {
        JSON.parse(text).forEach(([label, templates]) => buttons.item.push({
            label, template: templates[0] || "", isDefault: false, header: "", raw: `${label} : ${templates[0] || ""}`
        }));
        return buttons;
    }
    const widths = {};
    let block = buttons.item;
    let blockHeader = ""; // en-tête du bloc en cours, tel qu'écrit ("" pour le bloc des lignes, au début du texte)
    text.split(/\r?\n/).forEach(raw => {
        const line = raw.trim();
        if (!line) return;
        const bare = /^(:|[-*]|#{1,8}(\s*-\s*#{1,8})?)$/.test(line);
        const header = bare ? [line, line] : line.match(/^\[(.*)\]$/);
        if (header) {
            block = [];
            blockHeader = line;
            pianoAssignBlock(buttons, widths, header[1].trim(), block);
            return;
        }
        const button = pianoParseButton(line);
        if (button) block.push({ ...button, header: blockHeader });
    });
    return buttons;
}

/** Boutons d'une ligne : ceux qu'elle définit elle-même dans le source, sinon ceux de son type */
function pianoButtonsFor(buttons, entry) {
    return entry.buttons || (entry.kind === "titre" ? buttons.titre[entry.level] : buttons[entry.kind]) || [];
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

/** Texte écrit par le bouton par défaut d'une ligne ; vide sans bouton par défaut, ou s'il n'écrit rien (ex. Caché). */
function pianoDefaultText(entry, buttons) {
    const template = pianoButtonsFor(buttons, entry).find(b => b.isDefault)?.template;
    return template ? renderPianoTemplate(template, entry.label) : "";
}

// ---------- 3. Lignes dans l'éditeur ----------

const PIANO_DEFAULT = "default"; // whState d'un titre / type_section écrit par son bouton par défaut (aucun bouton cliqué)

function pianoFindSlot(doc, key) {
    return doc.body.querySelector(`[data-wh-piano="${key}"]`);
}

const PIANO_BLOCK_TAGS = /^(DIV|P|H[1-6]|UL|OL|TABLE|BLOCKQUOTE|PRE)$/;

function pianoSlotKey(slot) {
    return Number(slot.dataset.whPiano);
}

/**
 * Insère `slot` au niveau du curseur de l'éditeur : après la ligne qui le contient, et après le bloc du piano qui
 * suit éventuellement cette ligne (sans le couper). Sans curseur dans l'éditeur, à la fin.
 */
function pianoInsertAtCaret(doc, slot) {
    const body = doc.body;
    const selection = doc.getSelection();
    const range = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
    if (!range || !body.contains(range.startContainer)) {
        body.append(slot);
        return;
    }
    if (range.startContainer === body) {
        body.insertBefore(slot, body.childNodes[range.startOffset] || null);
        return;
    }
    let end = range.startContainer;
    while (end.parentNode !== body) end = end.parentNode;
    // texte courant : la ligne se termine au prochain <br> (ou au prochain bloc)
    if (!PIANO_BLOCK_TAGS.test(end.nodeName)) {
        while (end.nextSibling && end.nodeName !== "BR" && !PIANO_BLOCK_TAGS.test(end.nextSibling.nodeName)) end = end.nextSibling;
    }
    while (end.nextSibling?.dataset?.whPiano !== undefined) end = end.nextSibling;
    end.after(slot);
}

/**
 * Place la nouvelle ligne de `entry` dans l'éditeur :
 * - un titre ou type_section : juste avant sa première ligne déjà écrite ;
 * - une ligne dont un titre ou type_section englobant est déjà écrit : dans son bloc, selon l'ordre du source ;
 * - sinon (nouveau bloc) : au niveau du curseur.
 */
function pianoInsertSlot(doc, model, entry, slot) {
    const slots = Array.from(doc.body.querySelectorAll("[data-wh-piano]"));
    const hasAncestor = (s, key) => model.entries.get(pianoSlotKey(s))?.ancestors.includes(key);
    const firstChild = entry.kind === "item" ? null : slots.find(s => hasAncestor(s, entry.key));
    const parentSlot = [...entry.ancestors].reverse().map(key => pianoFindSlot(doc, key)).find(Boolean);
    if (firstChild) {
        firstChild.before(slot);
    } else if (parentSlot) {
        const group = slots.filter(s => hasAncestor(s, pianoSlotKey(parentSlot)));
        const next = group.find(s => pianoSlotKey(s) > entry.key);
        if (next) next.before(slot);
        else (group[group.length - 1] || parentSlot).after(slot);
    } else {
        pianoInsertAtCaret(doc, slot);
    }
    // Le <br> seul laissé dans un champ vide par l'éditeur n'a plus lieu d'être une fois une ligne ajoutée
    const others = Array.from(doc.body.childNodes).filter(n =>
        n.dataset?.whPiano === undefined && (n.nodeType !== Node.TEXT_NODE || n.textContent.trim()));
    if (others.length === 1 && others[0].nodeName === "BR") others[0].remove();
}

/** Crée ou remplace la ligne de `entry` ; un texte vide la supprime. keepText : ne pas écraser une ligne existante. */
function pianoWriteSlot(doc, model, entry, text, state, keepText = false) {
    let slot = pianoFindSlot(doc, entry.key);
    if (!text) {
        if (slot) slot.remove();
        return;
    }
    if (slot && keepText) return;
    if (!slot) {
        slot = doc.createElement("div");
        slot.dataset.whPiano = entry.key;
        pianoInsertSlot(doc, model, entry, slot);
    }
    slot.dataset.whState = state;
    slot.textContent = text;
}

/**
 * Tant qu'aucun bouton n'est cliqué sur un titre ou type_section, son bouton par défaut s'applique : le texte de ce
 * bouton est écrit dès qu'au moins une de ses lignes existe, et retiré quand il n'y en a plus. Sans bouton par
 * défaut (ou si celui-ci n'écrit rien), rien n'est écrit. Un clic prime : texte du bouton cliqué, ou rien (Caché).
 */
function pianoSyncHeading(doc, model, buttons, entry) {
    if (pianoNrChoices.has(entry.key)) return;
    const slot = pianoFindSlot(doc, entry.key);
    if (slot && slot.dataset.whState !== PIANO_DEFAULT) return;
    const hasLine = Array.from(model.entries.values())
        .some(e => e.ancestors.includes(entry.key) && pianoFindSlot(doc, e.key));
    pianoWriteSlot(doc, model, entry, hasLine ? pianoDefaultText(entry, buttons) : "", PIANO_DEFAULT, true);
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
const pianoNrChoices = new Map(); // choix sans texte (ex. NR, Caché) : rien dans l'éditeur pour s'en souvenir
const PIANO_FIRST_ITEM_BTN = '.wh-piano-row[data-kind="item"] .wh-piano-btn';

function getPianoChoice(doc, key) {
    const slot = pianoFindSlot(doc, key);
    if (!slot) return pianoNrChoices.get(key);
    return slot.dataset.whState === PIANO_DEFAULT ? undefined : Number(slot.dataset.whState);
}

function applyPianoChoice(model, buttons, entry, index) {
    const iframe = getPianoTarget();
    if (!iframe) return;
    const doc = iframe.contentDocument;
    const cancel = getPianoChoice(doc, entry.key) === index;
    const text = cancel ? "" : renderPianoTemplate(pianoButtonsFor(buttons, entry)[index].template, entry.label);
    pianoWriteSlot(doc, model, entry, text, index);
    pianoNrChoices.delete(entry.key);
    if (!cancel && !text) pianoNrChoices.set(entry.key, index);
    // un titre ou type_section dont le choix est annulé retombe sur son bouton par défaut ; du plus bas au plus haut,
    // car un titre existe tant qu'une ligne (ou un sous-titre) existe en dessous
    [entry.key, ...[...entry.ancestors].reverse()].forEach(key => {
        const heading = model.entries.get(key);
        if (heading.kind !== "item") pianoSyncHeading(doc, model, buttons, heading);
    });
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
            const pressed = Number(btn.dataset.index) === choice;
            // sans clic, le bouton par défaut est simplement mis en évidence (plus discret qu'un bouton enfoncé)
            const isDefault = choice === undefined && btn.dataset.default === "true";
            btn.setAttribute("aria-pressed", String(pressed));
            btn.style.background = pressed ? "#cfe8ff" : isDefault ? "#eef6ff" : "#fff";
        });
    });
}

// ---------- Infobulles au survol ----------

/** Survol d'une ligne : ce qui la définit dans les options (sa ligne du texte source et le bloc de boutons qui s'y applique) */
function describePianoEntry(entry, buttons) {
    const list = pianoButtonsFor(buttons, entry);
    const lines = ["Texte source :", entry.source];
    if (entry.buttons) {
        lines.push("Boutons : définis sur cette ligne.");
    } else if (list.length) {
        lines.push(`Boutons du piano (bloc ${list[0].header || "des lignes, sans en-tête"}) :`, ...list.map(b => `• ${b.raw}`));
    } else {
        lines.push("Boutons du piano : aucun bloc défini pour ce type de ligne.");
    }
    lines.push("", "Cliquez pour sélectionner cette ligne");
    return lines.join("\n");
}

/** Survol d'un bouton : le texte qui sera noté dans l'observation */
function describePianoButton(entry, button) {
    const text = button.template && renderPianoTemplate(button.template, entry.label);
    return text ? `Note « ${text} » dans le texte` : "Ne note rien dans le texte";
}

const PIANO_HIDE_TOOLTIPS_KEY = "WHPianoHideTooltips";
let pianoTooltipsHidden = localStorage.getItem(PIANO_HIDE_TOOLTIPS_KEY) === "true";

function attachPianoHover(element, content) {
    attachHoverInfo(element, {
        content: () => (pianoTooltipsHidden ? "" : content()),
        placement: "left", showDelay: 1000, refreshMs: 500
    });
}

/** Interrupteur coulissant « Masquer les infos-bulles » (choix conservé d'une page à l'autre) */
function createPianoTooltipSwitch(panel) {
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "display:flex;align-items:center;gap:6px;font-size:11px;";
    const text = document.createElement("span");
    text.textContent = "Masquer les infos-bulles";
    text.style.cursor = "pointer";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "Masquer les infos-bulles");
    toggle.style.cssText = "position:relative;flex:0 0 auto;width:28px;height:16px;padding:0;border:1px solid #888;border-radius:8px;cursor:pointer;";
    const knob = document.createElement("span");
    knob.style.cssText = "position:absolute;top:1px;left:1px;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 0 2px rgba(0,0,0,0.5);transition:transform 0.15s;";
    toggle.append(knob);
    const sync = () => {
        toggle.setAttribute("aria-checked", String(pianoTooltipsHidden));
        toggle.style.background = pianoTooltipsHidden ? "#1a73e8" : "#ccc";
        knob.style.transform = pianoTooltipsHidden ? "translateX(12px)" : "none";
    };
    const flip = () => {
        pianoTooltipsHidden = !pianoTooltipsHidden;
        localStorage.setItem(PIANO_HIDE_TOOLTIPS_KEY, String(pianoTooltipsHidden));
        // ferme les bulles déjà ouvertes
        panel.querySelectorAll(".wh-piano-row span, .wh-piano-btn").forEach(el => el.wedaHoverInfo?.hide());
        sync();
    };
    toggle.addEventListener("click", flip);
    text.addEventListener("click", flip);
    sync();
    wrapper.append(text, toggle);
    return wrapper;
}

function pianoRowStyle(entry, topLevel) {
    const base = "display:flex;align-items:center;gap:4px;";
    if (entry.kind === "item") return base + "margin:2px 0;";
    if (entry.kind === "type_section") return base + "font-weight:bold;margin:8px 0 2px;";
    if (entry.level === topLevel) return base + "font-weight:bold;margin:10px 0 4px;padding-bottom:2px;border-bottom:1px solid #ccc;";
    return base + `font-weight:bold;margin:8px 0 2px;padding-left:${(entry.level - topLevel) * 6}px;`;
}

function renderPianoSection(section, buttons) {
    const sectionEl = document.createElement("section");
    const topLevel = section.entries[0].level;
    section.entries.forEach(entry => {
        const row = document.createElement("div");
        row.className = "wh-piano-row";
        row.dataset.key = entry.key;
        row.dataset.kind = entry.kind;
        if (entry.level) row.dataset.level = entry.level;
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", entry.label);
        row.style.cssText = pianoRowStyle(entry, topLevel);
        const label = document.createElement("span");
        label.textContent = entry.label;
        label.style.cssText = "flex:1;";
        if (entry.kind === "titre") {
            label.setAttribute("role", "heading");
            label.setAttribute("aria-level", entry.level);
        }
        attachPianoHover(label, () => describePianoEntry(entry, buttons));
        row.append(label);
        pianoButtonsFor(buttons, entry).forEach((button, buttonIndex) => {
            const el = document.createElement("button");
            el.type = "button";
            el.className = "wh-piano-btn";
            el.dataset.index = buttonIndex;
            el.textContent = button.label;
            attachPianoHover(el, () => describePianoButton(entry, button));
            if (button.isDefault) el.dataset.default = "true";
            el.style.cssText = "cursor:pointer;padding:2px 6px;border:1px solid #888;border-radius:3px;";
            row.append(el);
        });
        sectionEl.append(row);
    });
    return sectionEl;
}

function pianoFocusButton(row, column) {
    if (!row) return;
    const buttons = row.querySelectorAll(".wh-piano-btn");
    (buttons[column] || buttons[buttons.length - 1]).focus();
}

function handlePianoKey(event, panel, closePanel) {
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
    const rows = Array.from(panel.querySelectorAll(".wh-piano-row")).filter(r => r.querySelector(".wh-piano-btn"));
    const row = btn.closest(".wh-piano-row");
    const rowButtons = row.querySelectorAll(".wh-piano-btn");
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
    } else if (digit >= 1 && digit <= rowButtons.length) {
        event.preventDefault();
        rowButtons[digit - 1].click();
        // le raccourci passe à la ligne suivante de même nature (ligne, type_section ou titre du même niveau) :
        // les titres et type_section se règlent donc à la souris ou aux flèches depuis une ligne
        const sameKind = r => r.dataset.kind === row.dataset.kind && r.dataset.level === row.dataset.level;
        pianoFocusButton(rows.slice(rowIndex + 1).find(sameKind) || row, digit - 1);
    }
}

/**
 * Rend visible où va le clavier : la ligne qui contient le bouton focalisé est surlignée, et le bouton cerclé.
 * Le repère disparaît dès que le panneau perd le focus (clic dans l'éditeur, par exemple).
 * @returns {{column: number}} colonne du dernier bouton focalisé, pour y revenir quand on clique sur une ligne
 */
function trackPianoFocus(panel) {
    const state = { column: 0 };
    let markedButton = null;
    let markedRow = null;
    const clear = () => {
        if (markedButton) markedButton.style.outline = "";
        if (markedRow) markedRow.style.cssText = markedRow.dataset.baseStyle;
        markedButton = markedRow = null;
    };
    panel.addEventListener("focusin", event => {
        clear();
        if (!event.target.matches("button")) return;
        markedButton = event.target;
        markedButton.style.outline = "2px solid #1a73e8";
        markedRow = markedButton.closest(".wh-piano-row");
        if (!markedRow) return;
        markedRow.dataset.baseStyle = markedRow.style.cssText;
        markedRow.style.background = "#fff4c2";
        markedRow.style.boxShadow = "inset 3px 0 0 #1a73e8";
        state.column = Number(markedButton.dataset.index);
    });
    panel.addEventListener("focusout", clear);
    return state;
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
        buttons = parsePianoButtons(await getOptionPromise("consultationPianoButtons"));
        if (!buttons.item.length) throw new Error("aucun bouton pour les lignes (bloc sans en-tête au début de la liste)");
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
    targetLabel.style.cssText = "font-weight:bold;";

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
            sectionEl.querySelector(PIANO_FIRST_ITEM_BTN)?.focus({ preventScroll: true });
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
    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;";
    header.append(targetLabel, createPianoTooltipSwitch(panel));
    panel.append(header, layout);

    const refresh = () => refreshPianoPressed(panel, targetLabel);
    element.addEventListener("keydown", event => handlePianoKey(event, panel, closePianoPanel));
    const focusState = trackPianoFocus(panel);
    panel.addEventListener("click", event => {
        const btn = event.target.closest(".wh-piano-btn");
        if (!btn) {
            // un clic sur une ligne (son libellé, par exemple) y place le clavier, sur la même colonne qu'avant
            const row = event.target.closest(".wh-piano-row");
            if (row?.querySelector(".wh-piano-btn")) pianoFocusButton(row, focusState.column);
            return;
        }
        btn.focus({ preventScroll: true }); // certains navigateurs ne focalisent pas un bouton cliqué
        applyPianoChoice(model, buttons, model.entries.get(Number(btn.closest(".wh-piano-row").dataset.key)), Number(btn.dataset.index));
        refresh();
    });

    watchPianoEditors(refresh);
    refresh();
    updateNavFromScroll();
    panel.querySelector(PIANO_FIRST_ITEM_BTN)?.focus();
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
