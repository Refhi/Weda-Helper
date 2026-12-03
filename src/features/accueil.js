/**
 * @file accueil.js
 * @description Fonctionnalités pour la page d'accueil patient.
 * Gère les améliorations de la page d'accueil et de vue patient :
 * - Alertes de dates ATCD
 * - Lecture automatique carte vitale et sélection patient
 * - Copie NIR et numéro sécu
 * - Edition simplifiée des antécédents
 * 
 * @requires tweaks.js (addTweak)
 * @requires storage.js (getOptionPromise)
 * @requires keyCommands.js (clickCarteVitale)
 * @requires notifications.js (sendWedaNotif)
 */

// // [page d'accueil]
let homePageUrls = [
    '/FolderMedical/FindPatientForm.aspx',
    '/FolderMedical/PatientViewForm.aspx'
];

// Note : La gestion des alertes de dates d'antécédents (preAlertATCD) a été déplacée dans alertesDates.js

addTweak(homePageUrls, 'autoSelectPatientCV', async function () {
    // lit automatiquement la carte vitale elle est insérée
    // selecteur de ttt131 : body > weda-notification-container > ng-component > mat-card > div > p
    // selecteur ce jour : body > weda-notification-container > ng-component:nth-child(2) > mat-card > div > p
    let cvSelectors = 'weda-notification-container ng-component mat-card div p';

    // Fonction helper pour vérifier si l'onglet courant est l'onglet actif
    async function isCurrentTabActive() {
        const autoSelectPatientCV_OnlyOnActiveTab = await getOptionPromise('autoSelectPatientCV_OnlyOnActiveTab');
        if (!autoSelectPatientCV_OnlyOnActiveTab) {
            console.log('autoSelectPatientCV_OnlyOnActiveTab désactivé, lecture CV autorisée dans tout les onglets');
            return true; // Si l'option est désactivée, on autorise par défaut
        }

        try {
            const hasPermission = await checkPermission('tabs');
            if (!hasPermission) {
                console.log('Permission tabs non accordée, lecture CV autorisée par défaut');
                return true; // Par défaut, on autorise si pas de permission
            }

            const [currentTab, activeTab] = await Promise.all([
                handleTabsFeature({ action: 'getCurrentTab', info: 'Vérification onglet CV' }),
                handleTabsFeature({ action: 'getActiveTab', info: 'Vérification onglet CV' })
            ]);

            return currentTab && activeTab && currentTab.id === activeTab.id;
        } catch (error) {
            console.error('Erreur vérification onglet actif:', error);
            return true; // En cas d'erreur, on autorise par défaut
        }
    }

    waitForElement({
        selector: cvSelectors,
        callback: async function (elements) {
            console.log('cvSelectors', elements, 'found');
            for (const cvElement of elements) {
                console.log('cvElement text', cvElement.textContent);
                if (cvElement.textContent.includes('Vitale insérée')) {
                    console.log('cvElement', cvElement, 'found');
                    recordMetrics({ clicks: 1, drags: 1 });
                    // On vérifie que l'onglet est actif (même si le navigateur est réduit)
                    const tabIsActive = await isCurrentTabActive();
                    if (!tabIsActive) {
                        console.log('Onglet inactif, je ne clique pas sur la carte vitale');
                        return;
                    }
                    clickCarteVitale();
                }
            }
        }
    });


    // sélectionne automatiquement le dossier patient lié s'il est seul sur la carte
    let patientSelector = '#mat-dialog-0 > vz-lecture-cv table .grid-item'
    const lookForPatient = () => {
        var elements = document.querySelectorAll(patientSelector);
        // remove from the elements all without only capital letters or spaces in the text
        elements = Array.from(elements).filter(element => element.textContent.match(/^[A-Z\s-]+$/));
        // remove any .patientLink.pointer.ng-star-inserted
        elements = Array.from(elements).filter(element => !element.querySelector('.patientLink.pointer.ng-star-inserted'));
        // remove any NOT containing a space in the text
        elements = Array.from(elements).filter(element => element.textContent.match(/\s/));

        console.log('les patients trouvés sont', elements);
        if (elements.length === 1) {
            // on vérifie d’abord que le timeStamp n’est pas trop récent
            let lastClickedPatient = sessionStorage.getItem('lastClickedPatient');
            let delaySinceLastClick = lastClickedPatient ? Date.now() - lastClickedPatient : null;
            if (lastClickedPatient && delaySinceLastClick < 15000) { // 15 secondes
                console.log('Patient déjà cliqué récemment, je ne clique pas à nouveau', elements[0], 'delaySinceLastClick', delaySinceLastClick);
                return;
            }
            console.log('Patient seul trouvé, je clique dessus', elements[0]);
            // target the next element in the DOM on the same level, with .grid-item as class
            var nextElement = elements[0].nextElementSibling;
            console.log('nextElement', nextElement);
            // if it have a direct child with .mat-tooltip-trigger.sign click it
            let linkedDossier = nextElement.querySelector('.mat-tooltip-trigger.sign');
            if (linkedDossier) {
                console.log('nextElement', linkedDossier, 'found and clickable');
                // on stocke un timestamp dans le stockage de session
                sessionStorage.setItem('lastClickedPatient', Date.now());
                linkedDossier.click();
                recordMetrics({ clicks: 1, drags: 1 });
            } else {
                console.log('nextElement', nextElement, 'not found or not clickable');
            }

        } else if (elements.length >= 2) {
            console.log(elements.length, 'trop de patients trouvé, je ne clique pas', elements);
        } else {
            console.log('Aucun patient trouvé', elements);
        }
    };

    waitForElement({
        selector: patientSelector,
        justOnce: true,
        callback: function () {
            setTimeout(lookForPatient, 100);
        }
    });
});

