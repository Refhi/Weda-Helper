/**
 * @file fseHistory.js
 * @description Affichage de l'historique des facturations dans la page FSE.
 * Récupère l'historique via recoverData() (dataScrapper.js), filtre les recettes de
 * l'utilisateur connecté et les affiche dans une fenêtre flottante.
 * Expose getHiddenBillingData(), utilisée par fseCotationHelper.js.
 *
 * @requires tweaks.js (addTweak)
 * @requires storage.js (getOptionPromise)
 * @requires dataScrapper.js (recoverData)
 * @requires dataInserter.js (insertData), dataInserterFseVtt.js (cible toFseVttCotations, sur /vtt/fse.aspx uniquement)
 * @requires notifications.js (sendWedaNotif)
 * @requires floatingPanelLayout.js (createFloatingWindow)
 * @requires hoverInfoPanel.js (attachHoverInfo), offscreenBridge.js (libellesCotationsHorsPage)
 */

// Cache partagé
let recoverDataPromise = null;

function getRecoverData() { // Encapsulation de recoverData dans une Promise pour mise en commun dans les fonctions qui le nécessitent
    if (!recoverDataPromise) {
        recoverDataPromise = recoverData({
            fullPage: true,
            categories: ['consultations'],
            includeLegacy: true,
        });
    }

    return recoverDataPromise;
}

addTweak(['/vitalzen/fse.aspx', '/vtt/fse.aspx'], 'showECGCotationAlert', async function () {

    if (window.location.href.includes('Buffer=')) {
        console.log('[showECGCotationAlert] Buffer mode detected, skipping ECG Cotation display to avoid conflicts with other features like omnidoc facturation');
        return;
    }

    await displayECGCotation();
});

/**
 * Récupère la consultation du jour et détecte la présence d'un ECG pour proposer la cotation
 */
async function displayECGCotation() {

    const data = await getRecoverData();
    const latestConsultation = data.consultations[0]; // Assume que les consultations sont toujours retournées par ordre chronologique 
    if (!latestConsultation) {
        return;
    }

    const today = new Date();
    if (latestConsultation.date != today.toLocaleDateString("fr-FR")) {
        return;
    }

    const ECGDetected = detectECG(latestConsultation);

    if (ECGDetected) {
        console.log("[showECGCotationAlert] ECG détecté dans la dernière consultation");
        showECGAlert();
    }
}


function detectECG(consultation) {

    const ECGRegex = /(ECG)|(electrocardiogramme)|(électrocardiogramme)/g;
    var ECGDetected = false;
    const attachments = consultation.attachments || [];
    attachments.forEach(attachment => {
        const description = attachment.description || '';
        const name = attachment.name || '';
        if (description.match(ECGRegex) || name.match(ECGRegex)) {
            ECGDetected = true;
        }
    });

    const documents = consultation.documents || [];
    documents.forEach(doc => {
        if (doc.type !== 'consultation') return;
        doc.content.forEach(content => {
            if (content.match(ECGRegex)) {
                ECGDetected = true;
            }
        });

    });

    return ECGDetected;
}

function showECGAlert() {
    sendWedaNotif({
        message: 'ECG détecté dans la consultation du jour, pensez à le coter !',
        type: 'undefined',
        icon: 'info',
        duration: 10000
    });
}

addTweak(['/vitalzen/fse.aspx', '/vtt/fse.aspx', '/FolderGestion/ReglementForm.aspx'], '*showBillingHistory', async function () {
    // Si l’option est désactivée, affiche un bouton simple pour déclencher tout de même l’affichage de l’historique des fse
    // sinon, fait l’affichage automatiquement
    const showBillingHistoryOption = await getOptionPromise('showBillingHistory');

    if (window.location.href.includes('Buffer=')) {
        console.log('[showBillingHistory] Buffer mode detected, skipping billing history display to avoid conflicts with other features like omnidoc facturation');
        return;
    }

    if (!showBillingHistoryOption) {
        addShowBillingHistoryButton();
        return;
    }

    await displayBillingHistory();
});

/**
 * Ajoute un bouton permettant de déclencher manuellement l'affichage de l'historique des
 * facturations, lorsque l'option showBillingHistory est désactivée.
 */
function addShowBillingHistoryButton() {
    const button = document.createElement('button');
    button.textContent = "Afficher l'historique";
    button.title = "Affiché via Weda-Helper. Vous pouvez rendre cet affichage systématique en activant l'option ad-hoc dans les options de l'extension";
    button.style.position = 'fixed';
    button.style.top = '40px';
    button.style.right = '20px';
    button.style.zIndex = 1000;
    button.addEventListener('click', async () => {
        button.remove();
        await displayBillingHistory();
    });
    document.body.appendChild(button);
}

