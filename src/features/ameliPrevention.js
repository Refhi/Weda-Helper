/**
 * @file ameliPrevention.js
 * @description Affiche sur la page d'accueil du patient, sous les antécédents, les indicateurs "Suivi prévention"
 * de l'espace pro ameli (#778). La récupération est faite par le background (@see ameliPreventionHandler.js) dans
 * un onglet ameli dédié ; ce fichier gère la boîte d'information et le lancement de la récupération.
 * Les résultats ne sont gardés que dans le sessionStorage (quelques minutes), jamais dans le stockage local.
 * L'option ameliPrevention a quatre modes : "off" (rien), "placeholder" (un encart renvoie vers l'option pour l'activer ou
 * le retirer), "onDemand" (récupération au clic sur ↻) et "auto" (à l'ouverture du dossier).
 *
 * @requires tweaks.js (addTweak)
 * @requires domObserver.js (waitForElement)
 * @requires patientLink.js (getCurrentPatientId, getPatientInfo)
 * @requires hoverInfoPanel.js (attachHoverInfo)
 */

// Toujours exécuté ('*') : le mode "placeholder" affiche un encart, il faut donc lire l'option soi-même
addTweak('/FolderMedical/PatientViewForm.aspx', '*ameliPrevention', async function () {
    // Une ancienne valeur booléenne (true) équivalait au mode automatique
    const storedMode = await getOptionPromise("ameliPrevention");
    const mode = storedMode === true ? "auto" : ["placeholder", "onDemand", "auto"].includes(storedMode) ? storedMode : "off";
    if (mode === "off") return;
    const boxId = "WedaHelperAmeliPrevention";
    // Le titre diffère selon que le volet médical est déjà renseigné ou vide
    const atcdPanelSelector = 'div[title="Cliquez ici pour modifier le volet médical du patient"], div[title="Cliquez ici pour renseigner le volet médical du patient"]';
    const patientId = getCurrentPatientId();
    const groupColors = { "À vérifier": "#b8860b", "Fait": "#2e7d32", "Exclu": "#757575" };
    const responsibilityNotes = [
        "Le médecin garde la même responsabilité que s'il utilisait directement l'espace pro ameli : il doit donc avoir l'autorisation du patient pour consulter ces données.",
        "Les données affichées ne peuvent pas être garanties (notamment si l'affichage change côté ameli) : vous pouvez les vérifier dans l'onglet ameli dédié."
    ];
    // État affiché : { status, error, data }
    let state = { status: "", error: "", data: null };
    let authNoticeShown = false; // une seule invitation par chargement de page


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
        const addButton = (text, onClick) => {
            const button = document.createElement("button");
            button.type = "button"; // évite tout envoi du formulaire ASP.NET
            button.textContent = text;
            button.style.cssText = "margin: 4px 6px 2px 5px; cursor: pointer;";
            button.addEventListener("click", (event) => { event.preventDefault(); onClick(); });
            return button;
        };
        document.querySelector(`#${boxId} .ameliPreventionRefresh`).style.display = mode === "placeholder" ? "none" : "";
        if (mode === "placeholder") {
            const line = addLine("Fonction désactivée : cliquez ici pour l'activer (ou la retirer) dans les options.", { color: "#757575", cursor: "pointer" });
            line.addEventListener("click", () => {
                const notice = "Responsabilité d'usage du suivi prévention ameli :\n\n- " + responsibilityNotes.join("\n- ") + "\n\nContinuer vers les options ?";
                if (confirm(notice)) chrome.runtime.sendMessage({ action: "ameliPreventionOpenOptions" });
            });
            return;
        }
        if (!state.data && !state.status && !state.error) {
            addLine("Suivi prévention non chargé pour ce dossier.", { color: "#757575" });
            content.appendChild(addButton("Récupérer maintenant", start));
            return;
        }
        if (state.error) addLine(state.error, { color: "#c62828" });
        else if (state.status) addLine(state.status, { color: "#757575", fontStyle: "italic" });
        if (!state.data) return;
        if (state.data.updatedAt || state.data.fetchedAt) {
            const fetched = state.data.fetchedAt
                ? "récupéré par Weda-Helper le " + new Date(state.data.fetchedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }).replace(" ", " à ")
                : "";
            addLine([state.data.updatedAt, fetched].filter(Boolean).join(" — "), { fontSize: "x-small", color: "#757575" });
        }
        if (state.data.ineligible) {
            addLine("Le bouton « Suivi Prévention » n'a pas été détecté dans l'espace pro. Patient inéligible ou bug chez Ameli.", {});
            return;
        }
        if (!state.data.items.length) {
            addLine("Aucun indicateur de prévention pour ce patient à cette date.", { color: "#2e7d32", fontWeight: "bold" });
            return;
        }
        const groups = [...new Set(state.data.items.map(item => item.group))];
        groups.forEach(group => {
            addLine(group, { fontWeight: "bold", color: groupColors[group] || "#000000", marginTop: "3px" });
            state.data.items.filter(item => item.group === group).forEach(item => {
                const lastDone = findLastDoneDate(item.details);
                const dateLabel = lastDone ? `dernier le ${lastDone}` : "à vérifier";
                const line = addLine(`• ${item.title} — ${dateLabel}`, {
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

    /**
     * Vérifie que l'année (chiffres 2-3) et le mois (4-5) du NIR correspondent à la date de naissance.
     * Le mois n'est contrôlé que s'il est valide (01-12) : les NIR provisoires/spéciaux (20-42, 50+) en sont exclus.
     * @param {string} nir - 13 chiffres
     * @param {string} birthDate - date ISO (ex. "1955-06-15T00:00:00")
     */
    function nirMatchesBirthDate(nir, birthDate) {
        const birth = String(birthDate || "").match(/^(\d{4})-(\d{2})/);
        if (!birth || !/^\d{13}$/.test(nir)) return false;
        if (nir.slice(1, 3) !== birth[1].slice(2)) return false;
        const nirMonth = Number(nir.slice(3, 5));
        return nirMonth < 1 || nirMonth > 12 || nirMonth === Number(birth[2]);
    }

    async function start() {
        state = { status: "Lancement de la récupération…", error: "", data: null };
        render();
        try {
            // INS (13 chiffres + clé) affiché dans la partie verte "Identité Qualifiée" de l'état civil, déjà lu par accueil.js
            const insText = document.querySelector('#ContentPlaceHolder1_EtatCivilUCForm1_insiContainer span.label')?.textContent || "";
            let ins = insText.match(/(\d{13}) ?(\d{2})/)?.slice(1).join("") || "";
            // Sans INS affiché : repli sur le NIR de l'API patient, à condition qu'il soit cohérent avec la date de naissance
            if (!ins) {
                const patientInfo = await getPatientInfo(patientId);
                if (patientInfo?.nir && patientInfo?.nirCle) {
                    if (!nirMatchesBirthDate(patientInfo.nir, patientInfo.birthDate)) {
                        state = { status: "", error: "Échec : le NIR fourni par l'API Weda ne correspond pas à la date de naissance du patient.", data: null };
                        render();
                        return;
                    }
                    ins = `${patientInfo.nir}${patientInfo.nirCle}`;
                }
            }
            const response = await chrome.runtime.sendMessage({ action: "ameliPreventionStart", nir: ins, patientId });
            if (response?.error) state = { status: "", error: response.error, data: null };
            else if (response?.missingAuthPermission && !authNoticeShown) {
                authNoticeShown = true;
                if (confirm("Suivi prévention ameli : Weda-Helper a besoin d'un accès supplémentaire (authps-espacepro.ameli.fr) pour faciliter la reconnexion.\n\nOuvrir les options pour l'autoriser (vous devez désactiver puis réactiver l’option) ?")) {
                    chrome.runtime.sendMessage({ action: "ameliPreventionOpenOptions" });
                }
            }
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
            content: "Ces informations sont récupérées par Weda-Helper sur le site de l'Assurance Maladie (espace pro ameli), à partir de l'INS du patient. Elles ne proviennent pas de Weda.<br><br><b>Responsabilité :</b><br>• " + responsibilityNotes.join("<br>• "),
            placement: "top-right",
            html: true,
            helpIcon: false
        });
        title.appendChild(help);
        const refresh = document.createElement("span");
        refresh.textContent = "↻";
        refresh.className = "ameliPreventionRefresh";
        refresh.style.cursor = "pointer";
        refresh.title = "Weda-Helper - Relancer la récupération sur l'espace pro ameli";
        refresh.addEventListener("click", start);
        title.appendChild(refresh);
        header.appendChild(title);
        const content = document.createElement("div");
        content.className = "ameliPreventionContent";
        box.append(header, content);
        // Volet vide : le titre est dans un bloc cliquable (postback vers les antécédents), le widget doit être placé après ce bloc
        const anchor = atcdPanel.title.includes("renseigner") ? atcdPanel.parentElement : atcdPanel;
        anchor.insertAdjacentElement("afterend", box);
        render();
    }

    chrome.runtime.onMessage.addListener((message) => {
        if (message?.action !== "ameliPreventionUpdate") return;
        // Une récupération lancée pour un autre patient (changement de dossier dans l'onglet) ne doit jamais s'afficher ici
        if (String(message.patientId) !== String(patientId)) return;
        if (message.data) {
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

    const cached = await chrome.runtime.sendMessage({ action: "ameliPreventionGetCache", patientId }).catch(() => null);
    if (cached?.running) {
        state = { status: cached.status || "Récupération en cours…", error: "", data: null };
        render();
    } else if (cached?.data) {
        state = { status: "", error: "", data: cached.data };
        render();
    } else if (mode === "auto") {
        start();
    }
});
