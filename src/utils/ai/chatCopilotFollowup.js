/**
 * Suivi documentaire des demandes explicites dans les courriers.
 * Les règles rapprochent des libellés, elles ne concluent ni à la réalisation
 * ni à la pertinence d'un examen. Les preuves sont rouvertes dans Weda.
 */
function findCopilotFollowups(records, today) {
    const fold = value => String(value || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
        .replace(/[’‘]/g, "'").replace(/[‐‑–]/g, "-").replace(/œ/g, "o");
    // Pas d'appariement approximatif entre noms proches. Garder les précisions
    // anatomiques et la latéralité, y compris avec un acronyme différent.
    const terms = [
        ["HbA1c", "hb\\s*a1c|hemoglobine glyquee|hemoglobine glycosylee"],
        ["NFS", "nfs|hemogramme|numeration (?:formule )?sanguine"],
        ["TSH", "tsh(?:[ -]?(?:us|ultrasensible))?"], ["T4 libre", "t4l|t4 libre"],
        ["CRP", "crp|proteine c[- ]reactive"], ["VS", "vs|vitesse de sedimentation"],
        ["Créatinine", "creatinine(?: sanguine| plasmatique)?|creatininemie"],
        ["DFG", "dfg|debit de filtration glomerulaire"], ["Kaliémie", "kaliemie|potassium"],
        ["Natrémie", "natremie|sodium"], ["Calcémie", "calcemie|calcium"],
        ["Ionogramme", "ionogramme(?: sanguin)?|iono(?: sanguin)?"], ["Ferritine", "ferritine|ferritinemie"],
        ["Glycémie", "glycemie(?: a jeun)?"], ["Plaquettes", "plaquettes|numeration plaquettaire"],
        ["Albuminurie", "(?:micro)?albuminurie"], ["Protéinurie", "proteinurie"],
        ["Bilan lipidique", "bilan lipidique|exploration d'une anomalie lipidique|eal"],
        ["LDL", "ldl(?:[- ]cholesterol)?|cholesterol[- ]ldl"], ["Triglycérides", "triglycerides"],
        ["Bilan hépatique", "bilan hepatique"], ["Bilan rénal", "bilan renal"],
        ["Bilan biologique", "bilan (?:biologique|sanguin)|prise de sang|controle biologique"],
        ["PSA", "psa(?: total)?"], ["INR", "inr"], ["ECBU", "ecbu"],
        ["ALAT", "alat|sgpt"], ["ASAT", "asat|sgot"], ["Vitamine D", "vitamine d"],
        ["Vitamine B12", "vitamine b12"], ["BNP", "bnp"], ["NT-proBNP", "nt[- ]?pro[- ]?bnp"],
        ["Holter ECG", "holter (?:ecg|cardiaque|rythmique)"], ["MAPA", "mapa|holter tensionnel"],
        ["ECG", "ecg|electrocardiogramme"], ["Échocardiographie", "echocardiographie|echo(?:graphie)?[- ]?cardiaque|ett"],
        ["Épreuve d’effort", "epreuve d'effort|test d'effort"], ["EFR", "efr|explorations? fonctionnelles? respiratoires?"],
        ["Fond d’œil", "fond d[' ]oe?il"], ["OCT", "oct"], ["EEG", "eeg|electroencephalogramme"],
        ["EMG", "e(?:n)?mg|electromyogramme"], ["Coloscopie", "coloscopie|colonoscopie"],
        ["Gastroscopie", "gastroscopie|fibroscopie oe?so[- ]?gastro[- ]?duodenale|fogd"],
        ["Mammographie", "mammographie"], ["Ostéodensitométrie", "osteodensitometrie|densitometrie osseuse"],
        ["Polygraphie", "polygraphie(?: ventilatoire)?"], ["Polysomnographie", "polysomnographie"],
        ["Écho-Doppler", "(?:echo[- ]?)?doppler", true], ["Échographie", "echographie|echo", true],
        ["IRM", "irm|imagerie par resonance magnetique", true],
        ["Scanner", "scanner|tdm|tomodensitometrie", true], ["Radiographie", "radio(?:graphie)?", true],
        ["Scintigraphie", "scintigraphie", true], ["Biopsie", "biopsie", true],
        ["Contrôle", "(?:avis|consultation|suivi|controle) (?:en |chez (?:le |la |un |une )?)?(?:cardio|pneumo|neuro|dermato|ophtalmo|gyneco|nephro|uro|gastro[- ]?entero|rhumato|endocrino|diabeto)(?:logie|logue|logique)?|(?:avis|consultation|controle) orl"]
    ];
    const re = new RegExp("\\b(?:" + terms.map(([, pattern]) => "(" + pattern + ")").join("|") + ")\\b", "gi");
    const site = /^(?:\s+(?:de|des|du|la|le|l'|d'|de la|de l'|du rachis|rachis|au niveau du)\s*)?\s*((?:thoraco[- ]abdomino[- ]pelvien|abdomino[- ]pelvien|thoracique[s]?|thorax|pulmonaire|abdom\w*|abdomen|pelvien\w*|pelvis|hepat\w*|renal\w*|reins?|cerebr\w*|cranien\w*|thyroid\w*|prostat\w*|mammaire|seins?|lomb\w*|cervic\w*|dors\w*|osseu\w*|carotid\w*|arteriel\w*|veineu\w*|membres? (?:inferieurs?|superieurs?)|troncs supra[- ]aortiques|tsa|aorte|genou\w*|epaule\w*|hanche\w*|cheville\w*|poignet\w*|pieds?|mains?|coude\w*|sacro[- ]iliaque\w*|sinus|bassin|tap)(?:\s+(?:droit[e]?|gauche|bilateral\w*))?)\b/;
    const tests = line => {
        const normalized = fold(line);
        const found = [];
        for (const match of normalized.matchAll(re)) {
            const [label, , imaging] = terms[match.slice(1).findIndex(Boolean)];
            if (label === "VS" && line.slice(match.index, match.index + 2) === "vs") continue;
            const tail = normalized.slice(match.index + match[0].length);
            if (label === "OCT" && /^\s*\.?\s*\d{2,4}\b/.test(tail)) continue;
            const location = imaging && tail.match(site);
            const end = match.index + match[0].length + (location?.[0]?.length || 0);
            const term = line.slice(match.index, end).trim();
            const area = location ? location[1].replace(/^thoraci\w*$/, "thorax").replace(/^abdominale?$/, "abdomen")
                .replace(/^renale?$/, "reins").replace(/^cerebrale?$/, "cerveau").replace(/^tap$/, "thoraco-abdomino-pelvien") : "";
            const key = label === "Contrôle" ? match[0] : label + "/" + area;
            found.push({ key, term, imaging, area, pos: match.index, end, label: imaging || label === "Contrôle" ? term : label });
        }
        return found;
    };

    const ask = /\b(?:je (?:vous )?(?:demande|propose|souhaite(?:rais)?|recommande|preconise|conseille|prescris)|j'aimerais|nous (?:demandons|recommandons|souhaitons|proposons)|(?:j'ai|a) (?:prescrit|demande)|merci de|veuillez|il (?:faudra|conviendra|est necessaire|serait souhaitable)|prevoir|programmer|prescrire|recontroler|controler|refaire|renouveler|faire (?:un|une|des|pratiquer|realiser)|a (?:revoir|faire|realiser|effectuer|refaire|controler|recontroler|programmer|prevoir|renouveler|pratiquer|surveiller|organiser)|recommande[e]?s?|demande[e]?s?|souhaite[e]?s?|preconise[e]?s?|avec (?:un |une )?controle)\b/;
    const negated = /\b(?:pas d[e']|plus d[e']|aucun[e]?|inutile|sans indication|annul\w*|non (?:indiqu\w*|necessaire|souhaite\w*|recommand\w*|demande\w*)|ne [^.;]{0,80}? pas|pas (?:necessaire|indique)|ne pas|renonce\w*)\b|\b(?:pas|plus|absence|dispense) d'/;
    const planned = /\b(?:prescri\w*|ordonnance|programme\w*|prevu\w*|a venir|rdv|rendez[- ]vous|en attente|en cours|non fait\w*|non realis\w*|pas encore|aura lieu|a effectuer|reporte\w*|refus\w*|a organiser|sera|seront|devra\w*|doit etre|reste a|envisag\w*|attendu\w*|a completer)\b/;
    const positive = /\b(?:realise[e]?s?|effectue[e]?s?|pratique[e]?s?|retrouve|confirme|objective|montre|met en evidence|conclut|normal[e]?s?|normaux|rassurant[e]?s?|resultats? (?:de|du|recu\w*)|sans anomalie|negati[fv]\w*|positi[fv]\w*)\b/;
    const timing = /\b(?:dans|a|sous|d'ici|tous les|toutes les)\s+(?:environ\s*)?(?:\d+|un|une|deux|trois|quatre|cinq|six|neuf|douze)(?:\s*(?:a|ou|-)\s*\d+)?\s*(?:jours?|j|semaines?|mois|ans?|annees?)\b|\b(?:avant le|le|pour le)\s+\d{1,2}\/\d{1,2}\/\d{4}\b/;
    const revisit = /\b(?:je (?:le |la |vous )?reverrai|nous (?:le |la |vous )?reverrons|a revoir|(?:le |la |vous )?revoir en consultation|consultation de controle|prochaine consultation)\b/;
    const requested = new Map(), evidence = new Map();
    function addEvidence(record, item, kind, reason, phrase = "") {
        if (!record.day || record.day > today) return;
        // La date de classement d'un courrier n'est pas forcément celle de l'examen cité.
        const days = [...phrase.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-]((?:19|20)\d\d)\b/g)]
            .map(([, d, m, y]) => copilotDay(d.padStart(2, "0") + "/" + m.padStart(2, "0") + "/" + y));
        if (days.some(day => !day || day > today || day > record.day)) return;
        const observed = days.sort()[0] || record.day;
        if (!evidence.has(item.key)) evidence.set(item.key, []);
        evidence.get(item.key).push({ record, term: item.term, kind, reason, observed });
    }
    function addRequest(record, item, line) {
        const lower = fold(line);
        const duration = lower.match(timing);
        const delay = duration ? line.slice(duration.index, duration.index + duration[0].length) : "";
        const condition = /\b(?:si|selon|en cas|eventuel\w*|sous reserve)\b/.test(lower);
        const repeat = /\b(?:tous les|toutes les|annuel\w*|mensuel\w*|regulier\w*)\b/.test(lower);
        const id = [record.day || record.id, item.key, fold(delay), condition].join("|");
        if (!requested.has(id)) requested.set(id, { record, item, delay, condition, repeat });
    }

    for (const record of records) {
        if (record.day > today || record.prescription) continue;
        for (const [label, raw] of Object.entries(record.bio || {})) {
            const value = fold(raw).split("(n:")[0].trim();
            if (!value || planned.test(value) || /annule|non (?:dose|rendu|realise)|indisponible/.test(value)) continue;
            const hits = tests(label);
            if (hits.length !== 1 || /urinair|urines|creatininurie|rapport |\/|ratio /.test(fold(label))) continue;
            if (/^(?:[<>=≤≥]\s*)?\d|positi[fv]|negati[fv]|normal/.test(value)) {
                addEvidence(record, hits[0], "result", "Résultat chiffré ou qualitatif");
            }
        }
        let prefix = "";
        const body = record.text.replace(/\r/g, "").replace(/[ \t\u00a0]+/g, " ");
        for (let phrase of body.split(/\n+|[;•]|[.!?](?=\s|$)|(?:,|\bet)\s*(?=(?:mais|merci|je|il faudra|prévoir|puis|pas de|pas d')\b)/i)) {
            phrase = phrase.trim();
            if (!phrase) continue;
            const line = (prefix + " " + phrase).trim();
            const normalized = fold(line);
            const list = /:$/.test(phrase) && ask.test(fold(phrase));
            prefix = list ? phrase : /^[-*‣–]/.test(phrase) ? prefix : "";
            const hits = tests(line);
            if (negated.test(normalized) || /\b(?:non|pas)\s+(?:encore )?(?:realise|effectue|fait|retrouve)/.test(normalized)) continue;
            const delayed = timing.test(normalized) && /\b(?:controle|surveillance|bilan|a revoir|revoir|a nouveau)\b/.test(normalized);
            const follow = normalized.match(revisit);
            const returnVisit = follow && (timing.test(normalized) || ask.test(normalized));
            const order = ask.test(normalized) || delayed || returnVisit;
            if (record.letter && returnVisit && !positive.test(normalized) && !hits.some(t => t.key.startsWith("consultation "))) {
                // Sans signature comparable, une consultation ultérieure ne suffit pas à valider ce rendez-vous.
                addRequest(record, { key: "?consultation", label: "Consultation de contrôle",
                    term: line.slice(follow.index, follow.index + follow[0].length), visit: true }, line);
            }
            if (record.letter && order && !returnVisit && !hits.length && !list && !positive.test(normalized)) {
                const generic = normalized.match(/\b(?:examen|controle|dosage|bilan|avis|consultation|exploration|surveillance|imagerie|endoscopie|test|depistage)\b/);
                if (generic) addRequest(record, { key: "?" + normalized, label: "Demande à préciser",
                    term: line.slice(generic.index, generic.index + generic[0].length), unknown: true }, line);
            }
            for (const [i, item] of hits.entries()) {
                const before = normalized.slice(i ? hits[i-1].end : 0, item.pos);
                const after = normalized.slice(item.end, hits[i+1]?.pos);
                const local = before + " " + after;
                const measured = /^\s*(?:[:=]|a)\s*[<>]?\s*\d+[.,]?\d*\s*(?:%|m?[gml]\/|mmol|m?ui|giga)/i.test(after);
                const past = /\b(?:ancien\w*|antecedent\w*|en (?:19|20)\d{2}|deja realis\w*|il y a|preceden\w*|comparai\w*)\b/.test(local);
                if (order) {
                    const alreadyDone = positive.test(after) && !/\b(?:soit|soient|sera|seront|devra etre)\s+(?:realise|effectue)/.test(after);
                    if (record.letter && !past && !measured && !alreadyDone) {
                        addRequest(record, item, line);
                    }
                    continue;
                }
                if (planned.test(normalized) || past || !record.day) continue;
                const explicit = positive.test(local) || measured;
                const report = record.primary && !record.titleOnly && explicit && (hits.length === 1 || measured);
                if (explicit || record.primary && (record.titleOnly || record.report)) {
                    addEvidence(record, item, report ? "result" : "check",
                        record.titleOnly ? "Titre seul" : report ? "Compte rendu" : "Mention dans le dossier", normalized);
                }
            }
        }
    }

    // Une demande répétée ouvre une nouvelle période. Ne jamais utiliser un
    // ancien résultat pour solder le contrôle suivant ni compter deux fois la pièce.
    const rows = [...requested.values()].sort((a,b) => b.record.day.localeCompare(a.record.day));
    const next = new Map();
    for (const row of rows) {
        const { item, record, delay } = row;
        const until = next.get(item.key);
        if (record.day) next.set(item.key, record.day);
        const candidates = (evidence.get(item.key) || [])
            .filter(hit => record.day && hit.record.id !== record.id && hit.observed >= record.day
                && (!until || hit.record.day < until));
        const score = hit => (hit.observed > record.day ? 2 : 0) + (hit.kind === "result" ? 1 : 0);
        candidates.sort((a,b) => score(b) - score(a) || b.observed.localeCompare(a.observed));
        const hit = candidates[0];
        row.status = "none";
        row.note = until ? "Pas de résultat repéré avant la demande suivante." : "Aucun résultat ultérieur repéré.";
        if (!record.day || item.unknown || item.visit || row.condition) {
            row.status = "check";
            row.note = !record.day ? "Date de la demande à vérifier." : item.unknown
                ? "Libellé à préciser dans le courrier."
                : item.visit ? "Retour chez le spécialiste à vérifier dans le dossier." : "Demande conditionnelle à relire.";
        }
        if (!hit) continue;
        row.hit = hit;
        if (row.condition) continue;
        if (hit.observed === record.day || row.repeat || hit.kind === "check" || item.imaging && !item.area || delay) {
            row.status = "check";
            row.note = hit.observed === record.day ? "Même jour, ordre à vérifier."
                : row.repeat ? "Suivi répété, fréquence à vérifier."
                : hit.kind === "check" ? hit.reason + ", réalisation à confirmer."
                : item.imaging && !item.area ? "Localisation à confirmer."
                : "Résultat retrouvé, délai à vérifier.";
        } else {
            row.status = "result";
            row.note = hit.reason + " après la demande.";
        }
    }
    return rows.sort((a,b) => (a.status === "result") - (b.status === "result"));
}

async function buildCopilotFollowups({ data, missing, documents, check }) {
    const total = documents?.reperes || 0;
    const partial = documents?.partiels || 0;
    if (!documents) {
        missing.add("Pièces jointes");
        data.piecesJointes = [];
    }
    const records = [];
    const today = copilotDay(formatFrenchDate(new Date()));
    for (const key of ["courriers", "piecesJointes", "resultatsExamens", "consultations"]) {
        for (const entry of copilotEntries(key, data[key])) {
            const value = copilotSourceValue(entry);
            if (!value) continue;
            const parsed = JSON.parse(value);
            const doc = parsed.documents?.[0] || {};
            const text = parsed.texte || [doc.content, doc.rawContent].flat().filter(Boolean).join("\n");
            const title = doc.title || parsed.description || "";
            if (!text && !title && !doc.resultatsBio) continue;
            const file = key === "piecesJointes";
            const category = file ? entry.group : key;
            const letter = category === "courriers" || file && category !== "resultatsExamens" &&
                /\b(?:courrier|lettre|confr[èe]re|cons[œo]ur|consultation|avis sp[ée]cialis[ée])\b/i.test(title + " " + text.slice(0, 900));
            const primary = category === "resultatsExamens" || file && /compte[ -]rendu (?:de |d['’])?(?:radio|scanner|irm|biologie|[ée]cho)/i.test(title);
            records.push({ id: records.length + 1, entry, key, value, day: copilotDay(entry.date),
                bio: doc.resultatsBio, letter, primary, titleOnly: !text,
                report: !!text && /\b(?:conclusion|r[ée]sultats?|compte[ -]rendu)\b/i.test(text),
                prescription: /prescription|ordonnance/i.test(doc.type || "") || /^(?:prescription|ordonnance)\b/i.test(title),
                text: [title, text].filter(Boolean).join("\n") });
        }
    }
    check();
    const matches = findCopilotFollowups(records, today);
    // Ne garder ni les textes parcourus ni les URL Weda. La vérification au clic
    // relit le document d'origine et compare l'empreinte avant de l'afficher.
    const registry = new Map();
    async function reference(record) {
        if (registry.has(record)) return registry.get(record);
        const { key, entry, value } = record;
        const source = { ref: "F" + record.id, key, date: entry.date || "", bio: !!record.bio,
            digest: await copilotSourceDigest(value) };
        if (key === "piecesJointes") {
            source.fileId = String(entry.fileId);
            source.group = entry.group;
        }
        check();
        registry.set(record, source);
        return source;
    }
    const rows = [];
    for (const row of matches) {
        const { item, delay, condition, repeat, status, note, hit } = row;
        rows.push({ label: item.label, term: item.term, delay, condition, repeat, status, note,
            request: await reference(row.record), result: hit && await reference(hit.record), resultTerm: hit?.term });
    }
    const letters = records.filter(r => r.letter && !r.prescription && !r.titleOnly && r.day <= today).length;
    const files = data.piecesJointes.length;
    const incomplete = !!(missing.size || partial || files < total || data.documents?.rawLines?.length);
    return { time: new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
        rows, letters, files, total, incomplete, missing: [...missing], anchors: [],
        sources: { references: [...registry.values()] } };
}


function renderCopilotFollowups(container, snapshot, citations) {
    const { rows, letters, files, total, incomplete, missing } = snapshot;
    const element = (tag, cls, label) => {
        const node = document.createElement(tag);
        node.className = cls;
        if (label) node.textContent = label;
        return node;
    };
    const labels = { result: "Résultat retrouvé", check: "À vérifier", none: "Non retrouvé" };
    const names = { consultations: "Consultation", resultatsExamens: "Examen", piecesJointes: "Pièce jointe", courriers: "Courrier" };
    function link(source, term, request) {
        const title = source.bio ? "Biologie" : names[source.key];
        const text = title + " du " + source.date;
        const btn = element("button", "follow-link", source.date ? text : title + " sans date");
        btn.type = "button";
        btn.title = (request ? "Lire la demande" : "Vérifier la correspondance") + " dans Weda";
        btn.setAttribute("aria-label", btn.title + " · " + btn.textContent + " · " + term);
        btn.onclick = () => citations.open(source, term);
        return btn;
    }
    const root = element("section", "follow-panel");
    const count = rows.filter(r => r.status !== "result").length;
    const intro = element("div", "follow-caption", "Demandes des spécialistes");
    const scope = element("details", "follow-scope");
    scope.append(element("summary", "", (incomplete ? "Lecture partielle · " : "") + letters
        + (letters === 1 ? " courrier lu" : " courriers lus") + (total ? " · " + files + "/" + total + (total === 1 ? " pièce" : " pièces") : "")));
    scope.append(element("p", "", "Recherche dans l’historique disponible, toutes périodes. Les correspondances de libellés et de dates restent à vérifier. Le type de courrier ne garantit pas la spécialité de l’auteur."));
    if (missing.length) scope.append(element("p", "", "Rubriques indisponibles · " + missing.join(", ")));
    if (incomplete) scope.append(element("p", "", "Des sources peuvent manquer ou être partiellement lisibles. Vérifiez aussi les pièces non lues."));
    root.append(intro, scope);
    if (!rows.length) {
        root.append(element("p", "follow-empty", letters ? "Aucune demande explicite reconnue dans les textes lus."
            : "Aucun texte de courrier exploitable dans les sources lues."));
    } else {
        const bar = element("div", "follow-filters");
        const list = element("div", "follow-list");
        const filters = [["all", "Toutes", rows.length], ["pending", "À revoir", count], ["result", "Résultats", rows.length-count]];
        for (const [mode, title, size] of filters) {
            const btn = element("button", "", title + " · " + size);
            btn.type = "button";
            btn.setAttribute("aria-pressed", String(mode === "all"));
            btn.disabled = !size;
            btn.onclick = () => {
                for (const other of bar.children) other.setAttribute("aria-pressed", String(other === btn));
                for (const row of list.children) {
                    const found = row.dataset.status === "result";
                    row.hidden = mode === "pending" ? found : mode === "result" && !found;
                }
            };
            bar.append(btn);
        }
        for (const row of rows) {
            const card = element("article", "follow-item");
            card.dataset.status = row.status;
            const head = element("div", "follow-heading");
            head.append(element("strong", "", row.label), element("span", "", labels[row.status]));
            card.append(head);
            if (row.delay) card.append(element("div", "follow-delay", "Délai indiqué · " + row.delay));
            const links = element("div", "follow-links");
            links.append(link(row.request, row.term, true));
            if (row.result) links.append(element("span", "", "→"), link(row.result, row.resultTerm, false));
            card.append(links, element("div", "follow-note", row.note));
            list.append(card);
        }
        root.append(bar, element("div", "follow-help", "Un résultat absent des pièces lues peut exister ailleurs."), list);
    }
    container.replaceChildren(root);
    container.scrollTop = 0;
}

function copilotFollowupContext(snapshot) {
    const facts = snapshot.rows.map(row => [
        row.request.date || "Date inconnue", row.label, row.delay, row.note,
        row.result?.date && "Pièce rapprochée du " + row.result.date
    ].filter(Boolean).join(" · "));
    return ["Recherche indicative de demandes dans les courriers. Vérifier les sources avant toute conclusion.",
        "Aucune correspondance ne prouve la réalisation ou l’absence de réalisation.",
        snapshot.incomplete ? "Lecture partielle." : "", ...facts.slice(0, 40),
        facts.length > 40 ? "Liste limitée aux 40 premières demandes." : "",
        !facts.length ? "Aucune demande reconnue dans les courriers lus." : ""].filter(Boolean).join("\n");
}

function createCopilotFollowup() {
    return {
        label: "Demandes",
        title: "Demandes des spécialistes",
        className: "period-follow",
        categories: ["courriers", "resultatsExamens", "consultations", "documents"],
        build: buildCopilotFollowups,
        render: renderCopilotFollowups,
        question: "Résume le suivi documentaire des demandes des spécialistes. Les rapprochements restent à vérifier.",
        context: copilotFollowupContext,
        status(result) {
            return result ? "Toutes périodes · Historique lu à " + result.time + " · Vérifier les sources"
                : "Cliquez sur Actualiser pour relire les courriers.";
        }
    };
}
