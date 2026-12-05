/**
 * Cette partie du data inserter permet de créer/modifier/supprimer des antécédents
 * elle prend pour entrée un json structuré pouvant être libre ou en CIM-10
 * 
 * Elle gère les antécédents en saisie libre, ou en CIM-10.
 * 
 * Elle peut également insérer des ALD,allergie, médicament.
 * 
 * Ne peut être appellée que depuis la page antécédents.
 * Pour un appel depuis n'importe quel autre page, passer par l'appel de fonction dans dataInserter.js
 *
 * @requires floatingPanelLayout.js (fenêtre "Test antécédents" déplaçable et redimensionnable)
 */


// Définition des sélecteurs
const AntecedentFormSelectors = {
    pannelAntecedents: {
        // Panneau global
        panel:              '#ContentPlaceHolder1_PanelModifyAntecedent',
        // Onglet dans lequel l'antécédent est classé (liste à récupérer dans antecedentList pour s'assurer de la bonne classe de chaque onglet)
        onglet:             '#ContentPlaceHolder1_DropDownListOngletByType',

        // Dates au format jj/mm/aaaa
        dateDebut:          '#ContentPlaceHolder1_TextBoxAntecedentDebut',
        dateFin:            '#ContentPlaceHolder1_TextBoxAntecedentFin',
        datePonctuelle:     '#ContentPlaceHolder1_TextBoxAntecedentDatePonctuel',
        dateAlerte:         '#ContentPlaceHolder1_TextBoxAntecedentDateAlerte',

        // Couleur
        couleur: {
            // Contient la couleur sélectionnée, ex. style="width: 60px; background-color: rgb(255, 0, 0); color: rgb(255, 0, 0);"
            input:              '#ContentPlaceHolder1_TextBoxGlossaireCouleur',
            // A cliquer pour ouvrir la palette
            openColorGrid:      '#ContentPlaceHolder1_PanelModifyAntecedent img[alt="Couleur"]',
            // Cases de couleur, ex: <td bgcolor="#0099ff" class="cell_color" onclick="setClr('#0099ff')">
            colorSquares:       '.cell_color',
        },

        // Contenu
        // Le nom est grisé quand la nomenclature est utilisée (ex. CIM-10)
        nom:                '#ContentPlaceHolder1_TextBoxAntecedentNom',
        // Le code CIM-10 associé au nom de l'antécédent, non modifiable directement.
        cim10:              '#ContentPlaceHolder1_LabelAntecedentCIM10',
        // Le commentaire libre, qui peut par exemple contenir un historique, une précision, etc.
        commentaire:        '#ContentPlaceHolder1_TextBoxAntecedentCommentaire',

        // Classification
        // La latéralité de l'antécédent, le plus souvent laissé vacant. 0 = non spécifié, 1 = Droite, 2 = Gauche, 3 = D + G
        lateralite:         '#ContentPlaceHolder1_DropDownListAntecedentLabelLateralite',
        // Permet de définir l'ordre de tri des antécédents, vieux système peu ergonomique, peu fiable. Valeur numérique, plus petit = plus haut dans la liste.
        tri:                '#ContentPlaceHolder1_TextBoxAntecedentTri',
        // DropDown menu permettant de choisir entre Confirmé (1, par défaut), Hypothétique(2), Non confirmé(3), Exclu(4), Désactivé(5)
        validation:         '#ContentPlaceHolder1_DropDownListAntecedentLabelConfirme',
        // Si coché permet d'afficher l'atcd en gras
        isImportant:        '#ContentPlaceHolder1_CheckBoxAntecedentIsImportant',
        // Si coché indique que l'antécédent est familial, et s'affichera dans les dossiers des ayants-droits. A éviter.
        isHeritage:         '#ContentPlaceHolder1_CheckBoxAntecedentIsHeritage',
        // Si coché indique que l'antécédent est privé, non visible par les autres utilisateurs.
        isPrive:            '#ContentPlaceHolder1_CheckBoxAntecedentPrive',
        // Si coché, exclut l'antécédent du VSM
        isExclureVsm:         '#ContentPlaceHolder1_CheckBoxAntecedentExclureVsm',

        // Actions
        // Permet d'ajouter un status - ne pas utiliser
        ajouterStatut:      '#ContentPlaceHolder1_LinkButtonAddAntecedentStatus',
        // Valide les modifications apportées à l'antécédent (via un .click sur le bouton)
        boutonValider:      '#ContentPlaceHolder1_ButtonValid',
        // Supprime l'antécédent (via un .click sur le bouton)
        boutonSupprimer:    '#ContentPlaceHolder1_ButtonDelete',
        // Annule les modifications apportées à l'antécédent (via un .click sur le bouton)
        boutonAnnuler:       '#ContentPlaceHolder1_ButtonCancel',
        // Télécharge un document à joindre à l'antécédent - ne pas utiliser
        boutonTelecharger:  '#ContentPlaceHolder1_ButtonTelecharger',
        // Affiche un message d'erreur si la validation échoue ? Utilitée incertaine.
        messageErreur:      '#ContentPlaceHolder1_LabelErrorMessage',
    },
    searchPanel: {
        // Le champ de recherche commun
        searchInput: "input[name='ctl00$ContentPlaceHolder1$TextBoxFind']",

        // ":has()" cible le parent direct de l'id, car le clic doit être fait sur ce conteneur et non sur l'icône elle-même
        CIM10: "*:has(> #ContentPlaceHolder1_ImageButtonPathologieCIM10)",
        allergieMolecule: "*:has(> #ContentPlaceHolder1_ImageButtonAllergieMolecule)",
        allergiePrinceps: "*:has(> #ContentPlaceHolder1_ImageButtonMedicament)",
        // aldVIDAL: "#ContentPlaceHolder1_ButtonAldVIDAL",
        titreRecherche: "#ContentPlaceHolder1_LabelILTitreRecherche",

        // Résultats de la recherche selon la modalité active
        resultats: {
            // Les résultats CIM-10 sont des <span class="cim10-source" data-code="H40" data-libelle="Glaucome"> glissables vers un onglet.
            // Utilisé uniquement pour attendre l'apparition d'AU MOINS un résultat (voir trouverResultatCim10 pour le choix précis).
            CIM10: '.cim10-source',
            // Racine de l'arbre CIM-10 : son premier nœud "Votre recherche : ..." contient les résultats de la recherche.
            CIM10Arbre: '#ContentPlaceHolder1_ArbreCim10UCForm1_TreeViewCim10',
            // Favoris du cabinet, affichés au-dessus de l'arbre
            CIM10Favoris: '#ContentPlaceHolder1_ArbreCim10UCForm1_PanelFavorisDepot',
            // Les résultats allergie portent un attribut title ("...par rapport à une classe/molécule"), contrairement aux médicaments
            allergieMolecule: '.ap[title]',
            allergiePrinceps: '.ap:not([title])',
            allergiePrincepsValidationButton: '#ContentPlaceHolder1_ButtonValidMolecule',
            // Les résultats ALD portent aussi un attribut title, mais au format "ALD : Code X", ex. <div class="ap" title="ALD : Code 08">DIABETE DE TYPE 1 ET DIABETE DE TYPE 2</div>
            // aldVIDAL: '.ap[title^="ALD"]',            
        }
    },
    antecedentList: {
        // Panneau affichant la liste des antécédents
        panel: '.sca',

        // Selon le mode de recherche, seuls certains onglets sont autorisés.
        // La table entière porte l'attribut title indiquant l'autorisation, ex. <table title="Les éléments resultant de la recherche d'une contre-indications sont autorisés à être lâché sur cet onglet.">...<div title="Type de l'onglet : Pathologies actives" class="sma">ANTÉCÉDENTS MÉDICAUX <span class="smna">[Pathologies actives]</span></div>...</table>
        // Le milieu du titre varie selon la modalité de recherche (contre-indications, molécule, etc.), d'où l'utilisation de ^= et $= pour ignorer cette partie.
        ongletsAutorisés: `table[title^="Les éléments resultant de la recherche d"][title$="sont autorisés à être lâché sur cet onglet."]`,

        // Onglets interdits (ceux qui ne peuvent pas être utilisés dans le mode de recherche actuel, mais tout de même utilisable en atcd libre)
        ongletsInterdits: `table[title^="Les éléments resultant de la recherche d"][title$="ne peuvent pas être lâché sur cet onglet."]`,

        // Bouton pour ajouter un antécédent libre
        boutonAjouterLibre: 'img[title="Ajouter un antécédent (libre)"]',

        // Chaque antécédent/allergie déjà inséré est une table cliquable qui ouvre son panneau de modification
        atcdItem: 'table[onclick^="ModifyAtcd("]'
    }
}

