/**
 * @file dataScrapper.js
 * @description S’occupe de récupérer les données de Weda pour les présenter à d’autres modules de façon structurée.
 * @see recoverData() pour la fonction principale de récupération des données.
 * 
*/


// ─── Constantes ──────────────────────────────────────────────────────────────

/** Map pour stocker la correspondance initiales → nom complet du praticien (valable pour la catégorie en cours de traitement) */
const initialsToAuthorMap = new Map();

/**
 * Clé de stockage chrome.storage.local pour la correspondance initiales → nom complet.
 * Cette correspondance est persistée d'une session à l'autre, car les initiales seules ne
 * suffisent pas à retrouver l'auteur d'un document "nu" (ex: une recette) qui ne fournirait
 * pas lui-même le nom complet, si aucun autre document de la même journée ne le fournit.
 */
const INITIALS_AUTHOR_MAP_STORAGE_KEY = 'dataScrapperInitialsToAuthorMap';

/** Cache mémoire de la correspondance persistée, chargé depuis chrome.storage.local */
let persistentInitialsToAuthorMap = {};

/**
 * Charge la correspondance initiales → auteur précédemment persistée dans chrome.storage.local.
 * @returns {Promise<void>}
 */
async function loadPersistentInitialsToAuthorMap() {
    return new Promise(resolve => {
        chrome.storage.local.get([INITIALS_AUTHOR_MAP_STORAGE_KEY], result => {
            persistentInitialsToAuthorMap = result[INITIALS_AUTHOR_MAP_STORAGE_KEY] || {};
            resolve();
        });
    });
}

/**
 * Enregistre une correspondance initiales → auteur dans le cache mémoire et dans
 * chrome.storage.local, afin qu'elle puisse être réutilisée même en l'absence de référence
 * dans la journée/catégorie en cours (ex: recette isolée sans autre document signé).
 *
 * Si les mêmes initiales sont un jour associées à un auteur différent (cas de deux
 * praticiens partageant les mêmes initiales), la correspondance est marquée `ambiguous:true`
 * plutôt que d'être silencieusement écrasée : elle reste utilisable comme dernière estimation
 * connue, mais les consommateurs sont avertis (log + flag) que l'attribution n'est pas fiable.
 * @param {string} initials - Initiales du praticien
 * @param {{author: string, author_prenom: string|null, author_nom: string|null}} authorInfo
 */
function rememberInitialsToAuthor(initials, authorInfo) {
    if (!initials || !authorInfo?.author) return;

    const existing = persistentInitialsToAuthorMap[initials];
    const isConflict = existing && existing.author !== authorInfo.author;
    if (existing?.author === authorInfo.author && !!existing.ambiguous === false) return; // déjà à jour, rien à persister

    if (isConflict) {
        console.warn(`[dataScrapper] Initiales "${initials}" associées à plusieurs auteurs différents : "${existing.author}" puis "${authorInfo.author}". Correspondance marquée ambiguë.`);
    }

    persistentInitialsToAuthorMap[initials] = { ...authorInfo, ambiguous: isConflict };
    chrome.storage.local.set({ [INITIALS_AUTHOR_MAP_STORAGE_KEY]: persistentInitialsToAuthorMap });
}

/** Sélecteurs CSS centralisés — à mettre à jour si Weda change son DOM */
const usualMainContainer = "#HistoriqueUCForm1_UpdatePanelLiteralAfficheWeda";
const usualSubContainer  = ".sc";
// Sélecteurs partagés par les catégories à containeurs journaliers
const _DAILY = {
    mainContainer: usualMainContainer,
    subContainer:  usualSubContainer,
    date:      "[title='Cliquez sur la date pour ouvrir.']",
    lieu:       "span[class='evelieu']", 
    author:    ".sign",
};

/**
 * Sélecteurs pour les journées « importées » d'un ancien logiciel.
 * Ces journées ne sont pas placées dans le panneau habituel (usualMainContainer),
 * mais directement dans le tableau englobant .historique-view-form, avec une
 * profondeur d'un cran de moins (pas de div#UpdatePanelLiteralAfficheWeda intermédiaire) :
 *   normal  : td > div#UpdatePanelLiteralAfficheWeda > div > .sc
 *   legacy  : td > div > .sc
 * La date n'a ni onclick ni title (non cliquable) mais garde un style inline distinctif.
 */
const _DAILY_LEGACY = {
    mainContainer: ".historique-view-form",
    subContainer:  ":scope > tbody > tr > td > div > " + usualSubContainer,
    date:      'table.st td[style="font-size:14px;"]',
    author:    _DAILY.author, // présent uniquement sur certains documents (le format récent-copié-collé)
};

const SELECTORS = {
    /**
     * Une entrée par catégorie :
     *   button    — sélecteur du bouton de navigation (null = ouvert par défaut)
     *   container — sélecteur du grand ensemble de données
     *   date      — sélecteur de la date dans le container (null si absent)
     *   author    — sélecteur de l'auteur dans le container (null si absent)
     */
    categories: {
        consultations:     { button: '#ButtonConsultation',        ..._DAILY, loadedCheck: "Consultation", legacy: _DAILY_LEGACY},
        resultatsExamens:  { button: '#ButtonResultatExamen',      ..._DAILY, loadedCheck: "Résultat", legacy: _DAILY_LEGACY },
        courriers:         { button: '#ButtonCourrier',            ..._DAILY, loadedCheck: "Courrier", legacy: _DAILY_LEGACY },
        arretsTravail:     { button: '#ButtonAT',                  ..._DAILY, loadedCheck: "A.T.", legacy: _DAILY_LEGACY },
        vaccins:           { button: '#ButtonVaccins',             mainContainer: usualMainContainer, parser: parseVaccins, loadedCheck: "Vaccins et rappels", legacy: _DAILY_LEGACY },
        charts:            { button: '#ButtonChart',               mainContainer: '#UpdatePanelVisuDocument', parser: parseCharts, loadedCheck: chartsLoadedCheck }, // Attention iframe...
        documents:         { button: '#ButtonDocumentJointAction', loadedCheck: "Recherche des documents", mainContainer: '#UpdatePanelVisuDocument', parser: parseDocuments },
        grossesse:         { button: '#ButtonPregnant',            loadedCheck: "Grossesse", mainContainer: usualMainContainer, parser: parseGrossesse },
        // Catégories non-journalières
        etatCivil:         { button: null, mainContainer: "#EtatCivilUCForm1_FramePatient", parser: parseEtatCivil },
        antecedents:       { button: null, mainContainer: "#PanelPatient > div:nth-child(5)", parser: parseAntecedents },
        contacts:          { button: null, mainContainer: "#PanelPatient > div:nth-child(4)", parser: parseContacts },
    },

    // Sélecteurs internes aux conteneurs journaliers
    dayContainer: {
        initials:          '.sp',
        documents:         '[name^="dh"]:not([name="dh10"])',
        attachmentsDiv:    '[name="dh10"] .pjm',
    },

    // Sélecteurs pour les documents individuels
    document: {
        pjm:               '.pjm',
        recetteTable:      'table.stxrec',
        content:           '.sst',
        icon:              '[class^="img16"]',
        title:             '.document-title',
        signature:         '.sign',
        text:              '.stx',
    },

    // Sélecteurs pour les pièces jointes
    attachments: {
        item:              '.bufi, .pja, .nsi',
        titleContainer:    '.buft',
        visualizeLink:     'span[title^="Visualiser"]',
        viewLink:          '[onclick*="OpenViewBinaryForm"]',
        cdaLink:           'a[onclick*="OpenPopupCdaViewerForm"]',
        description:       '.cfc',
    },

    // Sélecteurs pour les recettes
    recette: {
        row:               'tr:not(.labelil)',
        iconFse:           'img16Fse',
        iconNoemie:        'img16Noemie',
    },
};


// ─── Cache (sessionStorage, par patient) ───────────────────────────────────────

/** Durée de fraîcheur du cache : au-delà, les données sont considérées périmées (sauf noRefresh) */
const DATA_SCRAPPER_CACHE_TTL_MS = 60 * 1000; // 1 minute

/** Nombre d'éléments chargés par défaut par Weda pour une catégorie journalière (avant clic "Suite") */
const DATA_SCRAPPER_FIRST_PAGE_SIZE = 10;

/** Préfixe des clés sessionStorage utilisées pour le cache, une clé par patient */
const DATA_SCRAPPER_CACHE_STORAGE_PREFIX = 'dataScrapperCache_';

/**
 * Indique si une catégorie est une catégorie "journalière" paginée par Weda (10 éléments les
 * plus récents affichés par défaut, puis chargement complet via clic sur "Suite"). Seules ces
 * catégories bénéficient du découpage de cache firstPage/extra : les éléments au-delà du 10e
 * (les plus anciens) ne changent plus une fois chargés et ne périment donc jamais en cache.
 * @param {string} category
 * @returns {boolean}
 */
function isPaginatedDailyCategory(category) {
    return !!SELECTORS.categories[category]?.subContainer;
}

/**
 * Vérifie si un horodatage de récupération est encore considéré comme frais (moins d'une minute).
 * @param {number|undefined} fetchedAt
 * @returns {boolean}
 */
function isDataScrapperCacheFresh(fetchedAt) {
    return typeof fetchedAt === 'number' && (Date.now() - fetchedAt) < DATA_SCRAPPER_CACHE_TTL_MS;
}

/**
 * Lit le cache sessionStorage pour un patient donné (un objet par catégorie).
 * @param {string} patientId
 * @returns {Object<string, Object>}
 */
function readDataScrapperCache(patientId) {
    try {
        const raw = sessionStorage.getItem(`${DATA_SCRAPPER_CACHE_STORAGE_PREFIX}${patientId}`);
        return raw ? JSON.parse(raw) : {};
    } catch (error) {
        console.warn('[dataScrapper] Cache sessionStorage illisible, réinitialisation', error);
        return {};
    }
}

/**
 * Écrit le cache sessionStorage pour un patient donné.
 * @param {string} patientId
 * @param {Object<string, Object>} cache
 */
function writeDataScrapperCache(patientId, cache) {
    try {
        sessionStorage.setItem(`${DATA_SCRAPPER_CACHE_STORAGE_PREFIX}${patientId}`, JSON.stringify(cache));
    } catch (error) {
        console.warn("[dataScrapper] Impossible d'écrire le cache sessionStorage", error);
    }
}

/**
 * Supprime le cache sessionStorage du dataScrapper.
 * @param {string|null} [patientId] - Si fourni, ne supprime que le cache de ce patient ; sinon supprime le cache de tous les patients.
 */
function clearDataScrapperCache(patientId = null) {
    if (patientId) {
        sessionStorage.removeItem(`${DATA_SCRAPPER_CACHE_STORAGE_PREFIX}${patientId}`);
        console.log(`[dataScrapper] Cache vidé pour le patient ${patientId}`);
        return;
    }
    Object.keys(sessionStorage)
        .filter(key => key.startsWith(DATA_SCRAPPER_CACHE_STORAGE_PREFIX))
        .forEach(key => sessionStorage.removeItem(key));
    console.log('[dataScrapper] Cache vidé pour tous les patients');
}

/**
 * Reconstitue les données complètes d'une entrée de cache (fusion firstPage + extra pour les
 * catégories journalières, valeur brute sinon).
 * @param {Object} cacheEntry
 * @param {boolean} isDaily
 * @returns {*}
 */
function mergeCategoryCacheEntry(cacheEntry, isDaily) {
    if (!isDaily) return cacheEntry.data;
    const firstPageData = cacheEntry.firstPage?.data || [];
    const extraData = cacheEntry.extra?.data || [];
    return firstPageData.concat(extraData);
}

/**
 * Détermine, pour une catégorie donnée, si le cache peut être utilisé tel quel ou si une
 * récupération est nécessaire, et avec quel niveau de fullPage effectif.
 *
 * Règles (voir recoverData) :
 * - fullRefresh : le cache est ignoré, récupération systématique.
 * - noRefresh : le cache est utilisé s'il existe, même périmé ; récupération uniquement en son absence.
 * - autoRefresh (par défaut) : périmé au-delà d'1 minute, SAUF la partie "extra" (éléments
 *   au-delà du 10e) des catégories journalières, qui ne périme jamais une fois récupérée. Si
 *   cette partie est déjà en cache, le fullPage demandé est inhibé (pas de nouveau clic
 *   "Suite") : seule la première page est rafraîchie puis recollée à l'"extra" en cache.
 *
 * @param {string} category
 * @param {Object|undefined} cacheEntry - Entrée de cache existante pour cette catégorie (ou undefined)
 * @param {{fullPage: boolean, refreshMode: string}} options
 * @returns {{needsFetch: boolean, effectiveFullPage: boolean, cachedMergedData: *, isDaily: boolean, reuseExtra?: Object}}
 */
function resolveCategoryCachePlan(category, cacheEntry, { fullPage, refreshMode }) {
    const isDaily = isPaginatedDailyCategory(category);

    if (refreshMode === 'fullRefresh') {
        return { needsFetch: true, effectiveFullPage: fullPage, cachedMergedData: null, isDaily };
    }

    if (refreshMode === 'noRefresh') {
        if (cacheEntry) {
            return { needsFetch: false, effectiveFullPage: fullPage, cachedMergedData: mergeCategoryCacheEntry(cacheEntry, isDaily), isDaily };
        }
        return { needsFetch: true, effectiveFullPage: fullPage, cachedMergedData: null, isDaily };
    }

    // autoRefresh
    if (!isDaily) {
        // Le cache n'est utilisable que s'il a été récupéré avec un niveau de fullPage au moins
        // aussi complet que celui demandé (sinon un appel fullPage suivant un appel classique
        // récent réutiliserait à tort des données incomplètes).
        const cacheSatisfiesFullPage = !fullPage || !!cacheEntry?.fullPage;
        if (cacheEntry && cacheSatisfiesFullPage && isDataScrapperCacheFresh(cacheEntry.fetchedAt)) {
            return { needsFetch: false, effectiveFullPage: fullPage, cachedMergedData: cacheEntry.data, isDaily };
        }
        return { needsFetch: true, effectiveFullPage: fullPage, cachedMergedData: null, isDaily };
    }

    const hasExtra = !!cacheEntry?.extra;
    const firstPageFresh = cacheEntry?.firstPage && isDataScrapperCacheFresh(cacheEntry.firstPage.fetchedAt);

    if (!fullPage) {
        if (firstPageFresh) {
            return { needsFetch: false, effectiveFullPage: false, cachedMergedData: cacheEntry.firstPage.data, isDaily };
        }
        return { needsFetch: true, effectiveFullPage: false, cachedMergedData: null, isDaily };
    }

    if (firstPageFresh && hasExtra) {
        return { needsFetch: false, effectiveFullPage: true, cachedMergedData: cacheEntry.firstPage.data.concat(cacheEntry.extra.data), isDaily };
    }
    if (hasExtra) {
        // La partie ancienne (11e élément et suivants) est déjà en cache et ne périme jamais :
        // on inhibe le fullPage (pas de clic "Suite"), seule la première page sera rafraîchie.
        return { needsFetch: true, effectiveFullPage: false, cachedMergedData: null, isDaily, reuseExtra: cacheEntry.extra };
    }
    // Aucune donnée "extra" en cache : un chargement complet réel (clic "Suite") est nécessaire.
    return { needsFetch: true, effectiveFullPage: true, cachedMergedData: null, isDaily };
}

