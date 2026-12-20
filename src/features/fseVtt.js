/**
 * @file fse_vtt.js
 * @description Fonctionnalités pour la nouvelle page de facturation /vtt/fse.aspx.
 * Code repris à l'identique de fse.js (ancienne page /vitalzen/fse.aspx) :
 * - Raccourcis n/o (accident causé par un tiers, ALD...) et t/c/Entrée
 * - Cotations par défaut
 * - Envoi du montant au TPE
 *
 * @requires fse_common.js (patientAgeInFSE, estMTdeclareOuReferent, tpesender)
 */

const vttFseUrl = '/vtt/fse.aspx';

/**
 * Gestion des raccourcis clavier n/o et des indices visuels pour les boutons radio
 */
addTweak(vttFseUrl, 'TweakFSECreation', function tweakFSENavigationNO() {
    // Make a dictionnary with keystrokes and their corresponding actions
    var index = {
        'n': ['mat-radio-9-input', 'mat-radio-3-input'],
        'o': ['mat-radio-8-input', 'mat-radio-2-input'],
        't': ['mat-checkbox-1-input'],
        'c': ['mat-checkbox-2-input'],
        // add an entry for the enter key
        'Enter': ['secure_FSE'],
    }
    var clue_index = {
        'n': ['mat-radio-9', 'mat-radio-3'],
        'o': ['mat-radio-8', 'mat-radio-2'],
    }

    // Vérifie si un bouton "oui" ou "non" est coché pour la question question_number
    // Renvoie également true si la première question n'existe pas
    function YesNoButtonChecked(question_number) {
        var element1 = document.getElementById(index['n'][question_number]);
        var element2 = document.getElementById(index['o'][question_number]);
        // Question grisée (ex. ALD non modifiable) : on l'ignore et on passe à la suite
        if (!element1 || !element2 || element1.disabled || element2.disabled) {
            return true;
        }
        // Sinon renvoie true si l'un des deux boutons est coché
        if (element1.checked || element2.checked) {
            return true;
        } else {
            return false;
        }
    }

    // add a visual clue to the element with id element_id
    function addVisualClue(element_id) {
        var checkExist = setInterval(function () {
            var radioButton = document.getElementById(element_id);
            if (radioButton) {
                clearInterval(checkExist); // Arrête de vérifier une fois que l'élément est trouvé
                var labelContents = radioButton.getElementsByClassName('mat-radio-label-content');
                console.log('labelContents', labelContents);
                if (labelContents.length > 0 && !document.getElementById(element_id + '-input')?.disabled) {
                    var labelContent = labelContents[0];
                    var text = labelContent.innerHTML;
                    text = text.replace('N', '<span style="text-decoration: underline;">N</span>');
                    text = text.replace('O', '<span style="text-decoration: underline;">O</span>');
                    labelContent.innerHTML = text;
                }
            }
        }, 100); // Vérifie l'existence de l'élément toutes les 100ms
    }

    function removeVisualClue(element_id) {
        console.log('removeVisualClue', element_id);
        var radioButton = document.getElementById(element_id);
        if (radioButton) {
            var labelContents = radioButton.getElementsByClassName('mat-radio-label-content');
            console.log('labelContents', labelContents);
            if (labelContents.length > 0) {
                var labelContent = labelContents[0];
                var text = labelContent.innerHTML;
                console.log('Texte à de-souligner', text);
                text = text.replace('<span style="text-decoration: underline;">N</span>', 'N');
                text = text.replace('<span style="text-decoration: underline;">O</span>', 'O');
                labelContent.innerHTML = text;
            }
        }
    }

    // Ajoute un indice visuel pour les touches "n" et "o"
    // selon la présence ou non de la première question oui/non
    let firstQuestionExist = document.getElementById('mat-radio-9-input');
    if (firstQuestionExist) {
        addVisualClue(clue_index['n'][0]);
        addVisualClue(clue_index['o'][0]);
    } else {
        addVisualClue(clue_index['n'][1]);
        addVisualClue(clue_index['o'][1]);
    }

    // Détecte les touches "n" et "o" et cochent les boutons correspondants
    document.addEventListener('keydown', function (event) {
        if (event.key in index) {
            console.log('key pressed:', event.key);
            var element = document.getElementById(index[event.key][0]);
            if (event.key == 'n' || event.key == 'o') {
                if (!YesNoButtonChecked(0)) {
                    console.log('No button checked on first yes/no question');
                    setTimeout(function () {
                        addVisualClue(clue_index['n'][1]);
                        addVisualClue(clue_index['o'][1]);
                    }, 100);
                    setTimeout(function () {
                        removeVisualClue(clue_index['n'][0]);
                        removeVisualClue(clue_index['o'][0]);
                    }, 100);

                } else if (YesNoButtonChecked(0) && !YesNoButtonChecked(1)) {
                    element = document.getElementById(index[event.key][1]);
                    console.log('A button is checked on first yes/no question but not the second one');
                    setTimeout(function () {
                        removeVisualClue(clue_index['n'][1]);
                        removeVisualClue(clue_index['o'][1]);
                    }, 100);
                } else {
                    console.log('Both yes/no questions have an answer');
                }
            }
            console.log('element to act on is', element);

            // Do nothing if the focus is in a text input field
            let focusedElement = document.activeElement;
            if (focusedElement && focusedElement.tagName.toLowerCase() === 'input' && focusedElement.type === 'text') {
                console.log('Entrée clavier détectée dans un champ de texte, je ne fais rien');
            } else {
                if (element && element.type === 'radio') {
                    console.log('trying to check element', element);
                    element.checked = true;
                    recordMetrics({ clicks: 1, drags: 1 });
                    element.dispatchEvent(new Event('change'));
                }
                else if (element && element.type == 'checkbox' && !event.altKey) { //checked puis un event change ne fonctionnent pas sur une Checkbox donc on trigger un click()
                    console.log('trying to click element', element);
                    element.click();
                    recordMetrics({ clicks: 1, drags: 1 });
                }
            }

        }
    });
});