const AntecedentFieldTypes = {
    dropDownMenus: ['onglet', 'validation', 'lateralite'],
    dates:         ['dateDebut', 'dateFin', 'datePonctuelle', 'dateAlerte'],
    text:          ['nom', 'commentaire', 'tri'],
    checkboxes:    ['isImportant', 'isHeritage', 'isPrive', 'isExclureVsm'],
    couleur:       ['couleur'], // traitement spécifique (palette de cellules)
};

const titreRecherche = {
    CIM10: "Recherche d'une pathologie dans la base des CIM10",
    allergieMolecule: "Recherche d'une allergie dans la base des classes et des molécules",
    allergiePrinceps: "Recherche d'un médicament pour définir une allergie ou un traitement chronique",
    // aldVIDAL: "Recherche dans les ALD"
};

// Document courant utilisé par toutes les fonctions internes : soit le document de la page
// (si on est déjà sur AntecedentForm.aspx), soit celui d'une iframe cachée naviguant dessus.
let _atcdDoc = document;
// Iframe cachée en cours d'utilisation (null si on travaille directement sur la page).
let _atcdIframe = null;

/**
 * Masque tout le document des antécédents sauf le panneau de modification (et ses ancêtres).
 * Les éléments sont seulement masqués (display:none), donc le formulaire ASP.NET reste fonctionnel.
 * @returns {() => void} fonction restaurant l'affichage
 */
function isolerPanneauAntecedent() {
    const panneau = _atcdDoc.querySelector(AntecedentFormSelectors.pannelAntecedents.panel);
    const masques = [];
    for (let el = panneau; el && el !== _atcdDoc.body; el = el.parentElement) {
        [...el.parentElement.children].forEach(frere => {
            if (frere !== el && !['SCRIPT', 'STYLE', 'LINK'].includes(frere.tagName)) {
                masques.push([frere, frere.style.display]);
                frere.style.setProperty('display', 'none', 'important');
            }
        });
    }
    return () => masques.forEach(([el, display]) => { el.style.display = display; });
}

/**
 * Met en évidence le bouton attendu et affiche à côté un encart d'explication dans le document des antécédents.
 * @returns {() => void} fonction retirant l'encart et la mise en évidence
 */
function afficherConsigneValidation(attendu, consigne) {
    const sel = AntecedentFormSelectors.pannelAntecedents;
    const bouton = _atcdDoc.querySelector(attendu === 'supprimer' ? sel.boutonSupprimer : sel.boutonValider);
    if (!bouton || !consigne) return () => {};

    const ancienOutline = bouton.style.outline;
    const ancienOffset = bouton.style.outlineOffset;
    bouton.style.outline = '3px solid #e67e00';
    bouton.style.outlineOffset = '2px';

    const encart = _atcdDoc.createElement('div');
    encart.id = 'WedaHelperConsigneValidation';
    encart.textContent = consigne;
    Object.assign(encart.style, {
        position: 'absolute', zIndex: '100000', maxWidth: '280px', padding: '8px 10px',
        background: '#fff3cd', color: '#333', border: '2px solid #e67e00', borderRadius: '6px',
        font: '13px/1.35 sans-serif', boxShadow: '0 2px 8px rgba(0,0,0,0.3)', whiteSpace: 'pre-line'
    });
    _atcdDoc.body.appendChild(encart);

    const win = _atcdDoc.defaultView;
    const positionner = () => {
        const r = bouton.getBoundingClientRect();
        const largeur = encart.offsetWidth;
        // Sous le bouton, aligné sur son bord droit sans dépasser de la fenêtre.
        const gauche = Math.min(Math.max(4, r.right - largeur), Math.max(4, win.innerWidth - largeur - 4));
        encart.style.left = `${gauche + win.scrollX}px`;
        encart.style.top = `${r.bottom + win.scrollY + 8}px`;
    };
    positionner();
    bouton.scrollIntoView?.({ block: 'center' });
    const timer = win.setInterval(positionner, 300);

    return () => {
        win.clearInterval(timer);
        encart.remove();
        bouton.style.outline = ancienOutline;
        bouton.style.outlineOffset = ancienOffset;
    };
}

/**
 * Grise tout le document des antécédents (griseur universel) et place le panneau de modification juste devant.
 * @returns {() => void} fonction retirant le griseur et restaurant le style du panneau
 */
function griserToutSaufPanneau() {
    const panneau = _atcdDoc.querySelector(AntecedentFormSelectors.pannelAntecedents.panel);
    const griseur = _atcdDoc.createElement('div');
    griseur.id = 'WedaHelperGriseur';
    Object.assign(griseur.style, {
        position: 'fixed', top: '0', left: '0', width: '100vw', height: '100vh',
        zIndex: '99998', background: 'rgba(0,0,0,0.55)'
    });
    _atcdDoc.body.appendChild(griseur);

    const ancienPosition = panneau?.style.position;
    const ancienZIndex = panneau?.style.zIndex;
    if (panneau) {
        // z-index n'agit que sur un élément positionné
        if (_atcdDoc.defaultView.getComputedStyle(panneau).position === 'static') panneau.style.position = 'relative';
        panneau.style.zIndex = '99999';
        panneau.scrollIntoView?.({ block: 'center' });
    }

    return () => {
        griseur.remove();
        if (panneau) {
            panneau.style.position = ancienPosition;
            panneau.style.zIndex = ancienZIndex;
        }
    };
}

/**
 * Laisse l'utilisateur valider lui-même le panneau d'antécédent ouvert : l'iframe est affichée à l'écran,
 * puis on attend la disparition du panneau en notant le dernier bouton cliqué (valider/supprimer/annuler).
 * @param {{attendu: 'valider'|'supprimer', consigne: string, timeoutMs?: number}} options
 *   attendu : bouton que l'utilisateur doit cliquer ; il est mis en évidence et accompagné d'un encart contenant la consigne.
 *   timeoutMs : au-delà, le panneau est annulé
 * @returns {Promise<'valider'|'supprimer'|'annuler'>}
 */
