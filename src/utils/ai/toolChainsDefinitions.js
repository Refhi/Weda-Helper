/**
 * @file toolChainsDefinitions.js
 * @description Définitions des chaînes d'outils (@see toolChains.js pour le moteur qui les déroule). Seule `toolChains`
 * est exposée : les constantes et helpers propres aux chaînes restent locaux à cette fonction.
 *
 * Champs d'une chaîne : definition (null = lancement depuis le code uniquement), init(ctx), etapes, conclusion,
 * suite(ctx) (async, appelée à la fin normale de la chaîne : renvoie { chaine, entree } pour en enchaîner une autre, ou null).
 * La chaîne suivante ne démarre qu'après la réponse en texte du modèle à la chaîne terminée (@see openAiClient.js).
 * Champs communs à toutes les étapes : id, type, si(ctx) (étape ignorée si faux).
 * Étape mécanique : outil, args(ctx), sortie(resultat, ctx) (renvoie un message d'arrêt, ou null), transmettre
 * (le résultat est joint tel quel à la réponse faite au modèle).
 * Étape de jugement : outils, toolChoice, consigne(ctx), verifier(args, ctx, nomOutil) (renvoie un refus, ou null),
 * maxEssais, termine (outils dont l'appel clôt l'étape, défaut : tous), apresAppel(nomOutil, args, resultat, ctx)
  * (appelé après chaque appel d'outil accepté, y compris celui qui clôt l'étape).
 */

