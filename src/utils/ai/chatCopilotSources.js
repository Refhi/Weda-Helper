/** Index limité aux entrées effectivement transmises au modèle. */
function createCopilotSourceIndex(age, civilite) {
    const references = [];
    const identity = age || civilite ? "S0" : undefined;
    if (identity) references.push({ ref: identity, key: "etatCivil", date: "", value: copilotSourceValue({ age, civilite }) });
    let count = 0;
    function tag(parsed) {
        const ref = "S" + (count + 1);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? { ref, ...parsed } : { ref, valeur: parsed };
    }
    function include(key, item, row, value) {
        count++;
        const fileId = ["piecesJointes", "documents"].includes(key) && /^\d+$/.test(item.fileId)
            ? String(item.fileId) : undefined;
        const full = copilotSourceValue(item);
        references.push({ ref: row.ref, key, date: item.date || "", fileId, value: full, clipped: full !== value,
            group: key === "piecesJointes" ? item.group : undefined,
            bio: !!row.documents?.some(doc => doc.resultatsBio) });
    }
    async function finish(result, documents) {
        if (documents) {
            const { noLink, errors, unreadable, notTried, readCount } = documents;
            const excluded = readCount - result.sources.sent;
            const diagnostics = [
                noLink && "Lien Weda non résolu · " + noLink,
                errors && "Erreur de lecture ou d’accès · " + errors,
                unreadable && "Format non pris en charge ou sans texte exploitable · " + unreadable,
                notTried && "Limite de pièces ou de temps atteinte · " + notTried,
                excluded && "Texte écarté par les filtres ou la limite de taille · " + excluded
            ].filter(Boolean);
            if (diagnostics.length) {
                const keep = result.sources.details.filter(s => !s.startsWith("Pièces non lues ("));
                keep.splice(2, 0, ...diagnostics);
                result.sources.details = keep;
            }
        }
        // Ni texte du dossier ni URL de session dans les références conservées.
        result.sources.references = await Promise.all(references.map(async ({ value, ...meta }) => ({
            ...meta, digest: await copilotSourceDigest(value)
        })));
    }
    return { identity, tag, include, finish,
        instruction: "Traçabilité. Écris un seul fait par ligne. Reprends le terme précis du document et place juste après lui entre crochets le champ ref de sa source directe, par exemple **terme exact** [S23]. Un seul document par fait. Pour une mesure, cite le document qui contient ce libellé et cette valeur. Ne cite aucun document pour une absence, un conseil ou une hypothèse. N’invente ni numéro ni lien."
    };
}

async function readCopilotSource(source, options) {
    const category = source.group || source.key;
    const fileId = source.key === "piecesJointes" ? source.fileId : undefined;
    const { age, civilite, data, links, check } = await collectCopilotDossier({ ...options, category, fileId });
    const entries = source.key === "etatCivil" ? [{ age, civilite }] : copilotEntries(source.key, data[source.key]);
    return verifyCopilotSource(source, entries, links, check);
}

/** Empreinte du contenu complet, avant tout raccourcissement pour le modèle. */
async function copilotSourceDigest(value) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
}

async function verifyCopilotSource(source, entries, links, check) {
    const found = [];
    for (const entry of entries) {
        if ((entry.date || "") !== source.date) continue;
        if (source.fileId && String(entry.fileId) !== source.fileId) continue;
        const value = copilotSourceValue(entry);
        if (await copilotSourceDigest(value) === source.digest) found.push(value);
        check();
    }
    if (found.length !== 1) return null;
    return { entry: JSON.parse(found[0]), viewer: links?.get(source.fileId) };
}

/**
 * Ouvre l'historique Weda lui-même sur le document relu. Deux documents du
 * même jour sont distingués par leur contenu, jamais par leur rang dans le DOM.
 */