/**
 * Indique, d'après le cache d'une catégorie journalière, si les fileId demandés se trouvent dans
 * la première page (10 plus récents) et/ou dans la partie "extra" (plus anciens).
 * @param {Object|undefined} cacheEntry
 * @param {Array<string>} fileIds
 * @returns {{inFirstPage: boolean, inExtra: boolean}}
 */
function locateFileIdsInCache(cacheEntry, fileIds) {
    const contains = pageData => collectAttachmentFileIds(pageData).some(id => fileIds.includes(id));
    return { inFirstPage: contains(cacheEntry?.firstPage?.data), inExtra: contains(cacheEntry?.extra?.data) };
}

/**
 * Met à jour l'objet de cache (en mémoire) pour une catégorie après une récupération fraîche,
 * et retourne les données à utiliser (fraîches, éventuellement recollées à la partie "extra"
 * conservée du cache).
 * @param {Object<string, Object>} cache - Objet de cache complet (modifié en place)
 * @param {string} category
 * @param {*} freshData - Données brutes fraîchement récupérées (non filtrées par date)
 * @param {{effectiveFullPage: boolean, isDaily: boolean, reuseExtra?: Object}} plan
 * @returns {*} Données à utiliser pour cette catégorie
 */
function mergeAndCacheCategoryData(cache, category, freshData, plan) {
    const now = Date.now();

    if (!plan.isDaily) {
        cache[category] = { fetchedAt: now, data: freshData, fullPage: plan.effectiveFullPage };
        return freshData;
    }

    if (!plan.effectiveFullPage) {
        // Seule la première page a été rafraîchie ; la partie "extra" déjà en cache est conservée telle quelle.
        const firstPageData = Array.isArray(freshData) ? freshData.slice(0, DATA_SCRAPPER_FIRST_PAGE_SIZE) : freshData;
        const existingExtra = cache[category]?.extra || null;
        cache[category] = {
            firstPage: { data: firstPageData, fetchedAt: now },
            extra: existingExtra,
        };
        // On ne recolle la partie "extra" que si elle a servi à combler l'inhibition du fullPage demandé.
        return plan.reuseExtra ? firstPageData.concat(plan.reuseExtra.data) : firstPageData;
    }

    // fullPage effectif : découpage complet et mise à jour de l'intégralité du cache de la catégorie.
    const firstPageData = Array.isArray(freshData) ? freshData.slice(0, DATA_SCRAPPER_FIRST_PAGE_SIZE) : freshData;
    const extraData = Array.isArray(freshData) ? freshData.slice(DATA_SCRAPPER_FIRST_PAGE_SIZE) : [];
    cache[category] = {
        firstPage: { data: firstPageData, fetchedAt: now },
        extra: { data: extraData, fetchedAt: now },
    };
    return freshData;
}


/**
 * Si l'option ignoreAIGeneratedData est active, retire récursivement les champs texte contenant "[IA]"
 * (ex: commentaire d'une pièce jointe) afin que des données générées par une IA ne soient pas relues comme
 * fiables. Le reste de l'entrée (fileId, date...) est conservé. Dans une liste de textes, seules les lignes
 * concernées sont retirées (le champ disparaît s'il ne reste rien). Ne mute pas l'entrée (le cache n'est
 * donc pas altéré, et l'option reste effective malgré lui).
 * @param {*} data - Données retournées par recoverData
 * @returns {Promise<*>} Données épurées (ou inchangées si l'option est désactivée)
 */
async function excludeAIGeneratedFields(data) {
    if (!await getOptionPromise('ignoreAIGeneratedData')) return data;

    const isAIText = item => typeof item === 'string' && item.includes('[IA]');
    const clean = value => {
        if (Array.isArray(value)) {
            return value.filter(item => !isAIText(item)).map(clean);
        }
        if (value && typeof value === 'object') {
            const result = {};
            for (const [key, item] of Object.entries(value)) {
                if (isAIText(item)) continue;
                const cleaned = clean(item);
                if (Array.isArray(item) && item.length > 0 && cleaned.length === 0 && item.every(isAIText)) continue;
                result[key] = cleaned;
            }
            return result;
        }
        return value;
    };
    return clean(data);
}

// ───────────────────────────────────────────────────────────────────────────────
/**
 * Récupère les données d'historique patient depuis Weda, par catégories.
 *
 * Retourne un objet structuré facile à parser. Les données sont mises en cache dans
 * sessionStorage (par patient), voir refreshMode pour contrôler leur réutilisation.
 * 
 * @example
 * const data = await recoverData({
 *     fullPage: true,                              // Charge l'intégralité de la page d'historique (au lieu des 10 par défaut de Weda), et inclut alors automatiquement les journées importées d'un ancien logiciel
 *     categories: ["consultations", "etatCivil"],  // Liste des catégories à récupérer (par défaut : ["consultations"])
 *     dateRange: ["01/01/2021", "31/12/2026"],     // Filtre les résultats sur une plage de dates (voir resolveDateRange)
 *     debug: false,                                // Laisse l'iframe de récupération affichée en fin d'appel
 *     refreshMode: "autoRefresh",                  // "autoRefresh" (par défaut) | "fullRefresh" | "noRefresh"
 * });
 * console.log(data);
 *
 * @argument categories ["consultations", "resultatsExamens", "courriers", "arretsTravail", "vaccins", "charts", "documents", "grossesse", "etatCivil", "antecedents", "contacts"]
 * @argument dateRange Tableau de 0, 1 ou 2 dates (objet Date ou texte "jj/mm/aaaa"), voir resolveDateRange
 * @argument refreshMode Contrôle l'utilisation du cache sessionStorage (par patient) :
 *   - "autoRefresh" (défaut) : réutilise le cache s'il a moins d'1 minute. Exception : pour les
 *     catégories journalières (consultations, resultatsExamens, courriers, arretsTravail), les
 *     éléments au-delà du 10e (les plus anciens) sont considérés valables indéfiniment une fois
 *     chargés ; si fullPage est demandé et que ces éléments anciens sont déjà en cache, le clic
 *     "Suite" est inhibé et seule la première page (10 plus récents) est rafraîchie.
 *   - "fullRefresh" : ignore le cache, récupère systématiquement des données fraîches.
 *   - "noRefresh" : utilise le cache tel quel s'il existe, même périmé (récupère uniquement en son absence).
 * @argument resolveAttachmentFileIds Liste de fileId (voir attachment.fileId dans un résultat précédent) dont on
 *   veut résoudre l'URL réelle du pdf. Coûteux (rejoue un clic par fileId) : à ne demander explicitement que sur
 *   un appel ultérieur ciblé, pas systématiquement. Le cache sert à localiser les fileId : seules les catégories
 *   qui les contiennent sont re-fetchées (l'iframe doit rester chargée avec les pièces jointes visibles pour
 *   pouvoir cliquer dessus, avec un chargement complet si le fileId est dans la partie ancienne). Les catégories
 *   avec un fileId en cache sont traitées en premier, et une fois tous les fileId résolus les catégories
 *   restantes ne sont plus rafraîchies (absentes du résultat si elles n'étaient pas en cache).
 * @argument resolveAllAttachments Si true, résout l'URL du pdf de toutes les pièces jointes des catégories journalières
 *   et de la catégorie "documents" demandées, dans la plage dateRange (équivalent d'un resolveAttachmentFileIds contenant tous leurs fileId, sans
 *   avoir à les connaître à l'avance). Force le re-fetch de ces catégories (avec le fullPage demandé, sans réutiliser
 *   la partie "extra" du cache) car les liens doivent être présents dans l'iframe.
 *
 * Si l'option ignoreAIGeneratedData est active (défaut), les champs contenant "[IA]" (données générées par IA,
 * ex: commentaires de pièces jointes) sont retirés du résultat ; le reste de l'entrée est conservé.
 *
 * Le nombre de pièces jointes résolues par appel est limité par l'option IAassistantMaxFileIds (lue ici, 10 par défaut) :
 * au-delà, les pièces jointes ne sont plus résolues et le résultat contient un champ `avertissement` (message texte).
 */