addTweak(homePageUrls, 'TweakNIRTel', function () {
    function addCopySymbol(element, copyText) {
        // Define the id for the copySymbol
        var copySymbolId = 'copySymbol-' + element.id;

        // Check if an element with the same id already exists
        if (!document.getElementById(copySymbolId)) {
            console.log('copySymbolId', copySymbolId, 'not found, creating it');
            // Create a new element for the copy symbol
            var copySymbol = document.createElement('span');
            copySymbol.textContent = ' 📋'; // Use clipboard emoji as copy symbol
            copySymbol.style.cursor = 'pointer'; // Change cursor to pointer when hovering over the copy symbol
            copySymbol.title = 'Cliquez ici pour copier dans le presse-papiers'; // Add tooltip text
            copySymbol.id = copySymbolId;

            // Add a click event handler to the copy symbol
            copySymbol.addEventListener('click', function () {
                console.log(copyText);
                navigator.clipboard.writeText(copyText);
                recordMetrics({ clicks: 3, drags: 2 });
            });

            // Add the copy symbol next to the element
            console.log('copySymbol', copySymbol, 'added next to element', element);
            element.parentNode.insertBefore(copySymbol, element.nextSibling);
        } else {
            console.log('copySymbolId', copySymbolId, 'already exists');
        }
    }


    waitForElement({
        selector: '#ContentPlaceHolder1_EtatCivilUCForm1_insiContainer span.label',
        callback: (elements) => {
            console.log('element', elements[0]);
            var nir = elements[0].textContent.match(/(\d{13} \d{2})/)[1];
            nir = nir.replace(/\s/g, ''); // Supprime tous les espaces de la chaîne
            addCopySymbol(elements[0], nir);
            elements[0].addEventListener('click', function () {
                navigator.clipboard.writeText(nir);
                recordMetrics({ clicks: 3, drags: 2 });
            });
        }
    });



    waitForElement({
        selector: '#ContentPlaceHolder1_EtatCivilUCForm1_PanelAdresseCom span[title="Cliquez pour zoomer"]',
        callback: (elements) => {
            for (const i in elements) {
                elements[i].id="tel"+i; //Ajout d'une id unique
                var tel = elements[i].textContent;
                tel = tel.replace(/\s/g, ''); 
                addCopySymbol(elements[i], tel);
            }
        }
    });
});






// Retirer le caractère "gras" du prénom du patient dans la page d'accueil pour plus facilement distinguer le nom du prénom
addTweak('/FolderMedical/PatientViewForm.aspx', 'removeBoldPatientFirstName', function () {
    let elementPrenom1 = document.querySelector('#ContentPlaceHolder1_EtatCivilUCForm1_LabelPatientPrenom');
    let elementPrenom2 = document.querySelector('#ContentPlaceHolder1_EtatCivilUCForm1_LabelPatientJeuneFille');
    if (elementPrenom1) {
        elementPrenom1.style.fontWeight = 'normal';
    }
    if (elementPrenom2) {
        elementPrenom2.style.fontWeight = 'normal';
    }
});