const toolChains = (() => {
    const CATEGORIES_DOCUMENTS = ["consultations", "resultatsExamens", "courriers", "arretsTravail", "documents"];

    /** Antécédents sans les champs vides, pour alléger le contexte envoyé au modèle. */
    function compacterAntecedents(sections = []) {
        return sections.map(section => ({
            onglet: section.titre,
            items: section.items.map(item => {
                const dates = Object.fromEntries(Object.entries(item.dates || {}).filter(([, valeur]) => valeur));
                return { titre: item.titre, ...(item.cim10Code ? { code: item.cim10Code } : {}), ...dates, ...(item.description ? { description: item.description } : {}) };
            })
        }));
    }

    /** rechercherCim10 renvoie une simple liste (sans groupes par terme) quand un seul terme est demandé. */
    function grouperResultatsCim10(res, termes) {
        return termes.length === 1 ? [{ terme: termes[0], resultats: res }] : res;
    }

    /**
     * Chaîne en une étape de jugement imposant l'outil qui renseigne le document, puis mise à jour éventuelle des antécédents
     * (`enchainerAntecedents`). Le PDF Parser ne l'enchaîne pas : il lance la vérification séparément, une fois le patient sélectionné.
     */
    function chaineRenseignerDocument(outil, { enchainerAntecedents = false, consigne = () => `Appelle maintenant ${outil} avec les informations demandées.` } = {}) {
        return {
            definition: null,
            conclusion: "Document renseigné. Résume en quelques lignes au praticien ce que tu as retenu du document (titre, date, classification, commentaire).",
            etapes: [
                {
                    id: 'renseigner',
                    type: 'jugement',
                    outils: [outil],
                    toolChoice: outil,
                    consigne,
                    apresAppel: (_nomOutil, _args, resultat, ctx) => { ctx.resultat = resultat; }
                }
            ],
            suite: async ctx => enchainerAntecedents && !ctx.resultat?.error && await getOptionPromise('verifierEtMettreAJourAntecedents')
                ? { chaine: 'mettreAJourAntecedentsDepuisDocument' }
                : null
        };
    }

    function normaliserTerme(terme) {
        return String(terme ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    }

    /** Mémorise dans ctx.codesValides tous les codes d'un résultat de rechercherCim10 (liste simple ou groupée). */
    function enregistrerCodes(ctx, res, termes = []) {
        ctx.codesValides ??= new Set();
        ctx.termesRecherches ??= new Set();
        ctx.rechercheCim10Faite = true;
        ctx.termesOriginaux ??= new Set();
        termes.forEach(terme => { ctx.termesRecherches.add(normaliserTerme(terme)); ctx.termesOriginaux.add(terme); });
        const lignes = Array.isArray(res) ? res.flatMap(r => r.resultats ?? r) : [];
        lignes.forEach(ligne => ligne.code && ctx.codesValides.add(ligne.code));
    }

    const etapeLireAntecedents = {
        id: 'lireAntecedents',
        type: 'mecanique',
        outil: 'recoverPatientData',
        args: () => ({ categories: ['antecedents'] }),
        sortie: async (res, ctx) => {
            ctx.antecedents = res.antecedents || [];
            ctx.onglets = res.ongletsDisponibles || [];
            // Règles personnalisables dans les options, reprises par les consignes des étapes suivantes
            ctx.reglesAntecedents = await getOptionPromise('IAassistantAntecedentsRules') ?? '';
            return null;
        }
    };

    function texteOnglets(ctx) {
        return ctx.onglets?.length ? `Onglets disponibles pour data.onglet (titre, type Weda) : ${JSON.stringify(ctx.onglets)}\n` : '';
    }

    /** Recherche CIM-10 des termes de ctx.termesCim10, ignorée s'il n'y en a pas. */
    const etapeChercherCodes = {
        id: 'chercherCodes',
        type: 'mecanique',
        outil: 'rechercherCim10',
        si: ctx => ctx.termesCim10?.length > 0,
        args: ctx => ({ termes: ctx.termesCim10 }),
        sortie: (res, ctx) => {
            ctx.candidats = grouperResultatsCim10(res, ctx.termesCim10)
                .map(g => ({ terme: g.terme, candidats: g.resultats.map(({ code, label }) => ({ code, label })) }));
            enregistrerCodes(ctx, res, ctx.termesCim10);
            return null;
        }
    };

    /** Retourne le motif de refus si data.onglet est absent ou incompatible avec la modalité d'ajout, sinon null. */
    function verifierOnglet(data, ctx) {
        const onglet = (data?.onglet || '').trim().toLowerCase();
        const compatibles = ongletsCompatibles(ctx.onglets, data?.searchType);
        if (!compatibles.length) return onglet ? null : "data.onglet obligatoire : libellé exact de l'onglet le plus adapté";
        if (compatibles.some(o => o.titre.trim().toLowerCase() === onglet)) return null;
        return `data.onglet obligatoire, libellé exact parmi les onglets compatibles avec ce type d'ajout : ${JSON.stringify(compatibles.map(o => o.titre))}. Choisis le plus adapté`;
    }

    /** Distance d'édition (Levenshtein) entre deux courtes chaînes. */
    function distanceEdition(a, b) {
        let precedent = Array.from({ length: b.length + 1 }, (_, j) => j);
        for (let i = 1; i <= a.length; i++) {
            const courant = [i];
            for (let j = 1; j <= b.length; j++) {
                courant[j] = Math.min(precedent[j] + 1, courant[j - 1] + 1, precedent[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            }
            precedent = courant;
        }
        return precedent[b.length];
    }

    function normaliserLibelle(texte) {
        return normaliserTerme(texte).replace(/[^a-z0-9]+/g, ' ').trim();
    }

    /**
     * Groupe de candidats CIM-10 (un par terme recherché) auquel se rapporte un `nom` : le terme lui-même, ou, à défaut, l'unique terme
     * recherché contenu dans `nom` (sans parenthèses) : un petit modèle recopie souvent un libellé enrichi (« Antécédent familial :
     * Asthme (Mère) » pour le terme « asthme »). Aucun groupe si plusieurs conviennent.
     */
    function trouverGroupeCandidats(groupes, nom) {
        const termeDe = g => normaliserLibelle(g.terme ?? g.titre);
        const complet = normaliserLibelle(nom);
        const exact = groupes.find(g => termeDe(g) === complet);
        if (exact) return exact;
        const sansParentheses = normaliserLibelle(String(nom ?? '').replace(/\([^)]*\)/g, ''));
        if (!sansParentheses) return null;
        const proches = groupes.filter(g => termeDe(g) && (sansParentheses.includes(termeDe(g)) || termeDe(g).includes(sansParentheses)));
        return proches.length === 1 ? proches[0] : null;
    }

    /**
     * Corrige, avant vérification, les erreurs mécaniques fréquentes des petits modèles plutôt que de les refuser (chaque refus coûte
     * un essai, et le modèle se dégrade en recopiant ses propres erreurs). Les opérations sont modifiées en place :
     *  - libellé exact d'un candidat CIM-10 (ou terme recherché n'ayant qu'un candidat) recopié à la place de son code : remplacé par le code ;
     *  - terme recherché (ou libellé qui le contient) sans aucun candidat : l'ajout devient un antécédent libre nommé exactement comme le
     *    terme recherché (searchType retiré), ce que les règles autorisent après une recherche sans résultat ;
     *  - onglet à une faute de frappe près d'un onglet compatible (ex. « ANTÉCÉDENS ») : remplacé par le libellé exact.
     * Rien n'est jamais deviné : sans correspondance exacte (libellé) ou unique (onglet), l'opération reste telle quelle et sera refusée.
     */
    function reparerOperationsAntecedents(args, ctx, nomOutil) {
        if (!Array.isArray(args?.operations)) return;
        const plat = nomOutil === 'renseignerAntecedentsDiscordances';
        const groupes = ctx.candidats ?? [];
        for (const operation of args.operations) {
            if (operation?.action !== 'ajouter') continue;
            const data = plat ? operation : operation.data;
            if (!data) continue;
            if (data.searchType === 'CIM10' && data.nom && !ctx.codesValides?.has(data.nom)) {
                const nom = normaliserLibelle(data.nom);
                const parLibelle = groupes.flatMap(g => g.candidats ?? []).find(c => normaliserLibelle(c.label) === nom);
                const groupe = trouverGroupeCandidats(groupes, data.nom);
                if (parLibelle) data.nom = parLibelle.code;
                else if (groupe?.candidats?.length === 1) data.nom = groupe.candidats[0].code; // un seul candidat : aucune ambiguïté
                else if (groupe && !groupe.candidats?.length) {
                    // Antécédent libre : son nom doit être exactement le terme recherché (@see verifierOperationsAntecedents).
                    data.nom = groupe.terme ?? groupe.titre;
                    delete data.searchType;
                }
            } else if (!data.searchType && data.nom && ctx.rechercheCim10Faite && !ctx.termesRecherches?.has(normaliserTerme(data.nom))) {
                // Antécédent libre dont le nom enrichit le terme recherché (ex. « … (MOGAD) ») : ramené au terme exact, s'il n'avait aucun candidat.
                const groupe = trouverGroupeCandidats(groupes, data.nom);
                if (groupe && !groupe.candidats?.length) data.nom = groupe.terme ?? groupe.titre;
            }
            const compatibles = ongletsCompatibles(ctx.onglets, data.searchType);
            const onglet = String(data.onglet ?? '').trim().toLowerCase();
            if (onglet && compatibles.length && !compatibles.some(o => o.titre.trim().toLowerCase() === onglet)) {
                const souhaite = normaliserLibelle(onglet);
                const proches = compatibles.filter(o => distanceEdition(normaliserLibelle(o.titre), souhaite) <= 2);
                if (proches.length === 1) data.onglet = proches[0].titre;
            }
        }
    }

    /** Contrôle les opérations de traiterAntecedents : codes CIM-10 issus d'une recherche, cibles existantes, actions permises. */
    function verifierOperationsAntecedents(args, ctx, nomOutil) {
        if (nomOutil !== 'traiterAntecedents' && nomOutil !== 'renseignerAntecedentsDiscordances') return null;
        reparerOperationsAntecedents(args, ctx, nomOutil);
        if (nomOutil === 'renseignerAntecedentsDiscordances' && Array.isArray(args?.operations)) args = { operations: operationsAPlatVersBatch(args.operations) };
        if (!Array.isArray(args?.operations)) return "'operations' doit être un tableau. Refais l'appel.";
        const titres = (ctx.antecedents || []).flatMap(section => section.items.map(item => item.titre.toLowerCase()));
        const invalides = args.operations.flatMap(operation => {
            const { action, nomCible, data } = operation || {};
            if (action === 'ajouter') {
                const refus = verifierOnglet(data, ctx);
                if (refus) return [{ operation, motif: refus }];
                if (data?.searchType === 'CIM10') return ctx.codesValides?.has(data.nom) ? [] : [{ operation, motif: "code CIM-10 absent des résultats de recherche" }];
                if (!data?.searchType) {
                    if (!ctx.rechercheCim10Faite) return [{ operation, motif: "searchType absent : l'ajout se fait par défaut en CIM-10 (cherche d'abord un code avec rechercherCim10) ; pour une allergie, searchType doit valoir 'allergieMolecule' ou 'allergiePrinceps' (champ nommé exactement searchType) et nom le nom du médicament seul" }];
                    if (!ctx.termesRecherches?.has(normaliserTerme(data?.nom))) return [{ operation, motif: `antécédent libre refusé : aucune recherche CIM-10 n'a été faite pour ce libellé (nom doit être exactement un terme recherché${ctx.termesOriginaux?.size ? ` : ${JSON.stringify([...ctx.termesOriginaux])}` : ''}, sans rien ajouter). Une allergie s'ajoute avec searchType 'allergieMolecule' ou 'allergiePrinceps', jamais en libre` }];
                }
                return [];
            }
            if (action === 'modifier' || action === 'supprimer') {
                return nomCible && titres.some(titre => titre.startsWith(nomCible.toLowerCase())) ? [] : [{ operation, motif: "nomCible ne correspond à aucun antécédent existant" }];
            }
            if (action === 'convertirCim10') {
                if (!nomCible || !titres.some(titre => titre.startsWith(nomCible.toLowerCase()))) return [{ operation, motif: "nomCible ne correspond à aucun antécédent existant" }];
                return ctx.codesValides?.has(data?.nom) ? [] : [{ operation, motif: "code CIM-10 absent des résultats de recherche" }];
            }
            return [{ operation, motif: "action non permise ici (seulement ajouter, modifier, supprimer ou convertirCim10)" }];
        });
        if (!invalides.length) return null;
        // Rappelle les codes candidats de CHAQUE opération refusée (et non tous : le contexte des petits modèles est compté) :
        // un petit modèle recopie souvent le libellé au lieu du code.
        const refusesCode = invalides.filter(({ motif }) => motif.startsWith("code CIM-10 absent"));
        const candidatsConcernes = refusesCode.map(({ operation }) => {
            return trouverGroupeCandidats(ctx.candidats ?? [], operation?.data?.nom);
        }).filter(Boolean);
        const rappelCodes = refusesCode.length && ctx.candidats?.length
            ? ` Pour data.nom, recopie EXACTEMENT un code (et non le libellé) parmi ces candidats : ${JSON.stringify(candidatsConcernes.length ? candidatsConcernes : ctx.candidats)}.`
            : '';
        return `Opérations refusées : ${JSON.stringify(invalides)}.${rappelCodes} Refais l'appel.`;
    }

    /** Étape finale des chaînes d'antécédents : recherche CIM-10 possible tant que traiterAntecedents n'est pas appelé. */
    const etapeAppliquerAntecedents = {
        type: 'jugement',
        outils: ['rechercherCim10', 'traiterAntecedents'],
        termine: ['traiterAntecedents'],
        toolChoice: 'required',
        verifier: verifierOperationsAntecedents,
        apresAppel: (nomOutil, _args, resultat, ctx) => { if (nomOutil === 'rechercherCim10') enregistrerCodes(ctx, resultat, [...(_args?.termes || []), _args?.terme].filter(Boolean)); },
        maxEssais: 2
    };

    const chaines = {
        convertirAntecedentsCim10: {
            // Seul élément exposé au modèle : il ne voit que ce point d'entrée, pas la mécanique.
            definition: {
                type: "function",
                function: {
                    name: "convertirAntecedentsCim10",
                    description: "Convertit en antécédents codés CIM-10 les antécédents libres du patient actuel. Un appel suffit : les étapes suivantes sont guidées automatiquement.",
                    parameters: {
                        type: "object",
                        properties: {
                            nomsCibles: { type: "array", items: { type: "string" }, description: "Optionnel : limiter la conversion à ces antécédents libres." }
                        }
                    }
                }
            },

            etapes: [
                {
                    id: 'lireAntecedents',
                    type: 'mecanique',
                    outil: 'recoverPatientData',
                    args: () => ({ categories: ['antecedents'], antecedentsType: 'libre' }),
                    // ctx = { entree, ... } partagé entre les étapes. Renvoie un message d'arrêt, ou null pour continuer.
                    sortie: (res, ctx) => {
                        const cibles = ctx.entree.nomsCibles;
                        const titres = (res.antecedents || [])
                            .flatMap(section => section.items.map(item => item.titre))
                            .filter(titre => !cibles?.length || cibles.some(nom => titre.toLowerCase().startsWith(nom.toLowerCase())));
                        ctx.libres = [...new Set(titres)];
                        return ctx.libres.length ? null : "Aucun antécédent libre à convertir.";
                    }
                },
                {
                    id: 'chercherCodes',
                    type: 'mecanique',
                    outil: 'rechercherCim10',
                    args: ctx => ({ termes: ctx.libres }),
                    sortie: (res, ctx) => {
                        const groupes = grouperResultatsCim10(res, ctx.libres);
                        ctx.candidats = groupes.map(g => ({ titre: g.terme, candidats: g.resultats.map(({ code, label }) => ({ code, label })) }));
                        ctx.codesParTitre = Object.fromEntries(groupes.map(g => [g.terme, new Set(g.resultats.map(r => r.code))]));
                        return null;
                    }
                },
                {
                    id: 'choisirCodes',
                    type: 'jugement',
                    outils: ['traiterAntecedents'],
                    toolChoice: 'traiterAntecedents', // forcé pour cette étape seulement
                    consigne: ctx => `Étapes préparatoires terminées : ${ctx.libres.length} antécédent(s) libre(s) lu(s) et codes CIM-10 candidats recherchés.\n`
                        + `Pour chaque antécédent, choisis le code le plus pertinent et le moins spécifique que nécessaire parmi SES candidats `
                        + `(ne pas préciser un germe ou un détail non mentionné), puis appelle traiterAntecedents UNE seule fois, avec une opération `
                        + `{action:'convertirCim10', nomCible: <titre exact de l'antécédent>, data:{nom: <code choisi>}} par antécédent. `
                        + `Ignore les antécédents dont aucun candidat ne convient réellement (operations vide si aucun).\n`
                        + JSON.stringify(ctx.candidats),
                    // Erreur renvoyée au modèle dans l'étape elle-même, sans tour perdu : le code doit provenir des candidats de cet antécédent.
                    verifier: (args, ctx) => {
                        const operations = Array.isArray(args?.operations) ? args.operations : null;
                        if (!operations) return "'operations' doit être un tableau. Refais l'appel.";
                        const invalides = operations.filter(o => o?.action !== 'convertirCim10' || !ctx.codesParTitre[o.nomCible]?.has(o.data?.nom));
                        return invalides.length
                            ? `Opérations refusées (seule l'action 'convertirCim10' est permise ici, avec un nomCible de la liste et un code parmi les candidats de cet antécédent) : ${JSON.stringify(invalides)}. Refais l'appel.`
                            : null;
                    },
                    maxEssais: 2
                }
            ]
        },

        modifierAntecedents: {
            definition: {
                type: "function",
                function: {
                    name: "modifierAntecedents",
                    description: "Ajoute, modifie ou supprime des antécédents ou allergies du patient actuel, d'après la demande de l'utilisateur. Un appel suffit : la lecture des antécédents existants et la vérification des codes CIM-10 sont automatiques. Les antécédents sont ajoutés en CIM-10 par défaut. Pour convertir des antécédents libres en CIM-10, utiliser convertirAntecedentsCim10.",
                    parameters: {
                        type: "object",
                        properties: {
                            termesCim10: { type: "array", items: { type: "string" }, description: "Diagnostics à ajouter (codés en CIM-10 par défaut) : les codes candidats sont recherchés d'avance. À renseigner dès qu'un ajout est demandé." }
                        }
                    }
                }
            },
            init: ctx => { ctx.termesCim10 = [...new Set((ctx.entree.termesCim10 || []).filter(Boolean))]; },
            etapes: [
                etapeLireAntecedents,
                etapeChercherCodes,
                {
                    ...etapeAppliquerAntecedents,
                    id: 'appliquer',
                    consigne: ctx => `Antécédents actuels du patient : ${JSON.stringify(compacterAntecedents(ctx.antecedents))}\n`
                        + texteOnglets(ctx)
                        + (ctx.candidats ? `Codes CIM-10 candidats : ${JSON.stringify(ctx.candidats)}\n` : '')
                        + `Réalise maintenant la demande de l'utilisateur en appelant traiterAntecedents UNE seule fois (opérations dans l'ordre). `
                        + `Si tu as besoin d'un code CIM-10 qui n'a pas été recherché, appelle d'abord rechercherCim10. ${ctx.reglesAntecedents}`
                }
            ]
        },

        mettreAJourAntecedentsDepuisDocument: {
            conclusion: "Mise à jour des antécédents terminée. Indique brièvement ce qui a été ajouté, modifié ou supprimé dans les antécédents (ou qu'aucun changement n'était nécessaire).",
            definition: {
                type: "function",
                function: {
                    name: "mettreAJourAntecedentsDepuisDocument",
                    description: "Reporte dans les antécédents du patient actuel les éléments d'un document ou compte-rendu présent dans la conversation (message de l'utilisateur) : compare avec les antécédents existants, puis ajoute et met à jour le nécessaire. À n'appeler QUE si l'utilisateur demande explicitement de mettre à jour / reporter / intégrer les antécédents à partir du document ; ne pas l'appeler de sa propre initiative (ex. pour un simple résumé, une analyse ou une question sur le document). Aucun argument.",
                    parameters: { type: "object", properties: {} }
                }
            },
            etapes: [
                etapeLireAntecedents,
                {
                    id: 'extraire',
                    type: 'jugement',
                    outils: [{
                        definition: {
                            type: "function",
                            function: {
                                name: "proposerElementsAntecedents",
                                description: "Enregistre les éléments du document à refléter dans les antécédents (sans rien modifier). Liste vide si rien n'est à changer. Exemple : proposerElementsAntecedents({ elements: [ { action: 'ajouter', libelle: 'Asthme de la mère', termeCim10: 'asthme' }, { action: 'ajouter', libelle: 'Polyarthrite rhumatoïde de la mère', termeCim10: 'polyarthrite rhumatoïde' }, { action: 'ajouter', libelle: 'Végétations opérées', termeCim10: 'adénoïdectomie' } ] }). Un diagnostic par élément, terme court sans parenthèses.",
                                parameters: {
                                    type: "object",
                                    properties: {
                                        elements: {
                                            type: "array",
                                            items: {
                                                type: "object",
                                                properties: {
                                                    action: { type: "string", enum: ["ajouter", "modifier", "supprimer"] },
                                                    libelle: { type: "string", description: "Intitulé de l'antécédent concerné." },
                                                    nomCible: { type: "string", description: "Pour modifier/supprimer : titre exact de l'antécédent existant." },
                                                    termeCim10: { type: "string", description: "Pour tout antécédent/diagnostic à ajouter (y compris chirurgie, facteur de risque, antécédent familial) : UN SEUL diagnostic, terme médical court en français courant (ex. 'polypose naso-sinusienne'), sans parenthèses ni précision de lien familial (le lien va dans libelle ou commentaire) ; deux diagnostics = deux éléments. JAMAIS un code CIM-10 : les codes sont trouvés automatiquement par la recherche, ne les devine pas. À privilégier systématiquement. Absent uniquement pour une allergie." },
                                                    allergie: { type: "string", enum: ["allergieMolecule", "allergiePrinceps"], description: "Pour une allergie à ajouter : allergieMolecule (nom de molécule) ou allergiePrinceps (si ça ressemble à un nom commercial). Ne pas renseigner termeCim10 dans ce cas." },
                                                    commentaire: { type: "string" }
                                                },
                                                required: ["action", "libelle"]
                                            }
                                        }
                                    },
                                    required: ["elements"]
                                }
                            }
                        },
                        executer: (args, ctx) => {
                            ctx.elements = args.elements;
                            // Parenthèses et apostrophes inversées parasites (fréquentes avec les petits modèles) retirées : elles allongent la recherche floue (~1,5 s par terme long) et dégradent ses résultats.
                            // Le terme des éléments est modifié aussi, pour rester identique à celui recherché (@see verifierOperationsAntecedents).
                            ctx.elements.forEach(e => { if (e.termeCim10) e.termeCim10 = e.termeCim10.replace(/\s*\([^)]*\)/g, '').replace(/[`´]/g, '').replace(/\s+/g, ' ').trim(); });
                            ctx.termesCim10 = [...new Set(ctx.elements.map(e => e.termeCim10).filter(Boolean))];
                            return { status: "enregistre", nombre: ctx.elements.length };
                        }
                    }],
                    toolChoice: 'proposerElementsAntecedents',
                    consigne: ctx => `Antécédents actuels du patient : ${JSON.stringify(compacterAntecedents(ctx.antecedents))}\n`
                        + texteOnglets(ctx)
                        + `Relis attentivement le document fourni par l'utilisateur dans la conversation et repère tout ce qui relève des antécédents : `
                        + `diagnostics, pathologies chroniques, interventions chirurgicales, facteurs de risque, antécédents familiaux, allergies et intolérances, `
                        + `ainsi que toute évolution d'un antécédent déjà connu (guérison, aggravation, nouvelle date). Compare avec les antécédents actuels, puis `
                        + `appelle proposerElementsAntecedents UNE fois avec ce qui doit être ajouté, modifié ou supprimé (pas ce qui est déjà à jour). `
                        + `Cet appel est obligatoire : si rien n'est à changer, appelle-le avec une liste vide.`,
                    verifier: args => {
                        if (!Array.isArray(args?.elements)) return "'elements' doit être un tableau. Refais l'appel.";
                        const champsPermis = ['action', 'libelle', 'nomCible', 'termeCim10', 'allergie', 'commentaire'];
                        const inconnus = args.elements.flatMap(e => Object.keys(e || {}).filter(cle => !champsPermis.includes(cle)));
                        if (inconnus.length) return `Champs inconnus : ${[...new Set(inconnus)].join(', ')}. Champs permis : ${champsPermis.join(', ')} (pour une allergie : allergie = 'allergieMolecule' ou 'allergiePrinceps'). Refais l'appel.`;
                        const sansType = args.elements.filter(e => e?.action === 'ajouter' && !e.termeCim10 && !['allergieMolecule', 'allergiePrinceps'].includes(e.allergie)).map(e => e.libelle);
                        if (sansType.length) return `Pour chaque 'ajouter' (${sansType.join(', ')}), renseigne soit termeCim10 (terme médical), soit allergie ('allergieMolecule' ou 'allergiePrinceps' : champ nommé exactement 'allergie'). Refais l'appel.`;
                        const codes = args.elements.map(e => e?.termeCim10).filter(terme => /^[A-Z]\d{2}(\.\d+)?$/i.test(String(terme ?? '').trim()));
                        return codes.length
                            ? `termeCim10 doit être un terme médical en toutes lettres, pas un code (${codes.join(', ')}) : les codes sont recherchés automatiquement ensuite. Refais l'appel.`
                            : null;
                    },
                    maxEssais: 2
                },
                etapeChercherCodes,
                {
                    ...etapeAppliquerAntecedents,
                    id: 'appliquer',
                    si: ctx => ctx.elements?.length > 0,
                    consigne: ctx => `Éléments retenus : ${JSON.stringify(ctx.elements)}\n`
                        + (ctx.candidats ? `Codes CIM-10 candidats : ${JSON.stringify(ctx.candidats)}\n` : '')
                        + `Applique-les en appelant traiterAntecedents UNE seule fois (opérations dans l'ordre). ${ctx.reglesAntecedents}`
                }
            ]
        },

        lireDocumentsDuDossier: {
            definition: {
                type: "function",
                function: {
                    name: "lireDocumentsDuDossier",
                    description: "Lit le contenu de documents joints (pdf, courriers, résultats...) du dossier du patient actuel. Un appel suffit : liste des documents, choix de ceux qui sont utiles, puis lecture, sont automatiques. À utiliser dès qu'une réponse nécessite le contenu d'un document.",
                    parameters: {
                        type: "object",
                        properties: {
                            categories: { type: "array", items: { type: "string", enum: CATEGORIES_DOCUMENTS }, description: "Catégories où chercher les documents (défaut : toutes celles qui contiennent des pièces jointes)." },
                            dateRange: { type: "array", items: { type: "string" }, description: "Même format que recoverPatientData : [\"7\", \"days\"] ou [\"dd/mm/yyyy\", \"dd/mm/yyyy\"]. Préférer une plage courte." }
                        }
                    }
                }
            },
            conclusion: "Documents lus. Réponds maintenant à la demande de l'utilisateur à partir de leur contenu.",
            etapes: [
                {
                    id: 'listerDocuments',
                    type: 'mecanique',
                    outil: 'recoverPatientData',
                    args: ctx => ({ categories: ctx.entree.categories?.length ? ctx.entree.categories : CATEGORIES_DOCUMENTS, dateRange: ctx.entree.dateRange || [] }),
                    sortie: (res, ctx) => {
                        ctx.documents = Object.entries(res).flatMap(([categorie, entrees]) => !Array.isArray(entrees) ? [] : entrees.flatMap(entree => [
                            ...(entree.fileId ? [{ fileId: entree.fileId, nom: entree.fileName || entree.name, date: entree.date, categorie }] : []),
                            ...(entree.attachments || []).filter(a => a.fileId).map(a => ({
                                fileId: a.fileId, nom: a.name, type: a.type, date: entree.date, categorie, ...(a.description ? { description: a.description } : {})
                            }))
                        ]));
                        return ctx.documents.length ? null : "Aucun document joint trouvé pour ces critères.";
                    }
                },
                {
                    id: 'choisirDocuments',
                    type: 'jugement',
                    outils: [{
                        definition: {
                            type: "function",
                            function: {
                                name: "choisirDocuments",
                                description: "Choisit les documents à lire, parmi la liste fournie.",
                                parameters: {
                                    type: "object",
                                    properties: { fileIds: { type: "array", items: { type: "string" }, description: "fileId des documents à lire (le moins possible)." } },
                                    required: ["fileIds"]
                                }
                            }
                        },
                        executer: (args, ctx) => {
                            ctx.fileIds = [...new Set(args.fileIds)];
                            return { status: "enregistre", nombre: ctx.fileIds.length };
                        }
                    }],
                    toolChoice: 'choisirDocuments',
                    consigne: ctx => `Documents du dossier : ${JSON.stringify(ctx.documents)}\n`
                        + `Choisis, en appelant choisirDocuments, les seuls documents utiles à la demande de l'utilisateur (du plus pertinent au moins pertinent).`,
                    verifier: (args, ctx) => {
                        const ids = Array.isArray(args?.fileIds) ? args.fileIds : [];
                        const connus = new Set(ctx.documents.map(d => d.fileId));
                        if (!ids.length) return "Aucun fileId fourni. Refais l'appel avec au moins un fileId de la liste.";
                        const inconnus = ids.filter(id => !connus.has(id));
                        return inconnus.length ? `fileId absents de la liste : ${JSON.stringify(inconnus)}. Refais l'appel.` : null;
                    },
                    maxEssais: 2
                },
                {
                    id: 'lireDocuments',
                    type: 'mecanique',
                    outil: 'lireDocumentJoint',
                    args: ctx => ({ fileId: ctx.fileIds.join(',') }),
                    transmettre: true
                }
            ]
        },

        redigerDocument: {
            definition: {
                type: "function",
                function: {
                    name: "redigerDocument",
                    description: "Crée un document (consultation, certificat, demande ou courrier) pour le patient actuel, à partir de sa demande et, si utile, de son dossier. Un appel suffit : la lecture du dossier et l'enregistrement du document sont automatiques.",
                    parameters: {
                        type: "object",
                        properties: {
                            target: { type: "string", enum: ["toConsultation", "toCertificat", "toDemande", "toCourrier"], description: "Type de document à créer." },
                            categories: { type: "array", items: { type: "string", enum: ["consultations", "resultatsExamens", "courriers", "arretsTravail", "vaccins", "antecedents", "etatCivil", "contacts"] }, description: "Catégories du dossier à lire pour rédiger (défaut : antecedents et consultations). Tableau vide si le contenu est déjà fourni par l'utilisateur." },
                            dateRange: { type: "array", items: { type: "string" }, description: "Même format que recoverPatientData. Préférer une plage courte." }
                        },
                        required: ["target"]
                    }
                }
            },
            etapes: [
                {
                    id: 'lireDossier',
                    type: 'mecanique',
                    outil: 'recoverPatientData',
                    si: ctx => ctx.entree.categories?.length !== 0,
                    args: ctx => ({ categories: ctx.entree.categories || ['antecedents', 'consultations'], dateRange: ctx.entree.dateRange || [] }),
                    transmettre: true
                },
                {
                    id: 'rediger',
                    type: 'jugement',
                    outils: ['insertWedaDocument'],
                    toolChoice: 'insertWedaDocument',
                    consigne: ctx => `Rédige le document demandé (target: ${ctx.entree.target}) à partir de la demande de l'utilisateur et des données du dossier éventuellement jointes, `
                        + `puis appelle insertWedaDocument UNE fois (target, title, subtitle, content, et suivis pour toConsultation si l'utilisateur donne des mesures : [{label:'Poids', value:'11', unit:'kg'}], label obligatoire). N'invente aucune information absente du dossier.`,
                    verifier: (args, ctx) => {
                        if (args?.target !== ctx.entree.target) return `target doit valoir "${ctx.entree.target}". Refais l'appel.`;
                        return typeof args.content === 'string' && args.content.trim() ? null : "content est obligatoire. Refais l'appel.";
                    },
                    maxEssais: 2
                }
            ]
        },

        // Lancement depuis le code uniquement (PDF Parser) : impose l'appel de renseignerChampsPdfParser,
        // dont le résultat est lu par pdfParserAIExtraction.js.
        completerDocument: chaineRenseignerDocument('renseignerChampsPdfParser'),
        // Lancement depuis le code uniquement (bouton "Résumé IA" d'une pièce jointe) : impose l'appel de renseignerDocument.
        renommerPieceJointe: chaineRenseignerDocument('renseignerDocument', { enchainerAntecedents: true }),
        // Lancement depuis le code uniquement (analyse de masse des biologies, @see features/pdf/biologieMasse.js) : impose l'appel de renseignerAnalyseBiologie.
        // Les consignes de synthèse (biologieMasseAnalysePrompt) sont répétées ici : juste avant l'appel forcé, elles pèsent plus que dans le message initial.
        analyserBiologie: {
            ...chaineRenseignerDocument('renseignerAnalyseBiologie', {
                consigne: ctx => `Appelle maintenant renseignerAnalyseBiologie. Le champ resume doit suivre ces consignes de synthèse :\n${ctx.entree.consignes}`
            }),
            conclusion: "Analyse enregistrée. Résume en une phrase le résultat au praticien."
        }
    };

    // Même analyse que mettreAJourAntecedentsDepuisDocument (étape 'extraire' partagée), mais les opérations sont seulement
    // consignées (@see pdfParserAIExtraction.js checkAntecedentsAgainstDocument), pas appliquées. Lancement depuis le code uniquement.
    chaines.verifierAntecedentsDepuisDocument = {
        definition: null,
        conclusion: "Vérification terminée. Indique en une phrase si le document diffère des antécédents du patient, sans rien avoir modifié.",
        etapes: [
            etapeLireAntecedents,
            chaines.mettreAJourAntecedentsDepuisDocument.etapes.find(etape => etape.id === 'extraire'),
            etapeChercherCodes,
            // La proposition d'opérations (ou une liste vide, sans appel du modèle) est consignée sans rien appliquer.
            {
                ...etapeAppliquerAntecedents,
                id: 'proposer',
                maxEssais: 3,
                outils: ['rechercherCim10', 'renseignerAntecedentsDiscordances'],
                termine: ['renseignerAntecedentsDiscordances'],
                si: ctx => ctx.elements?.length > 0,
                consigne: ctx => `Éléments retenus : ${JSON.stringify(ctx.elements)}\n`
                    + (ctx.candidats ? `Codes CIM-10 candidats : ${JSON.stringify(ctx.candidats)}\n` : '')
                    + `Enregistre les opérations correspondantes en appelant renseignerAntecedentsDiscordances UNE seule fois (opérations dans l'ordre, champs de l'antécédent à plat : searchType, nom, onglet, commentaire... directement dans l'opération, sans objet data) : elles ne sont PAS appliquées, `
                    + `l'utilisateur les validera. ${ctx.reglesAntecedents}`
            },
            {
                id: 'aucuneDifference',
                type: 'mecanique',
                outil: 'renseignerAntecedentsDiscordances',
                si: ctx => !(ctx.elements?.length > 0),
                args: () => ({ operations: [] })
            }
        ]
    };

    return chaines;

})();