async function locateCopilotDocument(doc, item, entry) {
    const selectors = SELECTORS.categories[item.key];
    const main = doc.querySelector(selectors.mainContainer);
    if (item.key === "antecedents" && Number.isInteger(item.itemIndex)) {
        const targets = new Map();
        const sections = parseAntecedentsWithTargets(main, targets);
        const cleaned = await excludeAIGeneratedFields(sections);
        const value = JSON.stringify(entry);
        const hits = sections.filter((section, i) => copilotSourceValue(cleaned[i]) === value);
        return hits.length === 1 ? targets.get(hits[0].items[item.itemIndex]) : null;
    }
    if (!isPaginatedDailyCategory(item.key)) {
        if (item.key === "charts") return main?.querySelector(".suivicollection")
            || main?.querySelector("iframe")?.contentDocument?.querySelector(".suivicollection");
        if (item.key !== "vaccins") return main;
        const matches = [];
        for (const day of main.querySelectorAll(selectors.subContainer || ".sc")) {
            for (const div of day.querySelectorAll(':scope > div[name^="dh"] > div:first-child')) {
                const parsed = parseVaccinEntry(div);
                if (parsed && parsed.label === entry.label && parsed.date === entry.date) matches.push(div);
            }
        }
        return matches.length === 1 ? matches[0] : null;
    }
    const nodes = [], rows = [];
    for (const config of [selectors, selectors.legacy].filter(Boolean)) {
        const container = doc.querySelector(config.mainContainer);
        for (const day of container?.querySelectorAll(config.subContainer) || []) {
            const date = day.querySelector(config.date)?.textContent;
            const place = config.lieu && day.querySelector(config.lieu)?.textContent;
            if (date?.replace(place || "", "").trim() !== item.date) continue;
            for (const node of day.querySelectorAll(SELECTORS.dayContainer.documents)) {
                for (const document of parseDocument(node, "normal")) {
                    if (!document || document.type === "recette") continue;
                    rows.push({ date: item.date, documents: [document] });
                    nodes.push(node);
                }
            }
        }
    }
    const cleaned = await excludeAIGeneratedFields(rows);
    const value = JSON.stringify(entry);
    const matches = nodes.filter((node, i) => copilotSourceValue(cleaned[i]) === value);
    return matches.length === 1 ? matches[0] : null;
}

// Ne masquer que les autres documents de l'historique déjà chargé. Les contrôles
// natifs et les éléments du courrier restent ceux de Weda. La vue est réversible.
function isolateCopilotDocument(node, item) {
    const group = SELECTORS.categories[item.key];
    if (!group?.subContainer) return [];
    const doc = node.ownerDocument;
    const active = node.closest(group.subContainer);
    const others = new Set();
    if (!active) return [];
    for (const config of [group, group.legacy].filter(Boolean)) {
        const container = doc.querySelector(config.mainContainer);
        for (const day of container?.querySelectorAll(config.subContainer) || []) {
            if (day === active || day.contains(node) || active.contains(day)) continue;
            others.add(day);
        }
    }
    for (const sibling of active.querySelectorAll('[name^="dh"]')) {
        if (sibling !== node && !sibling.contains(node) && !node.contains(sibling)) others.add(sibling);
    }
    return [...others].filter(el => !el.hidden);
}

/** Cibler le terme dans la page d'origine sans remplacer son HTML ni ses actions. */
function focusCopilotDocument(node, term) {
    const doc = node.ownerDocument;
    const fold = value => value.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "");
    let focus = node;
    if (term) {
        const range = doc.createRange();
        const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const wanted = fold(term);
        const occurrences = [];
        while (walker.nextNode()) {
            const text = walker.currentNode;
            if (text.parentElement.closest("script,style,textarea,[hidden]")) continue;
            const value = fold(text.data);
            for (let pos = value.indexOf(wanted); pos >= 0; pos = value.indexOf(wanted, pos + wanted.length)) {
                if (pos + term.length > text.length) continue;
                if (/[\p{L}\d]/u.test(value[pos-1] || "") || /[\p{L}\d]/u.test(value[pos+wanted.length] || "")) continue;
                occurrences.push({ text, pos });
            }
        }
        // Une mention répétée peut se rapporter à un autre contexte dans le même courrier.
        if (occurrences.length === 1) {
            const { text, pos } = occurrences[0];
            range.setStart(text, pos);
            range.setEnd(text, pos + term.length);
            focus = doc.createElement("mark");
            focus.style.cssText = "background:#ffe486;color:#29210b;outline:2px solid #e8ba47;border-radius:2px";
            range.surroundContents(focus);
        }
    }
    const box = focus.closest("tr") && node.contains(focus.closest("tr")) ? focus.closest("tr") : node;
    box.style.outline = "3px solid #178269";
    box.style.outlineOffset = "-2px";
    box.setAttribute("data-wh-source", "");
    return () => focus.scrollIntoView({ block: focus === node ? "start" : "center", inline: "nearest", behavior: "instant" });
}

