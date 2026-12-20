/**
 * @file antecedent.js
 * @description Fonctionnalités pour la page de gestion des antécédents.
 * Gère les améliorations de l'interface des ATCD :
 * - Tri des ATCD CIM-10 par ordre alphabétique
 * - Réduction du texte des favoris
 * - Propositions de recherche floue CIM-10 (Fuse.js) pendant la frappe dans le champ de Weda, avec ajout direct de l'ATCD choisi
 * 
 * @requires tweaks.js (addTweak)
 * @requires storage.js (getOption)
 * @requires offscreenBridge.js (rechercherCim10HorsPage), floatingPanelLayout.js (createFloatingWindow), hoverInfoPanel.js (attachHoverInfo)
 * @requires metrics.js (recordMetrics)
 */
addTweak('/FolderMedical/AntecedentForm.aspx', '*sortCIM10', function () {
    // Sort modifierait l'arbre CIM-10 sur lequel s'appuie l'insertion automatique d'antécédents (voir dataInserterATCD.js)
    if (window.frameElement?.id === 'WedaHelperAntecedentIframe') return;

    function addSortCheckBox() {
        let checkbox = document.querySelector('#sort');
        if (!checkbox) {
            getOption('sortCIM10', function (sortCIM10) {
                // Ajoute une checkbox nommée "sort" à côté de '#ContentPlaceHolder1_CheckBoxUserPreferenceShowFavoriCIM10'
                let checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.id = 'sort';
                checkbox.title = 'Weda-Helper : permet de trier les ATCD par ordre alphabétique';
                checkbox.checked = sortCIM10;
                checkbox.style = 'margin-left: 10px;';
                let label = document.createElement('label');
                label.htmlFor = 'sort';
                label.appendChild(document.createTextNode('Sort'));
                label.title = 'Weda-Helper : permet de trier les ATCD par ordre alphabétique';
                let parent = document.querySelector('#ContentPlaceHolder1_CheckBoxUserPreferenceShowFavoriCIM10').parentNode.parentNode;
                parent.appendChild(checkbox);
                parent.appendChild(label);

                // Enregistre la valeur de la checkbox dans le local storage en cas de changement
                checkbox.addEventListener('change', function () {
                    console.log('checkbox changed', checkbox.checked);
                    // Le tri/rechargement ne doit se faire qu'une fois la valeur enregistrée (sortAtcd la relit)
                    chrome.storage.local.set({ 'sortCIM10': checkbox.checked }, function () {
                        if (checkbox.checked) {
                            sortAtcd();
                        } else {
                            let searchButton = document.querySelector('#ContentPlaceHolder1_ButtonFind');
                            searchButton.click();
                        }
                    });
                });
            });
        }
    }

    function addFuseCheckBox() {
        if (document.querySelector('#fuseCim10')) return;
        getOption('fuseCIM10', function (fuseCIM10) {
            const titre = 'Ce moteur de recherche CIM-10 est une tentative de proposer des résultats plus rapides et pertinents que le moteur de Weda. Faites-moi part de vos retours pour l\'améliorer :).';
            let checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = 'fuseCim10';
            checkbox.checked = fuseCIM10;
            checkbox.style = 'margin-left: 10px;';
            let label = document.createElement('label');
            label.htmlFor = 'fuseCim10';
            label.appendChild(document.createTextNode('Recherche WH'));
            let parent = document.querySelector('#ContentPlaceHolder1_CheckBoxUserPreferenceShowFavoriCIM10').parentNode.parentNode;
            parent.appendChild(checkbox);
            parent.appendChild(label);
            attachHoverInfo(checkbox, { content: titre, placement: 'bottom' });
            attachHoverInfo(label, { content: titre, placement: 'bottom' });

            checkbox.addEventListener('change', function () {
                chrome.storage.local.set({ 'fuseCIM10': checkbox.checked });
                if (!checkbox.checked) closeFloatingWindow('wh-fuse-cim10-resultats');
            });
        });
    }

    // Posé par dataInserterATCD.js le temps d'une insertion automatique depuis cette page
    function insertionEnCours() {
        return document.body.dataset.insertionAntecedentEnCours === 'true';
    }

    function sortAtcd() {
        if (insertionEnCours()) return;
        let atcds = document.querySelectorAll('#ContentPlaceHolder1_ArbreCim10UCForm1_TreeViewCim10n0Nodes > table');
        getOption('sortCIM10', function (sortCIM10) {
            if (atcds.length > 0 && sortCIM10) {
                // Supposons que atcds est une NodeList ou un tableau d'éléments DOM
                // et que chaque atcd a un parent commun direct.

                // 1. Sélectionner le parent (supposons que tous les atcds ont le même parent direct)
                const parent = atcds[0].parentNode;
                if (parent.dataset.sorted === 'true') {
                    return;
                }
                // 2. Convertir NodeList en Array si nécessaire
                const atcdsArray = Array.from(atcds);

                // 3. Trier le tableau d'éléments
                atcdsArray.sort(function (a, b) {
                    const libelle = atcd => atcd.querySelector('.cim10-source')?.dataset.libelle || '';
                    return libelle(a).localeCompare(libelle(b));
                });

                // 4. Supprimer les éléments existants du DOM
                atcdsArray.forEach(atcd => parent.removeChild(atcd));

                // 5. Réinsérer les éléments triés
                atcdsArray.forEach(atcd => parent.appendChild(atcd));

                // 6. Ajouter un marqueur au parent pour indiquer que les éléments ont été triés
                parent.dataset.sorted = 'true';
            }
        });
    }

    function shrinkFavText() {
        let element = document.querySelector('[for="ContentPlaceHolder1_CheckBoxUserPreferenceShowFavoriCIM10"]');
        element.innerText = 'Fav.';
    }


    addSortCheckBox();
    addFuseCheckBox();
    shrinkFavText();
    // Ajoute la checkbox à chaque fois que l'arbre CIM10 est mis à jour
    let refractory = false;
    afterMutations({delay: 30,callBackId: 'adding checkbox',preventMultiple: true,
        callback: function() {
            if (refractory) {
            return;
        }
        if (!refractory) {
            refractory = true;
            shrinkFavText();
                    addSortCheckBox();
            addFuseCheckBox();
            sortAtcd();
            setTimeout(function () {
                refractory = false;
            }, 30);
        }
        }
    });
});