async function attendreValidationUtilisateur({ attendu, consigne, timeoutMs = 10 * 60 * 1000 } = {}) {
    const sel = AntecedentFormSelectors.pannelAntecedents;
    let action = null;
    [[sel.boutonValider, 'valider'], [sel.boutonSupprimer, 'supprimer'], [sel.boutonAnnuler, 'annuler']]
        .forEach(([selecteur, nom]) => {
            _atcdDoc.querySelector(selecteur)?.addEventListener('click', () => { action = nom; }, { capture: true });
        });

    const styleInitial = _atcdIframe?.style.cssText;
    if (_atcdIframe) {
        // Iframe transparente couvrant toute la fenêtre : seul le panneau y reste visible (voir isolerPanneauAntecedent).
        Object.assign(_atcdIframe.style, {
            display: 'block', position: 'fixed', top: '0', left: '0', width: '100vw', height: '100vh',
            zIndex: '999999', opacity: '1', pointerEvents: 'auto', border: 'none', background: 'transparent'
        });
        _atcdDoc.documentElement.style.background = 'transparent';
        _atcdDoc.body.style.background = 'transparent';
    }
    const restaurerAffichage = _atcdIframe ? isolerPanneauAntecedent() : () => {};
    const retirerGriseur = griserToutSaufPanneau();
    const retirerConsigne = afficherConsigneValidation(attendu, consigne);
    try {
        const panneauOuvert = () => {
            const el = _atcdDoc.querySelector(sel.panel);
            return !!el && getComputedStyle(el).display !== 'none';
        };
        const debut = Date.now();
        while (panneauOuvert()) {
            if (Date.now() - debut > timeoutMs) {
                _atcdDoc.querySelector(sel.boutonAnnuler)?.click();
                return 'annuler';
            }
            await sleep(200);
        }
        return action || 'annuler';
    } finally {
        retirerConsigne();
        retirerGriseur();
        restaurerAffichage();
        if (_atcdIframe) _atcdIframe.style.cssText = styleInitial;
    }
}

/**
 * Exécute fn() dans le contexte du formulaire antécédents : si la page courante n'est pas
 * AntecedentForm.aspx, ouvre une iframe cachée dessus (pour le patient courant) et fait pointer
 * _atcdDoc sur son document le temps de l'exécution, avant de nettoyer.
 * @param {() => Promise<*>} fn
 * @param {{debug?: boolean, patientId?: string|number|null}} [options] patientId : patient ciblé si l'URL n'en contient pas
 */
async function withAntecedentContext(fn, { debug = false, patientId = null } = {}) {
    const onAntecedentPage = window.location.pathname.includes('/FolderMedical/AntecedentForm.aspx');
    if (onAntecedentPage) {
        _atcdDoc = document;
        _atcdIframe = null;
        memoriserOngletsAntecedents();
        // Inhibe le Trim/Sort de Weda-Helper (features/antecedent.js) qui modifieraient les résultats de recherche manipulés
        document.body.dataset.insertionAntecedentEnCours = 'true';
        try {
            return await fn();
        } finally {
            delete document.body.dataset.insertionAntecedentEnCours;
        }
    }

    let iframe = null;
    // Une iframe laissée ouverte par un appel précédent (debug) est remplacée
    fermerIframeAntecedentDebug();
    try {
        const url = await getCurrentPatientPageUrl('/FolderMedical/AntecedentForm.aspx', patientId);
        iframe = await createHiddenIframe(url, debug, 'WedaHelperAntecedentIframe');
        // Avec display:none la page n'a aucune mise en page : le glisser-déposer maison de Weda (zones d'accueil
        // .gd-zone-possible) ne fonctionne alors pas. L'iframe garde donc une vraie taille, mais reste invisible.
        if (!debug) {
            Object.assign(iframe.style, {
                display: 'block', position: 'fixed', top: '0', left: '0', width: '96vw', height: '96vh',
                opacity: '0', pointerEvents: 'none', zIndex: '-1', border: 'none'
            });
            iframe.setAttribute('aria-hidden', 'true');
        }
        const getDoc = () => iframe.contentDocument || iframe.contentWindow?.document;
        await waitForElementInDocument(getDoc, AntecedentFormSelectors.antecedentList.panel, 12000, 100);
        _atcdDoc = getDoc();
        _atcdIframe = iframe;
        memoriserOngletsAntecedents();
        return await fn();
    } finally {
        _atcdDoc = document;
        _atcdIframe = null;
        if (iframe && !debug) {
            iframe.remove();
        } else if (iframe) {
            ajouterBoutonFermetureIframe(iframe);
        }
    }
}

/** Ferme l'iframe maintenue ouverte (mode debug) ainsi que son bouton de fermeture. */
function fermerIframeAntecedentDebug() {
    document.getElementById('WedaHelperAntecedentIframe')?.remove();
    document.getElementById('WedaHelperAntecedentIframeFermer')?.remove();
}

/** Ajoute un bouton permettant de fermer l'iframe maintenue ouverte (mode debug). */
function ajouterBoutonFermetureIframe(iframe) {
    const bouton = document.createElement('button');
    bouton.id = 'WedaHelperAntecedentIframeFermer';
    bouton.textContent = "Fermer l'iframe";
    Object.assign(bouton.style, { position: 'fixed', top: '2vh', right: '3vw', zIndex: '1000000' });
    bouton.addEventListener('click', fermerIframeAntecedentDebug);
    iframe.after(bouton);
}

/**
 * Fonction pour insérer un antécédent. Prend en paramètre un objet avec les même données
 * que les sélecteurs définis dans l'objet ci-dessus.
 * Peut être appelée depuis n'importe quelle page (voir withAntecedentContext).
 * @param {*} data
 * @param {{debug?: boolean}} [options]
 */
async function insertAntecedent(data = {}, options = {}) {
    return withAntecedentContext(() => _insertAntecedent(data), options);
}

/**
 * @param {*} data
 * @param {{avantRemplissage?: (data: object) => void}} [hooks] avantRemplissage est appelé une fois le panneau ouvert,
 *   avant son remplissage, et peut ajuster data en fonction de l'état du panneau.
 */
