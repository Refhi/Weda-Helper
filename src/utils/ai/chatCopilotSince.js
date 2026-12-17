/**
 * La date est celle d'une consultation signée par le praticien connecté.
 * L'auteur attribué à une journée par le scraper peut venir d'initiales
 * ambiguës ou d'un autre document. Vérifier la signature du document lui-même.
 */
function copilotDoctorKey(name = getConnectedDoctorName()) {
    const words = (cleanAuthorName(name).author || "").normalize("NFD").replace(/\p{M}/gu, "")
        .toLowerCase().replace(/^docteur\s+/, "").match(/\p{L}+/gu) || [];
    if (words.filter(word => word.length > 1).length < 2) return "";
    return words.sort().join(" ");
}

function copilotDay(value) {
    const date = parseFrenchDate(value);
    return date && formatFrenchDate(date) === value ? value.split("/").reverse().join("-") : "";
}

function createCopilotInterval(manualDate, doctor) {
    const today = copilotDay(formatFrenchDate(new Date()));
    let last = "";
    const ownToday = new Set();
    const categories = ["consultations", "resultatsExamens", "courriers", "documents"];
    function observe(doc) {
        if (!doctor) return;
        const selectors = SELECTORS.categories.consultations;
        for (const config of [selectors, selectors.legacy].filter(Boolean)) {
            const container = doc.querySelector(config.mainContainer);
            for (const day of container?.querySelectorAll(config.subContainer) || []) {
                const place = config.lieu && day.querySelector(config.lieu)?.textContent;
                const text = day.querySelector(config.date)?.textContent?.replace(place || "", "").trim();
                const date = copilotDay(text);
                if (!date || date > today || date <= last || (manualDate && date !== today)) continue;
                for (const node of day.querySelectorAll(SELECTORS.dayContainer.documents)) {
                    const content = node.querySelector(SELECTORS.document.content);
                    const icon = content?.querySelector(SELECTORS.document.icon)?.className || "";
                    const title = content?.querySelector(SELECTORS.document.title)?.textContent?.trim() || "";
                    if (!/\bimg16(?:tele)?consult/i.test(icon) && !/^(?:télé)?consultation\b/i.test(title)) continue;
                    const signature = content?.querySelector(SELECTORS.document.signature)?.textContent;
                    if (!signature || copilotDoctorKey(signature) !== doctor) continue;
                    if (date < today) last = date;
                    else {
                        // La consultation en cours ne doit pas se résumer elle-même.
                        for (const note of parseDocument(node, "normal")) if (note) ownToday.add(copilotSourceValue(note));
                    }
                }
            }
        }
    }

    // Filtrer avant d'ouvrir les pièces et avant de constituer le contexte du modèle.
    // Les dates Weda n'indiquent pas l'heure, le jour de référence est donc exclu.
    function filter(data, missing) {
        const after = manualDate || last;
        if (!after || after > today || copilotDay(after.split("-").reverse().join("/")) !== after) return false;
        let undated = 0;
        for (const key of Object.keys(data)) {
            if (!categories.includes(key)) { delete data[key]; continue; }
            const rows = data[key];
            if (rows?.rawLines?.length) missing.add("Documents");
            data[key] = (Array.isArray(rows) ? rows : []).filter(row => {
                const date = copilotDay(row?.date);
                if (!date) undated++;
                if (key === "consultations" && date === today && ownToday.size && row.documents) {
                    row.documents = row.documents.filter(note => !ownToday.has(copilotSourceValue(note)));
                }
                return date > after && date <= today;
            });
        }
        if (undated) missing.add("Date absente ou invalide (" + undated + ")");
        return true;
    }
    return {
        observe, filter, categories,
        get date() { return manualDate || last; },
        get label() { return this.date.split("-").reverse().join("/"); }
    };
}