/**
 * Raccourcis pour viser une alerte d’antécédent dans x temps
 */
addTweak('/FolderMedical/AntecedentForm.aspx', '*shortcutAntecedentAlert', function () {
    const dateAlerteSelector = '#ContentPlaceHolder1_TextBoxAntecedentDateAlerte';
    waitForElement({
        selector: dateAlerteSelector,
        callback: function () {
            let dateInput = document.querySelector(dateAlerteSelector);
            console.log('[shortcutAntecedentAlert] Antecedent alert date input found', dateInput);

            // Création unique du conteneur rattaché au body — ne déforme pas la mise en page
            const shortcutsContainer = document.createElement('div');
            shortcutsContainer.id = 'antecedent-alert-shortcuts';
            shortcutsContainer.style = 'position: absolute; display: none; flex-direction: row; gap: 10px; z-index: 9999; background: white; padding: 2px; border: 1px solid #ccc; border-radius: 4px;';

            [
                { label: '3m', value: 90 },
                { label: '6m', value: 180 },
                { label: '1a', value: 365 },
                { label: '2a', value: 730 },
                { label: '3a', value: 1095 },
                { label: '5a', value: 1825 }
            ].forEach(shortcut => {
                const button = document.createElement('button');
                button.type = 'button';
                button.title = `[Weda-Helper] Définir la date d'alerte à ${shortcut.label} à partir d'aujourd'hui.`;
                button.className = 'antecedent-alert-shortcut';
                button.innerText = shortcut.label;
                button.addEventListener('mousedown', function (e) {
                    e.preventDefault(); // empêche le blur avant le click
                    const date = new Date();
                    date.setDate(date.getDate() + shortcut.value);
                    const day = String(date.getDate()).padStart(2, '0');
                    const month = String(date.getMonth() + 1).padStart(2, '0');
                    dateInput.value = `${day}/${month}/${date.getFullYear()}`;
                });
                shortcutsContainer.appendChild(button);
            });
            document.body.appendChild(shortcutsContainer);

            dateInput.addEventListener('focus', function () {
                shortcutsContainer.style.display = 'flex';
                requestAnimationFrame(function () {
                    const rect = dateInput.getBoundingClientRect();
                    shortcutsContainer.style.top = (rect.top + window.scrollY - shortcutsContainer.offsetHeight - 4) + 'px';
                    shortcutsContainer.style.left = (rect.left + window.scrollX) + 'px';
                });
            });

            dateInput.addEventListener('blur', function () {
                shortcutsContainer.style.display = 'none';
            });
        }
    });
});

/**
 * Propositions de la recherche floue CIM-10 : la recherche de Weda est peu pertinente, on utilise donc en plus la
 * recherche floue Fuse.js de notre base CIM-10 (exécutée dans l'offpage, voir offscreenBridge.js). Dès que l'utilisateur
 * tape dans le champ de recherche de Weda en mode CIM-10, les résultats les plus probables s'affichent par défaut sur
 * la moitié droite de la zone où Weda affiche les siens, dans une fenêtre flottante (qui s'affichent normalement si
 * la recherche est validée). Activable par la case « Recherche WH », à côté de « Sort ».
 * Le clic sur une proposition lance, via dataInserterATCD.js (insertAntecedent), la recherche de son code dans le
 * champ de Weda puis l'ajout de l'antécédent correspondant.
 */