// Réduit les courriers de l'historique : seule la ligne date/initiales reste visible, un clic dessus (hors date, qui ouvre l'évènement) déplie/replie le courrier
// Un toggle à côté du libellé de l'historique permet d'activer/désactiver l'option à la volée
addTweak('/FolderMedical/PatientViewForm.aspx', 'collapseCourriersToggle', async function () {
    const optionName = 'collapseCourriersHistory';
    const toggleOptionName = 'collapseCourriersToggle';
    const toggleId = 'WedaHelperCollapseCourriersToggle';
    let collapseOption = await getOptionPromise(optionName) === true;
    let toggleEnabled = await getOptionPromise(toggleOptionName) === true;
    // Sans l'interrupteur (option parente), la réduction des courriers n'est jamais active
    let courrierView = false;
    let collapseEnabled = false;

    // Le masquage et son interrupteur ne concernent que la vue dont le libellé est « Courrier »
    function updateCollapseEnabled() {
        collapseEnabled = toggleEnabled && collapseOption && courrierView;
    }

    // Applique l'état courant (réduit ou non) à la ligne date/initiales d'un évènement contenant un courrier
    function applyCollapseState(header) {
        const courrierBlocks = Array.from(header.parentElement.querySelectorAll(':scope > div[name="dh7"]'))
            .filter(block => block.querySelector('.img16Courrier'));
        const collapsed = collapseEnabled && header.dataset.wedaHelperExpanded !== 'true';
        courrierBlocks.forEach(block => { block.style.display = collapsed ? 'none' : ''; });
        header.style.cursor = collapseEnabled ? 'pointer' : '';
        header.title = collapseEnabled ? 'Weda-Helper - Cliquer pour déplier/replier le courrier' : '';
    }

    function setCollapseOption(enabled) {
        collapseOption = enabled;
        updateCollapseEnabled();
        document.querySelectorAll('table.st[data-weda-helper-collapsible]').forEach(applyCollapseState);
        const checkbox = document.getElementById(toggleId)?.querySelector('input');
        if (checkbox) checkbox.checked = collapseOption;
    }

    function prepareCourrier(courrierIcon) {
        const eventBlock = courrierIcon.closest('div.sc');
        const header = eventBlock?.querySelector(':scope > table.st');
        if (!header || header.dataset.wedaHelperCollapsible) return;

        header.dataset.wedaHelperCollapsible = 'true';
        header.addEventListener('click', function (event) {
            if (!collapseEnabled) return;
            // La cellule de la date a son propre onclick (ouverture de l'évènement) : on le laisse faire
            if (event.target.closest('td[onclick]')) return;
            header.dataset.wedaHelperExpanded = header.dataset.wedaHelperExpanded === 'true' ? 'false' : 'true';
            applyCollapseState(header);
        });
        applyCollapseState(header);
    }

    function addToggleStyle() {
        const styleId = `${toggleId}Style`;
        if (document.getElementById(styleId)) return;
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
            #${toggleId} { display: inline-flex; align-items: center; gap: 6px; margin-left: 15px; cursor: pointer; user-select: none; vertical-align: middle; }
            #${toggleId} input { display: none; }
            #${toggleId} .slider { position: relative; width: 34px; height: 18px; border-radius: 18px; background: #ccc; transition: background 0.2s; }
            #${toggleId} .slider::before { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform 0.2s; }
            #${toggleId} input:checked + .slider { background: #2196f3; }
            #${toggleId} input:checked + .slider::before { transform: translateX(16px); }`;
        document.head.appendChild(style);
    }

    function addToggle(historyLabel) {
        if (!toggleEnabled || document.getElementById(toggleId)) return;
        addToggleStyle();
        const toggle = document.createElement('label');
        toggle.id = toggleId;
        toggle.title = 'Weda-Helper - Réduit les courriers pour ne garder que la ligne date/initiales';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = collapseOption;
        checkbox.addEventListener('change', function () {
            chrome.storage.local.set({ [optionName]: checkbox.checked });
            setCollapseOption(checkbox.checked);
        });
        const slider = document.createElement('span');
        slider.className = 'slider';
        toggle.append(checkbox, slider, 'Masquer mes courriers');
        // Reprend le style du libellé de l'historique
        const labelStyle = getComputedStyle(historyLabel);
        ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'color'].forEach(property => {
            toggle.style[property] = labelStyle[property];
        });
        historyLabel.insertAdjacentElement('afterend', toggle);
    }

    // Affiche ou retire l'interrupteur selon le libellé courant, et réapplique l'état de réduction
    function refreshToggle(historyLabel) {
        courrierView = historyLabel.textContent.trim() === 'Courrier';
        if (courrierView) addToggle(historyLabel);
        else document.getElementById(toggleId)?.remove();
        setCollapseOption(collapseOption);
    }

    waitForElement({
        selector: '#ContentPlaceHolder1_LabelCommandAffiche',
        callback: (labels) => labels.forEach(refreshToggle),
        triggerOnInit: true,
        observerId: 'collapseCourriersToggle'
    });

    waitForElement({
        selector: '.img16Courrier',
        callback: (courrierIcons) => courrierIcons.forEach(prepareCourrier),
        triggerOnInit: true,
        observerId: 'collapseCourriersHistory'
    });

    // Garde l'état synchronisé si l'option est modifiée ailleurs (page d'options, autre onglet)
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes[optionName] && changes[optionName].newValue !== collapseOption) {
            setCollapseOption(changes[optionName].newValue === true);
        }
        if (changes[toggleOptionName]) {
            toggleEnabled = changes[toggleOptionName].newValue === true;
            const historyLabel = document.querySelector('#ContentPlaceHolder1_LabelCommandAffiche');
            if (historyLabel) refreshToggle(historyLabel);
            else setCollapseOption(collapseOption);
            if (!toggleEnabled) document.getElementById(toggleId)?.remove();
        }
    });
});


