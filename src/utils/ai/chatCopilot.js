/**
 * Copilote de l'accueil patient. La synthèse appartient à la conversation du chat
 * (offscreenChatEngine), jamais au stockage des préférences.
 */
async function setupChatCopilot({ widget, getPatientId, getCurrentModel, isGenerating }) {
    const patientId = getPatientId();
    if (!patientId || patientId === "0" || !/^\/FolderMedical\/PatientViewForm\.aspx$/i.test(location.pathname)
        || /AUTO_(HH|ATCD)_/i.test(location.hash) || !await getOptionPromise("IAassistantCopilot")) return null;

    const chat = widget.querySelector("#wedaHelper-chat-window");
    chat.classList.add("with-copilot");
    const panel = document.createElement("section");
    panel.id = "wedaHelper-copilot";
    panel.innerHTML = `
        <div class="copilot-actions">
            <button type="button" aria-expanded="true" aria-controls="wh-summary">Copilote</button>
            <button type="button" class="run">Analyser</button>
        </div>
        <div role="status"></div>
        <div id="wh-summary" tabindex="0" aria-label="Synthèse du dossier"></div>`;
    chat.querySelector("#wedaHelper-chat-messages").before(panel);
    const summary = panel.querySelector("#wh-summary");
    const status = panel.querySelector("[role=status]");
    const sources = globalThis.setupCopilotSources?.(summary);
    const run = panel.querySelector(".run");
    const fold = panel.querySelector("[aria-expanded]");
    const submit = chat.querySelector("#wedaHelper-chat-submit");
    let original, collecting, pending, displayed;
    let firstSync = true;
    const period = globalThis.collectCopilotDossier && globalThis.setupCopilotPeriod?.({
        panel, clear, update, analyse, sync, isGenerating, visible: () => !!displayed
    });
    const editor = await globalThis.setupCopilotPrompt?.({ panel, defaultPrompt, clear, analyse, update, period });
    const collect = globalThis.collectCopilotDossier ?? collectRecentCopilotData;

    const matches = () => patientId === getCurrentPatientId() && patientId === getPatientId();
    const citations = globalThis.setupCopilotCitations?.({ panel, matches, patientId, current: () => displayed });
    if (citations?.open && period?.addView) {
        if (globalThis.createCopilotFollowup) period.addView(createCopilotFollowup());
        if (globalThis.createCopilotBiology) period.addView(createCopilotBiology());
    }
    const warnings = citations?.open && period?.addView ? globalThis.createCopilotWarnings?.({
        panel, period, patientId, matches, ready() {
            if (collecting || !matches() || period.view !== warnings.item) return;
            displayed = warnings.view;
            summary.replaceChildren();
            if (displayed) warnings.item.render(summary, displayed, citations);
            update(warnings.item.status(displayed));
        }
    }) : null;
    const key = () => new Date().toLocaleDateString("fr-FR") + "/" + (editor?.custom?.id || "default") + (period?.key || "");

    async function defaultPrompt() {
        if (period?.prompt) return period.prompt;
        if (!original) {
            const response = await fetch(chrome.runtime.getURL("ressources/copilote.txt"));
            if (!response.ok) throw new Error("Prompt indisponible");
            original = (await response.text()).trim();
        }
        return original;
    }

    function update(message) {
        panel.hidden = !matches();
        const busy = !!(collecting || pending);
        run.textContent = busy ? "Arrêter" : period?.view ? "Actualiser" : "Analyser";
        submit.disabled = busy;
        period?.setBusy(busy);
        editor?.setBusy(busy);
        status.textContent = message;
    }

    function clear() {
        firstSync = false;
        if (!matches()) { period?.reset(); warnings?.clear(); }
        collecting?.controller.abort();
        collecting = pending = displayed = null;
        citations?.sync();
        sources?.render(null);
        summary.replaceChildren();
        update("Cliquez sur Analyser pour générer la synthèse.");
    }

    window.addEventListener("popstate", () => { if (!matches()) clear(); });

    async function analyse(force) {
        if (!matches() || pending || collecting) return;
        if (isGenerating()) return update("Attendez la fin de la réponse du chat.");
        const interval = period?.start();
        if (interval === false) return;
        if (warnings && (warnings.fallback || period.view === warnings.item)) {
            if (!force && period.view === warnings.item && (warnings.view || warnings.busy && !warnings.fallback)) {
                warnings.ready();
                return;
            }
            warnings.cancel();
        }
        const request = { key: key(), force, controller: new AbortController() };
        collecting = request;
        update("Lecture du dossier…");
        try {
            // Vue locale calculée directement sur les données du dossier, sans requête au modèle.
            const view = period?.view;
            if (view) {
                displayed = null;
                summary.replaceChildren();
                citations.sync();
                const current = () => collecting === request && matches() && view === period.view;
                const result = await collect({
                    patientId, signal: request.controller.signal, stillCurrent: current, view,
                    progress: message => { if (current()) update(message); }
                });
                if (collecting !== request) return;
                if (!current()) return clear();
                collecting = null;
                displayed = result;
                if (view === warnings?.item) warnings.accept(result);
                view.render(summary, result, citations);
                update(view.status(result));
                return;
            }
            const { baseUrl } = await getAiParams();
            if (!isLocalAiServer(baseUrl)) {
                if (collecting === request) {
                    collecting = null;
                    update("Choisissez un profil IA local pour utiliser le Copilote.");
                }
                return;
            }
            request.prompt = editor?.custom?.text || await defaultPrompt();
            if (request !== collecting) return;
            if (!matches()) return clear();
            const stillCurrent = () => request === collecting && matches() && request.key === key()
                && (!interval || period.current());
            const result = await collect({
                patientId, signal: request.controller.signal, stillCurrent, interval, prepare: warnings?.capture,
                progress: message => { if (stillCurrent()) update(message); }
            });
            if (request !== collecting) return;
            if (!stillCurrent()) return clear();
            if (interval) {
                const message = period.complete(interval, result);
                if (message) { clear(); return update(message); }
                request.key = key();
            }
            if (!result) {
                collecting = null;
                update("Aucune donnée clinique à synthétiser.");
                return;
            }
            const active = await getAiParams();
            if (request !== collecting) return;
            if (!stillCurrent()) return clear();
            if (active.baseUrl !== baseUrl) {
                collecting = null;
                return update("Vérifiez le profil IA local puis relancez l’analyse.");
            }
            if (result.localInput) result.sources.warningId = warnings.prepare(result.localInput);
            pending = request.key;
            update("Synthèse en cours…");
            sendOffscreenMessage({
                type: "userMessage", patientId, model: getCurrentModel(), content: result.content,
                copilot: { key: request.key, force, prompt: request.prompt, server: baseUrl, sources: result.sources, since: interval?.label }
            });
        } catch (e) {
            if (request !== collecting) return;
            if (!matches()) return clear();
            collecting = pending = null;
            update(e.message === "Historique non vérifié" ? "Dossier de l’historique non vérifié. Analyse annulée."
                : "Lecture impossible. Réessayez depuis l’accueil du dossier.");
        } finally {
            if (request === collecting) collecting = null;
        }
    }

    function sync(state) {
        if (!matches()) return clear();
        const { copilotPending, liveGeneration, error } = state;
        const copilot = period ? period.select(state) : state.copilot;
        const start = firstSync && !liveGeneration;
        firstSync = false;
        if (state.type) warnings?.sync(state);
        pending = copilotPending;
        if (period?.view) {
            if (!collecting) update(pending ? "Synthèse en cours dans un autre onglet…" : period.view.status(displayed));
            return;
        }
        if (pending && collecting) { collecting.controller.abort(); collecting = null; }
        const valid = copilot?.key === key();
        if (!valid || displayed?.key !== copilot.key || displayed?.time !== copilot.time) {
            displayed = valid ? copilot : null;
            if (displayed) renderCopilotSummary(summary, displayed.text);
            else summary.replaceChildren();
            citations?.sync(displayed);
            if (displayed?.dates) period?.review(summary, displayed.dates);
        }
        sources?.render(displayed?.sources);
        const time = valid && new Date(copilot.time).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        const label = valid ? "Synthèse de " + time + " · À vérifier dans le dossier" : "Synthèse à générer";
        const progress = error || (pending ? "Synthèse en cours…" : "");
        update(progress && valid ? progress + " Synthèse précédente de " + time + "." : progress || label);
        if (start && !pending && !valid && !error) analyse(false);
    }

    run.onclick = () => {
        if (collecting) {
            collecting.controller.abort();
            collecting = null;
            update("Lecture arrêtée.");
        } else if (pending) {
            sendOffscreenMessage({ type: "stopGeneration", patientId });
        } else analyse(true);
    };
    fold.onclick = () => {
        summary.hidden = !summary.hidden;
        if (period) period.element.hidden = summary.hidden;
        if (summary.hidden) sources?.collapse();
        fold.setAttribute("aria-expanded", String(!summary.hidden));
    };
    return {
        sync, clear, warningCount: warnings?.receive,
        get busy() { return !!(collecting || pending); },
        get viewContext() {
            if (period?.view && displayed && matches()) {
                return { patientId, text: period.view.context(displayed), question: period.view.question };
            }
        },
        get summaryKey() { return matches() && (!period || period.current()) && displayed?.key === key() ? displayed.key : undefined; }
    };
}

