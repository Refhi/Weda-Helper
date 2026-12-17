/**
 * Comparaison documentaire locale. On reconnaît des formulations courtes et
 * explicites, sans déduire une absence du silence d'un document. Le rapprochement
 * se fait par libellé complet, sans dictionnaire de médicaments ni conversion.
 */
async function findCopilotDiscrepancies(records, today, check) {
    const fold = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
        .replace(/[’']/g, " ").replace(/\s+/g, " ").trim();
    const uncertain = /[?]|\b(?:si|sauf|sous reserve|en cas|selon|possible\w*|probable\w*|eventuel\w*|suspicion|suspect\w*|doute\w*|a confirmer|hypothese|a discuter|propos\w*|conseill\w*|souhait\w*|recommand\w*|envisag\w*|prevu\w*|pourrait|devrait|temporaire\w*|transitoire\w*|ancien\w*|auparavant|anterior\w*|autrefois|famill?\w*|pere|mere|parent\w*|frere|soeur|enfant\w*)\b/;
    const excluded = /\b(?:aucun\w*|pas|sans|absence|non|nie|negatif|arrete\w*|suspendu\w*|arret|suspension|repris\w*|interrompu\w*|intolerance\w*|exclu\w*|ecarte\w*|infirme\w*|gueri\w*|resolu\w*|inconnu\w*|indetermine\w*|neant|ras|nr|a preciser)\b/;
    const groups = new Map(), denials = [];
    function add(role, text, source, state) {
        // Éviter les listes et les associations. Ne pas rapprocher une partie
        // d'un nom composé ni assimiler une présentation à une dose journalière.
        let label = text.trim().replace(/^(?:l['’]|le |la |du |de |d['’]|un |une )/i, "").trim();
        let strength;
        if (role === "treatment") {
            label = label.replace(/^traitement (?:de fond )?par /i, "")
                .replace(/,?\s+(?:cp|comprim[ée](?: pellicul[ée]| s[ée]cable)?|g[eé]lule)s?$/i, "");
            const dose = label.match(/\s+(\d+(?:[,.]\d+)?)\s*(mg|g|µg|mcg|ug|ui)(\/j(?:our)?)?$/i);
            if (dose) {
                strength = { value: Number(dose[1].replace(",", ".")), unit: fold(dose[2]) + (dose[3] ? "/j" : ""), text: dose[0].trim() };
                label = label.slice(0, dose.index).trim();
            }
        }
        const name = fold(label);
        if (!/^[a-z][a-z0-9 -]{1,68}[a-z0-9]$/.test(name) || excluded.test(name) || uncertain.test(name)
            || /\b(?:et|ou|mais|avec|pour|depuis|avant|apres|hier|demain|autre|traitement|medicament|allergie|debut|fin|antecedent|atcd|en (?:19|20)\d\d)\b/.test(name)
            || role !== "history" && /\d/.test(name)) return;
        const id = role + "/" + name;
        if (!groups.has(id)) groups.set(id, { role, name, listed: [], mentions: [] });
        const fact = { label, strength, state, role, ...source };
        groups.get(id)[state === "listed" ? "listed" : "mentions"].push(fact);
    }

    function section(record) {
        const heading = fold(record.entry.titre || "");
        if (uncertain.test(heading) || excluded.test(heading) || /\b(?:passes|termines|intolerances?)\b/.test(heading)) return;
        const role = /\ballerg\w*/.test(heading) ? "allergy"
            : /\b(?:traitements?|medicaments?|therapeutique|ordonnances?|prescriptions?)\b/.test(heading) ? "treatment"
            : /\b(?:antecedents?|atcds?|medicaux|chirurgic\w*)\b/.test(heading) ? "history" : "";
        if (!role) return;
        for (const [itemIndex, item] of (record.entry.items || []).entries()) {
            const quote = item?.titre;
            if (!quote || item.dates?.fin) continue;
            const date = item.dates?.debut || item.dates?.ponctuelle || "";
            const day = copilotDay(date);
            const context = fold(quote + " " + (item.description || ""));
            if (day > today || uncertain.test(context) || excluded.test(context) || /\b(?:fin|suspension|a arreter|ne prend plus)\b/.test(context)) continue;
            const name = role === "allergy" ? quote.replace(/^(?:allergie|allergique)\s+(?:[àa] |au |aux )/i, "") : quote;
            add(role, name, { record, quote, day, date, itemIndex }, "listed");
        }
    }

    // Les expressions portent sur une phrase entière. Préserver la graphie
    // d'origine dans l'extrait et dans le terme envoyé à la visionneuse Weda.
    const rules = [
        ["allergy", "no", /^(?:aucune|pas d|absence d|nie toute) allergie(?: connue)? (?:a |au |aux )(.+)$/d],
        ["allergy", "yes", /^(?:allergie(?: connue)?|allergique) (?:a |au |aux )(.+)$/d],
        ["history", "no", /^(?:pas d|aucun|absence d|nie tout) (?:antecedents?|atcds?) (?:de |d |du )(.+)$/d],
        ["history", "no", /^(?:diagnostic (?:de |d ))?(.+?) (?:ecarte|infirme|exclu)e?$/d],
        ["history", "yes", /^(?:antecedents?|atcds?) (?:de |d |du |: ?)(.+)$/d],
        ["history", "yes", /^(?:diagnostic (?:de |d ))?(.+?) confirmee?$/d],
        ["treatment", "no", /^(?:arret|suspension|interruption)(?: definiti[fv]e?)? (?:de |du |des |d |: ?)?(.+)$/d],
        ["treatment", "no", /^(?:ne prend plus|a cesse de prendre|a arrete) (.+)$/d],
        ["treatment", "no", /^(.+?) (?:a ete |est )?(?:arrete|suspendu|interrompu)e?$/d],
        ["treatment", "yes", /^(?:reprise|poursuite|maintien|reintroduction|renouvellement) (?:de |du |des |d |: ?)?(.+)$/d],
        ["treatment", "yes", /^(?:prend(?: toujours)?|a repris|poursuit|continue|sous|traitement (?:habituel|actuel|en cours)\s*:?) (.+)$/d],
        ["treatment", "yes", /^(.+?) (?:est |a ete )?(?:repris|poursuivi|maintenu|reintroduit)e?$/d]
    ];
    function statement(record, quote) {
        if (!quote || quote.length > 200) return;
        const line = fold(quote);
        if (uncertain.test(line)) return;
        const source = { record, quote, date: record.entry.date, day: record.day };
        if (/^(?:aucune|pas d|absence d|nie toute|sans) allergie(?: medicamenteuse)?(?: connue| signalee| declaree)?$/.test(line)) {
            denials.push({ ...source, role: "allergy", state: "no", drugsOnly: line.includes("medicamenteuse") });
            return;
        }
        for (const [role, state, pattern] of rules) {
            const match = pattern.exec(line);
            if (!match) continue;
            const [start, end] = match.indices[1];
            add(role, quote.slice(start, end), source, state);
            break;
        }
    }

    // Sur un dossier volumineux, laisser régulièrement la main au clavier,
    // au défilement et aux changements de patient entre deux documents.
    let slice = Date.now();
    for (const record of records) {
        if (Date.now() - slice >= 10) {
            if (globalThis.scheduler?.yield) await scheduler.yield();
            else await new Promise(resolve => setTimeout(resolve, 0));
            check();
            slice = Date.now();
        }
        if (record.key === "antecedents") { section(record); continue; }
        if (!record.day || record.day > today) continue;
        // Une rubrique familiale ou conditionnelle peut introduire une liste.
        let skipList = false;
        for (const raw of record.text.normalize("NFC").split(/(?:\r?\n|[;!]|[.](?!\d))/)) {
            const quote = raw.replace(/\s+/g, " ").replace(/^[\s•*–-]+/, "").trim()
                .replace(/^(?:(?:le|la) patient[e]? |(?:il|elle) )/i, "");
            if (!quote || quote.endsWith(":")) {
                skipList = uncertain.test(fold(quote)) || /^(?:projet|hypothèse|proposition|à discuter)/i.test(quote);
                continue;
            }
            if (!skipList) statement(record, quote);
        }
    }

    const rows = [];
    const conflict = (label, reason, left, right) => rows.push({ label, reason, left, right });
    const reasons = { allergy: "Allergie niée", history: "Antécédent contesté", treatment: "Arrêt ou suspension" };
    const sameStrength = (a, b) => a.unit === b.unit && a.value === b.value;
    for (const { role, name, listed, mentions } of groups.values()) {
        const other = role === "history" ? null : groups.get((role === "allergy" ? "treatment/" : "allergy/") + name)?.listed[0];
        if (role === "allergy") {
            if (listed.length && other) conflict(other.label, "Traitement et allergie", other, listed[0]);
            for (const denial of denials) {
                if (!denial.drugsOnly || listed.some(item => /medicamenteus/.test(fold(item.record.entry.titre)))) mentions.push(denial);
            }
        }
        // Une reprise récente prime sur un arrêt ancien. En cas de conflit le
        // même jour, afficher les deux versions sans inventer d'ordre horaire.
        const last = mentions.reduce((day, m) => m.day > day ? m.day : day, "");
        if (!last) continue;
        const recent = mentions.filter(m => m.day === last);
        const no = recent.find(m => m.state === "no");
        const yes = recent.find(m => m.state === "yes" && m.record !== no?.record);
        const item = listed.find(m => m.day <= last && (!no?.strength || m.strength && sameStrength(m.strength, no.strength)));
        if (no && yes) {
            if (no.strength && yes.strength && !sameStrength(no.strength, yes.strength)) continue;
            conflict(yes.label, "Mentions opposées le même jour", yes, no);
        } else if (item && no && !recent.some(m => m.state === "yes")) {
            conflict(item.label, reasons[role], item, no);
        } else if (other && !listed.length && yes && !no && other.day <= last) {
            conflict(other.label, "Traitement et allergie", other, yes);
        } else if (item && role === "treatment" && listed.length === 1 && item.strength && yes?.strength
            && item.strength.unit === yes.strength.unit && recent.every(m => m.strength && sameStrength(m.strength, yes.strength))
            && item.strength.value !== yes.strength.value) {
            conflict(item.label, "Dosages écrits différents", item, yes);
        }
    }
    return rows.sort((a, b) => b.right.day.localeCompare(a.right.day));
}

async function buildCopilotConsistency({ data, missing, total, partial, check }) {
    const records = [];
    let undated = 0, texts = 0, items = 0;
    const today = copilotDay(formatFrenchDate(new Date()));
    for (const key of ["antecedents", "consultations", "courriers", "piecesJointes", "resultatsExamens"]) {
        for (const entry of copilotEntries(key, data[key])) {
            const doc = entry.documents?.[0];
            const text = entry.texte || [doc?.content, doc?.rawContent].flat().filter(Boolean).join("\n");
            const day = copilotDay(entry.date);
            if (key === "antecedents") items += entry.items?.length || 0;
            else {
                if (!text || day > today) continue;
                if (!day) { undated++; continue; }
                texts++;
            }
            records.push({ key, entry, day, text });
        }
    }
    check();
    const matches = await findCopilotDiscrepancies(records, today, check);
    check();
    // Le volet conserve uniquement les deux extraits et les repères qui
    // permettent de revérifier chaque source sur le même dossier au clic.
    const registry = new Map();
    const sections = { treatment: "Traitements", allergy: "Allergies", history: "Antécédents" };
    const types = { courriers: "Courrier", consultations: "Consultation", piecesJointes: "Pièce jointe", resultatsExamens: "Examen" };
    const states = {
        treatment: { yes: "prise mentionnée", no: "arrêt ou suspension mentionné" },
        allergy: { yes: "allergie mentionnée", no: "allergie niée" },
        history: { yes: "antécédent mentionné", no: "antécédent contesté" }
    };
    async function evidence({ record, quote, date, itemIndex, role, strength, state }) {
        const { key, entry } = record;
        if (!registry.has(record)) {
            const digest = await copilotSourceDigest(copilotSourceValue(entry));
            check();
            const source = { ref: "C" + (registry.size + 1), key, date: entry.date || "", digest };
            if (key === "piecesJointes") {
                source.fileId = String(entry.fileId);
                source.group = entry.group;
            }
            registry.set(record, source);
        }
        const source = registry.get(record);
        const listed = key === "antecedents";
        const title = (listed ? sections[role] : types[key]) + (date ? " · " + date : " · sans date");
        return { title, quote, mention: states[role][state], strength: strength?.text,
            source: listed ? { ...source, itemIndex, role } : source };
    }
    const rows = [];
    for (const { label, reason, left, right } of matches) {
        rows.push({ label, reason, left: await evidence(left), right: await evidence(right) });
    }
    const files = data.piecesJointes?.length || 0;
    const incomplete = !!(undated || missing.size || partial || files < total || data.documents?.rawLines?.length);
    return { time: new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
        items, texts, undated, files, total, incomplete, missing: [...missing], rows, anchors: [],
        sources: { references: [...registry.values()] } };
}

function renderCopilotConsistency(container, snapshot, citations) {
    const { rows, items, texts, undated, files, total, incomplete, missing } = snapshot;
    const make = (tag, cls, label) => {
        const node = document.createElement(tag);
        node.className = cls;
        if (label) node.textContent = label;
        return node;
    };
    const root = make("section", "follow-panel consistency-panel");
    const count = rows.length;
    root.append(make("div", "follow-caption", count ? count + (count === 1 ? " warning à vérifier" : " warnings à vérifier") : "Vérification du dossier"));
    const scope = make("details", "follow-scope");
    scope.append(make("summary", "", (incomplete ? "Lecture partielle · " : "") + items + (items === 1 ? " entrée" : " entrées")
        + " · " + texts + (texts === 1 ? " texte daté" : " textes datés") + (total ? " · " + files + "/" + total + " pièces" : "")));
    scope.append(make("p", "", "Comparaison par libellé des traitements, allergies et antécédents avec les dernières mentions explicites des textes datés. Deux mentions contraires le même jour sont présentées sans ordre supposé."));
    scope.append(make("p", "", "Les dates sont celles du dossier Weda. Les formulations complexes, les synonymes et les équivalences de doses peuvent échapper à la recherche."));
    if (missing.length) scope.append(make("p", "", "Rubriques indisponibles · " + missing.join(", ")));
    if (undated) scope.append(make("p", "", "Textes sans date exploitable ignorés · " + undated));
    if (incomplete) scope.append(make("p", "", "Certaines sources sont absentes, incomplètes ou illisibles."));
    root.append(scope);
    if (!count) {
        root.append(make("p", "follow-empty", items || texts ? "Aucun écart explicite repéré dans les sources lues."
            : "Aucune source exploitable pour la comparaison."));
    } else {
        root.append(make("div", "follow-help", "Ouvrez les deux sources pour vérifier chaque écart."));
        for (const row of rows) {
            const card = make("article", "follow-item");
            const head = make("div", "follow-heading");
            head.append(make("strong", "", row.label), make("span", "", row.reason));
            card.append(head);
            for (const { source, title, quote } of [row.left, row.right]) {
                const line = make("div", "consistency-source");
                const link = make("button", "follow-link", title);
                link.type = "button";
                link.setAttribute("aria-label", "Ouvrir dans Weda · " + title + " · " + row.label);
                link.onclick = () => citations.open(source, row.label);
                line.append(link, make("div", "", quote));
                card.append(line);
            }
            root.append(card);
        }
    }
    container.replaceChildren(root);
    container.scrollTop = 0;
}

function copilotConsistencyContext(snapshot) {
    const source = part => [part.title, part.mention, part.strength].filter(Boolean).join(" · ");
    const facts = snapshot.rows.slice(0, 30).map(row =>
        [row.label, row.reason, source(row.left), source(row.right)].join(" — "));
    return ["Écarts documentaires possibles, sans conclusion clinique. Vérifier les deux sources.",
        snapshot.incomplete ? "Lecture partielle." : "", ...facts,
        snapshot.rows.length > facts.length ? "Liste limitée aux 30 premiers écarts." : "",
        !facts.length ? "Aucun écart explicite repéré dans les sources lues." : ""].filter(Boolean).join("\n");
}

/**
 * Une lecture de dossier alimente la synthèse puis les Warnings. Le calcul local
 * attend la réussite de la synthèse et ne prend jamais la main sur le chat.
 */
function setupCopilotWarnings({ button, patientId, matches, onReady, item }) {
    const title = button.title;
    let prepared, activeId, task, snapshot, count;

    function indicate(value, busy = false) {
        count = value;
        const label = value > 0 ? value + (value === 1 ? " warning à vérifier" : " warnings à vérifier")
            : value === 0 ? "Aucun warning repéré dans les sources lues" : "";
        button.classList.toggle("has-warnings", value > 0);
        button.setAttribute("aria-label", label ? "Warnings · " + label : "Warnings");
        button.setAttribute("aria-busy", String(busy));
        button.title = busy ? "Vérification en cours…" : label || title;
    }

    function cancel() {
        if (task) {
            clearTimeout(task.timer);
            task.controller.abort();
            task = null;
        }
        indicate(count);
    }

    function clear() {
        cancel();
        activeId = prepared = snapshot = null;
        indicate();
    }

    function accept(view) {
        snapshot = view;
        indicate(view.rows.length);
        if (activeId) sendOffscreenMessage({ type: "copilotWarningCount", patientId, warningId: activeId, count });
    }

    // Un autre onglet du même dossier peut avoir réactualisé ses Warnings.
    function receive({ warningId, count: value }) {
        if (!matches() || !warningId || warningId !== activeId || !Number.isSafeInteger(value) || value < 0) return;
        if (count === value) return;
        cancel();
        snapshot = null;
        indicate(value);
        onReady();
    }

    function schedule(input) {
        const job = { controller: new AbortController(), fallback: !input };
        task = job;
        indicate(undefined, true);
        const current = () => task === job && matches();
        const check = () => {
            if (!current()) throw new DOMException("Dossier modifié", "AbortError");
        };
        // Laisser le navigateur afficher la synthèse avant de comparer les textes.
        job.timer = setTimeout(async () => {
            try {
                check();
                const view = input ? await buildCopilotConsistency({ ...input, check })
                    : await collectCopilotDossier({ patientId, signal: job.controller.signal, stillCurrent: current,
                        progress() {}, view: item });
                check();
                accept(view);
            } catch {
                if (!current()) return;
                indicate();
                button.title = "Vérification indisponible. Ouvrez Warnings pour réessayer.";
            } finally {
                if (task === job) {
                    task = null;
                    if (matches()) onReady();
                    else clear();
                }
            }
        }, input ? 0 : 2000);
    }

    function sync({ copilot, copilotPending, error }) {
        // Un échec ou un arrêt ne doit pas appliquer la nouvelle lecture à
        // l'ancienne synthèse, qui peut encore être affichée.
        if (copilotPending) return;
        const input = !error && prepared?.id === copilot?.sources?.warningId ? prepared?.input : null;
        prepared = null;
        if (!copilot?.sources?.warningId) {
            if (!copilot && !error) clear();
            return;
        }
        if (activeId === copilot.sources.warningId) {
            if (Number.isSafeInteger(copilot.warningCount)) receive({ warningId: activeId, count: copilot.warningCount });
            return;
        }
        clear();
        activeId = copilot.sources.warningId;
        if (Number.isSafeInteger(copilot.warningCount)) indicate(copilot.warningCount);
        // Sans lot local (onglet initiateur fermé), attendre son éventuel
        // compteur avant de relire le dossier. Un compteur reçu annule ce délai.
        else schedule(input);
        onReady();
    }

    return {
        prepare(input) {
            prepared = { id: crypto.randomUUID(), input };
            return prepared.id;
        },
        sync, clear, cancel, receive, accept,
        get view() { return snapshot; },
        get busy() { return !!task; },
        get fallback() { return task?.fallback; }
    };
}

function createCopilotWarnings({ panel, period, patientId, matches, ready }) {
    function capture({ data, missing, documents }) {
        const { antecedents, consultations, courriers, resultatsExamens, piecesJointes } = data;
        return {
            data: { antecedents, consultations, courriers, resultatsExamens, piecesJointes, documents: data.documents },
            missing, total: documents?.reperes || 0, partial: documents?.partiels || 0
        };
    }
    const item = {
        label: "Warnings", title: "Warnings", className: "period-check",
        categories: ["antecedents", "consultations", "courriers", "resultatsExamens", "documents"],
        build: input => buildCopilotConsistency({ ...capture(input), check: input.check }),
        render: renderCopilotConsistency,
        context: copilotConsistencyContext,
        question: "Présente les écarts documentaires à vérifier, avec les deux sources et leurs dates. Ne tranche pas entre les deux versions.",
        status(result) {
            if (warnings.busy) return "Vérification en cours…";
            return result ? "Lecture locale à " + result.time + " · Dates Weda"
                : "Cliquez sur Actualiser pour comparer les sources.";
        }
    };
    period.addView(item);
    const button = panel.querySelector(".period-check");
    button.title = "Comparer les traitements, allergies et antécédents aux mentions des courriers et consultations";
    // Garder les intitulés complets pour le lecteur d'écran dans un volet étroit.
    for (const [selector, short] of [[".period-all", "Dossier"], [".period-since", "Depuis ma visite"]]) {
        const tab = panel.querySelector(selector);
        tab.title = tab.textContent;
        tab.setAttribute("aria-label", tab.title);
        const compact = document.createElement("span");
        compact.className = "period-short";
        compact.textContent = short;
        const full = document.createElement("span");
        full.className = "period-long";
        full.textContent = tab.title;
        tab.replaceChildren(full, compact);
    }
    const warnings = setupCopilotWarnings({ button, patientId, matches, onReady: ready, item });
    window.addEventListener("pagehide", warnings.clear);
    window.addEventListener("pageshow", event => {
        if (event.persisted && matches()) sendOffscreenMessage({ type: "requestState", patientId });
    });
    return Object.assign(warnings, { item, capture, ready });
}