// Sauvegarde de la position de défilement
addTweak('/FolderMedical/PatientViewForm.aspx', '*keepScrollPosition', function () {
    const boutonSuiteHaute = document.querySelector('#ContentPlaceHolder1_HistoriqueUCForm1_LinkButtonSuiteWeda');
    const boutonSuiteBas = document.querySelector('#ContentPlaceHolder1_HistoriqueUCForm1_ButtonSuiteWeda');
    const boutonsSuite = [boutonSuiteHaute, boutonSuiteBas];
    let scrollContainer = document.querySelector('#ContentPlaceHolder1_DivScrollHistorique');

    // On ajoute un listener sur les boutons de suite pour sauvegarder la position de défilement
    boutonsSuite.forEach(bouton => {
        if (bouton) {
            bouton.addEventListener('click', function () {
                if (scrollContainer) {
                    sessionStorage.setItem('historicScrollPosition', scrollContainer.scrollTop);
                    console.log('[keepScrollPosition] historicScrollPosition sauvegardée', scrollContainer.scrollTop);
                }
                // On attends que les boutons disparaissent pour restaurer la position de défilement
                observeDiseapearance(boutonSuiteHaute, function () {
                    console.log('[keepScrollPosition] boutonSuiteHaute disparu');
                    if (scrollContainer) {
                        const historicScrollPosition = sessionStorage.getItem('historicScrollPosition');
                        if (historicScrollPosition) {
                            let scrollContainer = document.querySelector('#ContentPlaceHolder1_DivScrollHistorique');
                            scrollContainer.scrollTop = parseInt(historicScrollPosition);
                            console.log('[keepScrollPosition] historicScrollPosition restaurée', historicScrollPosition);
                            sessionStorage.removeItem('historicScrollPosition');
                        }
                    }
                });
            });
        }
    });
});


