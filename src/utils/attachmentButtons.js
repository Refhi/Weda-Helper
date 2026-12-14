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

    if (stacked) {
        const syncStyle = () => { button.style.cssText = renameButton.style.cssText; };
        syncStyle();
        const attachmentContainer = renameButton.closest('.pja, .nsi') || renameCell;
        attachmentContainer.addEventListener('mouseover', syncStyle);
        attachmentContainer.addEventListener('mouseout', syncStyle);
    } else {
        // Affichage au survol géré en CSS (la bascule de style de Weda ne suit pas nos boutons de façon fiable)
        injectHoverStyle();
    }
}

function injectHoverStyle() {
    if (document.getElementById('Weda-Helper-attachment-buttons-style')) return;
    const style = document.createElement('style');
    style.id = 'Weda-Helper-attachment-buttons-style';
    style.textContent = `
        .bufi [data-attachment-button] { display: none !important; }
        .bufi:hover [data-attachment-button] { display: block !important; }`;
    document.head.appendChild(style);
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
 * Date (AAAA-MM-JJ) d'une pièce jointe de l'historique, lue dans les ticks .NET du 3e argument de
 * l'appel Fil(...) de son bloc au survol.
 * @param {string} fileId
 * @returns {string|undefined}
 */
function getAttachmentDate(fileId) {
    const block = document.getElementById(`DLPJ${fileId}`)?.closest('.bufi');
    const ticks = block?.getAttribute('onmouseover')?.match(/Fil\('\d+','\d+','(\d+)'/)?.[1];
    if (!ticks) return undefined;
    const date = new Date(Number((BigInt(ticks) - 621355968000000000n) / 10000n));
    return isNaN(date) ? undefined : date.toISOString().slice(0, 10);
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

    const success = await printOrDownloadUrl(url, handlingType, getAttachmentDate(fileId));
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

/**
 * Imprime ou télécharge le document affiché si on est dans la fenêtre PopUpViewBinaryForm.
 * @param {'print'|'download'} printType
 * @returns {boolean} true si on est dans cette fenêtre (le raccourci est alors traité)
 */
function printOrDownloadPopupDocumentIfOpen(printType) {
    if (!window.location.pathname.includes('/FolderMedical/PopUpViewBinaryForm.aspx')) return false;
    const frame = document.querySelector('#ViewPdfDocumentUCForm1_iFrameViewFile');
    if (frame) downloadPopupDocument(frame, printType);
    return true;
}

function downloadPopupDocumentIfOpen() {
    return printOrDownloadPopupDocumentIfOpen('download');
}

/**
 * Imprime ou télécharge le document affiché dans l'iframe d'aperçu de la popup (pdf embarqué de la visionneuse CDA ou pdf classique)
 * @param {HTMLIFrameElement} frame
 * @param {'print'|'download'} [printType='download']
 */
async function downloadPopupDocument(frame, printType = 'download') {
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
    const handlingType = deduceHandlingType(printType, await getOptionPromise('RemoveLocalCompanionPrint'));
    await printOrDownloadUrl(url, handlingType);
}

// Icône de téléchargement dans la popup d'aperçu d'un document : à côté de l'onglet "Métadonnées" de la
// visionneuse CDA, ou sous la vignette du document pour un pdf classique
addTweak('/FolderMedical/PopUpViewBinaryForm.aspx', 'attachmentPrintDownloadButtons', async function () {
    const frame = await waitForElementInDocument(() => document, '#ViewPdfDocumentUCForm1_iFrameViewFile').catch(() => null);
    if (!frame) return;

    const createButton = (doc) => {
        const button = doc.createElement('div');
        button.id = 'Weda-Helper-popup-download';
        button.textContent = '⬇\uFE0E';
        button.title = 'Weda-Helper - Télécharge le document';
        button.style.cssText = 'color: green; cursor: pointer; text-align: center; font-size: 20px; padding: 0 12px; align-self: center;';
        button.addEventListener('click', (event) => {
            event.preventDefault();
            downloadPopupDocument(frame);
        });
        return button;
    };

    if ((frame.getAttribute('src') || '').includes('CdaViewerForm.aspx')) {
        try {
            const component = await waitForElementInDocument(() => frame.contentDocument, 'cda-viewer-pdf-component', 15000);
            if (!frame.contentDocument.getElementById('Weda-Helper-popup-download')) {
                const button = createButton(frame.contentDocument);
                button.style.cssText += 'position: fixed; top: 6px; right: 24px; z-index: 1000; background: white; border-radius: 4px;';
                component.after(button);
            }
        } catch (e) {
            console.warn('[attachmentButtons] visionneuse CDA introuvable :', e.message);
        }
    } else {
        waitForElement({
            selector: '#UpdatePanelTrombino .trombinoSelected',
            callback: (thumbnails) => thumbnails.forEach((thumbnail) => {
                if (!document.getElementById('Weda-Helper-popup-download')) thumbnail.after(createButton(document));
            }),
            triggerOnInit: true,
            observerId: 'popupDownloadButton'
        });
    }
});

