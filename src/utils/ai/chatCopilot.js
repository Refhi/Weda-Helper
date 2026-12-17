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
            <button type="button" class="edit">Prompt</button>
            <button type="button" class="run">Analyser</button>
        </div>
        <div role="status"></div>
        <div id="wh-summary" tabindex="0" aria-label="Synthèse du dossier"></div>
        <dialog aria-label="Prompt de synthèse du Copilote">
            <strong>Prompt de synthèse</strong>
            <span>Consignes communes à tous les dossiers. Ne saisissez aucune donnée patient.</span>
            <textarea aria-label="Prompt de synthèse" spellcheck="false" data-auto-hh-panel-input="1" autofocus></textarea>
            <div role="alert"></div>
            <div class="copilot-actions">
                <button type="button" class="reset">Restaurer l’original</button>
                <button type="button" class="cancel">Annuler</button>
                <button type="button" class="save">Enregistrer</button>
                <button type="button" class="run">Enregistrer et analyser</button>
            </div>
        </dialog>`;
    chat.querySelector("#wedaHelper-chat-messages").before(panel);
    const summary = panel.querySelector("#wh-summary");
    const status = panel.querySelector("[role=status]");
    const run = panel.querySelector(".run");
    const fold = panel.querySelector("[aria-expanded]");
    const dialog = panel.querySelector("dialog");
    const editor = dialog.querySelector("textarea");
    const error = dialog.querySelector("[role=alert]");
    const submit = chat.querySelector("#wedaHelper-chat-submit");
    const storageKey = "IAassistantCopilotPrompt";
    let custom = (await chrome.storage.local.get(storageKey))[storageKey];
    let original, openedPromptId, collecting, pending, displayed;
    let firstSync = true;

    const matches = () => patientId === getCurrentPatientId() && patientId === getPatientId();
    const key = () => new Date().toLocaleDateString("fr-FR") + "/" + (custom?.id || "default");

    async function defaultPrompt() {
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
        run.textContent = busy ? "Arrêter" : "Analyser";
        submit.disabled = dialog.querySelector(".run").disabled = busy;
        status.textContent = message;
    }

    function clear() {
        firstSync = false;
        collecting = pending = displayed = null;
        summary.replaceChildren();
        update("Cliquez sur Analyser pour générer la synthèse.");
    }

    window.addEventListener("popstate", () => { if (!matches()) clear(); });

    async function analyse(force) {
        if (!matches() || pending || collecting) return;
        if (isGenerating()) return update("Attendez la fin de la réponse du chat.");
        const request = { key: key(), force };
        collecting = request;
        update("Lecture du dossier…");
        try {
            if (!isLocalAiServer((await getAiParams()).baseUrl)) {
                if (collecting === request) {
                    collecting = null;
                    update("Choisissez un profil IA local pour utiliser le Copilote.");
                }
                return;
            }
            request.prompt = custom?.text || await defaultPrompt();
            if (request !== collecting) return;
            if (!matches()) return clear();
            const { etatCivil, ...data } = await recoverData({
                patientId, categories: ["etatCivil", "antecedents", "vaccins", "consultations", "resultatsExamens", "courriers"]
            });
            if (request !== collecting) return;
            if (!matches() || request.key !== key()) return clear();
            if (!Object.values(data).some(items => items && Object.keys(items).length)) {
                collecting = null;
                update("Aucune donnée clinique à synthétiser.");
                return;
            }
            const { age, civilite } = etatCivil?.identite || {};
            const dossier = compactDataForAI({ age, civilite, ...data });
            pending = request.key;
            update("Synthèse en cours…");
            sendOffscreenMessage({
                type: "userMessage", patientId, model: getCurrentModel(), copilot: request,
                content: `Dossier Weda du ${new Date().toLocaleDateString("fr-FR")} (historique récent, sans pièces jointes)\n${JSON.stringify(dossier)}`
            });
        } catch {
            if (request !== collecting) return;
            pending = null;
            collecting = null;
            update("Lecture impossible. Réessayez depuis l’accueil du dossier.");
        } finally {
            if (request === collecting) collecting = null;
        }
    }

    function sync({ copilot, copilotPending, liveGeneration, error }) {
        if (!matches()) return clear();
        const start = firstSync && !liveGeneration;
        firstSync = false;
        pending = copilotPending;
        if (pending) collecting = null;
        const valid = copilot?.key === key();
        if (valid && displayed?.time !== copilot.time) renderCopilotSummary(summary, copilot.text);
        if (!valid) summary.replaceChildren();
        displayed = valid ? copilot : null;
        const time = valid && new Date(copilot.time).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
        const label = valid ? "Synthèse de " + time + " · Historique récent" : "Synthèse à générer";
        const progress = error || (pending ? "Synthèse en cours…" : "");
        update(progress && valid ? progress + " Synthèse précédente de " + time + "." : progress || label);
        if (start && !pending && !valid && !error) analyse(false);
    }

    run.onclick = () => {
        if (collecting) {
            collecting = null;
            update("Lecture arrêtée.");
        } else if (pending) {
            sendOffscreenMessage({ type: "stopGeneration", patientId });
        } else analyse(true);
    };
    fold.onclick = () => {
        summary.hidden = !summary.hidden;
        fold.setAttribute("aria-expanded", String(!summary.hidden));
    };
    panel.querySelector(".edit").onclick = async () => {
        try {
            await defaultPrompt();
            openedPromptId = custom?.id;
            editor.value = custom?.text || original;
            editor.setSelectionRange(0, 0);
            error.textContent = "";
            dialog.showModal();
        } catch {
            update("Impossible de charger le prompt.");
        }
    };
    dialog.onkeydown = event => event.stopPropagation();
    dialog.querySelector(".cancel").onclick = () => dialog.close();
    dialog.querySelector(".reset").onclick = () => {
        editor.value = original;
        editor.setSelectionRange(0, 0);
        error.textContent = "";
        editor.focus();
    };
    async function save(analyseNow) {
        if (!editor.value.trim()) {
            error.textContent = "Le prompt ne peut pas être vide.";
            return;
        }
        try {
            if (editor.value !== (custom?.text || original)) {
                if (custom?.id !== openedPromptId) {
                    openedPromptId = custom?.id;
                    error.textContent = "Le prompt a changé dans un autre onglet. Enregistrez à nouveau pour le remplacer.";
                    return;
                }
                const value = editor.value === original ? null : { text: editor.value, id: crypto.randomUUID() };
                await chrome.storage.local.set({ [storageKey]: value });
                custom = value;
                clear();
            }
            dialog.close();
            if (analyseNow) analyse(true);
        } catch {
            error.textContent = "Impossible d’enregistrer le prompt.";
        }
    }
    dialog.querySelector(".save").onclick = () => save(false);
    dialog.querySelector(".run").onclick = () => save(true);
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes[storageKey]) return;
        const next = changes[storageKey].newValue;
        if (next?.id !== custom?.id) {
            custom = next;
            clear();
        }
    });
    return {
        sync, clear,
        get busy() { return !!(collecting || pending); },
        get summaryKey() { return matches() && displayed?.key === key() ? displayed.key : undefined; }
    };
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