// Une navigation Weda doit désigner sans ambiguïté le patient du volet.
// La visionneuse peut, elle, n'avoir que le numéro de la pièce déjà vérifiée.
function copilotPageAllowed(url, patientId, viewer = null) {
    if (url.origin !== location.origin) return false;
    const ids = [...url.searchParams].filter(([key]) => key.toLowerCase() === "patdk");
    if (ids.length && (ids.length !== 1 || ids[0][1].split("|")[0] !== patientId)) return false;
    if (viewer && url.pathname === viewer.pathname) {
        const key = viewer.pathname.endsWith("/CdaViewerForm.aspx") ? "id" : "Fil";
        const files = [...url.searchParams].filter(([name]) => name.toLowerCase() === key.toLowerCase());
        return files.length === 1 && url.searchParams.get(key) === viewer.searchParams.get(key);
    }
    return ids.length === 1 && /^\/FolderMedical\/(?!PopUpViewBinaryForm\.aspx)[\w./-]+\.aspx$/i.test(url.pathname);
}

/**
 * La première lecture contrôle le contenu exact de la source. Ensuite, Weda gère
 * ses formulaires, validations et postbacks. On vérifie le patient à chaque page.
 */
function enableCopilotNavigation({ frame, viewer, target, patientId, item, head, label, dismiss, action,
    signal, active, fail, leave, reopen, setDirty, changedPage }) {
    const allowed = url => copilotPageAllowed(url, patientId, viewer);
    const block = () => fail("Cette page ne permet pas de vérifier le dossier actif. Revenez au dossier puis rouvrez la source.");
    const back = action("← Retour à la source", "source-return", () => leave(reopen));
    back.hidden = true;
    const atcdPath = "/FolderMedical/AntecedentForm.aspx";
    const folderPath = "/FolderMedical/PatientViewForm.aspx";
    const edit = action("Modifier les antécédents", "source-edit", () => openPage(atcdPath));
    const folder = action("Dossier", "source-folder", () => openPage(folderPath));
    const shortcuts = [back, edit, folder];
    const controls = document.createElement("div");
    controls.className = "source-navigation";
    controls.append(...shortcuts);
    head.insertBefore(controls, dismiss);
    const updateButtons = path => {
        edit.hidden = item.key !== "antecedents" || path.toLowerCase() === atcdPath.toLowerCase();
        folder.hidden = path.toLowerCase() === folderPath.toLowerCase();
    };
    let page;
    const cleanup = () => page?.abort();
    signal.addEventListener("abort", cleanup, { once: true });

    async function openPage(path) {
        const owner = page;
        for (const button of shortcuts) button.disabled = true;
        try {
            // Les paramètres de session viennent de l'API du dossier, jamais de la synthèse.
            const url = new URL(await getCurrentPatientPageUrl(path, patientId));
            if (!active() || owner !== page) return;
            if (url.pathname !== path || !allowed(url)) throw new Error("Dossier non vérifié");
            leave(() => frame.contentWindow.location.replace(url.href));
        } catch {
            if (active() && page === owner) label.textContent = "Ouverture impossible. Réessayez depuis la page Weda.";
        } finally {
            for (const button of shortcuts) button.disabled = false;
        }
    }

    function bind(initial) {
        if (!active()) return;
        cleanup();
        const win = frame.contentWindow;
        let url;
        try { url = new URL(win.location.href); } catch { return block(); }
        if (!allowed(url) || !frame.contentDocument) return block();
        page = new AbortController();
        const options = { signal: page.signal };
        const doc = frame.contentDocument;
        const showPage = () => {
            if (!active()) return;
            const next = new URL(win.location.href);
            if (!allowed(next)) return block();
            updateButtons(next.pathname);
            back.hidden = false;
            const section = next.pathname.split("/").pop().toLowerCase();
            const name = ({
                "patientviewform.aspx":"Dossier Weda", "antecedentform.aspx":"Antécédents et allergies",
                "consultationform.aspx":"Consultation", "courrierform.aspx":"Courrier",
                "vaccinform.aspx":"Vaccination", "popuphistoriqueform.aspx":"Historique Weda"
            })[section] || "Dossier Weda";
            frame.title = label.textContent = name;
            head.parentElement.setAttribute("aria-label", name);
            changedPage();
        };
        if (initial) updateButtons(url.pathname);
        else { setDirty(false); showPage(); }
        // Une mise à jour partielle ASP.NET peut remplacer la rubrique sans recharger la page.
        if (initial && target) {
            const observer = new MutationObserver(() => {
                if (target.isConnected) return;
                observer.disconnect();
                showPage();
            });
            observer.observe(doc.body, { childList:true, subtree:true });
            page.signal.addEventListener("abort", () => observer.disconnect(), { once:true });
        }
        win.navigation?.addEventListener("currententrychange", showPage, options);
        win.addEventListener("popstate", showPage, options);
        win.addEventListener("hashchange", showPage, options);
        win.addEventListener("pagehide", () => { frame.style.visibility = "hidden"; }, options);
        win.addEventListener("pageshow", event => {
            if (event.persisted) bind(false);
        }, options);

        // Garder dans la fenêtre les liens natifs visant le parent. Les contrôles
        // et les actions d'enregistrement restent les contrôles d'origine de Weda.
        const capture = { capture: true, signal: page.signal };
        const keepInside = (event, control, href) => {
            if (!control || !/^_(?:parent|top)$/i.test(control.target) || !/^https?:/i.test(href)) return;
            if (allowed(new URL(href))) control.target = "_self";
            else {
                event.preventDefault();
                label.textContent = "Le lien ne correspond pas au dossier ouvert.";
            }
        };
        doc.addEventListener("click", event => {
            const link = event.target.closest("a[href]");
            keepInside(event, link, link?.href);
        }, capture);
        doc.addEventListener("submit", event => keepInside(event, event.target, event.target.action), capture);

        // Les événements d'un éditeur de consultation ou courrier ne remontent
        // pas dans le document du formulaire. Couvrir aussi les éditeurs rechargés.
        const onEdit = event => {
            const field = event.target;
            if (event.isTrusted && (field.isContentEditable || field.ownerDocument?.designMode === "on"
                || field.matches?.("input:not([type=hidden]), textarea, select"))) setDirty(true);
        };
        doc.addEventListener("input", onEdit, capture);
        doc.addEventListener("change", onEdit, capture);
        const editors = 'iframe[id^="CE_ContentPlaceHolder1_"]';
        const watch = editor => editor.contentDocument?.addEventListener("input", onEdit, capture);
        doc.querySelectorAll(editors).forEach(watch);
        doc.addEventListener("load", event => {
            if (event.target.matches?.(editors)) watch(event.target);
        }, capture);
        frame.style.visibility = "";
    }
    frame.addEventListener("load", () => bind(false), {signal});
    bind(true);
}

