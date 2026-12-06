/**
 * @file ameliPrevention.js
 * @description Affiche sur la page d'accueil du patient, sous les antécédents, les indicateurs "Suivi prévention"
 * de l'espace pro ameli (#778). La récupération est faite par le background (@see ameliPreventionHandler.js) dans
 * un onglet ameli dédié ; ce fichier gère la boîte d'information et le lancement de la récupération.
 * Les résultats ne sont gardés que dans le sessionStorage (quelques minutes), jamais dans le stockage local.
 *
 * @requires tweaks.js (addTweak)
 * @requires dom-oberver.js (waitForElement)
 * @requires patientLink.js (getCurrentPatientId, getPatientInfo)
 * @requires hoverInfoPanel.js (attachHoverInfo)
 */

addTweak('/FolderMedical/PatientViewForm.aspx', 'ameliPrevention', function () {
    const boxId = "WedaHelperAmeliPrevention";
    const atcdPanelSelector = 'div[title="Cliquez ici pour modifier le volet médical du patient"]';
    const cacheKey = "ameliPreventionCache";
    const cacheMaxAge = 10 * 60 * 1000;
    const groupColors = { "À vérifier": "#b8860b", "Fait": "#2e7d32", "Exclu": "#757575" };
    const patientId = getCurrentPatientId();
    // État affiché : { status, error, data }
    let state = { status: "", error: "", data: null };

    function readCache() {
        try {
            const cache = JSON.parse(sessionStorage.getItem(cacheKey));
            return cache?.patientId === patientId && Date.now() - cache.at < cacheMaxAge ? cache.data : null;
        } catch (error) {
            return null;
        }
    }

    /**
     * Date (JJ/MM/AAAA) de la dernière réalisation, lue dans le détail de l'indicateur : on préfère une ligne qui parle
     * de dernier acte/réalisation, sinon la première date du texte.
     */
    function findLastDoneDate(details) {
        const datePattern = /\b\d{2}\/\d{2}\/\d{4}\b/;
        const lines = (details || "").split("\n");
        const line = lines.find(text => /dernier|derni[èe]re|r[ée]alis|effectu|fait le/i.test(text) && datePattern.test(text));
        return (line || details || "").match(datePattern)?.[0] || "";
    }

    function render() {
        const content = document.querySelector(`#${boxId} .ameliPreventionContent`);
        if (!content) return;
        content.replaceChildren();
        const addLine = (text, style = {}) => {
            const line = document.createElement("div");
            line.textContent = text;
            Object.assign(line.style, { fontSize: "10pt", paddingLeft: "5px" }, style);
            content.appendChild(line);
            return line;
        };
        if (state.error) addLine(state.error, { color: "#c62828" });
        else if (state.status) addLine(state.status, { color: "#757575", fontStyle: "italic" });
        if (!state.data) return;
        if (state.data.updatedAt) addLine(state.data.updatedAt, { fontSize: "x-small", color: "#757575" });
        const groups = [...new Set(state.data.items.map(item => item.group))];
        groups.forEach(group => {
            addLine(group, { fontWeight: "bold", color: groupColors[group] || "#000000", marginTop: "3px" });
            state.data.items.filter(item => item.group === group).forEach(item => {
                const lastDone = findLastDoneDate(item.details);
                const line = addLine("• " + item.title + (lastDone ? ` — dernier le ${lastDone}` : ""), {
                    paddingLeft: "12px", cursor: item.details ? "help" : ""
                });
                if (item.error) {
                    const error = document.createElement("span");
                    error.textContent = ` ⚠ ${item.error}`;
                    error.style.color = "#c62828";
                    line.appendChild(error);
                }
                if (item.details) attachHoverInfo(line, { content: item.details, placement: "left", showDelay: 200 });
            });
        });
    }

    async function start() {
        state = { status: "Lancement de la récupération…", error: "", data: null };
        render();
        try {
            const patient = patientId ? await getPatientInfo(patientId) : null;
            const response = await chrome.runtime.sendMessage({ action: "ameliPreventionStart", nir: patient?.nir });
            if (response?.error) state = { status: "", error: response.error, data: null };
        } catch (error) {
            state = { status: "", error: "Impossible de joindre le service Weda-Helper. Rechargez l'extension et la page Weda.", data: null };
        }
        render();
    }

    function addBox(atcdPanel) {
        if (document.getElementById(boxId)) return;
        const box = document.createElement("div");
        box.id = boxId;
        box.className = "sc";
        const header = document.createElement("div");
        header.className = "st";
        const title = document.createElement("div");
        title.className = "sm";
        title.textContent = "SUIVI PRÉVENTION (AMELI) ";
        const help = document.createElement("span");
        help.textContent = "?";
        help.style.cssText = "cursor: help; font-weight: bold; margin-right: 6px;";
        attachHoverInfo(help, {
            content: "Ces informations sont récupérées par Weda-Helper sur le site de l'Assurance Maladie (espace pro ameli), à partir du NIR du patient. Elles ne proviennent pas de Weda.",
            placement: "top-right",
            helpIcon: false
        });
        title.appendChild(help);
        const refresh = document.createElement("span");
        refresh.textContent = "↻";
        refresh.style.cursor = "pointer";
        refresh.title = "Weda-Helper - Relancer la récupération sur l'espace pro ameli";
        refresh.addEventListener("click", start);
        title.appendChild(refresh);
        header.appendChild(title);
        const content = document.createElement("div");
        content.className = "ameliPreventionContent";
        box.append(header, content);
        atcdPanel.insertAdjacentElement("afterend", box);
        render();
    }

    chrome.runtime.onMessage.addListener((message) => {
        if (message?.action !== "ameliPreventionUpdate") return;
        if (message.data) {
            sessionStorage.setItem(cacheKey, JSON.stringify({ patientId, at: Date.now(), data: message.data }));
            state = { status: "", error: "", data: message.data };
        } else if (message.error) {
            state = { status: "", error: message.error, data: null };
        } else {
            state = { ...state, status: message.status || state.status, error: "" };
        }
        render();
    });

    waitForElement({
        selector: atcdPanelSelector,
        triggerOnInit: true,
        observerId: "ameliPrevention",
        callback: (panels) => addBox(panels[0])
    });

    const cached = readCache();
    if (cached) {
        state = { status: "", error: "", data: cached };
        render();
    } else {
        start();
    }
});