async function _insertAntecedent(data = {}, hooks = {}) {
    // Exemple d'objet data attendu :
    // {
    //     searchType: "CIM10" | "allergieMolecule" | "allergiePrinceps",
    //     onglet: "Choléra",
    //     date...: "2024-06-05",
    //     couleur: "#0099ff",
    //     commentaire: "valeur"
    //     autres issus de la partie classification
    // }
    // mais étonnament on peut créer un antécédent libre sans fournir aucun champ.
    
    if (!data.searchType) {
        // Aucune modalité de recherche n'est spécifiée, on crée donc un antécédent libre.
        
        // Si aucun onglet n'est spécifié dans les données, on prend le premier onglet autorisé.
        const ongletCible = trouverOnglet(ongletsPossibles(), data.onglet, data.searchType);
        
        // On cliques sur le bouton d'ajout d'antécédent libre.
        if (ongletCible && ongletCible.freeAtcdButton) {
            ongletCible.freeAtcdButton.click(); // Ouvre un panneau vide
        }

    } else {
        if (!data.nom) {
            console.warn("[dataInserterATCD] Aucun nom fourni pour la recherche.");
            return { success: false, message: "Aucun nom fourni pour la recherche." };
        }
        // Si le champ searchType est présent, on va utiliser le module de recherche d'atcd.
        
        await ensureProperSearchType(data.searchType);

        // On considère que la bonne modalité de recherche est maintenant sélectionnée.
        // Pour searchType="CIM10", data.nom doit être le code exact (ex. "J18.9"), déjà choisi en amont
        // par l'IA via le tool rechercherCim10 (voir callableFunctions.js).
        const searchInput = _atcdDoc.querySelector(AntecedentFormSelectors.searchPanel.searchInput);
        const toSearch = data.nom;
        if (searchInput) searchInput.value = toSearch;
        searchInput.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(300); // Attend que les résultats de recherche se mettent à jour

        // Ensuite on doit sélectionner le premier résultat de la recherche et
        // l'envoyer vers l'onglet correspondant.
        const ongletCible = trouverOnglet(ongletsPossibles(), data.onglet, data.searchType);
        const resultatSelectionne = await selectionnerPremierResultatRecherche(data.searchType, ongletCible, toSearch);
        console.log("[dataInserterATCD] Résultat sélectionné :", resultatSelectionne);

        // Pour CIM10, l'absence de résultat "Vos favoris"/"Votre recherche" pertinent est un échec franc :
        // on n'a jamais le droit de retomber sur un chapitre/bloc générique sans rapport avec le terme cherché.
        if (data.searchType === "CIM10" && !resultatSelectionne) {
            return { success: false, message: `Aucun résultat pertinent (favoris/recherche) trouvé pour le code CIM-10 "${toSearch}".` };
        }

        // Allergie introuvable dans la base : repli sur un antécédent libre (même nom, même onglet demandé).
        const estAllergie = data.searchType === "allergieMolecule" || data.searchType === "allergiePrinceps";
        if (estAllergie && !resultatSelectionne) {
            console.warn(`[dataInserterATCD] Aucun résultat pour l'allergie "${toSearch}" : repli sur un antécédent libre.`);
            const { searchType, ...donneesLibres } = data;
            const resultatLibre = await _insertAntecedent(donneesLibres, hooks);
            return resultatLibre.success
                ? { ...resultatLibre, message: `"${toSearch}" introuvable dans la base des allergies : ajouté comme antécédent libre.` }
                : resultatLibre;
        }

        // Dans le cas où une recherche de medicament a été effectuée, et que le princeps contiens
        // plusieurs molécules, il faut pouvoir valider le panneau.
        waitForElementInDocument(() => _atcdDoc, AntecedentFormSelectors.searchPanel.resultats.allergiePrincepsValidationButton, 300)
        .then(() => {
            console.log("[dataInserterATCD] Panneau de validation des molécules affiché.");
            _atcdDoc.querySelector(AntecedentFormSelectors.searchPanel.resultats.allergiePrincepsValidationButton)?.click();
        })
        .catch(() => console.log("[dataInserterATCD] Pas de panneau de validation des molécules (cas normal hors médicament à plusieurs molécules)."));

        // Dans le cas d'une allergie, le panneau ne s'ouvre pas automatiquement...
        if (data.searchType === "allergieMolecule" || data.searchType === "allergiePrinceps") {
            console.log("[dataInserterATCD] Ouverture du panneau de l'antécédent ciblé.", resultatSelectionne);
            ouvrirPanneauAntecedent(resultatSelectionne);
        }

        // Enfin, nous sommes dans un cas où le nom est automatique et géré par Weda. On le retire de data pour ne pas l'écraser.
        delete data.nom;
    }

    // Suppression des données d'onglet, car on considère qu'on a du déclencher avec le bon appuis.
    delete data.onglet;



    // À ce stade, le panneau de l'antécédent ciblé devrait être ouvert et prêt à être rempli.
    // on attend son ouverture
    await waitForElementInDocument(() => _atcdDoc, AntecedentFormSelectors.pannelAntecedents.panel, 3000) // Sur les connexions lentes, 3 sec n'est pas de trop
    .catch(err => console.error("[dataInserterATCD] Erreur lors de l'attente du panneau des antécédents :", err));

    hooks.avantRemplissage?.(data);
    remplirPaneauAntecedent(data);

    // Validation par l'utilisateur lui-même : le panneau est affiché et on attend son choix.
    const choix = await attendreValidationUtilisateur({
        attendu: 'valider',
        consigne: "Weda-Helper a préparé ou modifié cet d'antécédent demandé.\nVérifiez-le, puis cliquez sur « Valider » pour l'enregistrer.\nPour abandonner, cliquez sur « Annuler » (ou « Supprimer » si indisponible)."
    });
    if (choix !== 'valider') return { success: false, message: "Ajout annulé par l'utilisateur." };
    return { success: true };
}

/**
 * Modifie un antécédent déjà existant, retrouvé par son nom (comme pour l'ajout d'une allergie).
 * Prépare les modifications puis attend le choix de l'utilisateur sur le panneau affiché.
 * Peut être appelée depuis n'importe quelle page (voir withAntecedentContext).
 * @param {string} nomCible nom (de préférence exact, casse ignorée) de l'antécédent à modifier
 * @param {object} data mêmes champs que insertAntecedent, uniquement ceux fournis seront modifiés
 * @param {{debug?: boolean, codifie?: boolean}} [options] codifie : true/false pour ne cibler que les antécédents codifiés (CIM-10)/libres
 */
async function modifierAntecedent(nomCible, data = {}, options = {}) {
    return withAntecedentContext(() => _modifierAntecedent(nomCible, data, options), options);
}

async function _modifierAntecedent(nomCible, data = {}, { codifie } = {}) {
    const item = await ouvrirPanneauAntecedent(nomCible, { codifie });
    if (!item && codifie !== undefined) return { success: false, message: messageAntecedentIntrouvable(nomCible, codifie) };
    await waitForElementInDocument(() => _atcdDoc, AntecedentFormSelectors.pannelAntecedents.panel, 3000)
    .catch(err => console.error("[dataInserterATCD] Erreur lors de l'attente du panneau des antécédents :", err));

    remplirPaneauAntecedent(data);

    const choix = await attendreValidationUtilisateur({
        attendu: 'valider',
        consigne: "Weda-Helper a préparé les modifications de cet antécédent.\nVérifiez-les, puis cliquez sur « Valider » pour les enregistrer.\nPour abandonner, cliquez sur « Annuler » (ou « Supprimer » si indisponible)."
    });
    if (choix !== 'valider') return { success: false, message: "Modification annulée par l'utilisateur." };
    return { success: true };
}

/**
 * Supprime un antécédent déjà existant, retrouvé par son nom.
 * Affiche le panneau de l'antécédent : l'utilisateur doit lui-même cliquer sur Supprimer.
 * Peut être appelée depuis n'importe quelle page (voir withAntecedentContext).
 * @param {string} nomCible nom (de préférence exact, casse ignorée) de l'antécédent à supprimer
 * @param {{debug?: boolean, codifie?: boolean}} [options] codifie : true/false pour ne cibler que les antécédents codifiés (CIM-10)/libres
 */
async function supprimerAntecedent(nomCible, options = {}) {
    return withAntecedentContext(() => _supprimerAntecedent(nomCible, options), options);
}

async function _supprimerAntecedent(nomCible, { codifie } = {}) {
    const item = await ouvrirPanneauAntecedent(nomCible, { codifie });
    if (!item && codifie !== undefined) return { success: false, message: messageAntecedentIntrouvable(nomCible, codifie) };
    await waitForElementInDocument(() => _atcdDoc, AntecedentFormSelectors.pannelAntecedents.panel, 3000)
    .catch(err => console.error("[dataInserterATCD] Erreur lors de l'attente du panneau des antécédents :", err));

    const avant = lireEtatPanneauAntecedent();
    if (!avant.nom) {
        return { success: false, message: `Aucun antécédent trouvé pour "${nomCible}".` };
    }

    // Le panneau est affiché : c'est l'utilisateur qui clique sur Supprimer (et confirme) ou Annuler.
    const choix = await attendreValidationUtilisateur({
        attendu: 'supprimer',
        consigne: `Weda-Helper a préparé la suppression de l'antécédent demandé.\nCliquez sur « Supprimer » puis confirmez pour le supprimer définitivement.\nPour conserver l'antécédent, cliquez sur « Annuler ».`
    });
    if (choix !== 'supprimer') return { success: false, message: "Suppression annulée par l'utilisateur." };
    return { success: true };
}

/**
 * Exécute une liste d'opérations (ajout/modification/suppression) sur les antécédents en réutilisant le
 * même contexte (même iframe cachée le cas échéant), au lieu d'en rouvrir une par opération.
 * Peut être appelée depuis n'importe quelle page (voir withAntecedentContext).
 * @param {Array<{action: 'ajouter'|'modifier'|'supprimer'|'convertirCim10', nomCible?: string, codifie?: boolean, data?: object}>} operations
 * @param {{debug?: boolean}} [options]
 * @returns {Promise<Array<object>>} un résultat par opération, dans le même ordre
 */
