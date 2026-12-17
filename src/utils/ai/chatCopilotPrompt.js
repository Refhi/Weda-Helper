/** Édition locale du prompt partagé entre dossiers. Le texte du dossier ne passe jamais dans le réglage. */
async function setupCopilotPrompt({ panel, defaultPrompt, clear, analyse, update, period }) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "edit";
    button.textContent = "Prompt";
    panel.querySelector(".run").before(button);
    panel.insertAdjacentHTML("beforeend", `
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
        </dialog>`);
    const dialog = panel.querySelector("dialog");
    const editor = dialog.querySelector("textarea");
    const error = dialog.querySelector("[role=alert]");
    const primary = "IAassistantCopilotPrompt";
    const prompts = await chrome.storage.local.get(period ? [primary, period.promptKey] : [primary]);
    const key = () => period?.prompt ? period.promptKey : primary;
    let original, openedPromptId;
    button.onclick = async () => {
        try {
            original = await defaultPrompt();
            dialog.querySelector("strong").textContent = period?.prompt ? period.title : "Prompt de synthèse";
            const custom = prompts[key()];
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
            const storageKey = key();
            const custom = prompts[storageKey];
            if (editor.value !== (custom?.text || original)) {
                if (custom?.id !== openedPromptId) {
                    openedPromptId = custom?.id;
                    error.textContent = "Le prompt a changé dans un autre onglet. Enregistrez à nouveau pour le remplacer.";
                    return;
                }
                const value = editor.value === original ? null : { text: editor.value, id: crypto.randomUUID() };
                await chrome.storage.local.set({ [storageKey]: value });
                prompts[storageKey] = value;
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
        if (area !== "local") return;
        for (const name of [primary, period?.promptKey]) {
            if (!name || !changes[name]) continue;
            const previous = prompts[name];
            prompts[name] = changes[name].newValue;
            if (name === key() && previous?.id !== prompts[name]?.id) clear();
        }
    });
    return {
        get custom() { return prompts[key()]; },
        setBusy(busy) { dialog.querySelector(".run").disabled = busy; }
    };
}