// Conservation de la position dans l'historique lors du renommage d'une pièce jointe
// Au clic sur "Renommer" on mémorise la position de l'ascenseur et si le dossier complet était chargé.
// Une fois le panneau "Renommer" refermé et les mutations du DOM terminées, on les restaure
// (en rechargeant la suite si nécessaire).
addTweak('/FolderMedical/PatientViewForm.aspx', '*keepScrollPositionRename', function () {
    const scrollSelector = '#ContentPlaceHolder1_DivScrollHistorique';
    const boutonSuiteCompletSelector = '#ContentPlaceHolder1_HistoriqueUCForm1_ButtonSuiteWeda';
    const boutonSuiteSelector = '#ContentPlaceHolder1_HistoriqueUCForm1_ButtonSuiteWeda';
    const panneauRenommerSelector = '#ContentPlaceHolder1_HistoriqueUCForm1_PanelRenommerFileStream';
    const maxSuiteClicks = 20;
    const mutationDelay = 300;
    const logPrefix = '[keepScrollPositionRename]';
    const progressSelector = '#ContentPlaceHolder1_UpdateProgress2';
    let restoreEnCours = false;

    // L'indicateur de chargement ASP.NET est visible quand son aria-hidden n'est plus "true"
    const progressEstVisible = () => {
        const progress = document.querySelector(progressSelector);
        return !!progress && progress.getAttribute('aria-hidden') !== 'true' && progress.style.display !== 'none';
    };

    // Clique sur un bouton "Suite" et attend la fin du chargement
    async function clickAndWait(bouton, nom) {
        console.log(logPrefix, `clic sur ${nom}`);
        bouton.click();
        await observeDiseapearance(bouton);
        console.log(logPrefix, `${nom} disparu`);
        console.log(logPrefix, `attente de la fin des mutations (après ${nom})`);
        await afterMutations({ delay: mutationDelay, callBackId: `${logPrefix} après ${nom}` });
        console.log(logPrefix, `mutations terminées (après ${nom})`);
    }

    async function restoreState(state) {
        // Le panneau "Renommer" s'ouvre une fois les mutations terminées ; on attend qu'il soit refermé
        // (validation du renommage, qui recharge l'historique) avant de restaurer la position
        console.log(logPrefix, 'attente de la fin des mutations (ouverture du panneau Renommer)');
        await afterMutations({ delay: mutationDelay, callBackId: `${logPrefix} ouverture du panneau Renommer` });
        console.log(logPrefix, 'mutations terminées (ouverture du panneau Renommer)');
        const panneauRenommer = document.querySelector(panneauRenommerSelector);
        if (panneauRenommer) {
            console.log(logPrefix, 'attente de la fermeture du panneau Renommer');
            await observeDiseapearance(panneauRenommer, null, { timeout: 10 * 60 * 1000 });
            console.log(logPrefix, 'panneau Renommer fermé');
            console.log(logPrefix, 'attente de la fin des mutations (après fermeture du panneau Renommer)');
        } else {
            console.log(logPrefix, 'panneau Renommer introuvable, restauration directe');
        }

        sendWedaNotif({
            message: "Restauration de la position dans l'historique après le renommage.",
            icon: 'history',
            duration: 3000
        });

        if (state.fullHistory) {
            const boutonSuiteComplet = document.querySelector(boutonSuiteCompletSelector);
            if (boutonSuiteComplet) {
                console.log(logPrefix, 'dossier complet à recharger');
                boutonSuiteComplet.click();
                // L'indicateur de chargement apparaît (avec un léger délai) puis disparaît une fois le dossier chargé
                console.log(logPrefix, 'attente de l\'apparition de l\'indicateur de chargement');
                const progressApparu = await waitUntil(progressEstVisible, { interval: 50, maxRetry: 100, label: 'apparition de l\'indicateur de chargement' });
                console.log(logPrefix, progressApparu ? 'indicateur de chargement visible' : 'indicateur de chargement jamais apparu');
                await waitUntil(() => !progressEstVisible(), { interval: 50, maxRetry: 1200, label: 'disparition de l\'indicateur de chargement' });
                console.log(logPrefix, 'indicateur de chargement masqué, dossier complet chargé');
            } else {
                console.log(logPrefix, 'dossier complet déjà chargé');
            }
        }

        // Charge la suite tant que la position à restaurer n'est pas atteignable
        for (let i = 0; i < maxSuiteClicks; i++) {
            const scrollContainer = document.querySelector(scrollSelector);
            if (!scrollContainer) {
                console.log(logPrefix, 'conteneur de l\'historique introuvable, abandon');
                return;
            }
            const maxScroll = scrollContainer.scrollHeight - scrollContainer.clientHeight;
            const boutonSuite = document.querySelector(boutonSuiteSelector);
            if (maxScroll >= state.scrollTop || !boutonSuite || boutonSuite.disabled) {
                console.log(logPrefix, `position atteignable (${maxScroll} >= ${state.scrollTop}) ou plus de "Suite" : fin du chargement`);
                break;
            }
            console.log(logPrefix, `position non atteignable (${maxScroll} < ${state.scrollTop}), chargement de la suite (${i + 1}/${maxSuiteClicks})`);
            await clickAndWait(boutonSuite, 'le bouton "Suite" du bas');
        }

        const scrollContainer = document.querySelector(scrollSelector);
        if (scrollContainer) {
            scrollContainer.scrollTop = state.scrollTop;
            console.log(logPrefix, 'position restaurée', state);
        } else {
            console.log(logPrefix, 'conteneur de l\'historique introuvable, position non restaurée');
        }
    }

    // Sauvegarde à chaque clic sur "Renommer" (id UPJ<fileId>), puis restauration
    document.addEventListener('click', async function (event) {
        if (restoreEnCours) return;
        if (!(event.target instanceof Element) || !event.target.closest('[id^="UPJ"]')) return;
        const scrollContainer = document.querySelector(scrollSelector);
        if (!scrollContainer) return;

        const state = {
            scrollTop: scrollContainer.scrollTop,
            // Le lien "Suite" du haut charge tout le dossier puis disparaît
            fullHistory: !document.querySelector(boutonSuiteCompletSelector)
        };
        console.log(logPrefix, 'état sauvegardé', state);

        restoreEnCours = true;
        try {
            await restoreState(state);
        } finally {
            restoreEnCours = false;
            console.log(logPrefix, 'restauration terminée');
        }
    }, true);
});