async function traiterAntecedentsBatch(operations = [], options = {}) {
    return withAntecedentContext(() => _traiterAntecedentsBatch(operations), options);
}

async function _traiterAntecedentsBatch(operations = []) {
    const resultats = [];
    for (const operation of operations) {
        const { action, nomCible, codifie, data = {} } = operation || {};
        try {
            let resultat;
            switch (action) {
                case 'ajouter':
                    resultat = await _insertAntecedent({ ...data });
                    break;
                case 'modifier':
                    resultat = await _modifierAntecedent(nomCible, { ...data }, { codifie });
                    break;
                case 'supprimer':
                    resultat = await _supprimerAntecedent(nomCible, { codifie });
                    break;
                case 'convertirCim10':
                    resultat = await _convertirAntecedentEnCim10(nomCible, { ...data });
                    break;
                default:
                    resultat = { success: false, message: `Action inconnue : "${action}" (attendu 'ajouter', 'modifier', 'supprimer' ou 'convertirCim10').` };
            }
            resultats.push({ action, nomCible, ...resultat });
        } catch (e) {
            console.error("[dataInserterATCD] Erreur lors d'une opération du batch :", operation, e);
            resultats.push({ action, nomCible, success: false, message: `Erreur : ${e.message || e}` });
        }
        // Laisse le postback ASP.NET déclenché par l'opération précédente se terminer avant d'enchaîner.
        await attendreStabilisationPage();
    }
    return resultats;
}

/**
 * Attend que l'indicateur de chargement ASP.NET (UpdateProgress) soit masqué depuis au moins `stableMs`,
 * pour éviter d'enchaîner une opération pendant qu'un postback est encore en cours.
 * @param {number} [stableMs] durée minimale (ms) pendant laquelle l'indicateur doit rester masqué
 * @param {number} [timeoutMs] délai maximal d'attente avant d'abandonner
 */
async function attendreStabilisationPage(stableMs = 300, timeoutMs = 10000) {
    const selector = '#ContentPlaceHolder1_UpdateProgress1';
    const debut = Date.now();
    let masqueDepuis = null;
    while (Date.now() - debut < timeoutMs) {
        const element = _atcdDoc.querySelector(selector);
        const estMasque = !element || element.style.display === 'none' || element.offsetParent === null;
        if (estMasque) {
            if (masqueDepuis === null) masqueDepuis = Date.now();
            if (Date.now() - masqueDepuis >= stableMs) return;
        } else {
            masqueDepuis = null;
        }
        await sleep(20);
    }
    console.warn("[dataInserterATCD] Timeout en attendant la stabilisation de la page (UpdateProgress toujours visible).");
}

/**
 * Lit l'état actuel des champs du panneau d'antécédent ouvert, pour comparaison avant/après.
 */
function lireEtatPanneauAntecedent() {
    const sel = AntecedentFormSelectors.pannelAntecedents;
    const etat = {};

    [...AntecedentFieldTypes.dropDownMenus, ...AntecedentFieldTypes.dates, ...AntecedentFieldTypes.text].forEach(champ => {
        const element = _atcdDoc.querySelector(sel[champ]);
        if (element) etat[champ] = element.value;
    });

    AntecedentFieldTypes.checkboxes.forEach(champ => {
        const element = _atcdDoc.querySelector(sel[champ]);
        if (element) etat[champ] = element.checked;
    });

    return etat;
}

//----------------------------------------------------------------------------------------
// Fonctions support
//----------------------------------------------------------------------------------------
/**
 * Clique sur l'antécédent/allergie de la liste correspondant au texte fourni, pour ouvrir son panneau de modification.
 * On cherche d'abord une correspondance stricte (égalité, en ignorant la casse et les espaces superflus) :
 * "pneumonie" vise donc l'antécédent "Pneumonie" plutôt que "Pneumonie due à xxx".
 * Si rien n'est trouvé, on retombe sur une correspondance souple sur le premier mot du texte recherché,
 * car le texte affiché peut être tronqué ou écrit différemment (ex. "gel transderm" vs "Gel transdermique Récip").
 */