async function recoverData({
    fullPage = false, // De base on ne va vérifier que les 10 derniers subContainers chargés par défaut. N'est probablement pas possible pour charts et vaccins
    categories = ["consultations"], // Ce qui est chargé par défaut est la catégorie "consultations".
    dateRange = [], // Filtre les résultats sur une plage de dates : [debut, fin], chaque borne étant facultative
    debug = false, // Affiche l'iframe en plein écran et ne la supprime pas à la fin pour faciliter le debug
    refreshMode = "autoRefresh", // "autoRefresh" | "fullRefresh" | "noRefresh" — voir doc ci-dessus
    patientId = null, // Patient explicitement ciblé (ex: appel depuis le chat IA via /patient) ; sinon déduit de l'URL courante
    resolveAttachmentFileIds = [], // Liste de fileId dont on veut résoudre l'URL réelle du pdf (voir doc ci-dessus)
    resolveAllAttachments = false, // Résout l'URL de toutes les pièces jointes de la plage dateRange (voir doc ci-dessus)
    reading = null, // Collecte surveillée du Copilote, sans persistance des pièces ni du dossier.
    verbosity = "normal", // Verbosité "normal" ou "low"
} = {}) {
    // Préparation de l'objet de données à retourner
    const data = {};

    // Limite du nombre de pièces jointes résolues (les fileId demandés en excès sont ignorés, dans l'ordre fourni)
    // L'option peut être absente ou invalide : une valeur non numérique donnerait un quota NaN (aucune pièce jointe résolue).
    const maxFileIds = await getOptionPromise('IAassistantMaxFileIds');
    const limitMessage = `Limite de ${maxFileIds} pièces jointes lues par appel atteinte : Tu DOIS informer l'utilisateur que certaines pièces jointes n'ont pas été lues car ayant dépassé le nombre prévu dans les options.`;
    let limitReached = false;
    if (resolveAttachmentFileIds.length > maxFileIds) {
        console.warn(`[dataScrapper] ${resolveAttachmentFileIds.length} fileId demandés, limités à ${maxFileIds} : ignorés →`, resolveAttachmentFileIds.slice(maxFileIds));
        resolveAttachmentFileIds = resolveAttachmentFileIds.slice(0, maxFileIds);
        limitReached = true;
    }

    // Résolution de la plage de dates demandée (bornes converties en objets Date, ou null si absentes)
    const resolvedDateRange = resolveDateRange(dateRange);

    // Chargement du cache sessionStorage propre à ce patient (une clé par patient) : patientId fourni
    // en priorité (ex: /patient), sinon déduit de la page actuellement affichée.
    patientId = patientId || getCurrentPatientId();
    if (!patientId) {
        console.warn('[dataScrapper] Impossible de déterminer le patient courant, le cache sera ignoré');
    }
    const cache = patientId && !reading ? readDataScrapperCache(patientId) : {};
    let cacheChanged = false;

    // Détermination, pour chaque catégorie demandée, du plan de récupération (cache réutilisable
    // ou récupération nécessaire, et avec quel fullPage effectif)
    const plans = {};
    const categoriesWithRequestedFileIds = new Set();
    for (const category of categories) {
        if (!SELECTORS.categories[category]) {
            console.warn(`[dataScrapper] Catégorie inconnue : ${category}`);
            continue;
        }
        plans[category] = resolveCategoryCachePlan(category, cache[category], { fullPage, refreshMode });
        // Résoudre des fileId nécessite que la catégorie soit affichée dans l'iframe avec la journée
        // concernée chargée : on ne force donc le re-fetch que là où le cache contient ces fileId.
        if (resolveAttachmentFileIds.length > 0 && !plans[category].isDaily && category === 'documents') {
            // Catégorie non paginée : un simple re-fetch suffit si le cache contient un des fileId demandés.
            if (collectAttachmentFileIds(cache[category]?.data).some(id => resolveAttachmentFileIds.includes(id))) {
                plans[category] = { needsFetch: true, effectiveFullPage: fullPage, cachedMergedData: null, isDaily: false };
                categoriesWithRequestedFileIds.add(category);
            }
        }
        if (resolveAttachmentFileIds.length > 0 && plans[category].isDaily) {
            const { inFirstPage, inExtra } = locateFileIdsInCache(cache[category], resolveAttachmentFileIds);
            if (inExtra) {
                // Journée ancienne : un vrai chargement complet (clic "Suite") est indispensable.
                plans[category] = { needsFetch: true, effectiveFullPage: true, cachedMergedData: null, isDaily: true };
            } else if (inFirstPage && !plans[category].needsFetch) {
                plans[category] = { needsFetch: true, effectiveFullPage: false, cachedMergedData: null, isDaily: true, reuseExtra: cache[category].extra };
            }
            if (inFirstPage || inExtra) categoriesWithRequestedFileIds.add(category);
        }
        // Toutes les pièces jointes de la plage : la catégorie doit être affichée dans l'iframe, avec le fullPage demandé.
        // ("documents" n'est pas paginée mais liste aussi des pièces jointes, avec un fileId par entrée.)
        if (resolveAllAttachments && (plans[category].isDaily || category === 'documents')) {
            plans[category] = { needsFetch: true, effectiveFullPage: fullPage, cachedMergedData: null, isDaily: plans[category].isDaily };
        }
    }

    const categoriesNeedingFetch = Object.keys(plans).filter(category => plans[category].needsFetch);

    // Chargement de la correspondance initiales → auteur persistée d'une session à l'autre, et
    // création de l'iframe de récupération, uniquement si au moins une catégorie doit être récupérée
    let iframe = null;
    if (categoriesNeedingFetch.length > 0) {
        await loadPersistentInitialsToAuthorMap();
        const urlToLoad = await constructPatientHistoryUrl(patientId);
        reading?.check();
        if (reading && document.getElementById("dataScrapperIframe")) throw new Error("Lecture déjà en cours");
        const loading = createHiddenIframe(urlToLoad, debug, 'dataScrapperIframe', reading?.mount);
        iframe = reading ? await reading.open(loading, document.getElementById("dataScrapperIframe")) : await loading;
    }

    // On traite chaque catégorie demandée, en servant le cache quand c'est possible. La résolution
    // des fileId demandés se fait catégorie par catégorie (voir plus bas) : Weda n'affiche qu'une
    // seule catégorie à la fois dans l'iframe, il faut donc cliquer sur les pièces jointes pendant
    // que la bonne catégorie est encore affichée, pas après avoir parcouru toutes les catégories.
    const attachmentUrlsByFileId = {};
    let remainingFileIds = [...resolveAttachmentFileIds];
    // Les catégories dont le cache contient les fileId demandés passent en premier (tri stable).
    const orderedCategories = Object.keys(plans).sort((a, b) => categoriesWithRequestedFileIds.has(b) - categoriesWithRequestedFileIds.has(a));
    for (const category of orderedCategories) {
        reading?.check(iframe);
        reading?.progress(category);
        const plan = plans[category];
        const categorySelectors = SELECTORS.categories[category];

        if (plan.needsFetch && !resolveAllAttachments && resolveAttachmentFileIds.length > 0 && remainingFileIds.length === 0) {
            console.log(`[dataScrapper] Catégorie "${category}" ignorée : tous les fileId demandés sont déjà résolus`);
            continue;
        }

        if (!plan.needsFetch) {
            console.log(`[dataScrapper] Catégorie "${category}" servie depuis le cache (${refreshMode})`);
            data[category] = filterCategoryDataByDateRange(plan.cachedMergedData, resolvedDateRange, category);
            continue;
        }

        const effectiveFullPage = plan.effectiveFullPage;
        // Pour les vaccins, on récupère systématiquement les entrées legacy (importées d'un
        // ancien logiciel), même hors mode fullPage.
        const includeLegacy = effectiveFullPage || category === 'vaccins';

        let iframeDocument = iframe.contentDocument || iframe.contentWindow.document; // Indispensable car le document semble changer dans certains cas après un clic
        // On appuie sur le bouton pour charger la catégorie si nécessaire (sauf si déjà affichée par défaut)
        const isAlreadyLoaded = isCategoryLoaded(iframe, category);
        if (categorySelectors.button && !isAlreadyLoaded) {
            const button = iframeDocument.querySelector(categorySelectors.button);
            if (reading && (!button || button.disabled || button.hidden)) {
                reading.missing(category);
                continue;
            }
            if (button) {
                console.log(`[dataScrapper] Bouton cliqué pour la catégorie : ${category}`, button);
                button.click();
                await loadingIsComplete(iframe, `chargement UI après clic catégorie ${category}`);
                reading?.check(iframe);
                await categoryLoadingComplete(iframe, category, reading ? 60 : 200);
                reading?.check(iframe);
                if (reading && !isCategoryLoaded(iframe, category)) {
                    reading.missing(category);
                    continue;
                }
                console.log(`[dataScrapper] Données chargées pour la catégorie : ${category}`);
            } else {
                console.warn(`[dataScrapper] Bouton introuvable pour la catégorie : ${category}`);
            }
        }

        // Cas particulier de la catégorie "documents" : Weda applique son propre filtre de dates
        // (champs TextBoxDate1/TextBoxDate2) indépendamment de notre filtrage a posteriori. Si la
        // plage affichée ne couvre pas la plage demandée, il faut l'élargir avant de parser.
        if (category === 'documents') {
            iframeDocument = iframe.contentDocument || iframe.contentWindow.document;
            await ensureDocumentsDateRangeCovers(iframe, resolvedDateRange);
        }

        // Le mode fullPage effectif doit être appliqué une fois la catégorie courante affichée,
        // car Weda revient souvent à une vue partielle après changement de catégorie. Il peut
        // être inhibé par rapport au fullPage demandé si la partie "extra" est déjà en cache
        // (voir resolveCategoryCachePlan).
        if (effectiveFullPage && (!reading || (plan.isDaily &&
            iframe.contentDocument.querySelector('#HistoriqueUCForm1_LinkButtonSuiteWeda')))) {
            iframeDocument = iframe.contentDocument || iframe.contentWindow.document;
            await loadFullPage(iframeDocument);
            console.log(`[dataScrapper] Page complète chargée pour la catégorie : ${category}`);
            await sleep(100); // On attend un peu pour que le DOM soit stable
        }

        // Le document peut être remplacé après un postback ASP.NET : on le relit juste avant le parse.
        iframeDocument = iframe.contentDocument || iframe.contentWindow.document;
        reading?.check(iframe);
        if (reading && (!iframeDocument.querySelector(categorySelectors.mainContainer)
            || (categorySelectors.button && !isCategoryLoaded(iframe, category)))) {
            reading.missing(category);
            continue;
        }
        let freshData;
        try {
            freshData = recoverMainViewData(iframeDocument, categorySelectors, includeLegacy, category, verbosity);
        } catch (error) {
            if (!reading) throw error;
            reading.missing(category);
            continue;
        }
        reading?.observe?.(iframeDocument, freshData, category);

        // Résolution des fileId demandés présents dans cette catégorie, pendant qu'elle est encore
        // affichée dans l'iframe (voir resolveAttachmentUrls : nécessite que le lien soit dans le DOM).
        const fileIdsInFreshData = collectAttachmentFileIds(freshData);
        const fileIdsInThisCategory = remainingFileIds.filter(id => fileIdsInFreshData.includes(id));
        if (resolveAllAttachments) {
            // Pièces jointes de la plage demandée, dans la limite du quota restant (ordre d'affichage de Weda)
            const quota = Math.max(0, maxFileIds - Object.keys(attachmentUrlsByFileId).length - fileIdsInThisCategory.length);
            const fileIdsInRange = collectAttachmentFileIds(filterCategoryDataByDateRange(freshData, resolvedDateRange, category))
                .filter(id => !fileIdsInThisCategory.includes(id));
            if (fileIdsInRange.length > quota) limitReached = true;
            console.log(`[dataScrapper] resolveAllAttachments, catégorie "${category}" : ${fileIdsInRange.length} pièce(s) jointe(s) dans la plage, quota restant ${quota}`);
            fileIdsInThisCategory.push(...fileIdsInRange.slice(0, quota));
        }
        if (fileIdsInThisCategory.length > 0) {
            Object.assign(attachmentUrlsByFileId, await resolveAttachmentUrls(iframe, fileIdsInThisCategory));
            remainingFileIds = remainingFileIds.filter(id => !fileIdsInThisCategory.includes(id));
        }

        // Mise à jour du cache en mémoire (fusion avec la partie "extra" conservée le cas échéant)
        const mergedData = mergeAndCacheCategoryData(cache, category, freshData, plan);
        cacheChanged = true;

        // Filtrage a posteriori sur la plage de dates demandée (retire les entrées non pertinentes)
        data[category] = filterCategoryDataByDateRange(mergedData, resolvedDateRange, category);
    }

    // Persistance du cache sessionStorage si des données ont été rafraîchies. Avant l'injection
    // ci-dessous, car les entrées de `data` sont partagées avec le cache : le champ url
    // (propre à cet appel) ne doit pas y être persisté.
    if (!reading && patientId && cacheChanged) {
        writeDataScrapperCache(patientId, cache);
    }

    // Injection des URLs résolues au fil des catégories (voir plus haut), avant de fermer l'iframe
    if (resolveAttachmentFileIds.length > 0 || resolveAllAttachments) {
        injectAttachmentUrls(data, attachmentUrlsByFileId);
        if (remainingFileIds.length > 0 && !resolveAllAttachments) {
            console.warn('[dataScrapper] fileId(s) non trouvés dans les catégories/plage de dates demandées :', remainingFileIds);
        }
        if (limitReached) data.avertissement = limitMessage;
    }

    // Nettoyage : supprimer l'iframe si on n'est pas en mode debug
    if (iframe && !debug && !reading?.mount) { iframe.remove(); }

    if (!reading) console.log('[dataScrapper] Données récupérées pour les catégories :', Object.keys(data), data);

    return await excludeAIGeneratedFields(data);
}

/**
 * Convertit une date en objet Date à partir d'un texte au format "jj/mm/aaaa", ou la renvoie
 * telle quelle si c'est déjà un objet Date. Retourne null si vide/invalide.
 * @param {string|Date|null|undefined} value
 * @returns {Date|null}
 */
function parseFrenchDate(value) {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    const match = String(value).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!match) return null;
    const [, day, month, year] = match;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    return isNaN(date.getTime()) ? null : date;
}

/**
 * Formate un objet Date au format "jj/mm/aaaa" utilisé par Weda.
 * @param {Date} date
 * @returns {string}
 */
function formatFrenchDate(date) {
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
}

/**
 * Résout un argument dateRange (voir recoverData) en un objet {start, end} de type Date|null.
 * Accepte 0, 1 ou 2 éléments (objets Date ou texte "jj/mm/aaaa", chaîne vide ou absent = pas de
 * borne). La borne de fin est ramenée à 23:59:59.999 pour être inclusive sur toute la journée.
 * @param {Array<string|Date>} dateRange
 * @returns {{start: Date|null, end: Date|null}}
 */
function resolveDateRange(dateRange) {
    console.log("[dataScrapper] Resolving date range from:", dateRange);
    // Flatten nested arrays (handle error from LLM case where dateRange is [[value1, value2]] instead of [value1, value2])
    let flatDateRange = Array.isArray(dateRange) ? dateRange : [];
    if (flatDateRange.length === 1 && Array.isArray(flatDateRange[0])) {
        flatDateRange = flatDateRange[0];
    }
    const [startRaw, endRaw] = flatDateRange;
    console.log("[dataScrapper] Parsed raw start and end:", startRaw, endRaw);

    // Plage relative [n, unité] (ex. [7,'days'], [1,'month'], [1,'year']) : de il y a n unités jusqu'à aujourd'hui.
    const amount = Number(startRaw);
    console.log("[dataScrapper] Parsed amount for relative range:", amount);
    const unitMatch = typeof endRaw === 'string' ? endRaw.trim().toLowerCase().match(/^(day|jour|week|semaine|month|mois|year|an)/) : null;
    console.log("[dataScrapper] Parsed unit for relative range:", unitMatch);
    if (Number.isInteger(amount) && amount >= 0 && unitMatch && !String(startRaw).includes('/')) {
        const start = new Date();
        const unit = unitMatch[1];
        if (unit === 'day' || unit === 'jour') start.setDate(start.getDate() - amount);
        else if (unit === 'week' || unit === 'semaine') start.setDate(start.getDate() - 7 * amount);
        else if (unit === 'month' || unit === 'mois') start.setMonth(start.getMonth() - amount);
        else start.setFullYear(start.getFullYear() - amount);
        start.setHours(0, 0, 0, 0);
        const end = new Date();
        end.setHours(23, 59, 59, 999);
        return { start, end };
    }

    const start = parseFrenchDate(startRaw);
    const end = parseFrenchDate(endRaw);
    if (end) end.setHours(23, 59, 59, 999);
    const result = { start, end };
    console.log("[dataScrapper] Resolved date range:", result);
    return result;
}

/**
 * Vérifie si une date texte ("jj/mm/aaaa") est comprise dans la plage résolue. Une date non
 * parsable est conservée (on ne filtre pas silencieusement des données dont on ne comprend pas
 * le format).
 * @param {string|null|undefined} dateStr
 * @param {{start: Date|null, end: Date|null}} range
 * @returns {boolean}
 */
function isDateStringInRange(dateStr, range) {
    if (!range || (!range.start && !range.end)) return true;
    const date = parseFrenchDate(dateStr);
    if (!date) return true;
    if (range.start && date < range.start) return false;
    if (range.end && date > range.end) return false;
    return true;
}

/**
 * Filtre les données d'une catégorie selon la plage de dates résolue.
 * - Cas général (journées, vaccins, documents) : le résultat est un tableau d'entrées portant
 *   chacune un champ "date" au premier niveau, on filtre directement dessus.
 * - "charts" : le résultat est un objet {dates, parametres} où les dates sont des colonnes
 *   partagées par tous les paramètres ; il faut filtrer les colonnes (dates + valeurs
 *   correspondantes) plutôt que de traiter un tableau d'entrées.
 * - "grossesse" : chaque suivi n'a pas de champ "date" exploitable au premier niveau, mais une
 *   grossesse est pertinente pour toute la période [datePresumeeDebut, datePresumeeDebut + 1 an]
 *   (suivi post-partum inclus) : on la garde dès que cette période chevauche la plage demandée.
 * - Catégories sans date exploitable et sans notion de période (etatCivil, antecedents,
 *   contacts) : laissées telles quelles, ce ne sont pas des événements datés unitaires.
 * @param {*} categoryData - Résultat retourné par recoverMainViewData pour une catégorie
 * @param {{start: Date|null, end: Date|null}} range
 * @param {string} category - Nom de la catégorie (clé de SELECTORS.categories)
 * @returns {*} Données filtrées (ou inchangées si non applicable)
 */
function filterCategoryDataByDateRange(categoryData, range, category) {
    if (!range || (!range.start && !range.end)) return categoryData;

    if (category === 'charts') return filterChartsByDateRange(categoryData, range);
    if (category === 'grossesse') return filterGrossesseByDateRange(categoryData, range);

    if (!Array.isArray(categoryData)) return categoryData;
    return categoryData.filter(entry => isDateStringInRange(entry?.date, range));
}

/**
 * Filtre les données de la catégorie "charts" en ne conservant que les colonnes (dates et
 * valeurs associées de chaque paramètre) comprises dans la plage demandée.
 * @param {{dates: Array<string>, parametres: Array<{nom: string, valeurs: Array}>}|*} categoryData
 * @param {{start: Date|null, end: Date|null}} range
 * @returns {*} Données filtrées, ou categoryData inchangé si la structure n'est pas celle attendue
 */
function filterChartsByDateRange(categoryData, range) {
    if (!categoryData || !Array.isArray(categoryData.dates)) return categoryData;

    const keepIndexes = categoryData.dates
        .map((date, index) => ({ date, index }))
        .filter(({ date }) => isDateStringInRange(date, range))
        .map(({ index }) => index);

    return {
        dates: keepIndexes.map(index => categoryData.dates[index]),
        parametres: (categoryData.parametres || []).map(parametre => ({
            nom: parametre.nom,
            valeurs: keepIndexes.map(index => parametre.valeurs[index]),
        })),
    };
}