// Chargement automatique de la suite de l'historique
// Quand l'ascenseur de l'historique arrive en bas, on clique sur le bouton "Suite..."
addTweak('/FolderMedical/PatientViewForm.aspx', 'autoClickSuiteWeda', function () {
    const scrollSelector = '#ContentPlaceHolder1_DivScrollHistorique';
    const boutonSuiteSelector = '#ContentPlaceHolder1_HistoriqueUCForm1_ButtonSuiteWeda';
    const marge = 5; // px de tolérance pour considérer qu'on est en bas
    let boutonEnCours = null; // évite de cliquer plusieurs fois pendant le chargement

    // L'évènement scroll ne "bubble" pas : on l'écoute en phase de capture sur le document
    // pour survivre à un éventuel remplacement du conteneur par un postback.
    document.addEventListener('scroll', function (event) {
        const scrollContainer = event.target;
        if (!(scrollContainer instanceof Element) || !scrollContainer.matches(scrollSelector)) return;

        const auBas = scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - marge;
        if (!auBas) return;

        const boutonSuite = document.querySelector(boutonSuiteSelector);
        if (!boutonSuite || boutonSuite.disabled || boutonSuite === boutonEnCours) return;

        console.log('[autoClickSuiteWeda] bas de l\'historique atteint, clic sur "Suite..."');
        boutonEnCours = boutonSuite;
        sendWedaNotif({
            message: "Bas de l'historique atteint : chargement de la suite des documents.",
            icon: 'history',
            duration: 3000
        });
        // Le bouton est remplacé une fois la suite chargée (ou timeout de sécurité)
        observeDiseapearance(boutonSuite).then(() => { boutonEnCours = null; });
        boutonSuite.click();
    }, true);
});


// Simplification de l'accès aux atcd
// Quand on fait un clic droit sur un atcd depuis la page d'accueil, récupérer l'innerText du span title.
// Ensuite une fois dans la gestion des antécédents, cliquer sur l'atcd correspondant
addTweak('/FolderMedical/PatientViewForm.aspx', 'simplifyATCD', function () {
    const atcdPanelSelector = 'div[title="Cliquez ici pour modifier le volet médical du patient"]';
    waitForElement({
        selector: atcdPanelSelector,
        triggerOnInit: true,
        callback: function () {
            const atcdPanelElement = document.querySelector(atcdPanelSelector);
            // Ensuite on liste l'ensemble des atcd possibles (uniquement les div directs, sauf ceux avec .sm)
            const atcdElements = Array.from(atcdPanelElement.children).filter(child =>
                child.tagName === 'DIV' && !child.classList.contains('sm') && !child.classList.contains('st')
            );
            // On y ajoute des clic droit listeners pour chaque atcd
            atcdElements.forEach(atcdElement => {
                // Variable pour stocker le timeout pour l'affichage du tooltip
                let tooltipTimeout;

                // Ajout d'un mouseover pour afficher une info-bulle après 200ms
                atcdElement.addEventListener('mouseover', function () {
                    tooltipTimeout = setTimeout(function () {
                        showTooltip(atcdElement, "WH:bouton droit pour éditer");
                    }, 200);
                });

                // Ajout d'un mouseout pour annuler le timeout et retirer l'info-bulle
                atcdElement.addEventListener('mouseout', function () {
                    // Annuler le timeout si l'utilisateur quitte l'élément avant 200ms
                    clearTimeout(tooltipTimeout);
                    // On retire l'info-bulle
                    removeTooltip(atcdElement);
                });

                atcdElement.addEventListener('contextmenu', function (e) {
                    e.preventDefault(); // Empêcher le menu contextuel par défaut
                    // On récupère l'innerText du span title
                    const atcdTitle = atcdElement.querySelector('span[title]').innerText;
                    // On le stocke dans le sessionStorage
                    sessionStorage.setItem('atcdTitle', atcdTitle);
                    console.log('[simplifyATCD] atcdTitle sauvegardé', atcdTitle);

                    // Cliquer sur l'élément pour naviguer vers la page des ATCD
                    atcdElement.click();
                });
            });
        }
    });
});

function showTooltip(element, message) {
    // Créer une info-bulle
    let tooltip = document.createElement('div');
    tooltip.className = 'tooltip';
    tooltip.innerText = message;
    tooltip.style.position = 'absolute';
    tooltip.style.backgroundColor = '#fff';
    tooltip.style.border = '1px solid #000';
    tooltip.style.padding = '5px';
    tooltip.style.zIndex = '1000';
    document.body.appendChild(tooltip);

    // Positionner l'info-bulle
    let rect = element.getBoundingClientRect();
    tooltip.style.left = rect.left + window.scrollX + 'px';
    tooltip.style.top = rect.bottom + window.scrollY + 'px';

    // Retirer l'info-bulle au bout de 2 secondes
    setTimeout(() => {
        document.body.removeChild(tooltip);
    }, 2000);
}

function removeTooltip(element) {
    // Retirer l'info-bulle si elle existe
    let tooltip = document.querySelector('.tooltip');
    if (tooltip) {
        document.body.removeChild(tooltip);
    }
}