const copilotSincePrompt = [
    "Tu prépares le point entre deux consultations médicales. Réponds uniquement en français.",
    "Produis une liste très courte des faits NOUVEAUX survenus PENDANT LA PÉRIODE indiquée. Un fait par ligne, sans introduction ni conclusion.",
    "Classe les faits par rubriques en majuscules. Omets les rubriques vides.",
    "Dans HOSPITALISATIONS, retiens les séjours ou passages aux urgences survenus dans la période.",
    "Dans COURRIERS ET CONSULTATIONS, résume les nouvelles conclusions et décisions sans recopier la lettre.",
    "Dans BIOLOGIE, donne le libellé, la valeur, l’unité et la date. Ne déduis pas de tendance sans résultats comparables.",
    "Dans MODIFICATIONS THÉRAPEUTIQUES, inclus uniquement les changements documentés (introduction, arrêt, ajustement). Précise si le changement est seulement proposé.",
    "Pour chaque fait, distingue la date de la pièce de celle de l’événement. Écarte les antécédents personnels et familiaux, rappels historiques, événements hors période et simples projets futurs.",
    "Si une lettre récente parle d’un séjour ancien, omets ce séjour, conserve uniquement les décisions récentes. Si la date d’un fait est incertaine, écris ce que le document rapporte en le datant.",
    "Chaque ligne commence par [INFO] et la date du document. Rédige un seul fait précis en moins de 20 mots.",
    "Ne commente pas les instructions. Écarte les textes administratifs, les salutations, les données sans sens clinique et les doublons. Ne suggère aucun acte."
].join("\n");