/**
 * Filtre les données de la catégorie "grossesse" : un suivi de grossesse est conservé dès que
 * la plage demandée chevauche la période [datePresumeeDebut, datePresumeeDebut + 1 an], la
 * grossesse restant pertinente jusqu'à un an après son début (suivi post-partum compris).
 * Un suivi sans datePresumeeDebut exploitable est conservé par précaution.
 * @param {Array<Object>|*} categoryData
 * @param {{start: Date|null, end: Date|null}} range
 * @returns {*} Données filtrées, ou categoryData inchangé si ce n'est pas un tableau
 */
function filterGrossesseByDateRange(categoryData, range) {
    if (!Array.isArray(categoryData)) return categoryData;

    return categoryData.filter(entry => {
        const debut = parseFrenchDate(entry?.datePresumeeDebut);
        if (!debut) return true;

        const finPeriodePertinente = new Date(debut);
        finPeriodePertinente.setFullYear(finPeriodePertinente.getFullYear() + 1);

        const grossesseApresPlage = range.end && debut > range.end;
        const grossesseAvantPlage = range.start && finPeriodePertinente < range.start;
        return !grossesseApresPlage && !grossesseAvantPlage;
    });
}

/**
 * S'assure que les champs de filtre de dates propres à Weda pour la catégorie "documents"
 * (#HistoriqueUCForm1_TextBoxDate1 / #HistoriqueUCForm1_TextBoxDate2) couvrent bien la plage de
 * dates demandée. Si ce n'est pas le cas, élargit les champs puis relance la recherche via
 * #HistoriqueUCForm1_ButtonFindPieceJointe.
 * @param {HTMLIFrameElement} iframe
 * @param {{start: Date|null, end: Date|null}} range
 * @returns {Promise<void>}
 */
async function ensureDocumentsDateRangeCovers(iframe, range) {
    console.log('[dataScrapper] Vérification du filtre de dates Weda pour la catégorie documents', range);
    // Sans plage demandée, on considère tout de même qu'il faut couvrir l'intégralité de
    // l'historique (01/01/1900 à aujourd'hui), Weda limitant sinon les documents affichés.
    const effectiveRange = {
        start: range?.start || parseFrenchDate('01/01/1900'),
        end: range?.end || new Date(),
    };

    const iframeDocument = iframe.contentDocument || iframe.contentWindow.document;
    const dateField1 = iframeDocument.querySelector('#HistoriqueUCForm1_TextBoxDate1');
    const dateField2 = iframeDocument.querySelector('#HistoriqueUCForm1_TextBoxDate2');
    if (!dateField1 || !dateField2) {
        console.warn('[dataScrapper] Champs de filtre de dates introuvables pour la catégorie documents');
        return;
    }

    const currentStart = parseFrenchDate(dateField1.value);
    const currentEnd = parseFrenchDate(dateField2.value);
    const covers =
        currentStart && currentStart <= effectiveRange.start &&
        currentEnd && currentEnd >= effectiveRange.end;
    if (covers) return;

    console.log('[dataScrapper] Élargissement du filtre de dates Weda pour la catégorie documents', { currentStart: dateField1.value, currentEnd: dateField2.value, effectiveRange });

    dateField1.value = formatFrenchDate(effectiveRange.start);
    dateField1.dispatchEvent(new Event('change', { bubbles: true }));

    dateField2.value = formatFrenchDate(effectiveRange.end);
    dateField2.dispatchEvent(new Event('change', { bubbles: true }));

    const findButton = iframeDocument.querySelector('#HistoriqueUCForm1_ButtonFindPieceJointe');
    if (!findButton) {
        console.warn('[dataScrapper] Bouton de recherche des documents introuvable (#HistoriqueUCForm1_ButtonFindPieceJointe)');
        return;
    }
    findButton.click();
    await loadingIsComplete(iframe, 'élargissement du filtre de dates des documents');
}

async function loadFullPage(iframeDocument) {
    clicCSPLockedElement('#HistoriqueUCForm1_LinkButtonSuiteWeda', "#dataScrapperIframe");
    await loadingIsComplete(iframeDocument.defaultView.frameElement, "Chargement full page");
}

/**
 * Attend que l'animation de chargement soit terminée dans l'iframe
 * @param {HTMLIFrameElement} iframe - L'iframe contenant la page d'historique
 * @returns {Promise<void>}
 */
async function loadingIsComplete(iframe, raisonAttente = "N/A") {
    const iframeDocument = iframe.contentDocument || iframe.contentWindow.document;
    const progressSelector = '#UpdateProgress2'
    function progessElementIsVisible() {
        const progressElement = iframeDocument.querySelector(progressSelector);
        return progressElement && progressElement.getAttribute('aria-hidden') !== 'true';
    }

    console.log('[dataScrapper] Début de l\'attente du chargement', raisonAttente);
    console.log('[dataScrapper] Progress element visible ?', progessElementIsVisible());

    const apparu = await waitUntil(progessElementIsVisible, {
        maxRetry: 10, // 10 * 50ms = 500ms max pour que l'élément de chargement apparaisse
        label: `affichage du chargement (${raisonAttente})`,
    });
    if (!apparu) return;
    console.log('[dataScrapper] Chargement détecté, attente de la fin', raisonAttente);

    const termine = await waitUntil(() => !progessElementIsVisible(), {
        maxRetry: 200, // 200 * 50ms = 10s max
        label: `fin du chargement (${raisonAttente})`,
    });
    if (!termine) return;

    console.log('[dataScrapper] Chargement terminé', raisonAttente);

    return new Promise(resolve => setTimeout(resolve, 100)); // On attend un peu pour être sûr que le DOM est stable
}

/**
 * Attend qu'une condition devienne vraie, en la testant à intervalles réguliers.
 * (voir waitUntil dans iframeHelpers.js)
 */

/**
 * Vérifie, de façon instantanée (sans attente), si la catégorie donnée est déjà
 * chargée/affichée dans l'iframe. Selon la catégorie, loadedCheck est soit un texte à
 * chercher dans #LabelCommandAffiche, soit une fonction personnalisée recevant l'iframe
 * et retournant un booléen.
 * @param {HTMLIFrameElement} iframe - L'iframe contenant la page d'historique
 * @param {string} category - Nom de la catégorie (clé de SELECTORS.categories)
 * @returns {boolean} true si la catégorie est déjà chargée
 */
function isCategoryLoaded(iframe, category) {
    const categorySelectors = SELECTORS.categories[category];
    if (!categorySelectors) {
        console.warn(`[dataScrapper] Catégorie inconnue : ${category}`);
        return false;
    }

    if (typeof categorySelectors.loadedCheck === 'function') {
        return categorySelectors.loadedCheck(iframe);
    }

    const titleElement = iframe.contentDocument.querySelector("#LabelCommandAffiche");
    return !!(titleElement && titleElement.textContent.includes(categorySelectors.loadedCheck));
}

async function categoryLoadingComplete(iframe, category, retries = 200) {
    const categorySelectors = SELECTORS.categories[category];
    console.log(`[dataScrapper] Attente du chargement de la catégorie ${category}`, `de loadedCheck : ${categorySelectors?.loadedCheck}`);
    if (!categorySelectors) {
        console.warn(`[dataScrapper] Catégorie inconnue : ${category}`);
        return;
    }

    const chargee = await waitUntil(() => isCategoryLoaded(iframe, category), {
        maxRetry: retries,
        label: `chargement de la catégorie ${category}`,
    });
    if (chargee) {
        console.log(`[dataScrapper] Chargement de la catégorie ${category} terminé`);
    }
}

/**
 * Vérifie si les données de la catégorie "charts" (Graphiques et tableaux) sont chargées,
 * en cherchant la présence de .suivicollection dans le sous-iframe imbriqué.
 * @param {HTMLIFrameElement} iframe - L'iframe contenant la page d'historique
 * @returns {boolean} true si les données de suivi sont détectées
 */
function chartsLoadedCheck(iframe) {
    const mainContainer = iframe.contentDocument.querySelector(SELECTORS.categories.charts.mainContainer);
    if (mainContainer?.querySelector('.suivicollection')) return true;
    const nestedIframe = mainContainer?.querySelector('iframe');
    const nestedDoc = nestedIframe?.contentDocument || nestedIframe?.contentWindow?.document;
    return !!nestedDoc?.querySelector('.suivicollection');
}

/**
 * Creation d'une iframe cachée pour charger la page d'historique patient et récupérer les données
 * (voir createHiddenIframe dans iframeHelpers.js)
 */


/**
 * Constructeur d'url pour la page d'historique patient (voir getCurrentPatientPageUrl dans patientLink.js)
 * @param {string} [patientId] - Patient ciblé ; sinon déduit de l'URL de la page courante.
 */
async function constructPatientHistoryUrl(patientId = null) {
    const urlToLoad = await getCurrentPatientPageUrl('/FolderMedical/PopUpHistoriqueForm.aspx', patientId);
    console.log(`[dataScrapper] URL de la page d'historique : ${urlToLoad}`);
    return urlToLoad;
}

/**
 * Récupère le texte nettoyé (trim) d'un élément, ou de l'élément trouvé par un sélecteur
 * à l'intérieur de root. Retourne null si l'élément est absent ou son texte vide.
 * @param {HTMLElement} root - Élément racine dans lequel chercher (ou l'élément lui-même si selector est omis)
 * @param {string} [selector] - Sélecteur CSS de l'élément cible, relatif à root
 * @returns {string|null} Texte trouvé, ou null
 */
function textOf(root, selector) {
    const el = selector ? root?.querySelector(selector) : root;
    return el?.textContent.trim() || null;
}

/**
 * Nettoie un nom d'auteur brut et le décompose en prénom / nom.
 * Les noms bruts extraits de Weda ont typiquement la forme :
 *   "Dr. Prenom NOM : Généraliste"
 *   "Mme Prenom NOM : Infirmier salarié"
 *   "Dr. Prenom NOM : Généraliste"
 * On retire donc :
 *   - le titre de civilité éventuel en tête ("Dr.", "Pr.", "Mme", "M", "Melle")
 *   - la fonction/spécialité éventuelle en fin (après " : ")
 * Le nom de famille est déduit des mots consécutifs en fin de chaîne écrits en
 * majuscules (ex: "NOM COMPOSE ENDEUX"), le reste formant le prénom.
 * @param {string|null} rawName - Nom brut potentiellement préfixé d'un titre et suffixé d'une fonction
 * @returns {{author: string|null, author_prenom: string|null, author_nom: string|null}}
 */
function cleanAuthorName(rawName) {
    if (!rawName) return { author: null, author_prenom: null, author_nom: null };

    // On retire la fonction/spécialité éventuelle après " : "
    let name = rawName.split(':')[0].trim();
    // On retire le titre de civilité éventuel en tête
    name = name.replace(/^(Dr|Pr|Mme|M|Melle)\.?\s+/i, '').trim();

    if (!name) return { author: null, author_prenom: null, author_nom: null };

    // Le nom de famille est composé des mots consécutifs en majuscules en fin de chaîne
    const words = name.split(/\s+/);
    let nomWordsCount = 0;
    for (let i = words.length - 1; i >= 0; i--) {
        const word = words[i];
        if (word === word.toUpperCase() && /[A-ZÀ-Ý]/.test(word)) {
            nomWordsCount++;
        } else {
            break;
        }
    }

    const author_nom = nomWordsCount > 0 ? words.slice(words.length - nomWordsCount).join(' ') : null;
    const author_prenom = nomWordsCount < words.length ? words.slice(0, words.length - nomWordsCount).join(' ') : null;

    return { author: name, author_prenom, author_nom };
}

/**
 * Extrait le texte d'un bloc en évitant que le contenu de balises adjacentes (spans, td, etc.)
 * ne soit accolé sans séparateur (ex: "DESMAUX" + "NATHALIE" => "DESMAUXNATHALIE").
 * On travaille sur un clone pour ne pas modifier le DOM d'origine, car l'iframe étant cachée
 * (display:none), innerText ne fonctionne pas (nécessite un layout calculé).
 * Utilisé comme filet de sécurité pour les sous-parties trop complexes à structurer finement.
 * @param {HTMLElement} element - L'élément dont on veut extraire le texte
 * @returns {string} Texte extrait, avec des retours à la ligne entre les blocs et un espace entre les éléments en ligne
 */
function extractRawBlockText(element) {
    const clone = element.cloneNode(true);

    // Les <br> deviennent des retours à la ligne explicites
    clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));

    // Balises de type "bloc" : on sépare par un retour à la ligne, sinon par un simple espace
    const blockTags = new Set(['DIV', 'TR', 'TABLE', 'TBODY', 'P', 'LI', 'UL', 'OL']);
    clone.querySelectorAll('*').forEach(el => {
        const separator = blockTags.has(el.tagName) ? '\n' : ' ';
        el.insertAdjacentText('afterend', separator);
    });

    return clone.textContent
        .split('\n')
        .map(line => line.replace(/[ \t\u00A0]+/g, ' ').trim())
        .filter(line => line.length > 0)
        .join('\n');
}

/**
 * Parse le bloc "État civil" du patient
 * @param {HTMLElement} container - Le mainContainer de la catégorie etatCivil
 * @returns {Object} Données structurées de l'état civil
 */
function parseEtatCivil(container) {
    const get = suffix => textOf(container, `[id$="${suffix}"]`);

    const medecinTraitantEl = container.querySelector('[id$="LabelMedecinTraitant"]');
    const medecinTraitant = medecinTraitantEl ? {
        nom: textOf(medecinTraitantEl),
        dateDebutContrat: (medecinTraitantEl.getAttribute('title') || '').match(/Date de début de contrat\s*:\s*([\d/]+)/)?.[1] || null,
    } : null;

    // Adresses et moyens de communication : structure trop variable pour être finement typée,
    // on récupère chaque ligne (tr) sous forme de texte brut nettoyé.
    const coordonnees = Array.from(container.querySelectorAll('.table-address-comunication tr'))
        .map(row => extractRawBlockText(row))
        .filter(text => text.length > 0);

    return {
        identite: {
            civilite: get('LabelPatientCivilite'),
            nom: get('LabelPatientNom'),
            prenom: get('LabelPatientPrenom'),
            nomNaissance: get('LabelNomPrenomUtilise'),
            prenomNaissance: get('LabelPatientJeuneFille'),
            dateNaissance: get('LabelPatientDateNaissance'),
            age: get('LabelPatientAge'),
            lieuNaissance: get('LabelPatientLieuNaissance'),
        },
        securiteSociale: {
            numero: get('LabelPatientSecuriteSocial'),
            regimeCode: get('LabelCarteVitalRegime'),
            regimeOrganisme: get('LabelCarteVitalOrganisme'),
        },
        medecinTraitant,
        coordonnees,
        infosDiverses: get('LabelInfoDiverses'),
        annotationsPerso: get('LabelUserPatientAnnotation'),
    };
}