/** Synthèse de l'historique récent quand la lecture approfondie n'est pas chargée. */
async function collectRecentCopilotData({ patientId }) {
    const { etatCivil, ...data } = await recoverData({
        patientId, categories: ["etatCivil", "antecedents", "vaccins", "consultations", "resultatsExamens", "courriers"]
    });
    if (!Object.values(data).some(items => items && Object.keys(items).length)) return null;
    const { age, civilite } = etatCivil?.identite || {};
    const dossier = compactDataForAI({ age, civilite, ...data });
    const date = new Date().toLocaleDateString("fr-FR");
    return { content: "Dossier Weda du " + date + " (historique récent, sans pièces jointes)\n" + JSON.stringify(dossier) };
}

// Les marqueurs du prompt restent du texte, sans injection HTML ni chargement de ressources.
function renderCopilotSummary(container, text) {
    container.replaceChildren();
    for (const line of text.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
        const row = document.createElement("div");
        const level = line.match(/^(?:[-*]\s*)?\[(INFO|JAUNE|ORANGE|ROUGE)\]\s*/i);
        if (level) row.dataset.level = level[1].toUpperCase();
        else if (line.length < 80 && line === line.toUpperCase()) row.className = "heading";
        const parts = line.slice(level?.[0].length || 0).split(/(\*\*[^*]+\*\*|\{\{ROUGE:[^}]+\}\})/g);
        parts.forEach((part, index) => {
            if (index % 2 === 0) return row.append(part);
            const strong = document.createElement("strong");
            const urgent = part.startsWith("{{");
            strong.textContent = part.slice(urgent ? 8 : 2, -2);
            if (urgent) strong.style.color = "#ae1829";
            row.append(strong);
        });
        container.append(row);
    }
    container.scrollTop = 0;
}
