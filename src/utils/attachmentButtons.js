/**
 * @file attachmentButtons.js
 * @description Boutons ajoutés à côté de "Renommer" dans le panneau d'édition d'une pièce jointe de
 * l'historique patient : "Télécharger" et "Imprimer" (via les outils de print.js, donc avec les mêmes
 * options Companion que les raccourcis d'impression). Fournit aussi le socle commun aux boutons de ce
 * panneau (@see addAttachmentButton, utilisé également par attachmentAIRename.js pour "Résumé IA") et
 * l'ouverture du document pour en récupérer l'URL (@see getAttachmentPdfUrl).
 *
 * @exports addAttachmentButton - Ajoute un bouton dans le panneau d'une pièce jointe
 * @exports getAttachmentPdfUrl - Ouvre le document et renvoie l'URL de son pdf (ou de son texte)
 *
 * @requires print.js (deduceHandlingType, printOrDownloadUrl)
 * @requires dataScrapperFileHandler.js (resolveAttachmentUrls, isTextContentUrl)
 */

/**
 * Ajoute un bouton après "Renommer" (et après les boutons déjà ajoutés pour cette pièce jointe) dans
 * son panneau d'édition. Weda n'affiche ce panneau qu'au survol de la pièce jointe (en modifiant le
 * style des boutons par leur id) : le style du nouveau bouton est donc aligné sur celui de "Renommer"
 * à chaque survol.
 * @param {HTMLElement} renameButton - Bouton "Renommer" (id UPJ<fileId>)
 * @param {{idPrefix: string, label: string|Node, title: string, onClick: function(string): (void|Promise<void>)}} options -
 * `idPrefix` forme l'id du bouton (`<idPrefix><fileId>`), `onClick` reçoit le fileId de la pièce jointe
 */
function addAttachmentButton(renameButton, { idPrefix, label, title, onClick }) {
    const fileId = renameButton.id.replace(/^(UPJ|WEPJ)/, '');
    const renameCell = renameButton.closest('td');
    if (!fileId || !renameCell) return;

    const button = document.createElement('div');
    button.className = renameButton.className;
    button.id = `${idPrefix}${fileId}`;
    button.dataset.attachmentButton = fileId;
    button.append(label);
    button.title = title;
    button.addEventListener('click', (event) => {
        event.stopPropagation();
        return onClick(fileId);
    });

    // Vue visionneuse CDA (.nsi) : tous les boutons partagent la même cellule (empilés). Une cellule
    // dédiée se décalait au survol, et le clic pouvait alors atterrir sur un autre bouton (ex. "We").
    const stacked = !!renameCell.querySelector('[id^="DPJ"]');
    const scope = stacked ? renameCell : renameCell.parentElement;
    const previousButton = [...scope.querySelectorAll(`[data-attachment-button="${fileId}"]`)].pop();
    if (stacked) {
        (previousButton || renameButton).after(button);
    } else {
        const newCell = document.createElement('td');
        newCell.appendChild(button);
        (previousButton?.closest('td') || renameCell).after(newCell);
    }

    const syncStyle = () => { button.style.cssText = renameButton.style.cssText; };
    syncStyle();
    const attachmentContainer = renameButton.closest('.pja, .nsi') || renameCell;
    attachmentContainer.addEventListener('mouseover', syncStyle);
    attachmentContainer.addEventListener('mouseout', syncStyle);
}

/**
 * Ouvre le document dans la popup Weda (clic natif sur son lien dans la page courante) et renvoie
 * l'URL de son pdf. Doit être appelée de façon synchrone depuis un clic utilisateur pour que le
 * navigateur autorise l'ouverture de la popup.
 * @param {string} fileId
 * @returns {Promise<string|null>}
 */
async function getAttachmentPdfUrl(fileId) {
    const urls = await resolveAttachmentUrls({ contentWindow: window, contentDocument: document }, [fileId]);
    return urls[fileId];
}

/**
 * Imprime ou télécharge une pièce jointe, avec les mêmes réglages que le reste de Weda-Helper
 * (@see handlePrint : impression navigateur ou via le Companion selon RemoveLocalCompanionPrint).
 * Appelée directement depuis un clic (@see getAttachmentPdfUrl).
 * @param {string} fileId
 * @param {'print'|'download'} printType
 */