/**
 * Gestion des cotations par défaut en fonction des conditions (ALD, âge, téléconsultation, etc.)
 */
addTweak(vttFseUrl, 'defaultCotation', function tweakFSECotationDefaut() {
    if (window.location.href.includes('Buffer=')) {
        console.log('[defaultCotation] Buffer mode detected, skipping defaultCotation handling to avoid conflicts with other features like omnidoc facturation');
        return;
    }
    let aDefaultCotationHasBeenApplied = false; // Flag pour éviter d'appliquer plusieurs cotations par défaut
    function setDefaultValue() { // !! déclenche un rafraichissement partiel
        // va parcourir dans l'ordre le tableau de conditions et appliquer la première qui est remplie
        let conditionalCotations = [
            {
                condition: function () {
                    let fseTypeElement = document.querySelector('vz-mode-teletrans > div, vtt-mode-teletrans > div');
                    let isTeleconsultation = !!fseTypeElement && fseTypeElement.textContent.trim() === 'SV';
                    return isTeleconsultation;
                },
                action: 'DéfautTC',
                secondaryAction: function () {
                    let teleconsultationElement = document.querySelector('option[value="VI"]');
                    let menu = teleconsultationElement.parentElement;
                    menu.value = 'VI';

                    // Créez et déclenchez un événement 'change' sur le menu
                    let changeEvent = new Event('change', { bubbles: true });
                    menu.dispatchEvent(changeEvent);

                    // Créez et déclenchez un événement 'input' sur le menu
                    let inputEvent = new Event('input', { bubbles: true });
                    menu.dispatchEvent(inputEvent);

                    console.log('Teleconsultation sélectionnée');
                }
            },
            {
                condition: function () {
                    let ageOK = patientAgeInFSE() >= 80;
                    let isMT = estMTdeclareOuReferent(getConnectedDoctorName());
                    return ageOK && !isMT
                },
                action: 'DéfautMOP'

            },
            {
                condition: function () {
                    let aldRadio = document.querySelector('#mat-radio-2-input');
                    return !!aldRadio && aldRadio.checked;
                },
                action: 'DéfautALD'
            },
            {
                condition: function () {
                    // accident de travail
                    // Chercher le menu contenant les choix possibles de type d'assurance
                    // C'est le parent de l'élément contenant le texte "Accident du travail / Maladie professionnelle"
                    let textToSearch = 'Accident du travail / Maladie professionnelle';
                    let elements = document.querySelectorAll('.ng-star-inserted');
                    let elementOptionAT = Array.from(elements).find(el => el.textContent === textToSearch);
                    if (elementOptionAT) {
                        let menu = elementOptionAT.parentElement;
                        return menu.value === '41';
                    }
                },
                action: 'DéfautALD'
            },
            {
                condition: () => patientAgeInFSE() < 6,
                action: 'DéfautPédia'
            },
            {
                condition: function () {
                    return true; // Cette condition sera toujours vraie pour la cotation "Défaut"
                },
                action: 'Défaut'
            },
        ];

        // Définit la cotation par défaut
        addTweak('*', 'defaultCotation', function () {
            var elements = document.querySelectorAll('.flexRow.favoris.ng-star-inserted');
            console.log('elements', elements);

            for (let i = 0; i < conditionalCotations.length; i++) { // Loop dans le dico des cotations conditionnelles
                if (conditionalCotations[i].condition()) {// Si la condition est remplie
                    let action = conditionalCotations[i].action; // L'action c'est le nom du favori à appliquer
                    // L'action secondaire est une fonction à exécuter après avoir cliqué sur le favori.
                    // Par exemple, pour sélectionner le type de paiement "VI" pour les téléconsultations
                    let secondaryAction = conditionalCotations[i].secondaryAction;
                    // keyboard_arrow_right est nécessaire pour matcher le texte complet du favori qui contient ">" devant le nom
                    let targetElement = Array.from(elements).find(el => el.textContent.trim() === 'keyboard_arrow_right' + action);
                    if (targetElement) {
                        // le gestionnaire de clic est sur le div .favorisName dans la page vtt
                        (targetElement.querySelector('.favorisName') || targetElement).click();
                        if (secondaryAction) {
                            secondaryAction();
                        }

                        recordMetrics({ clicks: 1, drags: 1 });
                        console.log('Cotation appliquée:', action);
                        return; // Arrête la fonction après avoir appliqué une cotation
                    } else if (action === 'Défaut') {
                        console.log('Action "Défaut" spécifiée mais non trouvée parmi les éléments.');
                        sendWedaNotifAllTabs({
                            message: "\"cotation par défaut\" n\'est pas désactivé dans les options, mais aucune cotation favorite nommée \"Défaut\" n\'a été trouvé. Vous devez soit ajouter un favori nommé exactement \"Défaut\", soit désactiver l\'option `\"cotation par défaut\" dans les options de Weda-Helper. Vous pouvez également définir DéfautPédia et DéfautALD.",
                            type: 'undefined',
                            icon: 'error_outline'
                        })
                        return; // Arrête la fonction si "Défaut" est spécifié mais non trouvé
                    }
                }
            }

            // Si aucune condition n'est remplie, afficher un message d'erreur
            console.log('Aucune condition remplie pour appliquer une cotation spécifique.');
        });
    }

    // .ActesContainer est présent d'emblée : on applique la cotation dès que les favoris sont rendus
    waitForElement({
        selector: '.ActesContainer .flexRow.favoris',
        justOnce: true,
        callback: function () {
            if (aDefaultCotationHasBeenApplied) return;
            aDefaultCotationHasBeenApplied = true;
            // petit délai pour laisser Angular finir de rendre toute la liste des favoris
            setTimeout(setDefaultValue, 300);
        }
    });
});