addTweak('/FolderMedical/AntecedentForm.aspx', '*fuseCIM10', function () {
    // L'insertion automatique pilote elle-même le champ de recherche de Weda (voir dataInserterATCD.js)
    if (window.frameElement?.id === 'WedaHelperAntecedentIframe') return;

    const TITRE_CIM10 = "Recherche d'une pathologie dans la base des CIM10";
    const SELECTEUR_TITRE = '#ContentPlaceHolder1_LabelILTitreRecherche';
    const SELECTEUR_CHAMP_WEDA = "input[name='ctl00$ContentPlaceHolder1$TextBoxFind']";
    const SELECTEUR_PANNEAU_RESULTATS = '#ContentPlaceHolder1_ArbreCim10UCForm1_PanelTreeView';
    const ID_FENETRE = 'wh-fuse-cim10-resultats';

    function modeCim10() {
        return document.querySelector(SELECTEUR_TITRE)?.textContent.trim() === TITRE_CIM10;
    }

    async function suggestions(terme) {
        // Exécutée dans l'offpage (voir offscreenBridge.js) pour ne pas figer la page pendant le calcul
        try {
            return await rechercherCim10HorsPage(terme);
        } catch (e) {
            console.warn('[fuseCIM10] Recherche CIM-10 impossible :', e);
            return [];
        }
    }

    // Fenêtre flottante (position et taille mémorisées), ouverte par défaut sur la moitié droite de la zone où Weda
    // affiche ses résultats. Rattachée au body : le panneau de Weda est reconstruit à chaque postback.
    let fenetre = null; // promesse de { content }, tant que la fenêtre est ouverte

    function ouvrirFenetre() {
        if (fenetre && document.getElementById(ID_FENETRE)) return fenetre;
        const zone = document.querySelector(SELECTEUR_PANNEAU_RESULTATS)?.getBoundingClientRect();
        const haut = Math.max(zone?.top ?? 0, 0);
        fenetre = createFloatingWindow({
            id: ID_FENETRE,
            title: 'Weda-Helper — recherche CIM-10',
            defaultPosition: { right: zone ? Math.max(getViewportWidth() - zone.right, 0) : 0, bottom: 10 },
            defaultSize: { width: zone ? Math.round(zone.width / 2) : '50vw', height: `calc(100vh - ${haut + 10}px)` },
            minWidth: 280,
            onClose: () => { fenetre = null; }
        });
        return fenetre;
    }

    function fermer() {
        closeFloatingWindow(ID_FENETRE);
    }

    async function afficher(resultats, terme) {
        const { content, titleEl } = await ouvrirFenetre();
        content.style.padding = '0';
        content.style.fontFamily = 'Arial';
        content.style.fontSize = '10pt';
        titleEl.textContent = `Recherche CIM-10 : ${terme} (${resultats.length})`;
        content.replaceChildren(...resultats.map(({ code, label }) => {
            const ligne = document.createElement('div');
            ligne.style = 'padding: 4px 8px; cursor: pointer;';
            ligne.textContent = `${label} - (${code})`;
            ligne.addEventListener('mouseenter', () => { ligne.style.background = '#e8f0fe'; });
            ligne.addEventListener('mouseleave', () => { ligne.style.background = ''; });
            ligne.addEventListener('click', function () {
                fermer();
                choisir(code);
            });
            return ligne;
        }));
    }

    // Lance la recherche du code dans le champ de Weda puis l'ajout de l'antécédent via l'inserter
    function choisir(code) {
        console.log('[fuseCIM10] Ajout de l\'antécédent CIM-10', code);
        insertAntecedent({ searchType: 'CIM10', nom: code });
    }

    // Le champ de Weda est reconstruit par les postbacks : écoute déléguée sur le document
    document.addEventListener('input', function (e) {
        if (!e.isTrusted || !e.target.matches?.(SELECTEUR_CHAMP_WEDA) || !modeCim10()) return;
        const champ = e.target;
        getOption('fuseCIM10', async function (actif) {
            if (!actif) return;
            const terme = champ.value.trim();
            if (terme.length < 2) return fermer();
            const resultats = await suggestions(terme);
            if (champ.value.trim() === terme) afficher(resultats, terme); // sinon saisie périmée
        });
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') fermer();
    });
    // Les propositions n'ont plus de sens hors du mode de recherche CIM-10
    afterMutations({delay: 100, callBackId: 'fuse CIM10 fenetre', callback: function () {
        if (!modeCim10()) fermer();
    }});
});