function setupCopilotCitations({ panel, matches, patientId, current }) {
    const titles = {
        etatCivil: "Âge et civilité", antecedents: "Antécédents", resultatsExamens: "Examen",
        courriers: "Courrier", consultations: "Consultation", vaccins: "Vaccination",
        arretsTravail: "Arrêt de travail", grossesse: "Grossesse", charts: "Mesures de suivi",
        documents: "Fiche du document", piecesJointes: "Pièce jointe"
    };
    const roles = { allergy: "Allergies", treatment: "Traitements", habits: "Mode de vie" };
    const caption = item => {
        const name = item.key === "antecedents" && roles[item.role] || titles[item.key];
        return [item.bio ? "Biologie" : name, item.date].filter(Boolean).join(" · ");
    };
    const action = (label, className, handler) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.textContent = label;
        button.onclick = handler;
        return button;
    };
    let dialog, reading, navigating = false;
    function close() {
        navigating = false;
        reading?.abort();
        reading = null;
        if (dialog?.open) dialog.close();
        dialog?.remove();
        dialog = null;
    }
    function show(snapshot, item, term) {
        close();
        if (!matches() || current() !== snapshot || !snapshot?.sources?.references?.length) return;
        const box = document.createElement("dialog");
        dialog = box;
        box.className = "wh-source-view";
        const title = item ? caption(item) + (term ? " · " + term : "") : "Documents analysés";
        box.setAttribute("aria-label", title);
        const head = document.createElement("header");
        const label = document.createElement("span");
        label.textContent = title;
        let dirty = false;
        const leave = fn => {
            if (!dirty || window.confirm("Des champs ont été modifiés dans Weda. Quitter cette page et perdre toute saisie non enregistrée ?")) fn();
        };
        const dismiss = action("Fermer", "dismiss", () => leave(close));
        dismiss.autofocus = true;
        head.append(label, dismiss);
        const body = document.createElement("div");
        body.className = "source-body";
        box.append(head, body);
        box.onkeydown = event => event.stopPropagation();
        box.oncancel = event => { event.preventDefault(); if (!dirty && !navigating) close(); };
        box.addEventListener("close", () => { if (dialog === box) close(); });
        panel.append(box);
        box.showModal();
        const active = () => box === dialog && box.open && matches() && (navigating || current() === snapshot);
        if (item) {
            reading = new AbortController();
            const signal = reading.signal;
            const notice = document.createElement("p");
            notice.setAttribute("role", "status");
            notice.textContent = "Ouverture dans Weda…";
            body.append(notice);
            const fail = message => {
                if (!active()) return;
                reading.abort();
                dirty = navigating = false;
                head.querySelector(".source-navigation")?.remove();
                head.querySelector(".source-context")?.remove();
                box.classList.remove("with-document");
                notice.textContent = message;
                body.replaceChildren(notice);
            };
            const missing = () => fail("Document modifié, indisponible ou ambigu. Relancez l’analyse pour actualiser les références.");
            const validHistory = frame => {
                const url = new URL(frame.contentWindow.location.href);
                return copilotPageAllowed(url, patientId) && /\/PopUpHistoriqueForm\.aspx$/i.test(url.pathname);
            };
            let releaseContext;
            const reveal = (frame, target, viewer) => {
                if (!active()) return;
                box.classList.add("with-document");
                frame.title = title;
                frame.style.display = "block";
                notice.remove();
                enableCopilotNavigation({
                    frame, target, viewer, patientId, item, head, label, dismiss, action, signal, active, fail, leave,
                    setDirty(value) { dirty = value; if (dirty) navigating = true; },
                    changedPage() {
                        navigating = true;
                        releaseContext?.();
                        releaseContext = null;
                    },
                    reopen() {
                        if (current() === snapshot) show(snapshot, item, term);
                        else fail("La synthèse a changé. Fermez la fenêtre pour consulter les nouvelles sources.");
                    }
                });
            };
            readCopilotSource(item, { patientId, signal, stillCurrent: active, progress() {}, mount: body })
                .then(async result => {
                    if (!active()) return;
                    const frame = body.querySelector("iframe");
                    if (!result || !frame || !validHistory(frame)) return missing();
                    if (result.viewer) {
                        // Cible issue du lien Weda retrouvé sur la page du patient, jamais du modèle.
                        const viewer = result.viewer;
                        const kind = viewer.pathname.endsWith("/CdaViewerForm.aspx") ? "id" : "Fil";
                        const timer = setTimeout(missing, 15000);
                        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
                        frame.addEventListener("load", () => {
                            clearTimeout(timer);
                            if (!active()) return;
                            try {
                                const url = new URL(frame.contentWindow.location.href);
                                if (!copilotPageAllowed(url, patientId, viewer) || url.pathname !== viewer.pathname
                                    || url.searchParams.get(kind) !== item.fileId) return missing();
                                reveal(frame, null, viewer);
                            } catch { missing(); }
                        }, { once:true, signal });
                        frame.contentWindow.location.replace(viewer.href);
                        return;
                    }
                    if (item.fileId) return missing();
                    const target = await locateCopilotDocument(frame.contentDocument, item, result.entry);
                    if (!active()) return;
                    if (!target?.isConnected || !validHistory(frame) || target.ownerDocument !== frame.contentDocument
                        && target.ownerDocument.defaultView.frameElement?.ownerDocument !== frame.contentDocument) return missing();
                    reveal(frame, target, null);
                    const others = isolateCopilotDocument(target, item);
                    const line = item.bioLine && globalThis.copilotBioRow?.(target, term, item.bioLine);
                    const center = focusCopilotDocument(line || target, term);
                    if (others.length) {
                        let isolated = false;
                        const toggle = action("", "source-context", () => {
                            isolated = !isolated;
                            for (const el of others) el.hidden = isolated;
                            toggle.textContent = isolated ? "Voir la rubrique" : "Isoler le document";
                            center();
                        });
                        head.insertBefore(toggle, head.querySelector(".source-navigation"));
                        releaseContext = () => {
                            if (isolated) for (const el of others) el.hidden = false;
                            toggle.remove();
                        };
                        toggle.click();
                    } else center();
                }).catch(() => fail("Impossible d’ouvrir ce document Weda. Vérifiez le dossier ouvert et réessayez."));
            return;
        }
        const entries = snapshot.sources.references;
        const info = document.createElement("p");
        info.textContent = "Les mots soulignés ouvrent le passage correspondant. Les autres éléments n’ont pas de lien suffisamment précis.";
        const search = document.createElement("input");
        search.type = "search";
        search.placeholder = "Filtrer par mot, rubrique ou date";
        search.setAttribute("aria-label", search.placeholder);
        const list = document.createElement("div");
        list.className = "source-list";
        body.append(info, search, list);
        const normalize = value => value.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "");
        const choices = entries.flatMap(entry => {
            const groups = new Map();
            for (const anchor of snapshot.anchors) {
                if (anchor.ref !== entry.ref) continue;
                const { itemIndex, role, start, end, line } = anchor;
                if (!groups.has(itemIndex)) groups.set(itemIndex, {
                    entry: { ...entry, itemIndex, role }, terms: []
                });
                const terms = groups.get(itemIndex).terms;
                const word = panel.querySelector("#wh-summary").children[line]?.textContent.slice(start, end);
                if (word && !terms.includes(word)) terms.push(word);
            }
            return groups.size ? [...groups.values()] : [{ entry, terms: [] }];
        });
        choices.sort((a,b) => b.terms.length - a.terms.length);
        search.oninput = () => {
            list.replaceChildren();
            const query = normalize(search.value.trim());
            for (const {entry, terms} of choices) {
                const label = [caption(entry), titles[entry.group], terms.join(", ")].filter(Boolean).join(" · ");
                if (!normalize(label).includes(query)) continue;
                list.append(action(label, "source-choice", () => show(snapshot, entry, terms[0])));
            }
            if (!list.childElementCount) list.textContent = "Aucun élément ne correspond.";
        };
        search.oninput();
        search.hidden = entries.length < 6;
    }
    const all = action("Consulter les sources", "browse-sources", () => show(current()));
    panel.querySelector(".copilot-sources")?.append(all);
    function attach(row, anchors, snapshot, registry) {
        // Les offsets proviennent du texte visible sans les marqueurs de présentation.
        // Avancer à rebours afin de ne pas décaler les autres termes de la ligne.
        for (const { start, end, ref, itemIndex, role } of anchors.slice().reverse()) {
            if (!registry.has(ref) || start >= end) continue;
            const item = { ...registry.get(ref), itemIndex, role };
            const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
            let pos = 0;
            while (walker.nextNode()) {
                const text = walker.currentNode;
                if (start >= pos && start < pos + text.length) {
                    const last = Math.min(end - pos, text.length);
                    const term = text.data.slice(start-pos, last);
                    const button = action(term, "source-link", () => show(snapshot, item, term));
                    button.title = "Ouvrir dans Weda · " + caption(item);
                    button.setAttribute("aria-label", term + " · " + button.title);
                    const range = document.createRange();
                    range.setStart(text, start-pos);
                    range.setEnd(text, last);
                    range.deleteContents();
                    range.insertNode(button);
                    break;
                }
                pos += text.length;
            }
        }
    }
    window.addEventListener("pagehide", close);
    window.navigation?.addEventListener("navigate", event => {
        if (!event.destination.sameDocument || extractPatDkFromUrl(event.destination.url) !== patientId) close();
    });
    function sync(snapshot) {
        if (!navigating || !matches()) close();
        const refs = snapshot?.sources?.references;
        all.hidden = !refs?.length;
        if (!refs?.length) return;
        const registry = new Map(refs.map(item => [item.ref, item]));
        const rows = panel.querySelector("#wh-summary").children;
        for (const [line, row] of Array.from(rows).entries()) {
            if (!row.classList.contains("heading")) attach(row, snapshot.anchors.filter(a => a.line === line), snapshot, registry);
        }
    }
    return { sync, open(item, term) { show(current(), item, term); } };
}