/**
 * Parse le bloc "Contacts" du patient (praticiens du cabinet et correspondants externes)
 * @param {HTMLElement} container - Le mainContainer de la catégorie contacts
 * @returns {Array<Object>} Liste des contacts
 */
function parseContacts(container) {
    const block = container.querySelector('.sc') || container;
    const entryDivs = Array.from(block.children).filter(el => el.tagName === 'DIV' && !el.classList.contains('st'));

    return entryDivs.map(div => {
        const title = div.getAttribute('title') || null;
        let type = 'correspondant_avec_lien';
        if (title?.startsWith('P.S. du cabinet')) {
            type = 'praticien_cabinet';
        } else if (title?.startsWith('Correspondant sans lien WEDA')) {
            type = 'correspondant_sans_lien';
        }
        return {
            type,
            info: title,
            texte: extractRawBlockText(div),
        };
    });
}

/**
 * Extrait la première date suivant un libellé (ex: "Alerte : 11/07/2031").
 * @param {string} text
 * @param {string} label
 * @returns {string|null}
 */
function extractAntecedentDate(text, label) {
    const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`${escapedLabel}\\s*:\\s*(\\d{2}\\/\\d{2}\\/\\d{4})`, 'i');
    return text.match(regex)?.[1] || null;
}

/**
 * Extrait la première date "ponctuelle" (date isolée non rattachée à Début/Fin/Alerte).
 * @param {string} text
 * @param {{debut: string|null, fin: string|null, alerte: string|null}} datesConnues
 * @returns {string|null}
 */
function extractAntecedentDatePonctuelle(text, datesConnues) {
    const allDates = Array.from(text.matchAll(/\b(\d{2}\/\d{2}\/\d{4})\b/g)).map(match => match[1]);
    const excluded = new Set([datesConnues.debut, datesConnues.fin, datesConnues.alerte].filter(Boolean));
    const ponctuelle = allDates.find(date => !excluded.has(date));
    return ponctuelle || null;
}

/**
 * Nettoie le titre d'antécédent depuis la première ligne textuelle.
 * @param {string} firstLine
 * @returns {string|null}
 */
function cleanAntecedentTitle(firstLine) {
    if (!firstLine) return null;

    let title = firstLine
        .replace(/\(\s*(Début|Fin|Alerte)\s*(le)?\s*:\s*\d{2}\/\d{2}\/\d{4}\s*\)/gi, '')
        .replace(/\[[^\]]+\]/g, '')
        .replace(/\b(Début|Fin|Alerte)\s*:\s*\d{2}\/\d{2}\/\d{4}\.?/gi, '')
        .replace(/\b(Lat[eé]ralit[eé])\s*:\s*[^.]+/gi, '')
        .trim();

    // Cas fréquents: "rubrique : nom de l'atcd"
    if (title.includes(':')) {
        const parts = title.split(':').map(part => part.trim()).filter(Boolean);
        if (parts.length > 1) {
            const candidate = parts[parts.length - 1];
            if (/[A-Za-zÀ-ÿ]/.test(candidate) && !/^\d{2}\/\d{2}\/\d{4}/.test(candidate)) {
                title = candidate;
            }
        }
    }

    title = title.replace(/[\s.]+$/g, '').trim();
    return title || null;
}

/**
 * Parse une entrée d'antécédent en structure exploitable (sans conserver de doublon brut).
 * @param {string} text
 * @returns {Object}
 */
function parseAntecedentItem(text) {
    const lines = (text || '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
    const firstLine = lines[0] || null;
    const fullText = lines.join(' ');

    const cim10Code = firstLine?.match(/\[([^\]]+)\]/)?.[1] || null;
    const debut = extractAntecedentDate(fullText, 'Début');
    const fin = extractAntecedentDate(fullText, 'Fin');
    const alerte = extractAntecedentDate(fullText, 'Alerte');
    const ponctuelle = extractAntecedentDatePonctuelle(fullText, { debut, fin, alerte });

    const descriptionLines = lines.slice(1).filter(line => !/\b(Début|Fin|Alerte)\s*:/.test(line));
    const description = descriptionLines.length > 0 ? descriptionLines.join('\n') : null;

    return {
        titre: cleanAntecedentTitle(firstLine),
        cim10Code,
        dates: {
            debut,
            fin,
            ponctuelle,
            alerte,
        },
        description,
    };
}

/**
 * Méthode centrale : un antécédent est libre s'il est signalé "Non pris en compte dans la sécurisation".
 * @param {Element} element bloc ou table d'un antécédent
 * @returns {boolean}
 */
function estAntecedentLibre(element) {
    return !!element?.querySelector('[title^="Non pris en compte dans la sécurisation"]');
}

/**
 * Parse le bloc "Antécédents" du patient, organisé en sections (Médicaux, Chirurgicaux, Gynécologiques, etc.)
 * Chaque section commence par un div.st > .sm contenant le titre de la section.
 * @param {HTMLElement} container - Le mainContainer de la catégorie antecedents
 * @returns {Array<Object>} Liste des sections avec items structurés (sans doublons de données)
 */
function parseAntecedents(container) {
    const block = container.querySelector('.sc') || container;
    const children = Array.from(block.children);

    const sections = [];
    let currentSection = null;

    for (const child of children) {
        if (child.classList.contains('st')) {
            if (currentSection && currentSection.items.length > 0) {
                sections.push(currentSection);
            }
            const titleEl = child.querySelector('.sm');
            currentSection = {
                titre: (titleEl || child).textContent.trim(),
                items: [],
            };
        } else {
            if (!currentSection) {
                currentSection = {
                    titre: "Général",
                    items: [],
                };
            }
            const text = extractRawBlockText(child);
            if (text) {
                const item = parseAntecedentItem(text);
                // Un antécédent libre est signalé par l'icône "Non pris en compte dans la sécurisation"
                item.libre = estAntecedentLibre(child);
                currentSection.items.push(item);
            }
        }
    }
    if (currentSection && currentSection.items.length > 0) {
        sections.push(currentSection);
    }

    return sections;
}

/**
 * Filtre le résultat de parseAntecedents (sections d'antécédents) selon le type (libre/codifié) et/ou
 * une plage de dates portant sur un seul champ de date à la fois (debut, fin, ponctuelle ou alerte).
 * Les sections qui n'ont plus aucun item après filtrage sont retirées du résultat.
 * @param {Array<{titre: string, items: Array<Object>}>} sections résultat de parseAntecedents
 * @param {{type?: 'libre'|'codifie', champDate?: 'debut'|'fin'|'ponctuelle'|'alerte', dateRange?: Array<string>}} [filtre]
 * @returns {Array<{titre: string, items: Array<Object>}>} sections filtrées (nouveau tableau, ne mute pas l'entrée)
 */
function filtrerAntecedents(sections, { type, champDate, dateRange } = {}) {
    if (!Array.isArray(sections)) return sections;
    if (!type && !champDate) return sections;

    const range = champDate ? resolveDateRange(dateRange) : null;

    return sections
        .map(section => ({
            titre: section.titre,
            items: section.items.filter(item => {
                if (type === 'libre' && !item.libre) return false;
                if (type === 'codifie' && item.libre) return false;
                if (champDate && !isDateStringInRange(item.dates?.[champDate], range)) return false;
                return true;
            })
        }))
        .filter(section => section.items.length > 0);
}

/**
 * Extrait l'identifiant d'événement (Eve) et de fichier (Fil) depuis un attribut onclick
 * de type OpenViewBinaryForm('Eve=xxx&Fil=yyy&...', '...')
 * @param {string} onclickAttr - Le contenu de l'attribut onclick
 * @returns {{eventId: string|null, fileId: string|null}}
 */
function extractDocMetaFromOnclick(onclickAttr) {
    const eventId = onclickAttr?.match(/Eve=(\d+)/)?.[1] || null;
    const fileId = onclickAttr?.match(/Fil=(\d+)/)?.[1] || null;
    return { eventId, fileId };
}

/**
 * Extrait le nom de fichier (depuis l'action "Supprimer") et le statut DMP
 * (présent = span, envoyable = lien <a>) depuis le tableau d'actions d'un document.
 * @param {HTMLElement} actionsTable - Le petit tableau contenant Renommer/Supprimer/We/DMP
 * @returns {{fileName: string|null, dmp: 'present'|'sendable'|null}}
 */
function extractDocActions(actionsTable) {
    if (!actionsTable) return { fileName: null, dmp: null };
    const supprimerDiv = actionsTable.querySelector('[onclick^="Dec("]');
    const fileName = supprimerDiv?.getAttribute('onclick')?.match(/Dec\([^,]*,\s*'le document ([^']+)'/)?.[1] || null;
    const dmpSpan = actionsTable.querySelector('span[id^="DMPPJ"]');
    const dmpLink = actionsTable.querySelector('a[id^="DMPPJ"]');
    const dmp = dmpSpan ? 'present' : (dmpLink ? 'sendable' : null);
    return { fileName, dmp };
}

/**
 * Parse le bloc "Documents" (pièces jointes de la catégorie "documents"), qui peut être
 * affiché par Weda sous deux formes différentes selon le mode d'affichage choisi par
 * l'utilisateur :
 *   - vue carte   : div.pjm > div.pja (une carte par document)
 *   - vue tableau : table.fs-table > tr.grid-item_tr (une ligne par document)
 * @param {HTMLElement} container - Le mainContainer de la catégorie documents
 * @returns {Array<Object>} Liste des documents, au format unifié
 */
function parseDocuments(container) {
    const tableView = container.querySelector('table.fs-table');
    if (tableView) {
        return parseDocumentsTableView(tableView);
    }
    const cardView = container.querySelector('.pjm');
    if (cardView) {
        return parseDocumentsCardView(cardView);
    }
    console.warn("[dataScrapper] Vue documents non reconnue, dump brut en secours");
    return { rawLines: extractRawBlockText(container).split('\n') };
}

/**
 * Parse la vue tableau (table.fs-table) de la catégorie documents
 * @param {HTMLElement} table - L'élément table.fs-table
 * @returns {Array<Object>} Liste des documents
 */
function parseDocumentsTableView(table) {
    const rows = table.querySelectorAll(':scope > tbody > tr.grid-item_tr');
    return Array.from(rows).map(row => {
        const cells = row.querySelectorAll(':scope > td');
        const date = textOf(cells[0]);
        const category = textOf(cells[1]);
        const type = cells[2]?.getAttribute('title')?.trim() || textOf(cells[2]);
        const description = cells[3]?.getAttribute('title')?.trim() || textOf(cells[3]);
        const isExternal = !!cells[4]?.querySelector('span[title="Document externe"]');
        const { eventId, fileId } = extractDocMetaFromOnclick(cells[0]?.getAttribute('onclick'));
        const actionsTable = cells[5]?.querySelector('table');
        const { fileName, dmp } = extractDocActions(actionsTable);
        return { date, category, type, description: description || null, isExternal, eventId, fileId, fileName, dmp };
    }).filter(doc => doc.date || doc.fileId);
}

/**
 * Parse la vue carte (div.pjm > div.pja) de la catégorie documents
 * @param {HTMLElement} pjmDiv - L'élément div.pjm
 * @returns {Array<Object>} Liste des documents
 */
function parseDocumentsCardView(pjmDiv) {
    const items = pjmDiv.querySelectorAll(':scope > .pja');
    return Array.from(items).map(item => {
        const infoTable = item.querySelector('table.pjii');
        const rows = infoTable?.querySelectorAll(':scope > tbody > tr') || [];
        const date = textOf(rows[0]);
        const category = textOf(rows[2]);
        const type = textOf(rows[3], 'span');
        const isExternal = !!item.querySelector('span[title="Document externe"]');
        const { eventId, fileId } = extractDocMetaFromOnclick(infoTable?.getAttribute('onclick'));
        const actionsTable = item.querySelectorAll('table')[1] || null;
        const { fileName, dmp } = extractDocActions(actionsTable);
        const description = textOf(item, ':scope > .cfc');
        return { date, category, type, description, isExternal, eventId, fileId, fileName, dmp };
    });
}


/**
 * Parse le bloc "Grossesse" du patient (un .sc par suivi de grossesse).
 * Note : les calendriers de semaines (tableaux de dates par S.A.) et leur légende ne sont
 * pas extraits, ces données étant recalculables à partir des dates déjà récupérées.
 * @param {HTMLElement} container - Le mainContainer de la catégorie grossesse
 * @returns {Array<Object>} Liste des suivis de grossesse structurés
 */
function parseGrossesse(container) {
    const suiviContainers = container.querySelectorAll(usualSubContainer);
    return Array.from(suiviContainers).map(parseSuiviGrossesse);
}

/**
 * Parse un suivi de grossesse individuel
 * @param {HTMLElement} suivi - Élément .sc d'un suivi de grossesse
 * @returns {Object} Données structurées du suivi
 */