/**
 * Récupère l'historique des facturations et l'affiche dans une fenêtre flottante.
 */
async function displayBillingHistory() {
    const loggedInUser = getConnectedDoctorName();
    console.log('[fseHistory] utilisateur connecté :', loggedInUser);

    const data = await getRecoverData();

    let billingData = extractBillingData(data, loggedInUser);
    // console.log('billingData', billingData);
    billingData = trimOldBillingData(billingData, 7); // Afficher uniquement les 7 dernières années, car certaines cotations peuvent être appliquées une fois sur 5 ans
    let filteredBillingData = await filterBillingData(billingData); // Filtrer les cotations indésirables
    await showBillingData(billingData, filteredBillingData);
}




/**
 * Extrait les données de facturation (recettes) depuis les données récupérées par recoverData(),
 * en ne gardant que les journées dont l'auteur correspond à l'utilisateur actuellement connecté.
 * 
 * @param {Object} data - Objet retourné par recoverData({ categories: ['consultations'] })
 * @param {string} loggedInUser - Nom de l'utilisateur connecté, au format "NOM Prénom" (voir swapNomPrenom)
 * @returns {Array<Object>} - Tableau d'objets de facturation avec Date, Actes, Montant
 */
function extractBillingData(data, loggedInUser) {
    console.log('[fseHistory] données de recettes récupérées :', data, loggedInUser);
    const days = data?.consultations || [];
    const nom = loggedInUser.trim();
    const billingData = [];

    days.forEach(day => {
        if (!day.author || !day.author.trim().startsWith(nom)) return; // On ne garde que les journées de l'utilisateur connecté

        (day.documents || []).forEach(doc => {
            if (doc.type !== 'recette' || !doc.recette) return;
            const Date = doc.recette.date || '';
            const Actes = doc.recette.actes || '';
            // On affiche le montant total de l'acte (issu de la ligne F.S.E.), et non le
            // montant de la recette qui ne correspond qu'à la part restant à charge du patient.
            const Montant = doc.fds?.[0]?.total || doc.recette.montant || '';
            const MontantFacture = doc.recette.montant || '';
            const Mode = doc.recette.mode  || '';
            if (Date && Actes) {
                billingData.push({ Date, Actes, Montant, MontantFacture, Mode});
            }
        });
    });

    return billingData;
}

function trimOldBillingData(billingData, olderThanYears) {
    const today = new Date();
    const year = today.getFullYear();
    const olderThan = year - olderThanYears;
    return billingData.filter(data => {
        const year = parseInt(data.Date.split('/')[2]);
        return year >= olderThan;
    });
}

async function showBillingData(billingData, billingDataFiltered) {
    // Fenêtre flottante standard : déplaçable, redimensionnable, position et taille mémorisées
    const { content: billingDataContainer, titleEl } = await createFloatingWindow({
        id: 'WedaHelperBillingHistory',
        title: 'Historique des facturations',
        defaultPosition: { right: 20, top: 40 },
        minWidth: 260
    });

    const toggleButton = document.createElement('button');
    toggleButton.textContent = 'Afficher toutes les données';
    let showingFiltered = true;

    toggleButton.addEventListener('click', () => {
        showingFiltered = !showingFiltered;
        toggleButton.textContent = showingFiltered ? 'Afficher toutes les données' : 'Afficher les données filtrées';
        updateBillingData(showingFiltered ? billingDataFiltered : billingData);
    });

    const infoIcon = document.createElement('span');
    infoIcon.textContent = 'ℹ️'; // Icône d'information
    infoIcon.className = 'info-icon';
    infoIcon.style.fontFamily = 'Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"'; // Ensure emoji font
    infoIcon.style.cursor = 'pointer';
    infoIcon.title = "Historique des facturations affiché via Weda-Helper. Si non désiré ou s'il gène l'affichage sur un écran en 4:3, vous pouvez le désactiver dans les options";

    titleEl.appendChild(infoIcon);
    billingDataContainer.appendChild(toggleButton);

    // Create a hidden div to store the billingData
    const hiddenBillingData = document.createElement('div');
    hiddenBillingData.style.display = 'none';
    hiddenBillingData.id = 'hiddenBillingData';
    hiddenBillingData.textContent = JSON.stringify(billingData);
    document.body.appendChild(hiddenBillingData);

    updateBillingData(billingDataFiltered);
    // Dès que le panneau est affiché, on analyse les cotations (libellés cherchés dans l'offpage, sans figer la page)
    chargerLibellesCotations(billingData);

    function updateBillingData(data) {
        billingDataContainer.querySelectorAll('div').forEach(div => div.remove());
        const dataContainer = document.createElement('div');
        // Sur la FSE VTT, cliquer sur une cotation la reprend dans la facture en cours (@see dataInserterFseVtt.js)
        const cotationCliquable = window.location.pathname.includes('/vtt/fse.aspx');
        data.forEach(item => {
            const ligne = document.createElement('p');
            if (cotationCliquable) {
                // Toute la ligne est cliquable : fond au survol, curseur main et flèche d'application en début de ligne
                ligne.style.cssText = 'cursor: pointer; padding: 2px 6px; border-radius: 4px;';
                const fleche = document.createElement('span');
                fleche.textContent = '⬅ ';
                fleche.style.color = '#4a7ebb';
                ligne.append(fleche);
                ligne.addEventListener('mouseenter', () => { ligne.style.background = '#e8f0fe'; });
                ligne.addEventListener('mouseleave', () => { ligne.style.background = ''; });
                ligne.addEventListener('click', () => appliquerCotationHistorique(item.Actes));
            }
            ligne.append(`${item.Date} - ${item.Actes} - ${item.Montant} - ${item.MontantFacture} ${item.Mode}`);
            attachHoverInfo(ligne, { content: () => descriptionActes(item.Actes, cotationCliquable), placement: 'left', showDelay: 150 });
            dataContainer.appendChild(ligne);
        });
        billingDataContainer.appendChild(dataContainer);
    }
}