async function ouvrirPanneauAntecedent(titre, { codifie } = {}) {
    // On commence par vérifier que le titre est valide.
    if (!titre) return null;
    const normaliser = t => (t || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const cible = normaliser(titre);
    if (!cible) return null;
    const premierMot = cible.split(' ')[0];

    const correspondanceStricte = el =>
        normaliser(el.textContent) === cible ||
        Array.from(el.querySelectorAll('*')).some(sub => normaliser(sub.textContent) === cible);
    const correspondanceSouple = el => normaliser(el.textContent).includes(premierMot);
    // codifie (true/false) restreint la recherche aux antécédents codifiés (CIM-10) ou libres ; undefined = tous.
    const chercher = critere => Array.from(_atcdDoc.querySelectorAll(AntecedentFormSelectors.antecedentList.atcdItem))
        .filter(el => codifie === undefined || estAntecedentCodifie(el) === codifie)
        .find(critere);

    // La liste peut ne pas être encore à jour : on laisse sa chance à la correspondance stricte avant de relâcher le critère.
    let counter = 0;
    let item = null;
    while (!item && counter < 50) {
        item = chercher(correspondanceStricte);
        if (!item) {
            await sleep(10);
            counter++;
        }
    }
    if (!item) item = chercher(correspondanceSouple);

    console.log("[dataInserterATCD] Item trouvé pour ouverture du panneau :", item);
    if (item) item.click();
    return item;
}

/** Indique si un antécédent de la liste est codifié, via la méthode centrale estAntecedentLibre (dataScrapper). */
function estAntecedentCodifie(item) {
    return !estAntecedentLibre(item);
}

function messageAntecedentIntrouvable(nomCible, codifie) {
    return `Aucun antécédent ${codifie ? 'codifié (CIM-10)' : 'libre (non codifié)'} trouvé pour "${nomCible}".`;
}

/**
 * vérifie que la modalité de recherche sélectionnée est correcte.
 */
async function ensureProperSearchType(searchType) {
    const expectedTitle = titreRecherche[searchType];

    async function awaitProperTitle() {
        const titleSelector = AntecedentFormSelectors.searchPanel.titreRecherche;
        let counter = 0;
        while (_atcdDoc.querySelector(titleSelector) !== null && !currentTitleIsCorrect(expectedTitle)) {
            counter++;
            if (counter > 50) {
                console.error("[dataInserterATCD] Timeout lors de l'attente du titre de recherche correct :", expectedTitle);
                break;
            }
            await sleep(10);
        }
        console.log("[dataInserterATCD] Titre de recherche correct :", getCurrentTitle());
    }

    function getCurrentTitle() {
        const titreRechercheElement = _atcdDoc.querySelector(AntecedentFormSelectors.searchPanel.titreRecherche);
        return titreRechercheElement ? titreRechercheElement.textContent.trim() : "";
    }

    function currentTitleIsCorrect(expectedTitle) {
        return getCurrentTitle() === expectedTitle;
    }

    console.log("[dataInserterATCD] Vérification de la modalité de recherche :", searchType);
    
    if (!currentTitleIsCorrect(expectedTitle)) {
        console.log("[dataInserterATCD] Modalité de recherche actuelle incorrecte, correction en cours...");
        const searchButton = _atcdDoc.querySelector(AntecedentFormSelectors.searchPanel[searchType]);
        console.log("[dataInserterATCD] Bouton de recherche à cliquer :", searchButton);
        if (searchButton) searchButton.click();
    }

    await awaitProperTitle();
}

/**
 * Choisit le meilleur résultat de la recherche CIM-10. Les résultats sont des <span class="cim10-source"
 * data-code="H40" data-libelle="Glaucome"> présents à deux endroits : les "Favoris du cabinet" et le nœud
 * "Votre recherche : ..." de l'arbre. Seuls ces deux emplacements sont pertinents : les autres nœuds de l'arbre
 * (chapitres/blocs CIM-10 génériques, affichés quand aucune recherche n'est active) ne doivent JAMAIS être choisis
 * automatiquement, sous peine de sélectionner un diagnostic sans rapport avec la recherche.
 * Ordre de préférence : correspondance exacte du code recherché (favoris ou recherche), puis premier résultat de la recherche.
 * @param {string} terme texte recherché (idéalement le code CIM-10 exact)
 * @returns {Element|null} le <span class="cim10-source"> choisi, ou null si aucun résultat pertinent n'est présent.
 */
function trouverResultatCim10(terme) {
    const sel = AntecedentFormSelectors.searchPanel.resultats;
    const sourcesCim10 = conteneur => conteneur ? Array.from(conteneur.querySelectorAll(sel.CIM10)) : [];

    // Le nœud "Votre recherche" est la table d'en-tête portant .cim10-recherche-active, suivie de son <div id="...Nodes">.
    const enTeteRecherche = _atcdDoc.querySelector(`${sel.CIM10Arbre} .cim10-recherche-active`)?.closest('table');
    const noeudsRecherche = enTeteRecherche?.nextElementSibling?.id?.endsWith('Nodes') ? enTeteRecherche.nextElementSibling : null;
    const resultatsRecherche = sourcesCim10(noeudsRecherche);
    const favoris = sourcesCim10(_atcdDoc.querySelector(sel.CIM10Favoris));

    const codeCherche = (terme || '').trim().toUpperCase();
    const memeCode = el => (el.dataset.code || '').trim().toUpperCase() === codeCherche;
    const choisi = [...resultatsRecherche, ...favoris].find(memeCode) || resultatsRecherche[0];

    console.log("[dataInserterATCD] Résultats CIM-10 :", resultatsRecherche.map(el => el.dataset.code), "favoris :", favoris.map(el => el.dataset.code), "→ retenu :", choisi?.dataset.code || "(aucun, échec)");
    return choisi || null;
}

/**
 * Attend que l'arbre CIM-10 affiche les résultats de la recherche demandée (en-tête "Votre recherche : <terme>"),
 * pour ne pas sélectionner un résultat périmé issu de la recherche précédente.
 */
async function attendreResultatsRechercheCim10(terme, timeoutMs = 3000) {
    const cible = (terme || '').trim().toLowerCase();
    const debut = Date.now();
    while (Date.now() - debut < timeoutMs) {
        const affiche = _atcdDoc.querySelector(`${AntecedentFormSelectors.searchPanel.resultats.CIM10Arbre} .cim10-recherche-active i`);
        if (affiche && affiche.textContent.trim().toLowerCase() === cible) return;
        await sleep(50);
    }
    console.warn("[dataInserterATCD] Résultats de la recherche CIM-10 non confirmés pour :", terme);
}

/**
 * Simule le glisser-déposer maison de Weda (évènements pointeur, pas HTML5) d'un résultat de recherche vers un onglet :
 * 1. pointerdown sur la poignée du résultat, suivi d'un minimum de mouvement, qui fait apparaître les zones d'accueil
 *    (classe .gd-zone-possible sur les .fam autorisés) ;
 * 2. le pointeur est "téléporté" au centre de la zone visée (il doit la survoler pour que le dépôt soit pris en compte) ;
 * 3. pointerup sur la zone.
 * @param {Element} source résultat de recherche glissé (sa poignée .gd-depot-poignee est saisie, à défaut lui-même)
 * @param {Element} zone conteneur .fam de l'onglet visé
 * @returns {Promise<boolean>} false si la zone n'est jamais devenue une zone d'accueil (le glissement est alors abandonné)
 */
async function glisserDeposer(source, zone, timeoutMs = 2000) {
    const win = _atcdDoc.defaultView;
    const pointer = (cible, type, x, y, buttons) => cible.dispatchEvent(
        new win.PointerEvent('pointer' + type, { bubbles: true, buttons, clientX: x, clientY: y }));

    const poignee = source.querySelector('.gd-depot-poignee') || source;
    pointer(poignee, 'down', 0, 0, 1);
    const r = poignee.getBoundingClientRect();
    pointer(poignee, 'move', r.left, r.top, 1); // Mouvement minimal : sans lui les zones d'accueil n'apparaissent pas

    const debut = Date.now();
    while (!zone.classList.contains('gd-zone-possible')) {
        if (Date.now() - debut > timeoutMs) {
            pointer(poignee, 'up', r.left, r.top, 0); // Relâche la poignée pour ne pas laisser un glissement en cours
            return false;
        }
        await sleep(50);
    }

    // La zone doit être visible pour que le pointeur puisse la survoler.
    zone.scrollIntoView?.({ block: 'center' });
    await sleep(50);
    const z = zone.getBoundingClientRect();
    const x = z.left + z.width / 2, y = z.top + z.height / 2;
    pointer(zone, 'move', x, y, 1);
    await sleep(50);
    pointer(zone, 'up', x, y, 0);
    return true;
}

/**
 * Selectionne l'antécédent présent dans les résultats de la recherche CIM-10, allergie ou médicament,
 * puis le fait glisser sur l'onglet visé, ce qui ouvre le panneau de l'antécédent.
 * @param {string} searchType "CIM10" | "allergieMolecule" | "allergiePrinceps"
 * @param {object} onglet onglet cible (issu de ongletsPossibles()), dont la propriété zoneDepot reçoit le dépôt
 * @param {string} terme texte recherché (pour CIM10, le code exact)
 * @param {number} timeoutMs délai maximal d'attente d'un résultat
 */
async function selectionnerPremierResultatRecherche(searchType, onglet, terme, timeoutMs = 5000) {
    const selecteur1erResultatRecherche = AntecedentFormSelectors.searchPanel.resultats[searchType];
    if (searchType === 'CIM10') await attendreResultatsRechercheCim10(terme);
    await waitForElementInDocument(() => _atcdDoc, selecteur1erResultatRecherche, timeoutMs)
    .catch(err => console.error("[dataInserterATCD] Erreur lors de l'attente des résultats de recherche :", err));


    const resultat = searchType === 'CIM10' ? trouverResultatCim10(terme) : _atcdDoc.querySelector(selecteur1erResultatRecherche);
    if (!resultat) {
        console.log("[dataInserterATCD] Aucun résultat de recherche trouvé pour", searchType);
        return null;
    }

    console.log("[dataInserterATCD] Premier résultat de recherche sélectionné pour", searchType, ":", resultat, "de selecteur :", selecteur1erResultatRecherche);

    if (onglet && onglet.zoneDepot) {
        // Dépose l'antécédent sur l'onglet visé, ce qui ouvre le panneau
        if (!await glisserDeposer(resultat, onglet.zoneDepot)) {
            console.warn("[dataInserterATCD] L'onglet visé n'est jamais devenu une zone d'accueil (.gd-zone-possible).");
        }
    } else {
        console.warn("[dataInserterATCD] Aucune zone de dépôt disponible pour l'onglet visé.");
    }
    // Un résultat CIM-10 porte son libellé dans data-libelle ; à défaut on lit le texte de l'élément.
    // Ne jamais renvoyer une chaîne vide : l'appelant l'interpréterait comme un échec (`!resultatSelectionne`).
    return resultat.dataset?.libelle || resultat.textContent?.trim() || resultat.getAttribute('alt') || 'résultat sélectionné';
}

/**
 * Remplis les champs d'un paneau atcd ouvert à partir des données fournies.
 */
function remplirPaneauAntecedent(data = {}) {
    console.log("[dataInserterATCD] Remplissage du panneau des antécédents avec les données :", data);
    const sel = AntecedentFormSelectors.pannelAntecedents;

    AntecedentFieldTypes.dropDownMenus.forEach(champ => {
        if (data[champ] === undefined) return;
        const element = _atcdDoc.querySelector(sel[champ]);
        if (!element) return;

        if (champ === 'onglet') {
            // Le select "onglet" a des value numériques arbitraires (ex. 71871) sans rapport avec le libellé
            // affiché : on doit donc retrouver l'<option> correspondante par son texte plutôt que par sa value.
            const cible = String(data[champ]).trim().toLowerCase();
            const option = Array.from(element.options).find(o => o.textContent.trim().toLowerCase() === cible);
            if (option) element.value = option.value;
            else console.warn(`[dataInserterATCD] Aucun onglet trouvé pour le libellé "${data[champ]}", valeur non modifiée.`);
            return;
        }

        element.value = data[champ];
    });

    AntecedentFieldTypes.dates.forEach(champ => {
        if (data[champ] === undefined) return;
        const element = _atcdDoc.querySelector(sel[champ]);
        if (element) element.value = data[champ];
    });

    AntecedentFieldTypes.text.forEach(champ => {
        if (data[champ] === undefined) return;
        const element = _atcdDoc.querySelector(sel[champ]);
        if (element) element.value = data[champ];
    });

    AntecedentFieldTypes.checkboxes.forEach(champ => {
        if (data[champ] === undefined) return;
        const element = _atcdDoc.querySelector(sel[champ]);
        if (element) element.checked = !!data[champ];
    });

    // La couleur nécessite d'ouvrir la palette puis de cliquer sur la case correspondante
    if (data.couleur !== undefined) {
        const openColorGrid = _atcdDoc.querySelector(sel.couleur.openColorGrid);
        if (openColorGrid) openColorGrid.click();

        const cible = data.couleur.trim().toLowerCase();
        const cases = _atcdDoc.querySelectorAll(sel.couleur.colorSquares);
        const caseCorrespondante = Array.from(cases).find(c => (c.getAttribute('bgcolor') || '').toLowerCase() === cible);
        if (caseCorrespondante) caseCorrespondante.click();
    }
}



/**
 * Recherche un onglet parmi une liste par son titre, à défaut par son type (categorie),
 * et à défaut (ou si aucune recherche n'est fournie) retourne le premier onglet autorisé.
 * @param {Array} onglets liste retournée par ongletsPossibles()
 * @param {string} ongletSouhaite titre ou type recherché
 */
function trouverOnglet(ongletsPossibles, ongletSouhaite, searchType) {
    console.log("[dataInserterATCD] ongletsPossibles:", ongletsPossibles, "recherche:", ongletSouhaite, searchType);
    // Un onglet incompatible avec la modalité d'ajout (ex. CIM-10 sur une allergie) n'est jamais retenu
    const candidats = ongletsCompatibles(ongletsPossibles, searchType);
    let toReturn = null;
    if (ongletSouhaite) {
        const cible = ongletSouhaite.trim().toLowerCase();
        toReturn = candidats.find(o => o.categorie.trim().toLowerCase() === cible)
            || candidats.find(o => o.titre.trim().toLowerCase() === cible);
    }
    if (!toReturn) {
        toReturn = candidats.find(o => o.autorise) || candidats[0];
    }

    console.log("[dataInserterATCD] onglet trouvé:", toReturn);
    return toReturn;
}

/**
 * Mémorise dans le storage tous les onglets, avec leur type Weda (leur liste change très rarement).
 * Les onglets "interdits" ne le sont que pour la modalité de recherche en cours : on les garde donc aussi.
 */
function memoriserOngletsAntecedents() {
    const onglets = ongletsPossibles().map(({ titre, categorie }) => ({ titre, type: categorie }));
    if (onglets.length) setStorageOption({ memoriserOngletsAntecedents: onglets });
}

function ongletsPossibles() {
    // Retourne la liste des onglets possibles avec les caractéristiques importantes
    // à savoir titre, catégorie, et statut d'autorisation
    const { ongletsAutorisés, ongletsInterdits } = AntecedentFormSelectors.antecedentList;
    const tables = _atcdDoc.querySelectorAll(`${ongletsAutorisés}, ${ongletsInterdits}`);

    let toReturn = [];

    Array.from(tables).forEach(table => {
        // Le nom/type de l'onglet sont portés par le div .sma (autorisé) ou .smna dans .stna (interdit)
        const ongletDiv = table.querySelector('.sma, .stna > .smna');
        if (!ongletDiv) return;

        const nom = ongletDiv.textContent.split('[')[0].trim();
        const type = (ongletDiv.getAttribute('title') || '').replace("Type de l'onglet :", '').trim();
        const freeAtcdButton = table.querySelector(AntecedentFormSelectors.antecedentList.boutonAjouterLibre);
        // console.log("[dataInserterATCD] freeAtcdButton:", freeAtcdButton);

        toReturn.push({
            titre: nom,
            categorie: type,
            autorise: table.matches(ongletsAutorisés),
            freeAtcdButton: freeAtcdButton, // Ajout du bouton d'antécédent libre pour référence future
            // Zone de dépôt = le conteneur .fam de l'onglet, sur lequel on fait glisser le résultat de recherche
            // (seulement si l'onglet est autorisé pour la modalité de recherche en cours).
            zoneDepot: table.matches(ongletsAutorisés) ? table.closest('.fam') : null,
        });
    });
    // Exemple d'onglet possible
    // {
    //     "titre": "ANTÉCÉDENTS MÉDICAUX",
    //     "categorie": "Pathologies actives",
    //     "autorise": true
    // }
    console.log("[dataInserterATCD] onglets possibles:", toReturn); 
    return toReturn;
}



//----------------------------------------------------------------------------------------
/**
 * Description des champs du formulaire de test, utilisée pour générer les inputs et lire les valeurs saisies.
 */
const champsFormulaireTest = [
    { champ: 'searchType', label: 'Type de recherche', type: 'select', options: ['', 'CIM10', 'allergieMolecule', 'allergiePrinceps'] },
    { champ: 'nom', label: 'Nom / recherche', type: 'text' },
    { champ: 'onglet', label: 'Onglet cible', type: 'text' },
    { champ: 'commentaire', label: 'Commentaire', type: 'text' },
    { champ: 'dateDebut', label: 'Date début', type: 'text', placeholder: 'jj/mm/aaaa' },
    { champ: 'dateFin', label: 'Date fin', type: 'text', placeholder: 'jj/mm/aaaa' },
    { champ: 'datePonctuelle', label: 'Date ponctuelle', type: 'text', placeholder: 'jj/mm/aaaa' },
    { champ: 'dateAlerte', label: 'Date alerte', type: 'text', placeholder: 'jj/mm/aaaa' },
    { champ: 'couleur', label: 'Couleur', type: 'text', placeholder: '#0099ff' },
    { champ: 'validation', label: 'Validation', type: 'select', options: ['', '1', '2', '3', '4', '5'] },
    { champ: 'lateralite', label: 'Latéralité', type: 'select', options: ['', '0', '1', '2', '3'] },
    { champ: 'tri', label: 'Tri', type: 'text' },
    { champ: 'isImportant', label: 'Important', type: 'checkbox' },
    { champ: 'isHeritage', label: 'Héréditaire', type: 'checkbox' },
    { champ: 'isPrive', label: 'Privé', type: 'checkbox' },
    { champ: 'isExclureVsm', label: 'Exclure VSM', type: 'checkbox' },
];

/**
 * Lit les valeurs saisies dans le formulaire de test et construit l'objet data attendu par insertAntecedent.
 */
function lireDonneesFormulaireTest(panneau) {
    const data = {};
    champsFormulaireTest.forEach(({ champ, type }) => {
        const element = panneau.querySelector(`[name="${champ}"]`);
        if (!element) return;
        if (type === 'checkbox') {
            if (element.checked) data[champ] = true;
        } else if (element.value !== '') {
            data[champ] = element.value;
        }
    });
    return data;
}

/**
 * Fonction test, ajoute un panneau de test permettant de saisir tous les paramètres pertinents d'insertAntecedent
 */
function afficherPanneauTest() {
    const existant = document.getElementById('WedaHelperAtcdTestPanel');
    if (existant) {
        existant.remove();
        return;
    }

    const panneau = document.createElement('div');
    panneau.id = 'WedaHelperAtcdTestPanel';
    panneau.style.position = 'fixed';
    // Ancré en bas à droite (voir attachFloatingPanel), à gauche des boutons de test ; la fenêtre reste déplaçable et redimensionnable.
    panneau.style.right = '150px';
    panneau.style.bottom = '10px';
    panneau.style.boxSizing = 'border-box';
    panneau.style.zIndex = 10000;
    panneau.style.background = '#fff';
    panneau.style.border = '1px solid #888';
    panneau.style.borderRadius = '4px';
    panneau.style.padding = '8px';
    panneau.style.maxHeight = '90vh';
    panneau.style.overflowY = 'auto';
    panneau.style.font = '12px sans-serif';
    panneau.style.boxShadow = '0 2px 8px rgba(0,0,0,0.3)';

    const titre = document.createElement('div');
    titre.textContent = 'Test antécédents';
    titre.style.fontWeight = 'bold';
    titre.style.marginBottom = '6px';
    titre.style.cursor = 'move';
    titre.style.userSelect = 'none';
    panneau.appendChild(titre);

    const ligneMode = document.createElement('div');
    ligneMode.style.display = 'flex';
    ligneMode.style.justifyContent = 'space-between';
    ligneMode.style.alignItems = 'center';
    ligneMode.style.gap = '6px';
    ligneMode.style.marginBottom = '4px';

    const labelMode = document.createElement('label');
    labelMode.textContent = 'Action';
    ligneMode.appendChild(labelMode);

    const selectMode = document.createElement('select');
    selectMode.name = 'mode';
    [['insert', 'Insérer'], ['modifier', 'Modifier'], ['supprimer', 'Supprimer']].forEach(([valeur, texte]) => {
        const optionEl = document.createElement('option');
        optionEl.value = valeur;
        optionEl.textContent = texte;
        selectMode.appendChild(optionEl);
    });
    selectMode.style.width = '140px';
    ligneMode.appendChild(selectMode);
    panneau.appendChild(ligneMode);

    const ligneNombre = document.createElement('div');
    ligneNombre.style.display = 'flex';
    ligneNombre.style.justifyContent = 'space-between';
    ligneNombre.style.alignItems = 'center';
    ligneNombre.style.gap = '6px';
    ligneNombre.style.marginBottom = '4px';

    const labelNombre = document.createElement('label');
    labelNombre.textContent = "Nombre d'exemplaires";
    ligneNombre.appendChild(labelNombre);

    const inputNombre = document.createElement('input');
    inputNombre.type = 'number';
    inputNombre.name = 'nombre';
    inputNombre.min = '1';
    inputNombre.value = '1';
    inputNombre.title = "Uniquement pour l'action 'Insérer' : insère plusieurs fois le même antécédent en un seul batch (via traiterAntecedentsBatch).";
    inputNombre.style.width = '140px';
    ligneNombre.appendChild(inputNombre);
    panneau.appendChild(ligneNombre);

    const ligneIframe = document.createElement('label');
    ligneIframe.style.display = 'block';
    ligneIframe.style.marginBottom = '4px';
    ligneIframe.title = "Utilisable depuis une autre page que les antécédents : l'iframe reste affichée (avec un bouton pour la fermer) après l'opération.";
    const checkboxIframe = document.createElement('input');
    checkboxIframe.type = 'checkbox';
    checkboxIframe.name = 'garderIframe';
    ligneIframe.append(checkboxIframe, " Garder l'iframe ouverte");
    panneau.appendChild(ligneIframe);

    champsFormulaireTest.forEach(({ champ, label, type, options, placeholder }) => {
        const ligne = document.createElement('div');
        ligne.style.display = 'flex';
        ligne.style.justifyContent = 'space-between';
        ligne.style.alignItems = 'center';
        ligne.style.gap = '6px';
        ligne.style.marginBottom = '4px';

        const labelEl = document.createElement('label');
        labelEl.textContent = label;
        labelEl.style.flex = '0 0 auto';
        ligne.appendChild(labelEl);

        let input;
        if (type === 'select') {
            input = document.createElement('select');
            options.forEach(opt => {
                const optionEl = document.createElement('option');
                optionEl.value = opt;
                optionEl.textContent = opt || '(aucun)';
                input.appendChild(optionEl);
            });
        } else if (type === 'checkbox') {
            input = document.createElement('input');
            input.type = 'checkbox';
        } else {
            input = document.createElement('input');
            input.type = 'text';
            if (placeholder) input.placeholder = placeholder;
        }
        input.name = champ;
        if (type !== 'checkbox') input.style.width = '140px';
        ligne.appendChild(input);

        panneau.appendChild(ligne);
    });

    const bouton = document.createElement('button');
    bouton.textContent = 'Exécuter';
    bouton.style.marginTop = '4px';
    bouton.style.width = '100%';
    bouton.addEventListener('click', () => {
        const mode = panneau.querySelector('[name="mode"]').value;
        const data = lireDonneesFormulaireTest(panneau);
        const nombre = Math.max(1, parseInt(panneau.querySelector('[name="nombre"]').value, 10) || 1);
        const options = { debug: panneau.querySelector('[name="garderIframe"]').checked };
        console.log(`[dataInserterATCD] Test '${mode}' (x${nombre}) avec données :`, data, options);

        if (mode === 'insert') {
            if (nombre > 1) {
                // Identiques d'un exemplaire à l'autre, pas grave : le but est juste de tester le batch.
                const operations = Array.from({ length: nombre }, () => ({ action: 'ajouter', data: { ...data } }));
                console.log(traiterAntecedentsBatch(operations, options));
            } else {
                console.log(insertAntecedent(data, options));
            }
        } else if (mode === 'modifier') {
            const nomCible = data.nom;
            delete data.nom;
            console.log(modifierAntecedent(nomCible, data, options));
        } else if (mode === 'supprimer') {
            console.log(supprimerAntecedent(data.nom, options));
        }
    });
    panneau.appendChild(bouton);

    document.body.appendChild(panneau);
    attachFloatingPanel(panneau, { dragHandle: titre, resizable: true, minWidth: 220, minHeight: 120 });
}

addTweak("/FolderMedical/AntecedentForm.aspx", "*memoriserOngletsAntecedents", function() {
    _atcdDoc = document;
    waitForElementInDocument(() => document, AntecedentFormSelectors.antecedentList.panel, 12000, 100)
        .then(memoriserOngletsAntecedents)
        .catch(err => console.warn("[dataInserterATCD] Onglets non mémorisés :", err));
});

addTweak('*', 'boutonTestAtcd', function() {
    addTestButton('Test antécédents', afficherPanneauTest, 2);
});