function parseSuiviGrossesse(suivi) {
    // Ligne d'en-tête : icône, statut (+ terme "S.A." si en cours), initiales de l'auteur
    const headerCells = Array.from(suivi.querySelectorAll('table.st tr td'));
    const statutText = textOf(headerCells[1]);
    const terme = headerCells.length === 4 ? textOf(headerCells[2]) : null;
    const auteurInitiales = textOf(headerCells[headerCells.length - 1]);

    const enCours = statutText === "Grossesse en cours";
    const dateFinTheorique = !enCours ? statutText?.match(/Fin théorique le\s*:\s*([\d/]+)/)?.[1] || null : null;

    // Informations clé/valeur (dernières règles, dates présumées, etc.) et commentaires libres
    // associés (ex: "La patiente a moins de deux enfants à charge...")
    const informations = {};
    const commentairesEffectifs = [];
    suivi.querySelectorAll('.stx > .information').forEach(div => {
        const spans = div.querySelectorAll(':scope > span');
        if (spans.length === 2) {
            const label = spans[0].textContent.trim().replace(/\s*:\s*$/, '');
            informations[label] = spans[1].textContent.trim();
        } else {
            const text = div.textContent.trim();
            if (text) commentairesEffectifs.push(text);
        }
    });

    // Tableau des congés (identifié par son icône dédiée), positionné en superposition
    const congesTable = Array.from(suivi.querySelectorAll('.stx table')).find(t => t.querySelector('.img16Conges'));
    let conges = null;
    if (congesTable) {
        const rows = Array.from(congesTable.querySelectorAll('tr')).slice(1); // 1ère ligne = titre/icône
        const debutCongePrenatal = rows.find(r => r.textContent.includes('Début de congé prénatal'))
            ?.querySelectorAll('td')[1]?.textContent.trim() || null;
        const finCongePostnatal = rows.find(r => r.textContent.includes('Fin de congé postnatal'))
            ?.querySelectorAll('td')[1]?.textContent.trim() || null;
        const commentaires = rows
            .filter(r => !r.textContent.includes('Début de congé prénatal') && !r.textContent.includes('Fin de congé postnatal'))
            .map(r => extractRawBlockText(r))
            .filter(Boolean);
        conges = { debutCongePrenatal, finCongePostnatal, commentaires: commentaires.length > 0 ? commentaires : null };
    }

    // Commentaire libre saisi par le praticien
    const commentaire = textOf(suivi, '.stx > .comment');

    // Ligne de bas de bloc : "Saisie le DATE par NOM"
    const saisieDiv = Array.from(suivi.querySelectorAll('.stx > div')).find(d => d.textContent.trim().startsWith('Saisie le'));
    const saisieMatch = saisieDiv?.textContent.trim().match(/Saisie le\s*([\d/]+)\s*par\s*(.+)/);

    return {
        statut: enCours ? "en_cours" : "termine",
        dateFinTheorique,
        terme,
        auteurInitiales,
        dernieresRegles: informations["Dernières règles"] || null,
        datePresumeeDebut: informations["Date présumée de début de grossesse"] || null,
        datePresumeeFin: informations["Date présumée de fin de grossesse"] || null,
        dateAccouchementReference: informations["Date d'accouchement de référence Sécurité Sociale"] || null,
        commentairesEffectifs: commentairesEffectifs.length > 0 ? commentairesEffectifs : null,
        conges,
        commentaire,
        saisieLe: saisieMatch?.[1] || null,
        ...cleanAuthorName(saisieMatch?.[2]?.trim()),
    };
}


/**
 * Parse le bloc "Vaccins et rappels" du patient.
 * Les séries normales (vaccins/rappels courants) sont organisées en div.sc, avec un div.st
 * (titre de série + bouton "supprimer toute la série") suivi d'un ou plusieurs div[name^="dh"]
 * contenant chacun une entrée (vaccin ou rappel). On aplatit ces séries en une simple liste
 * d'entrées, chacune portant sa propre date au premier niveau et le nom de la série en tag
 * ("serie"), plutôt que de regrouper les entrées par série.
 * Les entrées importées d'un ancien logiciel (div.sc[name="divwc"]) ne sont pas dans ce
 * mainContainer : elles se trouvent dans le conteneur "legacy" partagé avec les autres
 * catégories journalières (categorySelectors.legacy), disponible uniquement si includeLegacy.
 * Elles sont ajoutées à la même liste plate, avec un flag imported:true.
 * @param {HTMLElement} container - Le mainContainer de la catégorie vaccins
 * @param {Document} doc - Le document dans lequel chercher le conteneur legacy
 * @param {boolean} includeLegacy - Si true, récupère aussi les entrées importées d'un ancien logiciel
 * @param {Object} categorySelectors - Les sélecteurs de la catégorie (SELECTORS.categories.vaccins)
 * @returns {Array<Object>} Liste plate des entrées de vaccins/rappels
 */
function parseVaccins(container, doc, includeLegacy = false, categorySelectors = null) {
    const scDivs = container.querySelectorAll(usualSubContainer);
    const entries = Array.from(scDivs).flatMap(parseVaccinSerie);

    if (includeLegacy && categorySelectors?.legacy) {
        const legacyContainer = doc.querySelector(categorySelectors.legacy.mainContainer);
        if (legacyContainer) {
            const legacyDivs = legacyContainer.querySelectorAll(categorySelectors.legacy.subContainer);
            const legacyEntries = Array.from(legacyDivs).map(parseVaccinLegacyEntry);
            console.log(`[dataScrapper] ${legacyEntries.length} entrée(s) de vaccin importée(s) d'un ancien logiciel détectée(s)`);
            entries.push(...legacyEntries);
        }
    }

    return entries;
}

/**
 * Parse une série de vaccins/rappels (ex: "DTP", "DÉPISTAGES") et retourne ses entrées
 * aplaties, chacune taguée avec le nom de la série.
 * @param {HTMLElement} scDiv - Élément .sc représentant la série
 * @returns {Array<Object>} Entrées de la série, chacune avec un champ "serie"
 */
function parseVaccinSerie(scDiv) {
    const serie = textOf(scDiv, ':scope > .st table td');
    const entryWrappers = scDiv.querySelectorAll(':scope > div[name^="dh"]');
    return Array.from(entryWrappers)
        .map(wrapper => parseVaccinEntry(wrapper.querySelector(':scope > div')))
        .filter(Boolean)
        .map(entry => ({ serie, ...entry }));
}

/**
 * Parse une entrée individuelle (vaccin injecté ou rappel programmé) au sein d'une série
 * @param {HTMLElement} entryDiv - Le div contenant l'entrée (celui portant onmouseover="Vac(...)")
 * @returns {Object|null} Données structurées de l'entrée, ou null si absent
 */
