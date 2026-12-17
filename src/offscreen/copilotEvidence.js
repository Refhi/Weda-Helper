/**
 * Les numéros donnés par le modèle sont des pistes. Pour souligner une mention,
 * il faut la retrouver dans un passage du dossier réellement envoyé. Aucun extrait
 * n'est conservé dans la conversation, seulement les positions dans la synthèse.
 */
function sourceCopilotSummary(text, content, sources) {
    const ids = new Set(sources?.references?.map(s => s.ref));
    const normalize = value => String(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const tokens = value => Array.from(value.matchAll(/[\p{L}\d]+/gu), m =>
        ({ word: normalize(m[0]), start: m.index, end: m.index + m[0].length }));
    const ignored = new Set((
        "avec dans une sans pour les des par sur aux que cette ces ses chez etre fait dont entre mais apres avant depuis " +
        "lors plus moins aussi selon sous tout tous leur tres autre dernier derniere delai date mois jours annee ans " +
        "patient patiente patientes general antecedents antecedent atcd atcds medicaux medical medicale personnel personnels " +
        "courrier courriers lettre consultation consultations document documents compte rendu rapport dossier medecin " +
        "piece jointe pieces jointes source resultat resultats bilan bilans examen examens biologie biologique " +
        "analyse analyses mesure valeur taux eleve elevee baisse haute basse normes norme normal normale anomalie " +
        "suivi controle surveillance prevention depistage verifier verification refaire demander rechercher proposer " +
        "prevoir programmer confirmer point attention vigilance rappel conseil conseils prise charge indication " +
        "traitement traitements chronique chroniques maladie pathologie risque risques clinique statut signaler " +
        "noter note connue connu retrouve retrouvee confirme confirmee presence mention mentionne mentionnee " +
        "important importante prochain prochaine possible recent recente necessaire cours jour utile priorite " +
        "prescrit prescription renouveler donnees information car donc doit besoin ici voir revoir faire " +
        "est sont peut ont reste actuellement premier nouvelle nouveau ainsi mmol mg dl ml min rendez vous rdv transmission transmettre reception recu " +
        "recevoir demandee demande attendre attendu attendue joint indique evoque signale renseigne verifie verifiee " +
        "familial familiale familiaux familiales pere mere parent parents frere soeur allergie allergies allergique medicamenteuse medicamenteuses molecule molecules age avance avancee mode vie actuel actuels notees test tests rapporter montre evoquer avoir ete etait actuel actuelle nombreuses semble tableau aspect complete importants"
    ).split(" "));
    const meaningful = ({word}) => word.length >= 3 && /\p{L}/u.test(word) && !ignored.has(word);
    const numbers = value => Array.from(value.matchAll(/(?<![\p{L}\d])[-−]?\d+(?:[,.]\d+)?(?:[/-]\d+){0,2}\b/gu),
        m => m[0].replace(",", ".").replace(/^−/, "-").replace(/(?<=\d)-/g, "/"));
    const rangeOf = value => normalize(value.match(/\(\s*(?:N|normes?)\s*[: <>][^)]*\)/i)?.[0] || "")
        .replace(/normes?/g, "n").replace(/\s/g, "").replace(/,/g, ".");
    const getUnits = value => (normalize(value).match(/\b(?:[µμmunpdk]?g|[munpµμ]?mol|ui|u)\s*\/\s*(?:dl|l|ml)\b|%|\b(?:mmhg|cm|kg|mm|mg)\b/g) || [])
        .map(s => s.replace(/\s/g, ""));
    const contexts = [
        /\b(?:ni|pas|sans|absence|absent\w*|aucun\w*|non|nie|jamais|negati\w*|exclu\w*|elimine\w*|ecarte\w*|infirme\w*)\b/,
        /\b(?:suspect\w*|suspicion|hypothese|probable|possible|eventuel\w*|doute\w*|evoqu\w*|risque|prevention|eliminer|recherch\w*|depistage)\b|\?/,
        /\b(?:famil\w*|pere|mere|frere|soeur|parent\w*|maternel\w*|paternel\w*|grand-pere|grand-mere)\b/
    ];
    const context = value => {
        const line = normalize(value).replace(/\bsituation familiale\b/g, "");
        return contexts.map(re => re.test(line)).join("/");
    };
    // Un médicament en allergologie ne justifie jamais une prescription, ni l'inverse.
    function sectionOf(value) {
        const name = normalize(value);
        if (/\ballerg\w*/.test(name)) return "allergy";
        if (/\b(?:traitements?|ordonnances?|prescription\w*|medicaments?|therapeutique)\b/.test(name)) return "treatment";
        if (/\b(?:mode de vie|habitudes?|tabagisme|tabac|alcool)\b/.test(name)) return "habits";
        if (/\b(?:antecedents?|atcds?|chirurgic\w*|medicaux)\b/.test(name)) return "history";
        return "";
    }
    const index = new Map();
    let age;
    function add(row, value, date = row.date, lab = false, norms = "", meta = {}) {
        if (!value) return;
        // Ne pas justifier un résultat à l'aide d'une autre ligne ni d'une borne de référence.
        for (const phrase of String(value).split(/\n|;|(?<=[.!?])\s+/)) {
            const words = tokens(phrase).filter(meaningful).map(t => t.word);
            if (!words.length) continue;
            const part = { id: row.ref, words, context: context((meta.family ? "Famille " : "") + phrase), lab, date,
                ...meta, form: meta.role === "habits" ? normalize(phrase) : "",
                role: meta.role || (/\ballerg\w*/.test(normalize(phrase)) ? "allergy" : ""),
                initial: normalize(phrase).match(/[\p{L}\d]+/u)?.[0],
                norms, numbers: numbers(phrase), units: getUnits(phrase) };
            for (const word of new Set(words)) {
                if (!index.has(word)) index.set(word, []);
                index.get(word).push(part);
            }
        }
    }
    function fields(row, value, meta) {
        if (typeof value === "string") add(row, value, row.date, false, "", meta);
        else if (value && typeof value === "object") {
            for (const [k,v] of Object.entries(value)) {
                if (!["ref", "date", "type", "category", "source", "lot", "expiration", "fileId"].includes(k)) fields(row, v, meta);
            }
        }
    }
    function register(row, key) {
        if (!ids.has(row.ref)) return;
        if (row.documents) {
            for (const doc of row.documents) {
                if (doc.resultatsBio) {
                    for (const [label, raw] of Object.entries(doc.resultatsBio)) {
                        for (const result of String(raw).split(" ; ")) {
                            const reading = result.split(/\(N[: ><]|\[hors normes\]/)[0];
                            add(row, label + " " + reading, row.date, true, rangeOf(result));
                        }
                    }
                } else {
                    const body = doc.content || doc.rawContent;
                    const role = /prescription|ordonnance/i.test(doc.type) ? "treatment" : "";
                    if (role && body?.length && doc.title) add(row, doc.title, row.date, false, "", { role });
                    if (body?.length) fields(row, body, { role });
                    else fields(row, doc.arretTravail || doc.title, { role });
                }
            }
        } else if (row.parametres && row.dates) {
            for (const p of row.parametres) p.valeurs?.forEach((v, i) => {
                if (v != null) add(row, [p.nom, v.valeur ?? v, v.unite].join(" "), row.dates[i], true);
            });
        } else if (key === "antecedents" && Array.isArray(row.items)) {
            for (const [itemIndex, item] of row.items.entries()) {
                const family = /famil/i.test(row.titre);
                const group = sectionOf(row.titre);
                const role = group && group !== "history" ? group : sectionOf(item.titre) || "history";
                const meta = { role, family, itemIndex, label: true };
                const date = item.dates?.debut || item.dates?.ponctuelle;
                // Un titre et sa description peuvent avoir des mentions et des dates différentes.
                // Conserver leur contexte quand une ligne est le complément de l'autre.
                const scope = [item.titre, item.description].filter(Boolean).join(" ");
                if (scope) add(row, scope, date, false, "", meta);
            }
        } else if (key === "piecesJointes") add(row, row.texte);
        else if (key === "vaccins") {
            if (row.effectue) add(row, row.label);
        } else if (key !== "documents") fields(row, row);
    }
    if (ids.size) {
        // La dernière ligne est le JSON compact (après filtrage et limitation de taille).
        try {
            const dossier = JSON.parse(content.slice(content.lastIndexOf("\n") + 1));
            if (ids.has("S0") && dossier.ref === "S0") age = dossier.age;
            for (const [key, rows] of Object.entries(dossier)) {
                if (Array.isArray(rows)) for (const row of rows) register(row, key);
            }
        } catch { index.clear(); } // En cas de format inconnu, la synthèse reste lisible sans liens.
    }

    function containsValue(part, value) {
        if (part.numbers.includes(value)) return true;
        if (/^(19|20)\d{2}$/.test(value) && part.numbers.some(n => n.endsWith("/" + value))) return true;
        if (value.includes("/")) return value === part.date;
        // La date de rédaction ne remplace jamais l’année d’un événement daté dans le texte.
        if (!/^(19|20)\d{2}$/.test(value) || !part.date?.endsWith("/" + value)) return false;
        return !part.numbers.some(n => /(?:^|\/)(?:19|20)\d{2}$/.test(n));
    }
    const marker = /\[\[?\s*(?:(?:réf(?:érences?)?|sources?)\s*[:.]?\s*)?(S\d+(?:\s*(?:[,;/+]|\bet\b)\s*S\d+)*)\s*\]\]?/gi;
    const refs = str => new Set(Array.from(str.matchAll(marker), m => m[1].toUpperCase().match(/S\d+/g)).flat());
    const strip = str => str.replace(marker, "").replace(/[ \t]+([.,;])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
    function find(term, hints, intent, inherited) {
        const folded = normalize(term);
        if (/\b(?:introuvable|non (?:retrouv\w*|renseigne\w*|documente\w*|trace\w*)|manquant\w*|inconnu\w*|a completer)\b/.test(folded)) return;
        const range = rangeOf(term);
        const fact = term.replace(/\(\s*(?:N|normes?)\s*[: <>][^)]*\)/gi, s => " ".repeat(s.length));
        const words = tokens(fact).filter(meaningful);
        if (!words.length || words.length > 80) return;
        const qualifier = context(inherited + term);
        const units = getUnits(fact);
        const values = numbers(fact);
        const choices = new Map();
        for (const [i, token] of words.entries()) {
            for (const part of index.get(token.word) || []) {
                const sameRole = intent && intent === part.role;
                // Une rubrique explicitement nommée est prioritaire sur une référence
                // globale. N'assimiler ni un traitement à une allergie, ni un contexte
                // familial à un fait personnel.
                if (intent === "allergy" && part.role !== "allergy") continue;
                if (part.role === "allergy" && intent !== "allergy") continue;
                if (intent === "treatment" && part.label && !sameRole) continue;
                if (intent === "history" && part.role === "treatment") continue;
                if (hints.size && !hints.has(part.id) && !(sameRole && part.label)) continue;
                if (part.context !== qualifier) continue;
                // Une date se vérifie dans le texte ou sur le document. Une valeur se vérifie
                // uniquement sur le même résultat, jamais dans la date de l'examen.
                if (values.some(n => !containsValue(part, n))) continue;
                if (part.form && values.length) {
                    // Ne pas justifier une quantité avec le chiffre du champ voisin.
                    const field = token.word + "(?:\\s*(?:/|par)\\s*(?:jour|semaine|mois|an))?";
                    const paired = new RegExp("\\b(?:" + field + "\\)?\\s*[:=]?\\s*(\\d+(?:[.,]\\d+)?)|(\\d+(?:[.,]\\d+)?)\\s*" + field + ")\\b", "g");
                    const recorded = Array.from(part.form.matchAll(paired), m => (m[1] || m[2]).replace(",", "."));
                    if (!values.every(n => recorded.includes(n))) continue;
                    const period = /\b(?:jour|semaine|mois|an)\b/.exec(folded)?.[0];
                    if (period && !new RegExp("\\b" + token.word + "\\s*(?:/|par)\\s*" + period + "\\b").test(part.form)) continue;
                }
                if (range && part.norms !== range) continue;
                if (units.some(u => !part.units.includes(u))) continue;
                let count = 0;
                for (let j = part.words.indexOf(token.word); j >= 0; j = part.words.indexOf(token.word, j + 1)) {
                    let k = 1;
                    while (i+k < words.length && part.words[j+k] === words[i+k].word) k++;
                    count = Math.max(count, k);
                    if (count === words.length - i) break;
                }
                // Refuser une simple ressemblance ("insuffisance rénale" vs "insuffisance cardiaque").
                const end = words[i + count - 1].end;
                if (part.lab && count < part.words.length) continue;
                if (count === 1) {
                    const acronym = /^[A-Z][A-Z0-9]{2,7}$/.test(term.slice(token.start, token.end));
                    if (token.word.length < 5 && !acronym && !part.lab) continue;
                    const exactLabel = part.label && (sameRole || part.initial === token.word || part.words.length === 1);
                    const listed = sameRole && part.role === "treatment";
                    if (!hints.has(part.id) && !exactLabel && !listed && !(part.lab && values.length)
                        && token.word.length < 8 && !(acronym && part.label)) continue;
                }
                if (count < words.length) {
                    const before = term.slice(0, token.start);
                    const after = term.slice(end);
                    const boundary = /^\s*(?:[·—:()]|(?:en|est|a|sous|avec|pour|depuis|dans|à|lors|par|doit|indique|montre|confirme|rapporte|présente|a été)\s)/i;
                    if (i !== 0 && !/[:·—]\s*$/.test(before)) continue;
                    if (after && !boundary.test(after) && !/^\s*[\d]/.test(after)) continue;
                    if (part.lab && !values.length) continue;
                }
                // Privilégier la rubrique adaptée et le libellé complet. Une simple
                // répétition d'un terme dans les notes ne lui donne aucun poids.
                const score = count * 100 + (sameRole ? 30 : 0) + (hints.has(part.id) ? 18 : 0)
                    + (part.label && sameRole ? 24 : part.label ? 8 : 0) + (part.label && part.initial === token.word ? 4 : 0)
                    + (part.label && part.words.length === count ? 2 : 0) + (part.lab && values.length ? 6 : 0);
                if ((choices.get(part.id)?.score || 0) < score) {
                    choices.set(part.id, { score, ref: part.id, start: token.start, end, itemIndex: part.itemIndex,
                        role: part.role, date: part.date });
                }
            }
        }
        const sorted = [...choices.values()].sort((a,b) => b.score - a.score);
        if (!sorted.length) return;
        const top = sorted.filter(hit => hit.score === sorted[0].score);
        if (top.length === 1) return top[0];
        // Un même traitement peut avoir plusieurs ordonnances. Seule la plus récente,
        // si elle est unique et que toutes sont datées, départage ces renouvellements.
        if (intent !== "treatment" || !top.every(hit => hit.role === intent && /^\d\d\/\d\d\/\d{4}$/.test(hit.date))) return;
        const stamp = hit => hit.date.split("/").reverse().join("");
        top.sort((a,b) => stamp(b).localeCompare(stamp(a)));
        if (top[0].date !== top[1].date) return top[0];
    }
    const clean = [], anchors = [];
    // Les portées sont bornées par l'item, puis par la proposition. Les numéros ne
    // sont jamais transmis au chat, ni transformés en URL, même si le modèle les répète.
    const lines = text.replace(/(\[(?:INFO|JAUNE|ORANGE|ROUGE)\].*?)[ \t]+(?=\[(?:INFO|JAUNE|ORANGE|ROUGE)\])/gi, "$1\n");
    for (const line of lines.split(/\r?\n/)) {
        const output = strip(line);
        if (!output) continue;
        const lineIndex = clean.push(output) - 1;
        const level = /^(?:[-*]\s*)?\[(INFO|JAUNE|ORANGE|ROUGE)\]\s*/i;
        if (!level.test(output) && output.length < 80 && output === output.toUpperCase()) continue;
        const unstyle = str => str.replace(level, "").replace(/\*\*([^*]+)\*\*|\{\{ROUGE:([^}]+)\}\}/g, (_, bold, red) => bold || red);
        const plain = unstyle(output);
        const whole = refs(line);
        const seen = new Set();
        const section = sectionOf(plain.split(/[:·—]/)[0]);
        // L'âge vient de l'état civil. Un nombre isolé n'est jamais suffisant.
        if (age && /\bage\b/.test(normalize(plain))) {
            const pattern = /\b\d+\s*ans?(?:\s*(?:et\s*)?\d+\s*mois)?\b/i;
            const sourceAge = String(age).match(pattern), shown = plain.match(pattern);
            if (sourceAge && shown && numbers(shown[0]).every((n, i) => n === numbers(sourceAge[0])[i])) {
                anchors.push({line:lineIndex, start:shown.index, end:shown.index + shown[0].length, ref:"S0"});
            }
        }
        let cursor = 0, inherited = "";
        const marked = unstyle(line.trim()).replace(marker, raw => Array.from(refs(raw), id => "[" + id + "]").join(""));
        // Ne pas découper une date, un nombre décimal ni une énumération entre parenthèses.
        const pieces = marked.split(/([;•|]|\.(?=\s)|,(?!\d)|\s*—\s*justification\s*:\s*|[ \t](?:et|mais|puis|ainsi que|\+)[ \t])(?![^()]*\))/i);
        for (let j = 0; j < pieces.length; j += 2) {
            if (j && /[.;•|]|mais|puis|justification/i.test(pieces[j-1])) inherited = "";
            const piece = pieces[j];
            const phrase = strip(piece);
            if (!phrase) continue;
            const offset = plain.indexOf(phrase, cursor);
            if (offset < 0) continue;
            cursor = offset + phrase.length;
            const local = refs(piece);
            const intent = sectionOf(phrase) || section;
            const hints = local.size ? local : whole;
            let match = find(phrase, hints, intent, inherited);
            // Les formulaires de mode de vie séparent parfois le statut de la quantité.
            // Seule la mesure entre parenthèses est alors recherchée, avec son nombre.
            const measure = intent === "habits" && phrase.match(/\((\d+(?:[.,]\d+)?\s+[^()]+)\)/);
            if (!match && measure && context(phrase) === context(measure[1])) {
                const exact = find(measure[1], hints, intent, inherited);
                if (exact) match = { ...exact, start: measure.index + 1, end: measure.index + 1 + exact.end };
            }
            if (/\b(?:absence|sans|pas|aucun\w*|ni|famil\w*|suspicion)\b/.test(normalize(phrase))) inherited = phrase + " ";
            if (!match) continue;
            const key = normalize(phrase.slice(match.start, match.end));
            if (seen.has(key)) continue;
            seen.add(key);
            anchors.push({ line: lineIndex, start: offset + match.start, end: offset + match.end,
                ref: match.ref, itemIndex: match.itemIndex, role: match.role });
        }
    }
    return { text: clean.join("\n"), anchors };
}