/**
 * Clique sur la lecture de la carte vitale puis, si la fenêtre s'ouvre avec le lien
 * "Lire la carte vitale" juste après, clique aussi dessus (attente max ~1 s).
 */
async function clickCarteVitaleEtRelance() {
    clickCarteVitale(); // cf. keyCommands.js
    for (let i = 0; i < 10; i++) {
        await sleep(100);
        const relance = document.querySelector('vtt-lecture-cv a[title="Relance une lecture de la carte vitale"]');
        if (relance) {
            relance.click();
            recordMetrics({ clicks: 1, drags: 1 });
            return;
        }
    }
}

/**
 * Lecture automatique de la carte vitale quand le widget indique "Carte Vitale non lue"
 * (ou une incohérence nom/prénom/date de naissance), puis sélection du patient.
 */
addTweak(vttFseUrl, 'TweakFSECreation', function tweakFSECarteVitaleVtt() {
    if (window.location.href.includes('Buffer=')) {
        console.log('[TweakFSECreation] Buffer mode detected, skipping carte vitale handling');
        return;
    }
    let carteVitaleLue = false;

    async function lireCarteVitale() {
        if (carteVitaleLue) return;
        carteVitaleLue = true;
        await sleep(500); // laisse le temps au système de se stabiliser
        await clickCarteVitaleEtRelance();
        selectPatientFromCV();
    }

    function selectPatientFromCV() {
        const patientNameElement = document.querySelector('[title="Prénom du patient"]');
        if (!patientNameElement) return;
        const specialChars = { 'à': 'a', 'â': 'a', 'ä': 'a', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e', 'î': 'i', 'ï': 'i', 'ô': 'o', 'ö': 'o', 'ù': 'u', 'û': 'u', 'ü': 'u', 'ç': 'c', 'œ': 'oe', 'æ': 'ae', 'ÿ': 'y' };
        const patientName = patientNameElement.textContent
            .replace(/[àâäéèêëîïôöùûüçœæÿ]/g, c => specialChars[c])
            .toUpperCase();
        waitForElement({
            selector: '[class="grid-item pointer"]',
            justOnce: true,
            callback: function (elements) {
                const match = Array.from(elements).find(el => el.textContent.includes(patientName));
                if (match) {
                    match.click();
                    recordMetrics({ clicks: 1, drags: 1 });
                }
            }
        });
    }

    waitForElement({
        selector: 'vtt-lecture-cv-widget span',
        textContent: 'Carte Vitale non lue',
        justOnce: true,
        triggerOnInit: true,
        callback: lireCarteVitale
    });
    waitForElement({
        selector: 'span',
        textContent: 'Le nom, le prénom et/ou la date de naissance sont différents entre les données du bénéficiaire et celles contenues dans le dossier patient Weda.',
        justOnce: true,
        triggerOnInit: true,
        callback: lireCarteVitale
    });
});

/**
 * Boutons FSE dégradée et téléconsultation, ajoutés dans la fenêtre de lecture de la carte vitale
 * (mat-dialog > vtt-lecture-cv), à côté du lien « Lire la carte vitale ».
 * Le clic ferme la fenêtre, ouvre les empreintes (icône fingerprint) puis clique sur « Dégradé » / « Téléconsultation ».
 */
addTweak(vttFseUrl, 'TweakFSECreation', function tweakFSEVariantButtonsVtt() {
    function startFSEsansCV(type) {
        const closeButton = document.querySelector('a[title="Fermer cette fenêtre"]');
        if (closeButton) {
            closeButton.click();
            recordMetrics({ clicks: 1, drags: 1 });
        }
        // Ouvre la définition d'un bénéficiaire via l'icône "Empreintes cartes Vitale"
        const fingerprint = document.querySelector('vtt-empreintes-icon a');
        if (!fingerprint) {
            console.warn('[fse_vtt] icône empreintes introuvable');
            return;
        }
        fingerprint.click();
        recordMetrics({ clicks: 1, drags: 1 });
        // Bouton "Dégradé" / "Téléconsultation" de la fenêtre "Définition d'un bénéficiaire"
        waitForElement({
            selector: 'mat-dialog-container button',
            textContent: type,
            justOnce: true,
            callback: function (elements) {
                setTimeout(function () {
                    elements[0].click();
                    recordMetrics({ clicks: 1, drags: 1 });
                }, 200); // un clic trop précoce semble avoir des effets de bord
                // Puis clique sur le bouton "Adri"
                setTimeout(function () {
                    const adriElement = document.querySelector('img[src="/Images/adri.png"]');
                    if (adriElement) {
                        adriElement.click();
                        recordMetrics({ clicks: 1, drags: 1 });
                    }
                }, 3000);
            }
        });
    }

    waitForElement({
        selector: 'vtt-lecture-cv a[title="Relance une lecture de la carte vitale"]',
        justOnce: false,
        triggerOnInit: true,
        callback: function (elements) {
            const lireCarteVitaleElement = elements[0];
            if (document.getElementById('targetValider') || document.getElementById('targetAnnuler')) return;

            const commonStyle = {
                backgroundColor: 'rgba(0, 0, 0, 0.32)',
                color: 'white',
                border: 'none',
                padding: '8px 16px',
                margin: '0 4px',
                borderRadius: '4px',
                cursor: 'pointer',
                transition: 'background-color 0.3s ease'
            };
            const makeButton = (id, text, type) => {
                const button = document.createElement('button');
                button.id = id;
                button.type = 'button';
                button.classList.add('boutonCustonWH');
                button.textContent = text;
                Object.assign(button.style, commonStyle);
                button.onclick = () => startFSEsansCV(type);
                return button;
            };
            lireCarteVitaleElement.parentNode.insertBefore(makeButton('targetAnnuler', 'FSE Teleconsultation', 'Téléconsultation'), lireCarteVitaleElement);
            lireCarteVitaleElement.parentNode.insertBefore(makeButton('targetValider', 'FSE dégradée', 'Dégradé'), lireCarteVitaleElement);
        }
    });
});

/**
 * Lit automatiquement la carte vitale dès qu'elle est insérée (notification "Vitale insérée"),
 * comme sur la page d'accueil.
 */
addTweak(vttFseUrl, 'autoSelectPatientCV', function () {
    async function isCurrentTabActive() {
        if (!await getOptionPromise('autoSelectPatientCV_OnlyOnActiveTab')) return true;
        try {
            if (!await checkPermission('tabs')) return true;
            const [currentTab, activeTab] = await Promise.all([
                handleTabsFeature({ action: 'getCurrentTab', info: 'Vérification onglet CV' }),
                handleTabsFeature({ action: 'getActiveTab', info: 'Vérification onglet CV' })
            ]);
            return !!currentTab && !!activeTab && currentTab.id === activeTab.id;
        } catch (error) {
            console.error('Erreur vérification onglet actif:', error);
            return true;
        }
    }

    waitForElement({
        selector: 'weda-notification-container ng-component mat-card div p',
        callback: async function (elements) {
            for (const cvElement of elements) {
                if (!cvElement.textContent.includes('Vitale insérée')) continue;
                recordMetrics({ clicks: 1, drags: 1 });
                if (!await isCurrentTabActive()) {
                    console.log('Onglet inactif, je ne clique pas sur la carte vitale');
                    return;
                }
                await clickCarteVitaleEtRelance();
            }
        }
    });
});

// Validation automatique du PDF de la FSE dégradée en SCOR (bouton "Inclure" de la fenêtre d'aperçu, comme dans fse.js)
addTweak(vttFseUrl, 'autoValidateSCOR', function () {
    console.log('Activation de la validation automatique du PDF de la FSE dégradée en SCOR');
    waitForElement({
        selector: '.mat-dialog-actions button.mat-primary',
        textContent: 'Inclure',
        observerId: 'autoValidateSCOR',
        callback: function (elements) {
            // Pas de classe targetValider ici : elle n'est posée qu'ensuite (@see keyCommands.js).
            const includeButton = elements[0];
            // Délai pour qu'Angular ait fini de lier le clic du bouton
            setTimeout(function () {
                sendWedaNotif({
                    message: "PDF de la FSE dégradée en SCOR validée automatiquement. Vous pouvez désactiver cette fonctionnalité si vous le souhaitez dans les options de Weda Helper.",
                    type: 'success',
                    icon: 'check_circle'
                });
                includeButton.click();
                recordMetrics({ clicks: 1, drags: 1 });
            }, 100);
        }
    });
});

// Envoie automatiquement le montant de la FSE au TPE lors de la validation de la FSE
addTweak(vttFseUrl, '!RemoveLocalCompanionTPE', function () {
    waitForElement({
        selector: 'button',
        textContent: 'Sécuriser',
        triggerOnInit: true,
        callback: function (elements) {
            console.log('bouton(s) Sécuriser trouvé(s), j\'ajoute un écouteur de click');
            elements.forEach(button => button.addEventListener('click', tpesender));
        }
    });
});