function parseVaccinEntry(entryDiv) {
    if (!entryDiv) return null;

    const iconSpan = entryDiv.querySelector('.stt [class^="img16"]');
    const isRappel = iconSpan?.getAttribute('title') === 'Rappel';
    const type = isRappel ? 'rappel' : 'vaccin';

    // Cellule de titre : ex "repevax  24/11/2025" ou "CCR pour le 01/09/2023  Effectué"
    const titleCell = entryDiv.querySelector('.stt td');
    const effectueDansTitre = !!titleCell?.querySelector('.rouge');
    const titleText = (titleCell?.textContent || '').replace(/\s+/g, ' ').replace('Effectué', '').trim();
    const date = titleText.match(/(\d{2}\/\d{2}\/\d{4})/)?.[1] || null;
    const label = titleText
        .replace(/\d{2}\/\d{2}\/\d{4}/, '')
        .replace(/pour le\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim() || null;

    let injection = null, effectue = effectueDansTitre, lot = null, expiration = null, author = null, resultat = null;
    entryDiv.querySelectorAll(':scope > .stx').forEach(div => {
        const lsSpan = div.querySelector('.ls');
        if (lsSpan) {
            author = lsSpan.textContent.trim().replace(/^Auteur de l'alerte\s*:\s*/, '').trim();
            return;
        }

        const text = div.textContent.trim();
        if (text.startsWith('N° lot')) lot = text.replace(/^N° lot\s*:\s*/, '').trim();
        else if (text.startsWith("Date d'expiration")) expiration = text.replace(/^Date d'expiration\s*:\s*/, '').trim();
        else if (text.startsWith("Auteur de l'alerte")) author = text.replace(/^Auteur de l'alerte\s*:\s*/, '').trim();
        else if (/injection/i.test(text)) {
            effectue = effectue || !!div.querySelector('.rouge');
            injection = text.replace('Effectué', '').trim();
        }
        else if (text) resultat = text;
    });

    return { date, type, label, effectue, injection, lot, expiration, ...cleanAuthorName(author), resultat };
}

/**
 * Parse une entrée importée d'un ancien logiciel (div.sc[name="divwc"])
 * @param {HTMLElement} div - Élément .sc portant l'attribut name="divwc"
 * @returns {Object} Entrée aplatie, au même format que parseVaccinEntry
 */
function parseVaccinLegacyEntry(div) {
    const cells = div.querySelectorAll(':scope > table.st td');
    const date = textOf(cells[1]);

    const stxDivs = Array.from(div.querySelectorAll(':scope > .stx'));
    const produit = stxDivs.find(d => !d.textContent.includes('Injection n°') && !d.textContent.includes('prochaine injection'))
        ?.textContent.trim() || null;
    const injection = stxDivs.find(d => d.textContent.includes('Injection n°'))?.textContent.trim() || null;
    const prochaineInjection = stxDivs.find(d => d.textContent.includes('prochaine injection'))
        ?.querySelector('b')?.textContent.trim() || null;

    return {
        date,
        type: 'vaccin',
        serie: produit,
        label: produit,
        effectue: true,
        injection,
        lot: null,
        expiration: null,
        ...cleanAuthorName(textOf(cells[3])),
        resultat: null,
        prochaineInjection,
        imported: true,
    };
}

/**
 * Lit l'en-tête du formulaire de consultation ouvert (titre, sous-titre, date, lieu, etc.).
 * @param {Document} [doc] - Document contenant le formulaire (par défaut: document courant)
 * @returns {Object} Valeurs de l'en-tête ; les champs absents de la page valent null
 */
function readConsultationHeader(doc = document) {
    const byId = id => doc.getElementById(id);
    const prefix = 'ContentPlaceHolder1_EvenementUcForm1_';
    const inputValue = id => byId(id)?.value?.trim() || null;
    const selectedText = id => {
        const option = byId(id)?.selectedOptions?.[0];
        return option && option.value !== '0' ? option.textContent.trim() : null;
    };
    const checked = id => byId(id) ? byId(id).checked : null;
    return {
        typeDocument: byId(`${prefix}LabelDocumentTypeText`)?.textContent.trim() || null,
        titre: inputValue('TextBoxEvenementTitre'),
        sousTitre: inputValue('TextBoxDocumentTitre'),
        date: inputValue(`${prefix}TextBoxEvenementDate`),
        lieu: selectedText(`${prefix}DropDownListEvenementLabelLieu`),
        antecedentLie: selectedText(`${prefix}DropDownListAntecedent`),
        arretTravailLie: selectedText(`${prefix}DropDownListAccidentArretTravail`),
        episode: inputValue('TextBoxEvenementGroupe'),
        important: checked('CheckBoxEvenementIsImportant'),
        prive: checked(`${prefix}CheckBoxEvenementPrive`),
        signature: selectedText(`${prefix}DropDownListSignatureUserID`),
    };
}

/**
 * Lit les items de suivi (poids, TA, IMC...) du formulaire de consultation ouvert.
 * Ces items sont propres à chaque utilisateur et à chaque consultation : on les identifie par
 * leur libellé et leur index de ligne dans la grille. Mutualisé entre pageContext (lecture) et
 * dataInserter (écriture, via findSuiviRow).
 * @param {Document} [doc] - Document contenant la grille (par défaut: document courant)
 * @returns {Array<{index: number, label: string, value: string, unit: string, historique: Array<{date: string, valeur: string, unite: string}>}>}
 * `historique` = valeurs passées affichées sous chaque item (LabelGridSuiviHistorique_N)
 */
function readSuiviItems(doc = document) {
    const items = [];
    doc.querySelectorAll('[id^="ContentPlaceHolder1_SuivisGrid_LabelGridSuiviQuestion_"]').forEach(labelEl => {
        const index = parseInt(labelEl.id.split('_').pop(), 10);
        const valueEl = doc.getElementById(`ContentPlaceHolder1_SuivisGrid_EditBoxGridSuiviReponse_${index}`);
        const unitEl = doc.getElementById(`ContentPlaceHolder1_SuivisGrid_EditBoxGridSuiviUnit_${index}`);
        const historique = Array.from(doc.querySelectorAll(`#ContentPlaceHolder1_SuivisGrid_LabelGridSuiviHistorique_${index} tr`)).map(tr => {
            const [date, valeur, unite] = Array.from(tr.children).map(td => td.textContent.trim());
            return { date: (date || '').replace(/\s*:$/, ''), valeur: valeur || '', unite: unite || '' };
        });
        items.push({
            index,
            label: labelEl.textContent.trim(),
            value: valueEl?.value ?? '',
            unit: unitEl?.value ?? unitEl?.textContent?.trim() ?? '',
            historique,
        });
    });
    return items;
}

/**
 * Lit le contenu des zones de texte (éditeurs CuteEditor) du formulaire de consultation ouvert.
 * @param {Document} [doc] - Document contenant les éditeurs (par défaut: document courant)
 * @returns {Array<{zone: number|string, type: string|null, text: string}>} `type` = modèle choisi dans la liste déroulante de la zone
 */
function readConsultationTextZones(doc = document) {
    const zones = [];
    doc.querySelectorAll("iframe[id^='CE_ContentPlaceHolder1_EditorConsultation'][id$='_ID_Frame'], #CE_ContentPlaceHolder1_EvenementInformationFiltreUCForm1_EditorZoneUserTextInEvement_ID_Frame").forEach(iframe => {
        const zone = iframe.id.match(/EditorConsultation(\d+)_/)?.[1] ?? 'evenement';
        const select = doc.getElementById(`ContentPlaceHolder1_DropDownListConsultationZone${zone}`);
        const body = (iframe.contentDocument || iframe.contentWindow?.document)?.body;
        zones.push({
            zone: /^\d+$/.test(zone) ? parseInt(zone, 10) : zone,
            type: select?.selectedOptions?.[0]?.textContent.trim() || null,
            text: (body?.innerText ?? '').replace(/\u00a0/g, ' ').trim(),
        });
    });
    return zones.sort((a, b) => String(a.zone).localeCompare(String(b.zone), undefined, { numeric: true }));
}

/** Normalise un libellé de suivi pour comparaison (casse, accents, espaces). */
function normalizeSuiviLabel(label) {
    return String(label ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Retrouve un item de suivi par index (nombre) ou par libellé (insensible à la casse/accents ;
 * correspondance exacte, à défaut unique correspondance partielle).
 * @returns {{index: number, label: string}|null}
 */
function findSuiviRow(items, key) {
    if (typeof key === 'number') {
        return items.find(item => item.index === key) || null;
    }
    const wanted = normalizeSuiviLabel(key);
    const exact = items.find(item => normalizeSuiviLabel(item.label) === wanted);
    if (exact) return exact;
    const partial = items.filter(item => normalizeSuiviLabel(item.label).includes(wanted));
    return partial.length === 1 ? partial[0] : null;
}

/**
 * Parse le bloc "Graphiques et tableaux" (suivi de courbes/valeurs, ex: poids, tension, etc.)
 * Les données réellement affichées dépendent des choix de l'utilisateur dans l'interface Weda
 * (mode tableau + unités + sélection des données dans le menu déroulant). Si aucune donnée
 * n'est trouvée, on avertit l'utilisateur pour qu'il configure l'affichage en conséquence.
 * @param {HTMLElement} container - Le mainContainer de la catégorie charts
 * @returns {Array<Object>|Object} Données de suivi, ou tableau vide si non configuré
 */
function parseCharts(container) {
    let suiviEl = container.querySelector('.suivicollection');

    // Les graphiques/tableaux peuvent être affichés dans un iframe imbriqué
    if (!suiviEl) {
        const nestedIframe = container.querySelector('iframe');
        const nestedDoc = nestedIframe?.contentDocument || nestedIframe?.contentWindow?.document;
        suiviEl = nestedDoc?.querySelector('.suivicollection') || null;
    }

    if (!suiviEl) {
        sendWedaNotif({
            message: "Aucune donnée de suivi trouvée. Dans « Graphiques et tableaux », sélectionnez le mode tableau, affichez les unités et choisissez les données souhaitées dans le menu déroulant. Le choix des éléments affichés peut être affiné depuis « Consultation » > « Définition des groupes ».",
            type: "fail",
            duration: 10000,
        });
        return [];
    }

    const table = suiviEl.querySelector('table');
    const rows = Array.from(table?.querySelectorAll(':scope > tbody > tr') || []);
    if (rows.length === 0) {
        console.warn("[dataScrapper] Table de suivi vide ou non reconnue, dump brut en secours");
        return { rawLines: extractRawBlockText(suiviEl).split('\n') };
    }

    // 1ère ligne : dates des colonnes. La 1ère cellule contient les contrôles d'ajout
    // de colonne (champ + bouton "+"), on l'ignore.
    const headerCells = Array.from(rows[0].querySelectorAll(':scope > td')).slice(1);
    const dates = headerCells.map(td => td.textContent.trim());

    // Lignes suivantes : 1ère cellule = libellé du paramètre, cellules suivantes = valeurs
    // (un <input> par date, avec la valeur dans value et l'unité dans title). L'unité est
    // stockée par cellule et non par ligne, car elle peut changer d'une date à l'autre
    // pour un même paramètre (ex: mmol/L puis mg/L).
    const parametres = rows.slice(1).map(row => {
        const cells = Array.from(row.querySelectorAll(':scope > td'));
        const nom = cells[0]?.textContent.trim() || null;
        const valeurs = cells.slice(1).map(td => {
            const input = td.querySelector('input');
            if (!input) return null;
            const valeur = input.value?.trim() || null;
            const unite = input.title?.trim() || null;
            if (!valeur) return null;
            return { valeur, unite };
        });
        return { nom, valeurs };
    }).filter(param => param.nom);

    return { dates, parametres };
}

/**
 * Récupère toutes les données de l'historique patient pour une catégorie donnée
 * @param {Document} doc - Le document (ou iframeDocument) dans lequel chercher
 * @param {Object} categorySelectors - Les sélecteurs de la catégorie (SELECTORS.categories[category])
 * @returns {Array<Object>} Tableau d'objets représentant chaque journée
 */
function recoverMainViewData(doc, categorySelectors, includeLegacy = false, category = "unknown", verbosity = "normal") {
    // Réinitialisation de la Map de correspondance initiales → nom
    initialsToAuthorMap.clear();
    
    // Récupération du conteneur principal
    const mainContainer = doc.querySelector(categorySelectors.mainContainer);
    if (!mainContainer) {
        console.error("Main container not found");
        return [];
    }

    // Catégories non-journalières : chacune a son propre parser dédié
    if (!categorySelectors.subContainer) {
        if (categorySelectors.parser) {
            return categorySelectors.parser(mainContainer, doc, includeLegacy, categorySelectors);
        }
        console.warn("[dataScrapper] Aucun parser défini pour cette catégorie non-journalière, dump brut en secours", category);
        return { rawLines: extractRawBlockText(mainContainer).split('\n') };
    }

    // Chaque .sc = une journée avec potentiellement plusieurs documents
    const dayContainers = mainContainer.querySelectorAll(categorySelectors.subContainer);
    const results = Array.from(dayContainers).map(container =>     parseDayContainer(container, categorySelectors, verbosity)).filter(r => r !== null);
    // Certaines catégories peuvent contenir en plus des journées importées d'un ancien
    // logiciel, situées hors du panneau habituel. On ne les récupère que si demandé.
    if (includeLegacy && categorySelectors.legacy) {
        const legacyContainer = doc.querySelector(categorySelectors.legacy.mainContainer);
        if (legacyContainer) {
            const legacyDayContainers = legacyContainer.querySelectorAll(categorySelectors.legacy.subContainer);
            const legacyResults = Array.from(legacyDayContainers).map(container =>
                parseDayContainer(container, categorySelectors.legacy, verbosity)
                            ).filter(r => r !== null);
            console.log(`[dataScrapper] ${legacyResults.length} journée(s) importée(s) d'un ancien logiciel détectée(s)`);
            results.push(...legacyResults.map(result => ({ ...result, imported: true })));
        }
    }

    return results;
}

/**
 * Parse un conteneur journalier pour extraire date, auteur et documents
 * @param {HTMLElement} container - Élément .sc
 * @param {Object} categorySelectors - Les sélecteurs de la catégorie (pour le sélecteur de date notamment)
 * @returns {Object} Données structurées de la journée
 */
function parseDayContainer(container, categorySelectors, verbosity) {
    // Extraction des métadonnées de la journée (header table)
    const dateElement = container.querySelector(categorySelectors.date);
    const lieuElement = container.querySelector(categorySelectors.lieu);
    const lieu = lieuElement?.textContent || '';
    if (!dateElement) {
        console.warn('[dataScrapper] Conteneur sans date ignoré', container);
        return null;
    }
    const date = dateElement.textContent.replace(lieu,'').trim(); // Si il y'a un lieu spécifié, on le retire de du texte de la date

    const initials = textOf(container, SELECTORS.dayContainer.initials);

    // Documents : tous les divs name="dhX" sauf dh10 (pièces jointes)
    // Un même div peut contenir plusieurs recettes (ex: double facturation le même jour),
    // parseDocument retourne alors un tableau qu'il faut aplatir.
    const documentDivs = container.querySelectorAll(SELECTORS.dayContainer.documents);
    const documents = Array.from(documentDivs)
        .flatMap(div => parseDocument(div, verbosity))
        .filter(doc => doc !== null);
    
    // Pièces jointes : div name="dh10"
    const attachmentsDiv = container.querySelector(SELECTORS.dayContainer.attachmentsDiv);
    const attachments = attachmentsDiv ? parseAttachments(attachmentsDiv) : [];
    
    // Détermination du nom complet du praticien
    let authorInfo = { author: null, author_prenom: null, author_nom: null };

    // 1. Chercher le premier document avec un author complet
    const docWithAuthor = documents.find(doc => doc.author);
    if (docWithAuthor) {
        authorInfo = { author: docWithAuthor.author, author_prenom: docWithAuthor.author_prenom, author_nom: docWithAuthor.author_nom };
        // Mettre à jour la correspondance initiales → nom (en mémoire pour la catégorie en
        // cours, et de façon persistante pour les futures sessions/catégories)
        if (initials) {
            initialsToAuthorMap.set(initials, authorInfo);
            rememberInitialsToAuthor(initials, authorInfo);
        }
    } else if (initials && initialsToAuthorMap.has(initials)) {
        // 2. Utiliser la correspondance existante (déjà rencontrée dans cette catégorie)
        authorInfo = initialsToAuthorMap.get(initials);
    } else if (initials && persistentInitialsToAuthorMap[initials]) {
        // 3. Utiliser la correspondance persistée d'une session précédente
        const persisted = persistentInitialsToAuthorMap[initials];
        if (persisted.ambiguous) {
            console.warn(`[dataScrapper] Attribution incertaine pour les initiales "${initials}" : plusieurs auteurs différents ont déjà été vus pour ces initiales. Dernière estimation utilisée : "${persisted.author}".`);
        }
        authorInfo = { author: persisted.author, author_prenom: persisted.author_prenom, author_nom: persisted.author_nom };
    }
    
    // Supprimer les champs d'auteur de tous les documents (on les garde uniquement au niveau du conteneur)
    documents.forEach(doc => { delete doc.author; delete doc.author_prenom; delete doc.author_nom; });
    
    return {
        date: date,
        lieu: lieu,
        ...authorInfo,
        documents,
        attachments
    };
}

/**
 * Extrait une valeur de type "Label : valeur" depuis un tableau de lignes.
 * @param {Array<string>} lines
 * @param {string} label
 * @returns {string|null}
 */
function extractLabeledValue(lines, label) {
    const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escapedLabel}\\s*:\\s*(.+)$`, 'i');
    const line = lines.find(l => regex.test(l));
    return line ? line.replace(regex, '$1').trim() : null;
}

/**
 * Normalise un libellé d'analyse pour permettre une recherche robuste
 * (insensible aux accents, à la casse et aux espaces multiples).
 * @param {string|null} label
 * @returns {string}
 */
function normalizeBioLabelKey(label) {
    return (label || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
}

/**
 * Convertit une valeur texte en nombre si possible (ex: "12.8", "247,19").
 * @param {string|null} raw
 * @returns {number|null}
 */
function toBioNumber(raw) {
    if (!raw) return null;
    const normalized = raw.replace(',', '.').replace(/\s+/g, '');
    const value = Number(normalized);
    return Number.isFinite(value) ? value : null;
}

/**
 * Extrait les analyses biologiques depuis le tableau HPRIM (table.hprimgrid).
 * Retourne une structure indexée uniquement par libellé.
 * La structuration n'est faite que si un tableau avec en-têtes attendus est détecté
 * (au minimum: Libellé, Valeur, Unité).
 * @param {HTMLElement} documentDiv - Le bloc document (div[name="dhX"])
 * @returns {Object<string, Array<Object>>|null}
 */
function parseBiologyResults(documentDiv, verbosity) {
    const tables = documentDiv.querySelectorAll('table.hprimgrid');
    const byLibelle = {};
    let hasValidHeader = false;

    tables.forEach(table => {
        const rows = Array.from(table.querySelectorAll(':scope > tbody > tr, :scope > tr'));
        if (rows.length === 0) return;

        const headerCells = Array.from(rows[0].querySelectorAll(':scope > td'))
            .map(td => normalizeBioLabelKey(textOf(td)));
        const hasExpectedColumns =
            headerCells.length >= 3 &&
            headerCells[0] === 'LIBELLE' &&
            headerCells[1] === 'VALEUR' &&
            headerCells[2] === 'UNITE';

        if (!hasExpectedColumns) return;

        hasValidHeader = true;
        const dataRows = rows.slice(1); // 1ère ligne = en-têtes (Libellé, Valeur, Unité, Min, Max)

        dataRows.forEach(row => {
            const cells = row.querySelectorAll(':scope > td');
            if (cells.length < 2) return;

            const libelle = textOf(cells[0]);
            const valeur = textOf(cells[1]);
            if (!libelle || !valeur) return;

            const unite = textOf(cells[2]);
            const minimum = textOf(cells[3]);
            const maximum = textOf(cells[4]);
            const horsNormes = Array.from(cells).some(cell => /color\s*:\s*#CE0000/i.test(cell.getAttribute('style') || ''));

            const analyse = {
                valeur,
                valeurNombre: toBioNumber(valeur),
                unite,
                minimum,
                maximum,
                minimumNombre: toBioNumber(minimum),
                maximumNombre: toBioNumber(maximum),
                horsNormes,
            };

            var resultat = analyse
            if (verbosity === "low") { // Retourne une chaine ex: Cholestérol: 1,21 g/L (N: 1,00 - 1,90)
                var normalValues = '';
                if (minimum && minimum != "-" && maximum && maximum != "-") {
                    normalValues = '(N: ' + minimum + ' - ' + maximum + ')';
                }
                else if (minimum && minimum != "-") {
                    normalValues = '(N > ' + minimum + ')';
                }
                else if (maximum && maximum != '-') {
                    normalValues = '(N < ' + maximum + ')';
                }
                resultat = (valeur ?? '') + ' ' + (unite ?? '') + ' ' + normalValues;

                if (!byLibelle[libelle]) {
                    byLibelle[libelle] = '';
                }
                const isDuplicate = byLibelle[libelle] == resultat;
                if (!isDuplicate) {
                    byLibelle[libelle] = resultat;
                }
            }
            else {
                if (!byLibelle[libelle]) {
                    byLibelle[libelle] = [];
                }

                const isDuplicate = byLibelle[libelle].some(existing =>
                    existing.valeur === analyse.valeur &&
                    existing.unite === analyse.unite &&
                    existing.minimum === analyse.minimum &&
                    existing.maximum === analyse.maximum
                );
                if (!isDuplicate) {
                    byLibelle[libelle].push(analyse);
                }
            }
        
        });
    });

    if (!hasValidHeader || Object.keys(byLibelle).length === 0) return null;
    return byLibelle;
}

/**
 * Parse le contenu textuel d'un "Arrêt de travail" en champs structurés.
 * @param {Array<string>} lines - Lignes textuelles du bloc .stx
 * @returns {Object|null}
 */
function parseArretTravailFields(lines) {
    if (!Array.isArray(lines) || lines.length === 0) return null;

    const debut = extractLabeledValue(lines, 'Début');
    const typeArret = extractLabeledValue(lines, 'Type');
    const arretMode = extractLabeledValue(lines, 'Arrêt de travail');
    const dureeRaw = extractLabeledValue(lines, 'Durée');
    const fin = extractLabeledValue(lines, 'Fin');

    const motifLine = lines.find(line => /^Motif\s*:/i.test(line));
    const motifCode = motifLine?.match(/code\s*([^\)\]]+)/i)?.[1]?.trim() || null;
    const motif = extractLabeledValue(lines, 'Motif');

    const transmissionLine = lines.find(line => /Arrêt transmis via AATi/i.test(line)) || null;
    const identifiantAATi = transmissionLine?.match(/identifiant\s*:\s*([A-Z0-9-]+)/i)?.[1] || null;

    const enRapportATMP = lines.find(line => /En rapport avec un accident de travail, maladie professionnelle/i.test(line)) || null;
    const dureeJours = dureeRaw?.match(/(\d+)/)?.[1] ? parseInt(dureeRaw.match(/(\d+)/)[1], 10) : null;

    return {
        debut,
        type: typeArret,
        mode: arretMode,
        enRapportAccidentTravailMP: !!enRapportATMP,
        enRapportAccidentTravailMPDetail: enRapportATMP,
        duree: dureeRaw,
        dureeJours,
        fin,
        motifCode,
        motif,
        identifiantAATi,
        transmission: transmissionLine,
    };
}

/**
 * Parse un document individuel (consultation, prescription, etc.)
 * @param {HTMLElement} div - Élément div[name="dhX"]
 * @returns {Array<Object|null>} Tableau de documents (généralement un seul élément, mais un
 *   même div peut contenir plusieurs recettes, ex: double facturation le même jour)
 */
function parseDocument(div, verbosity) {
    // Détecter les recettes par leur structure spécifique (.pjm avec table.stxrec).
    // Un même div[name="dhX"] peut contenir plusieurs .pjm (plusieurs recettes).
    const pjmDivs = Array.from(div.querySelectorAll(SELECTORS.document.pjm))
        .filter(pjmDiv => pjmDiv.querySelector(SELECTORS.document.recetteTable));
    if (pjmDivs.length > 0) {
        return pjmDivs.map(pjmDiv => parseRecette(pjmDiv));
    }
    
    const sstDiv = div.querySelector(SELECTORS.document.content);
    if (!sstDiv) return [null];
    
    // Type depuis la classe d'icône
    const iconElement = sstDiv.querySelector(SELECTORS.document.icon);
    const typeClass = iconElement?.className || '';
    const type = typeClass.replace('img16', '').toLowerCase();
        
    // Métadonnées
    const title = textOf(sstDiv, SELECTORS.document.title);
    
    // Contenu textuel
    const contentDivs = div.querySelectorAll(SELECTORS.document.text);
    const content = Array.from(contentDivs)
        .map(el => extractRawBlockText(el))
        .filter(text => text.length > 0);

    const parsedDocument = {
        type,
        title,
        ...cleanAuthorName(textOf(sstDiv, SELECTORS.document.signature)),
        content: content.length > 0 ? content : null,
    };

    if (type === 'arrettravail') {
        const arretLines = content
            .flatMap(block => block.split('\n'))
            .map(line => line.trim())
            .filter(Boolean);
        parsedDocument.arretTravail = parseArretTravailFields(arretLines);
    }

    if (type === 'resultatexamen') {
        const structuredBioResults = parseBiologyResults(div, verbosity);
        if (structuredBioResults) {
            parsedDocument.resultatsBio = structuredBioResults;
        } else {
            parsedDocument.rawContent = parsedDocument.content;
        }
        delete parsedDocument.content;
    }

    return [parsedDocument];
}

/**
 * Parse spécifiquement une recette
 * @param {HTMLElement} pjmDiv - Élément .pjm d'une recette individuelle
 * @returns {Object} Données de la recette structurées
 */
function parseRecette(pjmDiv) {
    if (!pjmDiv) return null;
    
    // Les tables avec class="stxrec" contiennent les données structurées
    const tables = pjmDiv.querySelectorAll(SELECTORS.document.recetteTable);
    
    let recetteData = null;
    let fdsData = [];
    let noemieData = [];
    
    // Première table : résumé de la recette (Date, Désignation, Actes, Montant, Mode)
    if (tables[0]) {
        const rows = tables[0].querySelectorAll(SELECTORS.recette.row);
        if (rows.length > 0) {
            const cells = rows[0].querySelectorAll('td');
            if (cells.length >= 4) {
                recetteData = {
                    date: cells[0].textContent.trim(),
                    designation: cells[1].textContent.trim(),
                    actes: cells[2].textContent.trim(),
                    montant: cells[3].textContent.trim(),
                    mode: cells[4].textContent.trim()
                };
            }
        }
    }
    
    // Deuxième table : détails FSE et NOEMIE
    if (tables[1]) {
        const rows = tables[1].querySelectorAll(SELECTORS.recette.row);
        
        rows.forEach(row => {
            const iconSpan = row.querySelector(SELECTORS.document.icon);
            const cells = row.querySelectorAll('td');
            
            if (!iconSpan || cells.length < 2) return;
            
            const iconClass = iconSpan.className;
            
            // Ligne FSE (F.S.E.)
            if (iconClass.includes(SELECTORS.recette.iconFse)) {
                if (cells.length >= 10) {
                    fdsData.push({
                        date: cells[1].textContent.trim(),
                        numero: cells[2].textContent.trim(),
                        beneficiaire: cells[3].textContent.trim(),
                        actes: cells[4].textContent.trim(),
                        total: cells[5].textContent.trim(),
                        amo: cells[6].textContent.trim(),
                        amc: cells[7].textContent.trim(),
                        tm: cells[8].textContent.trim(),
                        rc: cells[9].textContent.trim()
                    });
                }
            }
            // Ligne NOEMIE
            else if (iconClass.includes(SELECTORS.recette.iconNoemie)) {
                if (cells.length >= 8) {
                    noemieData.push({
                        date: cells[1].textContent.trim(),
                        amo: cells[6].textContent.trim(),
                        amc: cells[7].textContent.trim()
                    });
                }
            }
        });
    }
    
    return {
        type: 'recette',
        ...cleanAuthorName(textOf(pjmDiv, SELECTORS.document.signature)), // Sera supprimé par parseDayContainer, mais utilisé pour la Map
        recette: recetteData,
        fds: fdsData.length > 0 ? fdsData : null,
        noemie: noemieData.length > 0 ? noemieData : null
    };
}

/**
 * Parse les pièces jointes d'une journée
 * @param {HTMLElement} pjmDiv - Élément .pjm
 * @returns {Array<Object>} Liste des pièces jointes
 */
function parseAttachments(pjmDiv) {
    const attachmentDivs = pjmDiv.querySelectorAll(SELECTORS.attachments.item);
    
    return Array.from(attachmentDivs).map(div => {
        // Cas ".nsi" : document ouvert dans la visionneuse CDA (ex. volet de synthèse médicale), dont l'id du lien est le fileId
        const cdaLink = div.querySelector(SELECTORS.attachments.cdaLink);
        // Cas ".bufi" : pièce jointe déjà "digérée" par Weda (affichage résumé avec icône dédiée)
        const titleElement = div.querySelector(`${SELECTORS.attachments.titleContainer} ${SELECTORS.attachments.visualizeLink}`);
        let fileType, fileName, category = null, viewLink, cdaFileId = null;
        if (cdaLink) {
            fileType = 'cda';
            fileName = cdaLink.textContent.trim() || null;
            cdaFileId = cdaLink.getAttribute('onclick')?.match(/id=(\d+)/)?.[1] || null;
        } else if (titleElement) {
            fileType = titleElement.className.replace('img', '').toLowerCase();
            fileName = titleElement.nextSibling?.textContent.trim() || null;
            viewLink = div.querySelector(SELECTORS.attachments.viewLink);
        } else {
            // Cas ".pja" : pièce jointe brute (icône trombone + libellé + catégorie optionnelle en italique)
            viewLink = div.querySelector(SELECTORS.attachments.viewLink);
            // 1ère ligne = icône, 2e ligne = libellé/nom, 3e ligne (optionnelle) = catégorie
            const textRows = Array.from(viewLink?.querySelectorAll('tr') || [])
                .map(tr => tr.querySelector('td')?.textContent.trim())
                .filter(Boolean);
            fileName = textRows[0] || null;
            category = textRows[1] || null;
            fileType = fileName?.includes('.') ? fileName.split('.').pop().toLowerCase() : 'unknown';
        }
        
        // ID d'événement et de fichier depuis le onclick, pour pouvoir rouvrir le document plus tard.
        // Ne pas reconstruire l'URL PopUpViewBinaryForm soi-même : Weda exige un Referer/état de session
        // valide, il faut rejouer OpenViewBinaryForm depuis une page Weda déjà ouverte (cf. window.open
        // utilisé ailleurs dans le code, ex. patientLink.js) plutôt que d'ouvrir l'URL depuis un contexte externe.
        const onclickAttr = viewLink?.getAttribute('onclick') || '';
        const { eventId, fileId: viewerFileId } = extractDocMetaFromOnclick(onclickAttr);
        const fileId = viewerFileId || cdaFileId;
        
        // Description libre éventuellement ajoutée sur la pièce jointe (uniquement présente sur les ".pja")
        const description = textOf(div, SELECTORS.attachments.description);
        
        return {
            type: fileType,
            name: fileName,
            ...(eventId ? { eventId } : {}),
            ...(fileId ? { fileId } : {}),
            ...(category ? { category } : {}),
            ...(description ? { description } : {})
        };
    });
}











// ───────────────────────────────────────────────────────────────────────────────
/** 
 * phase de test, on insère un bouton unique qui ouvre une interface de test permettant
 * de choisir la/les catégorie(s) à récupérer ainsi que les options (fullPage, includeLegacy, debug)
 */
addTweak('*', 'dataScrapperDebugger', function () {
    addTestButton("Test dataScrapper", () => showDataScrapperTestPanel());
});

const DATA_SCRAPPER_DEBUG_CATEGORIES = [
    "etatCivil",
    "antecedents",
    "contacts",
    "consultations",
    "resultatsExamens",
    "courriers",
    "arretsTravail",
    "vaccins",
    "charts",
    "documents",
    "grossesse"
];

/**
 * Affiche un panneau de test permettant de choisir les catégories à récupérer ainsi que
 * les options de recoverData (fullPage, includeLegacy, debug), puis de lancer la récupération.
 */
async function showDataScrapperTestPanel() {
    const panelId = 'dataScrapperTestPanel';
    if (closeFloatingWindow(panelId)) return;

    const { content: panel } = await createFloatingWindow({
        id: panelId,
        title: 'Test dataScrapper',
        defaultPosition: { right: 10, bottom: 10 },
        onClose: () => {
            document.getElementById('dataScrapperIframe')?.remove();
            document.getElementById('dataScrapperResultPre')?.remove();
        }
    });

    const optionsHtml = `
        <label style="display:block;"><input type="checkbox" id="dsp-fullPage"> fullPage (inclut automatiquement les journées importées d'un ancien logiciel)</label>
        <label style="display:block;"><input type="checkbox" id="dsp-debug" checked> debug</label>
        <label style="display:block;">dateRange début : <input type="text" id="dsp-dateStart" placeholder="jj/mm/aaaa" style="width:90px;"></label>
        <label style="display:block;">dateRange fin : <input type="text" id="dsp-dateEnd" placeholder="jj/mm/aaaa" style="width:90px;"></label>
        <label style="display:block;">refreshMode :
            <select id="dsp-refreshMode">
                <option value="autoRefresh" selected>autoRefresh</option>
                <option value="fullRefresh">fullRefresh</option>
                <option value="noRefresh">noRefresh</option>
            </select>
        </label>
        <label style="display:block;">verbosity :
            <select id="dsp-verbosity">
                <option value="normal" selected>normal</option>
                <option value="low">low</option>
            </select>
        </label>
        <label style="display:block;">fileId à résoudre (pièces jointes, séparés par virgule/espace) :<br><textarea id="dsp-fileIds" rows="2" style="width:200px;"></textarea></label>
        <hr>
    `;

    const categoriesHtml = DATA_SCRAPPER_DEBUG_CATEGORIES
        .map(category => `<label style="display:block;"><input type="checkbox" class="dsp-category" value="${category}" ${category === 'consultations' ? 'checked' : ''}> ${category}</label>`)
        .join('');

    panel.innerHTML = `
        ${optionsHtml}
        <label style="display:block;"><input type="checkbox" id="dsp-selectAll"> Toutes les catégories</label>
        ${categoriesHtml}
        <hr>
        <button id="dsp-run">Récupérer</button>
        <button id="dsp-clearCache">Vider le cache (patient courant)</button>
    `;

    panel.querySelector('#dsp-selectAll').addEventListener('change', (e) => {
        panel.querySelectorAll('.dsp-category').forEach(cb => { cb.checked = e.target.checked; });
    });

    panel.querySelector('#dsp-clearCache').addEventListener('click', () => {
        const patientId = getCurrentPatientId();
        clearDataScrapperCache(patientId);
        sendWedaNotif({ message: patientId ? `Cache dataScrapper vidé pour le patient ${patientId}` : "Cache dataScrapper vidé (tous patients, patient courant introuvable)", type: "success" });
    });

    panel.querySelector('#dsp-run').addEventListener('click', () => {
        const categories = Array.from(panel.querySelectorAll('.dsp-category:checked')).map(cb => cb.value);
        if (categories.length === 0) {
            sendWedaNotif({ message: "Sélectionnez au moins une catégorie", type: "fail" });
            return;
        }
        const fullPage = panel.querySelector('#dsp-fullPage').checked;
        const debug = panel.querySelector('#dsp-debug').checked;
        const refreshMode = panel.querySelector('#dsp-refreshMode').value;
        const dateRange = [
            panel.querySelector('#dsp-dateStart').value.trim(),
            panel.querySelector('#dsp-dateEnd').value.trim(),
        ];
        const resolveAttachmentFileIds = panel.querySelector('#dsp-fileIds').value
            .split(/[\s,]+/)
            .map(fileId => fileId.trim())
            .filter(Boolean);
        const verbosity = panel.querySelector('#dsp-verbosity').value;
        runDebugRecoverData(categories, categories.join(', '), { fullPage, debug, dateRange, refreshMode, resolveAttachmentFileIds, verbosity });
    });
}

async function runDebugRecoverData(categories, label, { fullPage = true, debug = true, dateRange = [], refreshMode = "autoRefresh", resolveAttachmentFileIds = [], verbosity = "normal" } = {}) {
    const data = await recoverData({
        fullPage,
        categories,
        debug,
        dateRange,
        refreshMode,
        resolveAttachmentFileIds,
        verbosity,
    });
    console.log(`[dataScrapper] Données récupérées (${label}) :`, data);
    showRecoveredData(data);
}

function addTestButton(label, onClick, index = 0) {
    const button = document.createElement("button");
    button.textContent = label;
    button.style.position = "fixed";
    button.style.bottom = `${10 + (index * 36)}px`;
    button.style.right = "10px";
    button.style.zIndex = 1000;
    button.addEventListener("click", onClick);
    document.body.appendChild(button);
}

function showRecoveredData(data) {
    const pre = document.createElement("pre");
    pre.id = 'dataScrapperResultPre';
    pre.textContent = JSON.stringify(data, null, 2);
    pre.style.position = "fixed";
    pre.style.top = "10px";
    pre.style.left = "10px";
    pre.style.width = "80vw";
    pre.style.height = "80vh";
    pre.style.overflow = "auto";
    pre.style.backgroundColor = "white";
    pre.style.border = "1px solid black";
    pre.style.zIndex = 1000; // Assurez-vous que le pré est au-dessus des autres éléments
    document.body.appendChild(pre);

    // si on clique droit sur le pré, on le supprime
    pre.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        pre.remove();
    });
}