async function printOrDownloadAttachment(fileId, printType) {
    const url = await getAttachmentPdfUrl(fileId);
    if (!url) {
        sendWedaNotif({ message: "Impossible d'ouvrir le document (lien introuvable ou popup bloquée).", type: 'fail', icon: 'error' });
        return;
    }

    let handlingType = deduceHandlingType(printType, await getOptionPromise('RemoveLocalCompanionPrint'));
    // Le Companion n'imprime que des pdf : un document texte (visionneuse CDA) passe par le navigateur
    if (handlingType === 'companion' && isTextContentUrl(url)) handlingType = 'print';

    const success = await printOrDownloadUrl(url, handlingType);
    if (!success) sendWedaNotif({ message: "Le document n'a pas pu être récupéré.", type: 'fail', icon: 'error' });
}

/** Ajoute "Télécharger" et "Imprimer" dans le panneau d'une pièce jointe */
function addPrintAndDownloadButtons(renameButton) {
    // Pas d'émoji de flèche verte : la flèche est affichée en texte (\uFE0E) pour pouvoir être colorée
    const downloadLabel = document.createElement('span');
    downloadLabel.textContent = '⬇\uFE0E';
    downloadLabel.style.color = 'green';
    addAttachmentButton(renameButton, {
        idPrefix: 'DLPJ',
        label: downloadLabel,
        title: 'Weda-Helper - Télécharge le document',
        onClick: (fileId) => printOrDownloadAttachment(fileId, 'download')
    });
    addAttachmentButton(renameButton, {
        idPrefix: 'PRPJ',
        label: '🖨️',
        title: 'Weda-Helper - Imprime le document',
        onClick: (fileId) => printOrDownloadAttachment(fileId, 'print')
    });
}

addTweak('/FolderMedical/PatientViewForm.aspx', 'attachmentPrintDownloadButtons', function () {
    waitForElement({
        // Ancrage sur le bouton "We" (toujours présent), "Renommer" pouvant être absent
        selector: 'div[id^="WEPJ"]',
        callback: (weButtons) => weButtons.forEach(addPrintAndDownloadButtons),
        triggerOnInit: true,
        observerId: 'attachmentPrintDownloadButtons'
    });
});

// Bouton de téléchargement dans la popup d'aperçu d'un document (visionneuse CDA ou pdf classique)
addTweak('/FolderMedical/PopUpViewBinaryForm.aspx', 'attachmentPrintDownloadButtons', function () {
    waitForElement({
        selector: '#ViewPdfDocumentUCForm1_ButtonClose',
        callback: (closeButtons) => closeButtons.forEach((closeButton) => {
            if (document.getElementById('Weda-Helper-popup-download')) return;
            const button = document.createElement('input');
            button.type = 'button';
            button.id = 'Weda-Helper-popup-download';
            button.value = '⬇\uFE0E Télécharger';
            button.title = 'Weda-Helper - Télécharge le document';
            button.className = closeButton.className;
            button.style.cssText = closeButton.style.cssText;
            button.style.color = 'green';
            button.addEventListener('click', async (event) => {
                event.preventDefault();
                const frame = document.querySelector('#ViewPdfDocumentUCForm1_iFrameViewFile');
                if (!frame) return;
                let url = null;
                if ((frame.getAttribute('src') || '').includes('CdaViewerForm.aspx')) {
                    try {
                        const pdfFrame = await waitForCdaPdfFrame(() => frame.contentDocument, 10000);
                        url = pdfFrame.src;
                    } catch (e) {
                        console.warn('[attachmentButtons] pas de pdf dans la visionneuse CDA :', e.message);
                    }
                } else {
                    url = frame.src;
                }
                if (!url) {
                    sendWedaNotif({ message: "Impossible de récupérer le document à télécharger.", type: 'fail', icon: 'error' });
                    return;
                }
                await printOrDownloadUrl(url, 'download');
            });
            closeButton.after(button);
        }),
        triggerOnInit: true,
        observerId: 'popupDownloadButton'
    });
});