// Ensuite on travaille dans la page des atcd.
addTweak('/FolderMedical/AntecedentForm.aspx', 'simplifyATCD', function () {
    const atcdTitle = sessionStorage.getItem('atcdTitle');
    console.log('[simplifyATCD] atcdTitle récupéré', atcdTitle);
    if (atcdTitle) {
        // On cherche l'élément qui correspond à l'atcdTitle
        const atcdElements = document.querySelectorAll('table[title="Cliquez pour modifier"]');
        atcdElements.forEach(atcdElement => {
            if (atcdElement.innerText.includes(atcdTitle)) {
                console.log('[simplifyATCD] atcdElement', atcdElement);
                // On clique dessus
                sessionStorage.removeItem('atcdTitle');
                atcdElement.click();
            }
        });
    }
});

addTweak('*', 'pastePatient', function () {
    // tout d'abord on ajoute un élément à droite du champ de recherche
    const champRecherche = document.querySelector('#PanelFindPatient');
    if (!champRecherche) return;
    const champRechercheInput = document.querySelector("#TextBoxFindPatient");
    // on ajoute à sa droite une emoticone de collage
    const emoticoneColle = document.createElement('span');
    emoticoneColle.innerText = '📋';
    emoticoneColle.style.cursor = 'pointer';
    emoticoneColle.style.marginLeft = '5px';
    emoticoneColle.style.verticalAlign = 'middle';
    emoticoneColle.title = 'Coller le contenu du presse-papiers';
    emoticoneColle.addEventListener('click', function () {
        navigator.clipboard.readText().then(text => {
            console.log('[pastePatient] texte collé', text, "dans", champRechercheInput);
            // ajout d'un timestamp
            champRechercheInput.value = text;
            sessionStorage.setItem('lastPatientSearch', Date.now());
            champRechercheInput.dispatchEvent(new Event('change', { bubbles: true }));
            recordMetrics({ clicks: 1, drags: 1 });
        });
    });

    // Insérer directement dans le panel, à côté de l'input
    champRecherche.appendChild(emoticoneColle);
});


// Ajoute un écouteur d’évènements sur la searchbox
addTweak('*', '*watchPatientSearchBox', function () {
    const champRechercheInput = document.querySelector("#TextBoxFindPatient");
    if (!champRechercheInput) return;

    champRechercheInput.addEventListener('input', function () {
        // On met à jour le timestamp à chaque saisie
        sessionStorage.setItem('lastPatientSearch', Date.now());
        // console.log('[watchPatientSearchBox] lastPatientSearch', sessionStorage.getItem('lastPatientSearch'));
    });
});



