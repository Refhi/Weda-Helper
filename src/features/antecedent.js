/**
 * @file antecedent.js
 * @description Fonctionnalités pour la page de gestion des antécédents.
 * Gère les améliorations de l'interface des ATCD :
 * - Tri des ATCD CIM-10 par ordre alphabétique
 * - Réduction du texte des favoris
 * 
 * @requires tweaks.js (addTweak)
 * @requires storage.js (getOption)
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