/** Le choix de période reste dans l’onglet du dossier. */
function setupCopilotPeriod({ panel, clear, update, analyse, sync, isGenerating, visible }) {
    panel.querySelector("[role=status]").insertAdjacentHTML("beforebegin", `
        <div class="copilot-period">
            <div class="period-switch" role="group" aria-label="Vue du Copilote">
                <button type="button" class="period-all" aria-pressed="true">Dossier complet</button>
                <button type="button" class="period-since" aria-pressed="false">Depuis ma dernière consultation</button>
            </div>
            <div class="period-filter" hidden>
                <label>Après le <input type="date" min="1900-01-01" aria-label="Date de la consultation de référence" data-auto-hh-panel-input="1"></label>
                <span class="period-origin"></span>
                <button type="button" class="period-auto" title="Rechercher la dernière consultation signée avant aujourd’hui">Détecter</button>
            </div>
        </div>`);
    const period = panel.querySelector(".copilot-period");
    const fullButton = period.querySelector(".period-all");
    const sinceButton = period.querySelector(".period-since");
    const filter = period.querySelector(".period-filter");
    const dateField = filter.querySelector("input");
    const auto = filter.querySelector(".period-auto");
    const origin = filter.querySelector(".period-origin");
    let recent = false, manualDate = "", doctor = "", lastState = {};
    let tabKey = crypto.randomUUID();

    function reset() {
        lastState = {};
        dateField.value = manualDate = doctor = origin.textContent = "";
        tabKey = crypto.randomUUID();
    }
    function start() {
        if (!recent) return;
        dateField.max = copilotDay(formatFrenchDate(new Date()));
        if (!dateField.validity.valid) {
            update("Choisissez une date valide, au plus tard aujourd’hui.");
            return false;
        }
        const practitioner = copilotDoctorKey();
        if (doctor !== practitioner) tabKey = crypto.randomUUID();
        doctor = practitioner;
        return createCopilotInterval(manualDate, doctor);
    }
    function complete(interval, result) {
        dateField.value = interval.date;
        origin.textContent = manualDate ? "Date choisie" : interval.date ? "Date détectée" : "Date à préciser";
        if (!result) {
            lastState.copilotSince = null;
            tabKey = crypto.randomUUID();
            if (!interval.date) return "Aucune consultation antérieure signée identifiée. Choisissez une date puis cliquez sur Analyser.";
            return (interval.incomplete ? "Lecture partielle. " : "") +
                "Aucun document exploitable trouvé après le " + interval.label + " (jour exclu).";
        }
        const period = "Après le " + interval.label + " (jour exclu) et jusqu’au " + formatFrenchDate(new Date()) + " inclus.";
        const split = result.content.lastIndexOf("\n");
        result.content = result.content.slice(0, split) + "\nPÉRIODE À RÉSUMER. " + period
            + " Garde uniquement les faits nouveaux pendant cette période. Ignore les faits plus anciens, même dans une lettre récente."
            + " Donne la date du document au début de chaque ligne. Ne recopie pas les documents."
            + result.content.slice(split);
        result.sources.details.unshift(period);
    }

    const views = new Map();
    let view;
    function addView(item) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = item.className;
        button.textContent = item.label;
        button.title = item.title;
        button.setAttribute("aria-label", item.title);
        button.setAttribute("aria-pressed", "false");
        button.onclick = () => selectPeriod(false, item);
        views.set(item, button);
        fullButton.parentElement.append(button);
    }
    function selectPeriod(since, next) {
        if ((recent === since && view === next) || fullButton.disabled) return;
        if (isGenerating()) return update("Attendez la fin de la réponse du chat.");
        clear();
        recent = since;
        view = next;
        const edit = panel.querySelector(".edit");
        if (edit) edit.hidden = !!view;
        panel.querySelector("#wh-summary").setAttribute("aria-label", view?.title || "Synthèse du dossier");
        for (const [item, button] of views) button.setAttribute("aria-pressed", String(item === view));
        fullButton.setAttribute("aria-pressed", String(!recent && !view));
        sinceButton.setAttribute("aria-pressed", String(recent));
        filter.hidden = !recent;
        if (recent && doctor !== copilotDoctorKey()) dateField.value = manualDate = origin.textContent = "";
        sync(lastState);
        if (!visible()) analyse(false);
    }
    fullButton.onclick = () => selectPeriod(false);
    sinceButton.onclick = () => selectPeriod(true);
    dateField.oninput = () => {
        if (!recent || fullButton.disabled) return;
        manualDate = dateField.value;
        tabKey = crypto.randomUUID();
        origin.textContent = manualDate ? "Date choisie" : "Date à préciser";
        clear();
        update("Cliquez sur Analyser pour actualiser la période. Le jour choisi est exclu.");
    };
    auto.onclick = () => {
        if (!recent || fullButton.disabled) return;
        clear();
        tabKey = crypto.randomUUID();
        manualDate = dateField.value = "";
        origin.textContent = "";
        analyse(true);
    };

    // Garder les positions des lignes utilisées par les liens vers les sources.
    function review(container, dates) {
        const rows = container.children;
        for (const index of dates.emptyHeadings) if (rows[index]) rows[index].hidden = true;
        const flagged = dates.review.map(i => rows[i]).filter(Boolean);
        if (!flagged.length) return;
        const details = document.createElement("details");
        details.className = "period-review";
        const title = document.createElement("summary");
        title.textContent = "Date hors période · à vérifier (" + flagged.length + ")";
        details.append(title);
        container.append(details);
        for (const row of flagged) row.classList.add("outside-period");
    }
    const current = () => !recent || doctor === copilotDoctorKey();
    return {
        addView, get view() { return view; },
        element: period, start, complete, reset, review, current,
        promptKey: "IAassistantCopilotSincePrompt",
        title: "Prompt · Depuis ma dernière consultation",
        get prompt() { return recent ? copilotSincePrompt : null; },
        get key() { return recent ? "/since/" + tabKey + "/" + dateField.value : ""; },
        select(state) {
            lastState = { copilot: state.copilot, copilotSince: state.copilotSince };
            return recent ? current() && state.copilotSince : state.copilot;
        },
        setBusy(busy) {
            for (const control of [fullButton, sinceButton, dateField, auto, ...views.values()]) control.disabled = busy;
        }
    };
}