// Panneau de test pour les notifications
addTweak('*', 'testNotifPanel', function () {
    // Créer le panneau de test
    const testPanel = document.createElement('div');
    testPanel.id = 'wedaHelperNotifTestPanel';
    testPanel.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        background: white;
        border: 2px solid #333;
        padding: 15px;
        z-index: 10000;
        max-width: 400px;
        display: none;
    `;

    // Titre
    const title = document.createElement('h3');
    title.textContent = 'Test Notifications Weda-Helper';
    title.style.marginTop = '0';
    testPanel.appendChild(title);

    // Bouton pour fermer
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕ Fermer';
    closeBtn.style.cssText = 'float: right; margin-top: -30px;';
    closeBtn.addEventListener('click', () => {
        testPanel.style.display = 'none';
    });
    testPanel.appendChild(closeBtn);

    // Champ de texte pour le message
    const messageLabel = document.createElement('label');
    messageLabel.textContent = 'Message:';
    messageLabel.style.display = 'block';
    messageLabel.style.marginTop = '10px';
    testPanel.appendChild(messageLabel);

    const messageInput = document.createElement('input');
    messageInput.type = 'text';
    messageInput.value = 'Test de notification';
    messageInput.style.cssText = 'width: 100%; padding: 5px; margin: 5px 0;';
    testPanel.appendChild(messageInput);

    // Sélecteur de type
    const typeLabel = document.createElement('label');
    typeLabel.textContent = 'Type:';
    typeLabel.style.display = 'block';
    typeLabel.style.marginTop = '10px';
    testPanel.appendChild(typeLabel);

    const typeSelect = document.createElement('select');
    typeSelect.style.cssText = 'width: 100%; padding: 5px; margin: 5px 0;';
    ['success', 'fail', 'undefined'].forEach(type => {
        const option = document.createElement('option');
        option.value = type;
        option.textContent = type;
        typeSelect.appendChild(option);
    });
    testPanel.appendChild(typeSelect);

    // Sélecteur d'icône avec une liste étendue
    const iconLabel = document.createElement('label');
    iconLabel.textContent = 'Icône (Material Icon):';
    iconLabel.style.display = 'block';
    iconLabel.style.marginTop = '10px';
    testPanel.appendChild(iconLabel);

    const iconInput = document.createElement('input');
    iconInput.type = 'text';
    iconInput.value = 'info';
    iconInput.style.cssText = 'width: 100%; padding: 5px; margin: 5px 0;';
    testPanel.appendChild(iconInput);

    // Liste d'icônes communes
    const iconSuggestions = document.createElement('div');
    iconSuggestions.style.cssText = 'margin: 10px 0; font-size: 12px;';
    iconSuggestions.innerHTML = '<strong>Icônes courantes:</strong><br>';
    
    const commonIcons = [
        'info', 'warning', 'error', 'check_circle', 'cancel',
        'home', 'settings', 'search', 'favorite', 'star',
        'person', 'group', 'diversity_3', 'notifications', 'campaign',
        'medical_services', 'medication', 'vaccines', 'local_hospital', 'healing',
        'assignment', 'description', 'folder', 'schedule', 'event',
        'help', 'lightbulb', 'verified', 'celebration', 'psychology'
    ];

    commonIcons.forEach(icon => {
        const iconBtn = document.createElement('button');
        iconBtn.textContent = icon;
        iconBtn.style.cssText = 'margin: 2px; padding: 3px 6px; font-size: 11px;';
        iconBtn.addEventListener('click', () => {
            iconInput.value = icon;
        });
        iconSuggestions.appendChild(iconBtn);
    });
    testPanel.appendChild(iconSuggestions);

    // Durée
    const durationLabel = document.createElement('label');
    durationLabel.textContent = 'Durée (ms):';
    durationLabel.style.display = 'block';
    durationLabel.style.marginTop = '10px';
    testPanel.appendChild(durationLabel);

    const durationInput = document.createElement('input');
    durationInput.type = 'number';
    durationInput.value = '5000';
    durationInput.style.cssText = 'width: 100%; padding: 5px; margin: 5px 0;';
    testPanel.appendChild(durationInput);

    // Boutons d'envoi
    const buttonsContainer = document.createElement('div');
    buttonsContainer.style.cssText = 'margin-top: 15px;';

    const sendBtn = document.createElement('button');
    sendBtn.textContent = 'Envoyer (onglet actuel)';
    sendBtn.style.cssText = 'padding: 8px 12px; margin-right: 5px;';
    sendBtn.addEventListener('click', () => {
        sendWedaNotif({
            message: messageInput.value,
            type: typeSelect.value,
            icon: iconInput.value,
            duration: parseInt(durationInput.value)
        });
        console.log('[TestNotif] Notification envoyée:', {
            message: messageInput.value,
            type: typeSelect.value,
            icon: iconInput.value,
            duration: parseInt(durationInput.value)
        });
    });
    buttonsContainer.appendChild(sendBtn);

    const sendAllBtn = document.createElement('button');
    sendAllBtn.textContent = 'Envoyer (tous onglets)';
    sendAllBtn.style.cssText = 'padding: 8px 12px;';
    sendAllBtn.addEventListener('click', () => {
        sendWedaNotifAllTabs({
            message: messageInput.value,
            type: typeSelect.value,
            icon: iconInput.value,
            duration: parseInt(durationInput.value)
        });
        console.log('[TestNotif] Notification envoyée à tous les onglets:', {
            message: messageInput.value,
            type: typeSelect.value,
            icon: iconInput.value,
            duration: parseInt(durationInput.value)
        });
    });
    buttonsContainer.appendChild(sendAllBtn);

    testPanel.appendChild(buttonsContainer);

    // Lien vers la documentation Material Icons
    const docLink = document.createElement('div');
    docLink.style.cssText = 'margin-top: 15px; font-size: 11px; color: #666;';
    docLink.innerHTML = 'Liste complète: <a href="https://fonts.google.com/icons?icon.set=Material+Icons" target="_blank">Material Icons</a>';
    testPanel.appendChild(docLink);

    // Ajouter au DOM
    document.body.appendChild(testPanel);

    // Créer un bouton flottant pour ouvrir/fermer le panneau
    const toggleBtn = document.createElement('button');
    toggleBtn.textContent = '🔔 Test';
    toggleBtn.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        padding: 10px 15px;
        background: #4285f4;
        color: white;
        border: none;
        border-radius: 5px;
        cursor: pointer;
        z-index: 9999;
        font-weight: bold;
    `;
    toggleBtn.addEventListener('click', () => {
        if (testPanel.style.display === 'none') {
            testPanel.style.display = 'block';
            toggleBtn.style.display = 'none';
        }
    });
    document.body.appendChild(toggleBtn);

    // Permettre de fermer en affichant le bouton
    closeBtn.addEventListener('click', () => {
        toggleBtn.style.display = 'block';
    });

    console.log('[TestNotif] Panneau de test des notifications chargé. Cliquez sur le bouton "🔔 Test" en bas à droite.');
});