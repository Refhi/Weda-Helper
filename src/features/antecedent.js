/**
 * @file antecedent.js
 * @description Fonctionnalités pour la page de gestion des antécédents.
 * Gère les améliorations de l'interface des ATCD :
 * - Tri des ATCD CIM-10 par ordre alphabétique
 * - Réduction du texte des favoris
 * - Champ de recherche floue CIM-10 (Fuse.js) en plus de celui de Weda, qui ajoute directement l'ATCD choisi
 * 
 * @requires tweaks.js (addTweak)
 * @requires storage.js (getOption)
 * @requires callableFunctions.js (rechercherCim10)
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
 * Second champ de recherche, en mode CIM-10 : la recherche de Weda est peu pertinente, on utilise donc la recherche
 * floue Fuse.js de notre base CIM-10 (rechercherCim10 de callableFunctions.js). Les résultats les plus probables
 * sont proposés dans une liste ; le clic sur l'un d'eux lance, via dataInserterATCD.js (insertAntecedent), la
 * recherche de son code dans le champ de Weda puis l'ajout de l'antécédent correspondant.
 */
addTweak('/FolderMedical/AntecedentForm.aspx', '*fuseCIM10', function () {
    // L'insertion automatique pilote elle-même le champ de recherche de Weda (voir dataInserterATCD.js)
    if (window.frameElement?.id === 'WedaHelperAntecedentIframe') return;

    const TITRE_CIM10 = "Recherche d'une pathologie dans la base des CIM10";
    const SELECTEUR_TITRE = '#ContentPlaceHolder1_LabelILTitreRecherche';
    const SELECTEUR_CHAMP_WEDA = "input[name='ctl00$ContentPlaceHolder1$TextBoxFind']";
    const SELECTEUR_PANNEAU_RESULTATS = '#ContentPlaceHolder1_ArbreCim10UCForm1_PanelTreeView';
    const ID_CONTENEUR = 'wh-fuse-cim10';
    const ID_LISTE = 'wh-fuse-cim10-resultats';

    function modeCim10() {
        return document.querySelector(SELECTEUR_TITRE)?.textContent.trim() === TITRE_CIM10;
    }

    async function suggestions(terme) {
        const resultats = await rechercherCim10({ terme });
        return Array.isArray(resultats) ? resultats : [];
    }

    function creerChamp() {
        const conteneur = document.createElement('span');
        conteneur.id = ID_CONTENEUR;
        conteneur.style = 'margin-left: 10px; display: inline-block;';

        const champ = document.createElement('input');
        champ.type = 'text';
        champ.autocomplete = 'off';
        champ.placeholder = 'Recherche CIM-10 (Weda-Helper)';
        champ.title = 'Weda-Helper : recherche floue dans la base CIM-10. Cliquez sur un résultat pour l\'ajouter aux antécédents.';

        // Overlay rattaché au body (et non au panneau de résultats de Weda, reconstruit à chaque postback), recouvrant
        // la zone des résultats natifs pour qu'on ne puisse pas confondre les deux recherches.
        const liste = document.createElement('div');
        liste.id = ID_LISTE;
        liste.style = 'display: none; position: fixed; z-index: 9999; overflow-y: auto; background: white; border: 2px solid #4a7ebb; border-radius: 4px; box-shadow: 0 2px 8px rgba(0,0,0,.3); font-family: Arial; font-size: 10pt;';

        function positionner() {
            const zone = (document.querySelector(SELECTEUR_PANNEAU_RESULTATS) || champ).getBoundingClientRect();
            const haut = Math.max(zone.top, champ.getBoundingClientRect().bottom + 4);
            liste.style.top = haut + 'px';
            liste.style.left = zone.left + 'px';
            liste.style.width = Math.max(zone.width, 400) + 'px';
            liste.style.maxHeight = Math.max(window.innerHeight - haut - 10, 150) + 'px';
        }

        function fermer() {
            liste.style.display = 'none';
            liste.replaceChildren();
        }

        function afficher(resultats, terme) {
            const entete = document.createElement('div');
            entete.style = 'padding: 4px 8px; background: #4a7ebb; color: white; font-weight: bold;';
            entete.textContent = `Weda-Helper — recherche CIM-10 : ${terme} (${resultats.length})`;
            liste.replaceChildren(entete, ...resultats.map(({ code, label }) => {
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
            if (!resultats.length) entete.textContent += ' : aucun résultat';
            if (!liste.isConnected) document.body.append(liste);
            liste.style.display = 'block';
            positionner();
        }

        let minuteur = null;
        champ.addEventListener('input', function () {
            clearTimeout(minuteur);
            const terme = champ.value.trim();
            if (terme.length < 2) return fermer();
            minuteur = setTimeout(async function () {
                const resultats = await suggestions(terme);
                if (champ.value.trim() === terme) afficher(resultats, terme); // sinon saisie périmée
            }, 250);
        });
        champ.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') e.preventDefault(); // évite la validation du formulaire Weda
            if (e.key === 'Escape') fermer();
        });
        // Clic ailleurs que sur le champ ou la liste : l'overlay se ferme
        document.addEventListener('mousedown', function (e) {
            if (!liste.contains(e.target) && e.target !== champ) fermer();
        });
        window.addEventListener('resize', () => { if (liste.isConnected && liste.style.display !== 'none') positionner(); });

        conteneur.append(champ);
        return { conteneur, liste };
    }

    // Recherche le code dans le champ de Weda puis ajoute l'antécédent via l'inserter (qui valide la recherche de Weda)
    function choisir(code) {
        console.log('[fuseCIM10] Ajout de l\'antécédent CIM-10', code);
        insertAntecedent({ searchType: 'CIM10', nom: code });
    }

    function ajouterChamp() {
        const champWeda = document.querySelector(SELECTEUR_CHAMP_WEDA);
        const present = document.getElementById(ID_CONTENEUR);
        if (!modeCim10() || !champWeda) {
            present?.remove();
            document.getElementById(ID_LISTE)?.remove();
            return;
        }
        if (present) return;
        document.getElementById(ID_LISTE)?.remove();
        champWeda.insertAdjacentElement('afterend', creerChamp().conteneur);
    }

    ajouterChamp();
    // Le panneau de recherche est reconstruit par Weda (postback) et change selon la modalité de recherche
    afterMutations({delay: 100, callBackId: 'fuse CIM10 search field', callback: ajouterChamp});
});