// Libellés des codes de cotation de l'historique ({ libelles: { code: libellé }, sourceCcam }) ; null tant que l'analyse n'est pas terminée
let libellesCotations = null;

const codesDeActes = actes => String(actes).split('+').map(code => code.trim()).filter(Boolean);

/** Demande à l'offpage le libellé de tous les codes présents dans l'historique (une seule requête). */
async function chargerLibellesCotations(billingData) {
    const codes = [...new Set(billingData.flatMap(item => codesDeActes(item.Actes)))];
    try {
        libellesCotations = await libellesCotationsHorsPage(codes);
    } catch (error) {
        console.warn('[fseHistory] Libellés de cotations indisponibles :', error);
        libellesCotations = { libelles: {}, sourceCcam: null };
    }
}

/** Texte de l'infobulle d'une ligne : un libellé par code ("VG : Visite à domicile…"). */
function descriptionActes(actes, cliquable) {
    const libelles = libellesCotations
        ? codesDeActes(actes).map(code => `${code} : ${libellesCotations.libelles[code] || 'libellé inconnu'}`).join('\n')
        : 'Analyse des cotations en cours…';
    const source = libellesCotations?.sourceCcam ? `\n\nSource CCAM : ${libellesCotations.sourceCcam}` : '';
    return cliquable ? `${libelles}${source}\n\n➜ Cliquer pour remplacer les cotations de la FSE par ${actes}` : `${libelles}${source}`;
}

/**
 * Remplace les cotations de la FSE VTT en cours par celles d'une ligne de l'historique (ex. "VG+MD+9IK").
 * @param {string} actes
 */
async function appliquerCotationHistorique(actes) {
    const reponse = await insertData('toFseVttCotations', { cotations: actes });
    const echec = reponse.error || reponse.details?.echec;
    if (echec) {
        sendWedaNotif({ message: `Cotation "${actes}" non appliquée : ${echec}`, type: 'fail', icon: 'error' });
    }
}

function getHiddenBillingData() {
    const hiddenBillingData = document.getElementById('hiddenBillingData');
    return hiddenBillingData ? JSON.parse(hiddenBillingData.textContent) : [];
}

async function filterBillingData(billingData) {
    // billingDataFilter contiens une liste de cotations à filtrer
    let toBeFiltered = await getOptionPromise('billingDataFilter');
    // console.log('toBeFiltered', toBeFiltered);
    if (!toBeFiltered) {
        return billingData;
    }
    // Convertir la chaîne en tableau sans espaces
    toBeFiltered = toBeFiltered.split(',').map(item => item.trim());

    function checkIfCotationOk(data) {
        // On cherche dans data.actes si on trouve +xIK (où x peut-être n'importe quel nombre).
        // S'il est trouvé, on le remplace par +IK pour la comparaison, mais on garde l'original.
        const actesForComparison = data.Actes.replace(/\+\d+IK/g, '+IK');
        let toReturn = !toBeFiltered.includes(actesForComparison);
        return toReturn;
    }

    return billingData.filter(checkIfCotationOk);
}
