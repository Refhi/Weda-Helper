/**
 * @file settingsDefinitions.js
 * @description Configuration des paramètres avancés (v2.9+)
 * Cette variable contient les options de Weda-Helper.
 * Elle est lue pour connaitre les options par défaut, et générer automatiquement options.html
 * 
 * 
 * Structure:
 * - name: Nom de la catégorie d'options
 * - description: Description de la catégorie d'options
 * - type: Type de la catégorie (title)
 * - sections: Liste des sections de la catégorie
 * - options: Liste des options de la catégorie
 *   - name: Nom de l'option
 *   - type: Type de l'option (bool, text, smalltext, html, radio)
 *   - description: Description de l'option
 *   - default: Valeur par défaut de l'option
 *   - subOptions: (optionnel) Liste des sous-options au même format
 */

// var settings = [{
//     "name": "Options Générales",
//     "description": "Des options générales valables partout",
//     "options": [{
//         "name": "TweakImports",
//         "type": "bool",
//         "description": "Activer les modifications pour la fenêtre d'importations (page télécharger des documents).",
//         "longDescription": "description longue, si besoin, s'affiche dans une popup en survolant le point d'exclamation",
//         "default": true,
//         "disabled": true,  // option désactivée, mais visible. Facultatif
//         "subOptions": [{
//             // structure identique pour les sous-options
//         }]
//     }],
//     "sections": []  // d'éventuelles sous-sections, avec la même structure
// }]

const TYPE_BOOL = "bool";
const TYPE_TEXT = "text";
const TYPE_LARGETEXT = "largetext";
const TYPE_JSON = "json";
const TYPE_TRUE_JSON = "true_json"; // au lieu de fournir une structure assez user-friendly, là on fait du pur JSON
const TYPE_SMALLTEXT = "smalltext";
const TYPE_HTML = "html";
const TYPE_RADIO = "radio";
const TYPE_SELECT = "select"; // menu déroulant, valeurs fournies via "selectOptions": [{value, description}]
const TYPE_TITLE = "title";

var advancedDefaultSettings = [
    {
        //     "name": "Options de test - Nesting profond",
        //     "description": "Options fictives pour tester l'affichage des niveaux d'imbrication",
        //     "type": TYPE_TITLE,
        //     "options": [{
        //         "name": "testNiveau1",
        //         "type": TYPE_BOOL,
        //         "description": "Option de niveau 1",
        //         "default": true,
        //         "subOptions": [{
        //             "name": "testNiveau2a",
        //             "type": TYPE_BOOL,
        //             "description": "Première sous-option de niveau 2",
        //             "default": false,
        //             "subOptions": [{
        //                 "name": "testNiveau3a",
        //                 "type": TYPE_BOOL,
        //                 "description": "Sous-option de niveau 3a",
        //                 "default": true,
        //                 "subOptions": [{
        //                     "name": "testNiveau4a",
        //                     "type": TYPE_SMALLTEXT,
        //                     "description": "Option de niveau 4a (très profonde)",
        //                     "default": "42"
        //                 }]
        //             }, {
        //                 "name": "testNiveau3b",
        //                 "type": TYPE_TEXT,
        //                 "description": "Sous-option de niveau 3b",
        //                 "default": "Texte par défaut niveau 3"
        //             }]
        //         }, {
        //             "name": "testNiveau2b",
        //             "type": TYPE_JSON,
        //             "description": "Deuxième sous-option de niveau 2 (JSON)",
        //             "default": JSON.stringify([["test", ["mot1", "mot2"]]]),
        //             "subOptions": [{
        //                 "name": "testNiveau3c",
        //                 "type": TYPE_BOOL,
        //                 "description": "Sous-option de niveau 3c sous JSON",
        //                 "default": false,
        //                 "subOptions": [{
        //                     "name": "testNiveau4b",
        //                     "type": TYPE_RADIO,
        //                     "description": "Option radio de niveau 4b",
        //                     "default": "option1",
        //                     "radioOptions": [{
        //                         "value": "option1",
        //                         "description": "Première option"
        //                     }, {
        //                         "value": "option2",
        //                         "description": "Deuxième option"
        //                     }],
        //                     "subOptions": [{
        //                         "name": "testNiveau5",
        //                         "type": TYPE_BOOL,
        //                         "description": "Option de niveau 5 (extrêmement profonde)",
        //                         "default": true
        //                     }]
        //                 }]
        //             }]
        //         }]
        //     }]
        // },
        // {
        "name": "Générales",
        "description": "Des options générales valables partout",
        "type": TYPE_TITLE,
        "options": [{
            "name": "EnableHelp",
            "type": TYPE_BOOL,
            "description": "Affiche l'aide en appuyant sur Alt de manière prolongée.",
            "default": true
        }, {
            "name": "autoSelectPatientCV",
            "type": TYPE_BOOL,
            "description": "Lit automatiquement la carte vitale et sélectionne le patient lié à la carte vitale s'il est seul.",
            "default": true,
            "subOptions": [{
                "name": "autoSelectPatientCV_OnlyOnActiveTab",
                "type": TYPE_BOOL,
                "description": "N’ouvre le dossier patient automatiquement que sur l'onglet actif.",
                "default": true
            }]
        }, {
            "name": "TweakTabSearchPatient",
            "type": TYPE_BOOL,
            "description": "Activer les modifications de la fenêtre recherche patient (navigation facilitée avec la touche Tab).",
            "default": true,
            "subOptions": [{
                "name": "autoSelectLonePatient",
                "type": TYPE_BOOL,
                "description": "Sélectionne automatiquement le patient s'il est seul dans la liste de recherche.",
                "default": true
            }, {
                "name": "pastePatient",
                "type": TYPE_BOOL,
                "description": "Colle automatiquement le patient depuis le presse-papiers et lance la recherche.",
                "default": true
            }]
        }, {
            "name": "WarpButtons",
            "type": TYPE_BOOL,
            "description": "Activer les raccourcis claviers sur les popups type DMP/IMTI/ordo numérique etc.",
            "default": true
        }, {
            "name": "MoveHistoriqueToLeft",
            "type": TYPE_BOOL,
            "description": "Ouvrir automatiquement l'historique dans les pages sélectionnées ci-dessous et l'afficher dans une colonne à gauche.",
            "default": true,
            "subOptions": [{
                "name": "AutoOpenHistory_Consultation",
                "type": TYPE_BOOL,
                "description": "Consultation",
                "default": true
            }, {
                // Deprecated, remplacé par l'option de Weda
                //     "name": "MoveHistoriqueToLeft_Consultation",
                //     "type": TYPE_BOOL,
                //     "description": "Consultation",
                //     "default": true
                // }, {
                "name": "MoveHistoriqueToLeft_Certificat",
                "type": TYPE_BOOL,
                "description": "Certificat",
                "default": true
            }, {
                "name": "MoveHistoriqueToLeft_Demande",
                "type": TYPE_BOOL,
                "description": "Demande",
                "default": true
            }, {
                "name": "MoveHistoriqueToLeft_Courrier",
                "type": TYPE_BOOL,
                "description": "Courrier (beta)",
                "default": false
            }, {
                "name": "MoveHistoriqueToLeft_Formulaire",
                "type": TYPE_BOOL,
                "description": "Formulaire",
                "default": false
            }]
        }, {
            "name": "autoFilterLeftHistory",
            "type": TYPE_BOOL,
            "description": "Filtre automatiquement l'historique gauche pour n'afficher que date et titre.",
            "default": false
        }, {
            "name": "autoAATI",
            "type": TYPE_BOOL,
            "description": "Automatise la réalisation des arrêts de travail (lecture CV auto, sélection patient auto, impression auto etc. Nécessite le Companion pour fonctionner totalement).",
            "default": true,
            "subOptions": [{
                "name": "aatiTermsExcerpt",
                "type": TYPE_BOOL,
                "description": "Coche automatiquement la case du consentement pour les arrêts de travail.",
                "default": true
            }, {
                "name": "speedSearchAATI",
                "type": TYPE_BOOL,
                "description": "Ajoute un champ de recherche rapide pour les motifs d'arrêt de travail.",
                "default": true
            }, {
                "name": "motifAutoSortieSansRestriction",
                "type": TYPE_SMALLTEXT,
                "description": "Permet de définir un motif d'arrêt de travail par défaut pour les sorties sans restriction.",
                "default": ""
            }, {
                "name": "sortiesAutoriseesAutoSelect",
                "type": TYPE_BOOL,
                "description": "Sélectionne automatiquement les sorties autorisées simples.",
                "default": true
            }]
        }, {
            "name": "removeBoldPatientFirstName",
            "type": TYPE_BOOL,
            "description": "Met le prénom du patient en non-gras pour plus facilement distinguer le nom de famille.",
            "default": false
        }, {
            "name": "preAlertVSM",
            "type": TYPE_SMALLTEXT,
            "description": "Alerte si le VSM est échu (rouge) ou bientôt échu (orange).",
            "longDescription": "Affiche la date d'alerte de la VSM en orange si la date est dans moins de x mois (6 par défaut, -1 pour désactiver), puis en rouge une fois l'année dépassée.",
            "default": 4,
            "subOptions": [{
                "name": "oneClickVSM",
                "type": TYPE_BOOL,
                "description": "Permet de faire la déclaration de VSM en un clic.",
                "default": true,
                "subOptions": [{
                    "name": "oneClickVSMToleranceLevel",
                    "type": TYPE_SMALLTEXT,
                    "description": "Niveau de tolérance pour la déclaration de VSM (0-100).",
                    "default": 70,
                    "longDescription": "Pour que le ROSP soit reconnu au mieux il faut au moins 70% des antécédents codés en CIM-10. Weda-Helper arrête la procédure s'il en détecte moins. Vous pouvez le mettre à 0 pour ne pas être bloqué, mais vous risquez de ne pas toucher le ROSP entièrement.",
                }]
            }]
        }, {
            "name": "instantVaccine",
            "type": TYPE_BOOL,
            "description": "Ouverture immédiate du scan du datamatrix d'un vaccin à l'ouverture des dossiers. Aussi accessible depuis la Popup en cliquant sur l'icone de l'extension.",
            "longDescription": "permet de faciliter l'enregistrement des vaccins pour les pharmaciens par exemple : on met la CV => lue automatiquement => ouverture immédiate du scan du datamatrix.",
            "default": false
        }, {
            "name": "attachmentPrintDownloadButtons",
            "type": TYPE_BOOL,
            "description": "Ajoute les boutons « Télécharger » et « Imprimer » aux pièces jointes de l'historique du patient",
            "longDescription": "Ces boutons apparaissent au survol d'une pièce jointe, à côté de « Renommer ». L'impression suit vos réglages d'impression (navigateur ou Companion).",
            "default": true
        }, {
            "name": "collapseCourriersToggle",
            "type": TYPE_BOOL,
            "description": "Affiche l'interrupteur « Masquer mes courriers » à côté du libellé de l'historique du patient.",
            "longDescription": "Cet interrupteur active/désactive à la volée la réduction des courriers de l'historique (voir l'option ci-dessous). Utile pour retrouver plus facilement les comptes rendus reçus au milieu de vos propres courriers.",
            "default": true,
            "subOptions": [{
                "name": "collapseCourriersHistory",
                "type": TYPE_BOOL,
                "description": "Réduit les courriers dans l'historique du patient pour ne garder que la ligne date/initiales.",
                "longDescription": "Cliquez sur la ligne bleue (date/initiales) d'un courrier réduit pour le déplier, et à nouveau pour le replier. Un clic sur la date elle-même ouvre toujours l'évènement comme d'habitude. Cette option est aussi modifiable depuis l'interrupteur « Masquer mes courriers » de l'historique.",
                "default": false
            }]
        }, {
            "name": "autoClickSuiteWeda",
            "type": TYPE_BOOL,
            "description": "Charge automatiquement la suite de l'historique du patient quand on arrive en bas de la liste.",
            "longDescription": "Quand l'ascenseur de l'historique atteint le bas, le bouton « Suite... » est cliqué automatiquement, ce qui évite de devoir le faire à la main pour continuer à remonter dans le dossier.",
            "default": true
        }, {
            "name": "ameliPrevention",
            "type": TYPE_SELECT,
            "description": "Suivi prévention de l'espace pro ameli, affiché sous les antécédents (nécessite d'être connecté à ameli.fr).",
            "longDescription": "Weda-Helper utilise un onglet dédié (ouvert en arrière-plan puis réutilisé) pour saisir le NIR du patient sur https://espacepro.ameli.fr, lire ses indicateurs de prévention et les afficher sous les antécédents. Les étapes sont indiquées dans le titre de cet onglet ; s'il affiche « Login Nécessaire », connectez-vous à l'espace pro puis cliquez sur ↻. Aucune donnée n'est conservée en dehors de la session. Choisir un mode actif demande l'autorisation d'accéder à espacepro.ameli.fr et authps-espacepro.ameli.fr (page de connexion).",
            "default": "placeholder",
            "selectOptions": [{
                "value": "off",
                "description": "Désactivé (rien n'est affiché)"
            }, {
                "value": "placeholder",
                "description": "Désactivé, avec un encart sous les antécédents qui renvoie vers cette option"
            }, {
                "value": "onDemand",
                "description": "À la demande (clic sur ↻)"
            }, {
                "value": "auto",
                "description": "Automatique à l'ouverture du dossier"
            }]
        }],
        "sections": [{
            "name": "Antécédents",
            "type": TYPE_TITLE,
            "description": "Options liées aux antécédents médicaux.",
            "options": [{
                "name": "preAlertATCD",
                "type": TYPE_SMALLTEXT,
                "description": "Affiche la date d'alerte de l'antécédent en orange si la date est dans moins de x mois (6 par défaut, 0 pour désactiver).",
                "default": 6
            }, {
                "name": "sortCIM10",
                "type": TYPE_BOOL,
                "description": "Trie les ATCD CIM-10 par ordre alphabétique.",
                "default": true
            }, {
                "name": "fuseCIM10",
                "type": TYPE_BOOL,
                "description": "En mode recherche CIM-10, propose pendant la frappe les résultats d'une recherche floue (base CIM-10 de Weda-Helper) : cliquer sur un résultat lance la recherche de son code dans Weda et prépare l'ajout de l'antécédent.",
                "default": true
            }, {
                "name": "autoATCD",
                "type": TYPE_BOOL,
                "description": "Ouvre automatiquement les ATCD.",
                "default": false
            }, {
                "name": "ATCDLeft",
                "type": TYPE_BOOL,
                "description": "Ouvre les ATCD sur la partie gauche de l'écran quand possible (attention l'affichage est un peu approximatif).",
                "default": false
            }, {
                "name": "simplifyATCD",
                "type": TYPE_BOOL,
                "description": "Permet l'édition d'un atcd depuis la page d'accueil.",
                "default": true,
                "longDescription": "En cliquant sur un antécédent depuis la page d'accueil, cela ouvre la fenêtre d'édition directement.",
            }, {
                "name": "alertesAtcdOption",
                "type": TYPE_TRUE_JSON,
                "description": "Alertes personnelles à afficher en fonction des mots-clés trouvés dans les antécédents.",
                "default": alertesAtcdOptionDefault,
                "longDescription": "Ce champ contiens les alertes que vous avez défini pour votre propre compte. \n Vous pouvez les éditer en JSON directement ici, ou cliquer sur l'icone d'édition pour une interface plus conviviale.\n Envoyez-moi une requête sur le github si vous souhaitez les diffuser à tout votre Pôle/Cabinet/Groupement !                 https://github.com/Refhi/Weda-Helper/issues/new?template=demande-de-diffusion-d-alertes-au-pole-cabinet-groupement.md",
                "subOptions": [{
                    "name": "alertesAtcdOptionGlobal",
                    "type": TYPE_BOOL,
                    "description": "Afficher les alertes ATCD globales de votre cabinet/pole/groupement Weda (non personnalisées).",
                    "longDescription": "Ces alertes doivent être définies à l’échelle du cabinet Weda auquel appartient l'utilisateur. Elle sont pensées pour diffuser au sein d’un Pôle de Santé des alertes communes à tous les praticiens, pour encourager la mise en place de programmes d’éducation thérapeutique du patient (ETP) par exemple ou certains protocoles. Pour les mettre en place ouvrez un ticket sur le github avec le contenu des alertes que vous aurez préparé et testées dans le champ ci-dessus. (je les mettrai à jour manuellement, aussi cela peut prendre un peu de temps).",
                    "default": true,
                    "subOptions": [{
                        "name": "alertesAtcdOptionGlobalPopup",
                        "type": TYPE_BOOL,
                        "description": "Afficher une popup \"Weda\" si une alerte est disponible.",
                        "default": true,
                        "longDescription": "Une popup Weda s'affichera à l'ouverture du dossier patient si une alerte ATCD globale est détectée."
                    },
                    {
                        "name": "alertesAtcdOptionGlobalLocalMarking",
                        "type": TYPE_BOOL,
                        "description": "Marquer les antécédents concernés dans le dossier patient d'une couleur et/ou d'une icone.",
                        "default": true,
                        "longDescription": "Les antécédents concernés seront marqués dans le dossier patient d'une couleur (selon l'alerte) et d'une icône (selon l'alerte)."
                    }]
                }]
            }
            ]
        }, {
            "name": "Médecin Traitant",
            "description": "Permet d'automatiser certaines tâches liées au médecin traitant.",
            "type": TYPE_TITLE,
            "options": [{
                "name": "autoControlMT",
                "type": TYPE_BOOL,
                "description": "Automatise le procédé de vérification du MT.",
                "default": true,
                "subOptions": [{
                    "name": "autoMTnewTab",
                    "type": TYPE_BOOL,
                    "description": "Ouvre un nouvel onglet pour éviter de patienter pendant la récupération des informations.",
                    "default": false
                }, {
                    "name": "autoMTIncludeAndCheckContact",
                    "type": TYPE_BOOL,
                    "description": "Ajoute un lien pour qu'ajouter le MT récupéré initie la récupération de l'adresse sécurisée. Compatible avec l'option précédente.",
                    "default": true
                }, {
                    "name": "oneClickMT",
                    "type": TYPE_BOOL,
                    "description": "Permet de faire la déclaration de MT en un clic.",
                    "default": true
                }]
            }],
        }, {
            "name": "Weda Echanges",
            "type": TYPE_TITLE,
            "options": [{
                "name": "secureExchangeOpenNextAfterImport",
                "type": TYPE_BOOL,
                "description": "Ouvre le courrier suivant dans Échanges après un import réussi.",
                "default": false
            }, {
                "name": "secureExchangeFaviconCounter",
                "type": TYPE_BOOL,
                "description": "Affiche le nombre de courriers de la liste courante dans une pastille sur l'onglet de la messagerie sécurisée.",
                "default": true
            }, {
                "name": "secureExchangeAutoRefresh",
                "type": TYPE_BOOL,
                "description": "Rafraîchis automatiquement la messagerie sécurisée (vous devez laisser un onglet ouvert).",
                "default": true
            }, {
                "name": "secureExchangeUncheckIHEMessage",
                "type": TYPE_BOOL,
                "description": "Décocher automatiquement le message et le fichier lors de l'importation d'un message depuis la messagerie sécurisée si le titre correspond à certaines valeurs.",
                "default": false,
                "subOptions": [{
                    "name": "secureExchangeUncheckSomeTitles",
                    "type": TYPE_TEXT,
                    "description": "Valeurs des titres à décocher automatiquement. Séparer les différentes valeurs par des virgules.",
                    "default": "IHE_XDM.zip, NoName_"
                }],
            }, {
                "name": "swapTitrePJetCorpsMessage",
                "type": TYPE_BOOL,
                "description": "Permuter le titre du corps du message et de la pièce jointe dans la messagerie sécurisée.",
                "default": false
            }, {
                "name": "autoClickUnPatient",
                "type": TYPE_BOOL,
                "description": "Clique automatiquement sur 'Un patient' dès qu'un message est sélectionné dans la messagerie sécurisée.",
                "default": true
            }, {
                "name": "secureExchangeMessageQueue",
                "type": TYPE_BOOL,
                "description": "Ajoute une boîte à outils dans la messagerie sécurisée. ▶️ parcourt les messages cochés. 🔁 analyse les messages non lus et conserve son état après rechargement de la page. ⏹️ arrête le parcours en cours.",
                "default": true
            }]
        }, {
            "name": "Importation",
            "type": TYPE_TITLE,
            "options": [{
                "name": "TweakImports",
                "type": TYPE_BOOL,
                "description": "Activer les modifications pour la fenêtre d'importations (page télécharger des documents). : modification de l'odre des tabulations et agrandissement de la fenêtre de visualisation des documents.",
                "default": true
            }, {
                "name": "autoPdfParser",
                "type": TYPE_BOOL,
                "description": "Analyse automatiquement les pdfs en attente d'import et essaie d'en extraire les informations (date, nom patient, etc.).",
                "longDescription": "Pour les PDFs scannés il est recommandé d'avoir une OCR de qualité. Pour les geeks vous pouvez regarder https://github.com/Refhi/pdf_ocr_pdf (fonctionne bien mais nécessite pas mal de compétences pour l'installer).",
                "default": true,
                "subOptions": [{
                    "name": "PdfParserAutoTitle",
                    "type": TYPE_BOOL,
                    "description": "Crée automatiquement un titre pour les documents importés.",
                    "default": true,
                    "subOptions": [
                        {
                            "name": "PdfParserAutoTitleFormat",
                            "type": TYPE_JSON,
                            "description": "Format du titre pour les documents importés.",
                            "longDescription": "crée un titre à partir des données extraite du document.\nChaque ligne doit commencer par une catégorie (cf. champ d'option ci-dessous) ou par * pour n'importe quelle catégorie et être suivi après \":\" d’une phrase.\nVous pouvez utiliser les variables suivantes :\n- [specialite] : la spécialité médicale détectée\n- [imagerie] : le type d'imagerie détecté\n- [region] : la région anatomique détectée\n- [lieu] : le type d'établissement détecté\n- [typeCR] : le type de compte-rendu détecté\n- [doctorName] : le nom du médecin expéditeur détecté\n- [category] : la catégorie détectée",
                            "default": titleCreator
                        }
                    ]
                }, {
                    "name": "Règles de catégorisation", // cf https://github.com/Refhi/Weda-Helper/blob/ca0b284cc25a7b05b7ffd3052fa51cc9782253be/pdfParser.js#L2037
                    "type": TYPE_TITLE,
                    "description": "Lors d’une tentative de classification, Weda-Helper parcourt chacune des listes ci-dessous et valide pour chaque type de catégorisation la première catégorie trouvée dans la ligne.\nVous pouvez lister plusieurs fois la même catégorie à différents niveaux avec différents mots-clés.\nLa liste par défaut est donnée pour exemple.\nUne phrase-clé \* valide automatiquement la ligne si aucun autre match n’a été trouvé.\n Une phrase-clé débutant par - (ex. -chef de clinique) permet d’éviter les faux positifs. Par exemple si vous mettez dans les mots-clés «clinique» et «-chef de clinique», le mot-clé «clinique» ne sera pas pris en compte si le mot est dans la phrase «chef de clinique».\n Vous pouvez vérifier le log de l’analyse en mettant (dans les pages d’import) la souris sur 🔄",
                    "subOptions": [
                        {
                            "name": "PdfParserAutoCategoryDict",
                            "type": TYPE_JSON,
                            "description": "Catégorie de classement du document importé [category]",
                            "longDescription": "Parcours la liste et valide la première catégorie qui correspond.\nVous pouvez lister plusieurs fois la même catégorie à différents niveaux avec différents mots-clés.\nLa liste par défaut est donnée pour exemple. Vous devez initialiser la votre depuis la fenêtre des imports avec la petite icone ⚙️.\n\nPour laisser l'IA déterminer elle-même la classification : videz ce champ (liste vide) et cochez l'option 'Laisse l'IA déterminer elle-même le titre, la destination et la classification du document' dans la partie IA.",
                            "default": PdfParserAutoCategoryDefaut
                        }, {
                            "name": "PdfParserAutoSpecialiteDict",
                            "type": TYPE_JSON,
                            "description": "Spécialités médicale de la source du document importé [specialite]",
                            "longDescription": "Liste des spécialités médicales avec leurs mots-clés associés pour la détection automatique.",
                            "default": PdfParserAutoSpecialite
                        }, {
                            "name": "PdfParserAutoImagerieDict",
                            "type": TYPE_JSON,
                            "description": "Types d'imagerie [imagerie]",
                            "longDescription": "Liste des types d'imagerie avec leurs mots-clés associés pour la détection automatique.",
                            "default": PdfParserAutoImagerie
                        }, {
                            "name": "PdfParserAutoRegionDict",
                            "type": TYPE_JSON,
                            "description": "Régions anatomiques (par exemple en cas d’imagerie) [region]",
                            "longDescription": "Liste des régions anatomiques avec leurs mots-clés associés pour la détection automatique.",
                            "default": PdfParserAutoRegion
                        }, {
                            "name": "PdfParserAutoLieuDict",
                            "type": TYPE_JSON,
                            "description": "Types d'établissements de santé [lieu]",
                            "longDescription": "Liste des établissements de santé avec leurs mots-clés associés pour la détection automatique.",
                            "default": PdfParserAutoLieu
                        }, {
                            "name": "PdfParserAutoTypeCRDict",
                            "type": TYPE_JSON,
                            "description": "Type de compte-rendu [typeCR]",
                            "longDescription": "Liste des types de compte-rendu avec leurs mots-clés associés pour la détection automatique.",
                            "default": PdfParserAutoTypeCR
                        }, {
                            "name": "PdfParserAutoCustom1Dict",
                            "type": TYPE_JSON,
                            "description": "Champs personnalisés 1 [custom1]",
                            "longDescription": "Liste de champs personnalisés avec leurs mots-clés associés pour la détection automatique.",
                            "default": customFieldsDefault1
                        }, {
                            "name": "PdfParserAutoCustom2Dict",
                            "type": TYPE_JSON,
                            "description": "Champs personnalisés 2 [custom2]",
                            "longDescription": "Liste de champs personnalisés avec leurs mots-clés associés pour la détection automatique.",
                            "default": customFieldsDefault2
                        }, {
                            "name": "PdfParserAutoCustom3Dict",
                            "type": TYPE_JSON,
                            "description": "Champs personnalisés 3 [custom3]",
                            "longDescription": "Liste de champs personnalisés avec leurs mots-clés associés pour la détection automatique.",
                            "default": customFieldsDefault3
                        }
                    ]
                }, {
                    "name": "PdfParserAutoDate",
                    "type": TYPE_BOOL,
                    "description": "Extrait automatiquement la date du document importé.",
                    "default": true,
                }, {
                    "name": "PdfParserAutoClassification",
                    "type": TYPE_BOOL,
                    "description": "Détermine automatiquement la destination du document importé (Consultation/Résultats d'examen/Courrier).",
                    "default": false,
                    "longDescription": "Si vous souhaitez classer les imports dans les parties Consultation/Résultats d'examen/Courrier, vous pouvez activer cette option pour le faire automatiquement.",
                    "subOptions": [{
                        "name": "PdfParserAutoDestinationClassDict",
                        "type": TYPE_JSON,
                        "description": "Règles de classification : destination du document importé",
                        "longDescription": "Règles pour déterminer automatiquement si un document doit être classé en :\n1 : Consultation\n2 : Résultats d'examens\n3 : Courrier\n\nL'ordre définit la priorité de détection.\n\nPour laisser l'IA déterminer elle-même la destination : videz ce champ (liste vide) et cochez l'option 'Laisse l'IA déterminer elle-même le titre, la destination et la classification du document' dans la partie IA.",
                        "default": PdfParserAutoDestinationClass
                    }]
                }, {
                    "name": "PdfParserDateAlphabetique",
                    "type": TYPE_BOOL,
                    "description": "Recherche également les dates type 15 novembre 2021.",
                    "default": false,
                    "longDescription": "Cette option est utile si vous recevez des courriers avec des dates à ce format, mais peut interférer avec les addresses si elles contiennent une date",
                }, {
                    "name": "PdfParserExcludeDatePatterns",
                    "type": TYPE_LARGETEXT,
                    "description": "Phrases-types à exclure de la recherche de dates",
                    "longDescription": "Entrez les phrases-types contenant des dates que vous souhaitez exclure de l'extraction de dates du PDF. Une phrase par ligne. Par exemple :\n06/01/1978\n17/12/2003\n6 janvier 1978\n17 décembre 2003",
                    "default": "Loi du 6 janvier 1978 Informatique et Libertés\nrue du dix-huit juin"
                }]
            }]
        }]
    }, {
        "name": "Consultation",
        "description": "Des options spécifiques aux consultations",
        "type": TYPE_TITLE,
        "options": [{
            "name": "TweakTabConsultation",
            "type": TYPE_BOOL,
            "description": "Activer la navigation entre les champs de texte dans les consultations via Tab et Shift+Tab.",
            "default": true
        }, {
            "name": "FocusOnTitleInConsultation",
            "type": TYPE_BOOL,
            "description": "Mettre le focus dans le champ de titre à l'ouverture d'une nouvelle consultation.",
            "default": false
        }, {
            "name": "ShowExplanatoryText",
            "type": TYPE_BOOL,
            "description": "Affiche le texte d'explication à droite des courbes pédiatriques dans la page des consultations.",
            "default": true
        }, {
            "name": "RemoveTitleSuggestions",
            "type": TYPE_BOOL,
            "description": "Retire le panneau de suggestion dans les Titres (ex. de Consultation).",
            "default": true
        }, {
            "name": "defautDataType",
            "type": TYPE_TEXT,
            "description": "⤷ Types de données automatique (vider pour désactiver. Pas d'espaces. Sensible à la Case.) Défaut = TAILLE:cm,Taille:cm,POIDS:kg,Poids:kg,Pc:cm,IMC:p/t²,PAd:mmHg,PAs:mmhg,TAS:mmHg,TAD:mmHg,FC:bpm,Sat:%",
            "default": "TAILLE:cm,Taille:cm,POIDS:kg,Poids:kg,Pc:cm,IMC:p/t²,PAd:mmHg,PAs:mmhg,TAS:mmHg,TAD:mmHg,FC:bpm,Sat:%,Z-IMC:ds"
        }, {
            "name": "autoSaveConsultations",
            "type": TYPE_BOOL,
            "description": "Enregistre automatiquement les consultations toutes les 3 minutes si aucune entrée n'est détectée pendant au moins 5 secondes.",
            "default": true
        }, {
            "name": "consultationLinter",
            "type": TYPE_BOOL,
            "description": "Ajoute un linter pour les consultations.",
            "longDescription": "Le dev principal de Weda-Helper a ajouté ce linter pour améliorer la mise en forme des consultations. En détail : il vérifie les espaces autour des tirets et des ':', et applique une majuscule sur les titres finissant par ':'. Cela supprime aussi les espaces et saut de ligne superflus.",
            "default": false
        }, {
           "name": "consultationPiano",
           "type": TYPE_BOOL,
           "description": "Ajoute un bouton « Piano » à côté du linter pour composer une observation en cliquant sur Présent / Absent / NR.",
           "longDescription": "Le piano affiche, section par section, les lignes de la source ci-dessous avec un bouton par choix. Chaque clic écrit (ou remplace, ou efface) uniquement la ligne correspondante dans la zone de texte de la consultation (au niveau du curseur pour un nouveau bloc, sinon dans le bloc déjà écrit) : vous pouvez modifier le texte à la main sans perturber l'outil. Clavier : la ligne active est surlignée (cliquez sur une ligne pour y placer le clavier), flèches pour naviguer, 1/2/3 pour choisir puis passer à la ligne suivante, Échap pour fermer. Ctrl+K fonctionne aussi.",
           "default": false,
           "subOptions": [{
               "name": "consultationPianoSource",
               "type": TYPE_LARGETEXT,
               "description": "Texte source du piano (markdown).",
               "longDescription": "Les titres « # » à « ######## » structurent le texte (le niveau le plus haut utilisé donne les sections du menu). Une ligne finissant par « : » ou un élément de liste qui a des sous-éléments = une sous-section. Chaque élément de liste sans enfant = une ligne de boutons. Le texte entre parenthèses devient une info-bulle et n'est pas écrit dans la consultation. Pour donner à une ligne (titre, sous-section ou élément) ses propres boutons, qui remplacent ceux de l'option suivante, ajoutez-les en fin de ligne entre crochets, séparés par « | », avec la même syntaxe que l'option suivante. Ex. : « - Fièvre [Oui : - {item} | Non : - pas {de}{item} | NR :] » ou « Signes fonctionnels : [Oui : {item} :] » (crochets après le « : » final). Les titres et sous-sections sont écrits dans la consultation selon leurs boutons (voir l'option suivante).",
               "default": pianoSourceDefault
           }, {
               "name": "consultationPianoButtons",
               "type": TYPE_LARGETEXT,
               "description": "Boutons du piano (un bloc par type de ligne).",
               "longDescription": "Une ligne par bouton, au format « libellé du bouton : texte inséré ». Dans le texte, {item} est remplacé par le libellé de la ligne et {de} par « de » ou « d' ». Sans texte (ex. « NR : »), le bouton n'écrit rien. Les boutons sont regroupés en blocs, chacun introduit par un en-tête : aucun en début de texte (ou « [-] ») pour les lignes ; « [#] » à « [########] », ou une plage « [# - ###] », pour les titres de ces niveaux (le nombre de # donne le niveau, les crochets sont facultatifs, et le bloc le plus précis l'emporte quel que soit l'ordre) ; « [:] » pour les sous-sections. Un « * » après le libellé d'un bouton le déclare par défaut pour son bloc (ex. « Affiché* : {item} : »). Pour un titre ou une sous-section, tant qu'aucun bouton n'est cliqué, le bouton par défaut s'applique : son texte est écrit dès qu'une de ses lignes est renseignée. Sans bouton par défaut, rien n'est écrit tant que vous ne cliquez pas sur un bouton qui écrit du texte. Un bouton sans texte (ex. « Caché : ») empêche l'apparition. Un type sans bloc n'a pas de boutons. L'ancien format JSON est toujours lu.",
               "default": pianoButtonsDefault
           }]
        }, {
            "name": "autoScore2",
            "type": TYPE_BOOL,
            "description": "Affiche un bouton pour calculer le SCORE2 depuis la page de consultation.",
            "default": true
        }]
    }, {
        "name": "Résultats d'examens",
        "description": "Des options concernant l'affichage des tableaux de résultats d'examens (biologie)",
        "type": TYPE_TITLE,
        "options": [{
            "name": "unitConverter",
            "type": TYPE_BOOL,
            "description": "Affiche une conversion d'unité au survol de la souris dans les tableaux de résultats d'examens.",
            "default": false,
            "subOptions": [{
                "name": "unitConverterTable",
                "type": TYPE_JSON,
                "description": "Table des conversions d'unités",
                "longDescription": "Chaque ligne définit une conversion : libellé (correspond au code du résultat, ex. CHOLESTEROL) suivi de : unité source, facteur de conversion, unité cible, nombre de décimales (optionnel, défaut 2).\nLa conversion est appliquée si le libellé du résultat contient le libellé indiqué et que son unité correspond à l'unité source.",
                "default": unitConverterDefaultTable
            }]
        }]
    }, {
        "name": "Prescription",
        "description": "Des options spécifiques aux prescriptions",
        "type": TYPE_TITLE,
        "options": [{
            "name": "TweakTabPrescription",
            "type": TYPE_BOOL,
            "description": "Activer les modifications de la fenêtre recherche médicaments (navigation facilitée avec la touche Tab).",
            "default": true
        }, {
            "name": "KeyPadPrescription",
            "type": TYPE_BOOL,
            "description": "Activer l'utilisation du clavier numérique lors de prescription d'un médicament.",
            "default": true
        }, {
            "name": "autoOpenOrdoType",
            "type": TYPE_BOOL,
            "description": "Ouvre automatiquement la fenêtre des ordonnances-types lors des prescriptions médicamenteuses.",
            "default": false
        }, {
            "name": "AlertOnMedicationInteraction",
            "type": TYPE_BOOL,
            "description": "Affiche un message d'alerte lorsqu'une prescription de médicaments présente une contre-indication absolue.",
            "default": true
        }, {
            "name": "posologieHelper",
            "type": TYPE_BOOL,
            "description": "Affiche une aide pour le calcul de la posologie en mg/kg.",
            "default": true
        }]
    }, {
        "name": "Ordonnance numérique",
        "description": "Des options spécifiques aux ordonnances numériques",
        "type": TYPE_TITLE,
        "options": [{
            "name": "autoSelectTypeOrdoNum",
            "type": TYPE_BOOL,
            "description": "Sélectionner automatiquement le type d'ordonnance numérique selon le contenu de la prescription (biologie, kinésithérapie, infirmier, pédicure, orthoptie, orthophonie, etc.).",
            "default": true
        }, {
            "name": "autoConsentNumPres",
            "type": TYPE_BOOL,
            "description": "Coche automatiquement une case de consentement de l'ordonnance numérique. Attention vous êtes toujours tenu de demander l'autorisation au patient systématiquement.",
            "default": false,
            "subOptions": [{
                "name": "autoConsentNumPres_Oui",
                "type": TYPE_BOOL,
                "description": "Sélectionne \"non\" (si décocoché), \"oui\" si coché.",
                "default": true
            }]
        }, {
            "name": "autoValidateOrdoNum",
            "type": TYPE_BOOL,
            "description": "Valider automatiquement une ordonnance numérique de médicaments lors de l'impression (nécessite d'activer l'option \"Coche automatiquement la case de consentement\" ci-dessus).",
            "default": false
        }, {
            "name": "uncheckDMPIfImagerie",
            "type": TYPE_BOOL,
            "description": "Décoche automatiquement l'ordonnance numérique si \"Imagerie\" est sélectionné dans une Demande.",
            "default": true
        }, {
            "name": "autoContinueWithoutNumPres",
            "type": TYPE_BOOL,
            "description": "Clique automatiquement \"Continuer automatiquement sans ordonnance numérique\" si le message d'erreur s'affiche.",
            "default": false
        }, {
            "name": "Cochage/décochage automatique",
            "description": "Pour que le décochage fonctionne, au moins une des deux options doit être activée. Cf. https://secure.weda.fr/FolderSetting/PreferenceForm.aspx pour activer/désactiver l'ensemble",
            "type": TYPE_TITLE,
            "subOptions": [{
                "name": "NumPresPrescription",
                "type": TYPE_BOOL,
                "description": "Cocher/Décocher automatiquement la case « ordonnance numérique » pour les prescriptions de médicaments.",
                "default": true
            }, {
                "name": "NumPresDemande",
                "type": TYPE_BOOL,
                "description": "Cocher/Décocher automatiquement la case « ordonnance numérique » pour les ordonnances de demandes numériques (labo/imagerie/paramédical)",
                "default": true
            }]
        }]
    }, {
        "name": "Recherche médicale",
        "description": "Des options spécifiques à la recherche médicale",
        "type": TYPE_TITLE,
        "options": [{
            "name": "keepMedSearch",
            "type": TYPE_BOOL,
            "description": "Garder la recherche médicale.",
            "default": true
        }, {
            "name": "addMedSearchButtons",
            "type": TYPE_BOOL,
            "description": "Ajouter des boutons de raccourcis pour la recherche de médicaments.",
            "default": true,
            "subOptions": [{
                "name": "boutonRecherche-1",
                "type": TYPE_BOOL,
                "description": "Médicaments",
                "default": true
            }, {
                "name": "boutonRecherche-14",
                "type": TYPE_BOOL,
                "description": "Recherche par produits",
                "default": false
            }, {
                "name": "boutonRecherche-8",
                "type": TYPE_BOOL,
                "description": "Dénomination commune (DCI)",
                "default": true
            }, {
                "name": "boutonRecherche-2",
                "type": TYPE_BOOL,
                "description": "Molécules (principes actifs)",
                "default": true
            }, {
                "name": "boutonRecherche-10",
                "type": TYPE_BOOL,
                "description": "Recherche par U.C.D.",
                "default": false
            }, {
                "name": "boutonRecherche-3",
                "type": TYPE_BOOL,
                "description": "Recherche par A.T.C.",
                "default": false
            }, {
                "name": "boutonRecherche-13",
                "type": TYPE_BOOL,
                "description": "Recherche par Vidal",
                "default": false
            }, {
                "name": "boutonRecherche-4",
                "type": TYPE_BOOL,
                "description": "Indications",
                "default": false
            }, {
                "name": "boutonRecherche-5",
                "type": TYPE_BOOL,
                "description": "Groupe d'indications",
                "default": false
            }, {
                "name": "boutonRecherche-6",
                "type": TYPE_BOOL,
                "description": "Laboratoires",
                "default": false
            }, {
                "name": "boutonRecherche-7",
                "type": TYPE_BOOL,
                "description": "Vos favoris et perso.",
                "default": false
            }, {
                "name": "boutonRecherche-9",
                "type": TYPE_BOOL,
                "description": "Le Top 50",
                "default": false
            }]
        },
        {
            "name": "defautSearchType",
            "type": TYPE_SMALLTEXT,
            "description": "Type de recherche par défaut (1 à 14). 0 pour désactiver.",
            "default": 0,
            "longDescription": "Par défaut, Weda reviens au dernier type de recherche utilisée. Vous pouvez définir le type de recherche médicamenteuse à utiliser systématiquement au chargement :\n\n1 - Médicaments\n14 - Recherche par produits\n8 - Dénomination commune (DCI)\n2 - Molécules (principes actifs)\n10 - Recherche par U.C.D.\n3 - Recherche par A.T.C.\n13 - Recherche par Vidal\n4 - Indications\n5 - Groupe d'indications\n6 - Laboratoires\n7 - Vos favoris et perso.\n9 - Le Top 50"
        }, {
            "name": "TweakRecetteForm",
            "type": TYPE_BOOL,
            "description": "Appuie automatiquement sur le bouton \"rechercher\" après avoir sélectionné la page des recettes (permet d’afficher les recettes du jour directement en arrivant sur la page).",
            "default": true
        }, {
            "name": "TweakNIRTel",
            "type": TYPE_BOOL,
            "description": "Ajoute la possibilité de copier le NIR ou le numéro de téléphone en cliquant dessus sur la page d'accueil.",
            "default": true
        }]
    }, {
        "name": "Options de Courrier",
        "description": "Des options spécifiques aux courriers",
        "type": TYPE_TITLE,
        "options": [{
            "name": "autoSelectMT",
            "type": TYPE_BOOL,
            "description": "Sélectionne automatiquement les médecins traitants comme destinataires.",
            "default": false
        }]
    }, {
        "name": "Gestion des Noémie",
        "description": "Des options spécifiques à la gestion des NOEMIE",
        "type": TYPE_TITLE,
        "options": [{
            "name": "autoNoemie",
            "type": TYPE_BOOL,
            "description": "Ajuste automatiquement le nom et la date lors du pointage des NOEMIE.",
            "longDescription": "Cette option permet le remplacement du nom de l'organisme remonté dans le NOEMIE par WEDA par son nom tel qu'il apparait sur le relevé bancaire. Il ajuste également la date comptable selon le délai habituel de paiement des caisses (ex: 1 jour pour les CPAM, 3 jours pour la MGEN).", 
            "default": false
        },{
            "name": "autoNoemieSubstitutionTable",
            "type": TYPE_JSON,
            "description": "Tableau de correspondance entre le nom du retour Noémie et le nom du virement en banque asocié au délai de paiement. Le format doit être NomDansWeda : NomEnBanque , DelaiDePaiementEnJours",
            "default": NoemieSubstitutionTableDefaut
        }]
    }, {
        "name": "FSE",
        "description": "Des options spécifiques aux FSE",
        "type": TYPE_TITLE,
        "options": [{
            "name": "defaultCotation",
            "type": TYPE_BOOL,
            "description": "Activer les cotations par défaut dans la FDS, comme 'Défaut'",
            "longDescription": "Nécessite de mettre une cotation favorite nommée 'Défaut', 'DéfautPédia', 'DéfautMOP', 'DéfautALD', 'DéfautTC",
            "default": true
        }, {
            "name": "TweakFSECreation",
            "type": TYPE_BOOL,
            "description": "Active les raccourcis clavier de la création de FSE ainsi que la lecture automatique de la carte vitale.",
            "default": true
        }, {
            "name": "TweakFSEDetectMT",
            "type": TYPE_BOOL,
            "description": "Sélectionne automatiquement l'option \"Je suis le médecin traitant\" si vous êtes le médecin traitant du patient.",
            "default": false
        }, {
            "name": "TweakFSEGestionUnique",
            "type": TYPE_BOOL,
            "description": "Cocher automatiquement la case \"Réaliser une FSE en gestion unique\" pour les patients C2S.",
            "default": false
        }, {
            "name": "TweakFSEAccident",
            "type": TYPE_BOOL,
            "description": "Coche automatiquement la case \"Non\" pour un accident de droit commun.",
            "default": false
        }, {
            "name": "TweakSCORDegradee",
            "type": TYPE_BOOL,
            "description": "Sélectionne automatiquement \"Feuille de soins dégradée\" lors de l'importation d'une pièce jointe SCOR.",
            "default": false
        }, {
            "name": "SCORAutoSelectPJ",
            "type": TYPE_BOOL,
            "description": "Sélectionne automatiquement \"Inclure la FSP en SCOR\".",
            "default": true
        }, {
            "name": "autoValidateSCOR",
            "type": TYPE_BOOL,
            "description": "Valide automatiquement l'inclusion du PDF de la FSE dégradée",
            "default": false
        }, {
            "name": "showECGCotationAlert",
            "type": TYPE_BOOL,
            "description": "Affiche une alerte si un ECG a été détecté dans la consultation pour penser à le coter",
            "default": true
        }, {
            "name": "showBillingHistory",
            "type": TYPE_BOOL,
            "description": "Affiche l'historique des facturations dans la page de télétransmission.",
            "default": false,
            "disabled": false,
            "subOptions": [{
                "name": "billingDataFilter",
                "type": TYPE_TEXT,
                "description": "Filtre les données affichées dans l'historique des facturations",
                "longDescription": "Filtre les données affichées dans l'historique des facturations  en excluant les cotations notées. Ex. (G, GS, VL). IK correspond à n'importe quel nombre d'IK (ex. IK filtre aussi bien 9IK que 1IK ou IK).",
                "default": "G,GS,VG+MD+IK, VGS+MD+IK, VG+MD, VGS+MD, COD, GS+MEG, G+MEG"
            }]
        }, {
            "name": "cotationHelper2",
            "type": TYPE_TEXT,
            "description": "Propose des notifications pour suggérer des cotations selon le contexte (SHE, MCG, etc.). Supprimez celles qui ne vous intéressent pas.",
            "longDescription": "Nous sommes parfois confronté à des cotations modificatrices très faciles à oublier en fonction du contexte.\nCette petite aide vous permettra peut-être d'en rattraper certaines.\nPar exemple s'il détecte que vous êtes en train de faire des consultations aux horaires du SAS, il vous suggerera d'ajouter la cotation SHE.\nSi vous voyez un patient hors résidence, il vous proposera la cotation MCG.\nA chaque fois un clic sur la cotation vous permettra de consulter la source parlant de cette cotation.\nPour l'instant les aides concernent les cotations suivantes :\nMCG, SHE, MHP, RDV, MOP, PAV, APC, APY, APU, MCS,                         GL1, GL2, GL3, COE",
                        "default": "MCG, SHE, MHP, RDV, MOP, PAV, APC, APY, APU, MCS, GL1, GL2, GL3, COE"
        }]
    }, {
        "name": "Companion",
        "description": "Options de connexion et d'impression automatique via le Companion",
        "type": TYPE_TITLE,
        "options": [{
            "name": "log vers le companion",
            "type": TYPE_HTML,
            "description": '<a href="URL_DU_LOG_DU_COMPANION" id="companionLogLing" target="_blank">Voir le log du Companion</a>'
        }],
        "sections": [{
            "name": "Connexion",
            "type": TYPE_TITLE,
            "options": [{
                "name": "portCompanion",
                "type": TYPE_SMALLTEXT,
                "description": "Port Weda-Helper-Companion (default 4821) cf. https://github.com/Refhi/Weda-Helper-Companion doit être le même ici et dans le Companion.",
                "default": "4821"
            }, {
                "name": "apiKey",
                "type": TYPE_SMALLTEXT,
                "description": "Clé API. Doit être identique à celle du Companion (normalement fait automatiquement lors de la première requête au Companion).",
                "default": "votre clé API par défaut"
            }],
        }, {
            "name": "Impression automatique",
            "type": TYPE_TITLE,
            "options": [{
                "name": "RemoveLocalCompanionPrint",
                "type": TYPE_BOOL,
                "description": "<em><strong>Désactiver</strong></em> l'impression automatique complète via le companion <strong>(décocher pour l'activer)</strong>.",
                "default": true,
                "subOptions": [{
                    "name": "instantPrint",
                    "type": TYPE_BOOL,
                    "description": "Impression instantanée",
                    "longDescription": "dès l'envoi de l'impression via le Companion, ouvre un nouvel onglet. Ferme ensuite l'onglet originel quand l'impression est terminée. Utile pour faire DMP et ordonnances numériques sans ralentir le flux de la consultation. Attention les pdfs des impressions ne seront pas immédiatement visible car pas encore terminé au moment du retour vers le dossier patient.",
                    "default": false
                }, {
                    "name": "sendAndPrint",
                    "type": TYPE_BOOL,
                    "description": "Imprimer le courrier avant de l'envoyer lors de l'usage de Ctrl+E ou Ctrl+Shift+E ",
                    "default": false
                }, {
                    "name": "printAllOption",
                    "type": TYPE_BOOL,
                    "description": "Permet l'impression en un clic/raccourcis de tout les documents du jour",
                    "longDescription": "Ajoute un bouton dans la page d'impression pour imprimer en un clic tous les documents du jour (ordonnances, courriers, certificats, etc.). Egalement accessible en utilisant le raccourcis d'impression depuis l'accueil du patient.",
                    "default": true
                }]
            }, {
                "name": "KeepFocus",
                "type": TYPE_BOOL,
                "description": "Active la récupération du focus en cas de vol par l'application d'impression.",
                "default": true
            }, {
                "name": "postPrintBehavior",
                "type": TYPE_RADIO,
                "description": "Comportement après une impression automatique par le Companion.",
                "default": "returnToPatient",
                // Ici on devrait avoir 'closePreview', 'returnToPatient' et 'doNothing' avec les descriptions associées :
                // "Fermer la fenêtre de prévisualisation", "Retourner au dossier", "Ne rien faire"
                "radioOptions": [{
                    "value": "closePreview",
                    "description": "Fermer la fenêtre de prévisualisation"
                }, {
                    "value": "returnToPatient",
                    "description": "Retourner au dossier"
                }, {
                    "value": "doNothing",
                    "description": "Ne rien faire"
                }]
            }],
        }, {
            "name": "Lien avec le TPE",
            "type": TYPE_TITLE,
            "options": [{
                "name": "RemoveLocalCompanionTPE",
                "type": TYPE_BOOL,
                "description": "<em><strong>Désactiver</strong></em> la communication avec le TPE et l'option TPE dans les fse <strong>(décocher pour l'activer)</strong>.",
                "default": true,
                "subOptions": [{
                    "name": "TPEOnlyForCB",
                    "type": TYPE_BOOL,
                    "description": "Envoyer le montant du réglement au TPE uniquement en cas de réglement par CB",
                    "default": true
                }]
            }],
        }]
    }, {
        "name": "Assistant IA",
        "description": "Tout ce qui concerne l'assistant IA local",
        "type": TYPE_TITLE,
        "options": [{
            "name": "enableIAassistant",
            "type": TYPE_BOOL,
            "description": "Activer ou désactiver l'assistant IA local.",
            "longDescription": "Attention : si vous utilisez un serveur IA distant, des données de santé nominatives lui sont envoyées. Consultez les <a href='" + chrome.runtime.getURL('src/ui/markdownViewer.html?file=docs/IA-distante-wiki.md') + "' target='_blank'>obligations légales (HDS, RGPD, information des patients) et la mise en place sur le wiki</a>.",
            "default": false
        }],
        "sections": [{
            "name": "Connexion au serveur IA",
            "type": TYPE_TITLE,
            "description": "Serveur, modèle et clé API (deux profils possibles).",
            "options": [{
                "name": "IAassistantBaseUrl",
                "type": TYPE_SMALLTEXT,
                "description": "URL de base de l'API d'IA (laisser \"http://localhost:1234/v1\" pour LM Studio en local).",
                "longDescription": "URL de base d'une API compatible OpenAI, sans \"/chat/completions\" ni \"/models\" (ajoutés automatiquement). Exemples : \"http://localhost:1234/v1\" (défaut, LM Studio local), \"http://localhost:11434/v1\" (Ollama), \"http://192.168.1.50:1234/v1\" (réseau local), \"https://ma-ressource.openai.azure.com/openai/v1\" (Azure : le nom du modèle est alors le nom du déploiement, et la clé API est envoyée en Bearer). Une URL autre que locale nécessite d'accorder une permission supplémentaire.",
                "default": "http://localhost:1234/v1"
            }, {
                "name": "IAassistantModelName",
                "type": TYPE_SMALLTEXT,
                "description": "Nom du modèle d'IA local préféré.",
                "longDescription": " La liste des modèles disponibles est téléchargée à chaque démarrage depuis l'URL de base ; si le modèle préféré n'y figure pas, le premier modèle disponible est utilisé à la place. Le modèle utilisé peut aussi être changé depuis le menu déroulant du Chat.\n<a href='ai-model-settings.html' target='_blank'>Configurer les paramètres spécifiques aux modèles</a>",
                "default": "auto"
            }, {
                "name": "IAassistantApiKey",
                "type": TYPE_SMALLTEXT,
                "description": "Clé API pour l'assistant IA local (si nécessaire).",
                "default": null
            }, {
                "name": "IAassistantUseSecondProfile",
                "type": TYPE_BOOL,
                "description": "Utiliser le second serveur/modèle d'IA (bascule également possible depuis l'en-tête du chat).",
                "longDescription": "Permet de passer rapidement d'un serveur/modèle à un autre (ex: local ↔ distant, rapide ↔ puissant). Décoché = premier profil (URL, modèle et clé API ci-dessus) ; coché = second profil (ci-dessous).",
                "default": false
            }, {
                "name": "IAassistantBaseUrl2",
                "type": TYPE_SMALLTEXT,
                "description": "Second profil : URL de base de l'API d'IA.",
                "longDescription": "Même format que l'URL du premier profil (API compatible OpenAI, sans \"/chat/completions\").",
                "default": "http://localhost:1234/v1"
            }, {
                "name": "IAassistantModelName2",
                "type": TYPE_SMALLTEXT,
                "description": "Second profil : nom du modèle d'IA préféré.",
                "default": "auto"
            }, {
                "name": "IAassistantApiKey2",
                "type": TYPE_SMALLTEXT,
                "description": "Second profil : clé API (si nécessaire).",
                "default": null
            }]
        }, {
            "name": "Comportement de l'assistant",
            "type": TYPE_TITLE,
            "description": "Prompt système, outils, limites et accès aux données.",
            "options": [{
                "name": "heidiContextAccess",
                "type": TYPE_BOOL,
                "description": "Accès à Heidi pour l'assistant IA local",
                "default": false
            }, {
                "name": "ignoreAIGeneratedData",
                "type": TYPE_BOOL,
                "description": "Ignorer les données générées par IA lors de la lecture du dossier patient.",
                "longDescription": "Les champs contenant \"[IA]\" (ex: commentaires de pièces jointes générés par l'IA) sont ignorés par le Data Scrapper (assistant IA, score2prompter, historique FSE...) afin d'éviter la dégradation des données par la relecture de contenus eux-mêmes générés par une IA. Le reste de l'entrée (document, date, identifiant...) est conservé.",
                "default": true
            }, {
                "name": "AIAssistantToolCalling",
                "type": TYPE_BOOL,
                "description": "Activer les appels aux outils de l'assistant IA local. (Hautement recommandé, privilégiez un modèle compatible).",
                "default": true
            }, {
                "name": "IAassistantMaxToolCalls",
                "type": TYPE_SMALLTEXT,
                "description": "Nombre max. d'allers-retours de function calling par réponse.",
                "longDescription": "Nombre maximum d'allers-retours (appels d'outils successifs) que l'assistant peut effectuer avant d'être forcé de répondre. Évite les boucles infinies si le modèle enchaîne les appels d'outils sans jamais conclure. Augmentez si vos tâches nécessitent beaucoup d'étapes.",
                "default": "10"
            }, {
                "name": "IAassistantMaxConcurrentRequests",
                "type": TYPE_SMALLTEXT,
                "description": "Nombre max. de requêtes IA simultanées.",
                "longDescription": "Nombre de requêtes que l'assistant peut traiter en même temps (toutes conversations confondues). Les requêtes au-delà sont mises en file d'attente, jamais rejetées. Deux requêtes d'une même conversation ne sont jamais traitées en parallèle. Laissez à 1 si votre serveur de modèle local traite les requêtes les unes après les autres.",
                "default": "1"
            }, {
                "name": "IAassistantMaxQueueSize",
                "type": TYPE_SMALLTEXT,
                "description": "Nombre max. de requêtes IA en file d'attente.",
                "longDescription": "Nombre maximum de requêtes pouvant attendre leur tour (en plus de celles en cours de traitement). Au-delà, une nouvelle requête est refusée avec un statut explicite plutôt que de s'accumuler indéfiniment.",
                "default": "20"
            }, {
                "name": "IAassistantStallTimeout",
                "type": TYPE_SMALLTEXT,
                "description": "Délai (en secondes) sans aucune activité avant d'abandonner une requête IA.",
                "longDescription": "Si le modèle n'émet plus rien (ni texte, ni raisonnement, ni appel d'outil) pendant ce délai, la requête est abandonnée avec le statut « bloquée ». Le compteur repart à zéro à chaque activité : une réponse longue mais régulière n'est jamais interrompue. A augmenter si votre modèle met longtemps à traiter de gros documents avant de répondre (minimum 15).",
                "default": "120"
            }, {
                "name": "IAassistantToolCallTimeout",
                "type": TYPE_SMALLTEXT,
                "description": "Délai (en secondes) d'attente de la réponse d'un onglet à un appel d'outil.",
                "longDescription": "Délai au-delà duquel un appel d'outil (lecture du dossier, etc.) resté sans réponse de la page Weda est considéré comme échoué. Les outils longs envoient des signaux de vie qui remettent ce délai à zéro (minimum 15).",
                "default": "20"
            }, {
                "name": "IAassistantMaxFileIds",
                "type": TYPE_SMALLTEXT,
                "description": "Nombre max. de pièces jointes lues par l'assistant en un seul appel.",
                "longDescription": "Limite le nombre de documents (pdf, etc.) dont l'assistant peut lire le contenu en une fois, que ce soit via la lecture directe des documents de recoverPatientData ou via lireDocumentJoint. Chaque document lu augmente fortement la taille du contexte et le temps de traitement. Les premiers documents dans l'ordre d'affichage de Weda (les plus récents) sont lus, les autres sont signalés comme non lus.",
                "default": "10"
            }, {
                "name": "IAassistantMainSystemPrompt",
                "type": TYPE_LARGETEXT,
                "description": "Prompt système principal pour l'assistant IA local. Appelé systématiquement à chaque requête.",
                "default": "Tu es un assistant médical présent au sein du logiciel médical Weda, dans le cadre de Weda-Helper. \
                            Tu dois répondre de manière concise, claire et précise aux questions posées par l'utilisateur. \
                            Tu dois facilement dire je ne sais pas si tu n'as pas la réponse. \
                            Dès qu'on te pose une question nécessitant du contexte, utilise très facilement les outils à ta \
                            disposition en y mettant les arguments qui te semblent pertinents, sans demander à l'utilisateur de le faire. \
                            Tu dois répondre en français, même si la question est posée en anglais.",
            }, {
                "name": "IAassistantAntecedentsRules",
                "type": TYPE_LARGETEXT,
                "description": "Règles données à l'IA pour ajouter, modifier ou supprimer des antécédents (chat, mise à jour depuis un document, vérification d'un courrier).",
                "longDescription": "Personnalisez-les surtout pour le choix de l'onglet, qui dépend de l'organisation des antécédents de votre cabinet (ex. dans quel onglet ranger une pathologie). Les règles de compatibilité entre type d'ajout (CIM-10, allergie, libre) et type d'onglet, ainsi que le format des conversions CIM-10, sont aussi contrôlées par Weda Helper : les retirer ne les désactive pas, mais l'IA risque alors de multiplier les propositions refusées.",
                "default": "Règles : n'ajoute pas ce qui existe déjà ; tout antécédent s'ajoute par défaut en CIM-10 (searchType 'CIM10') avec un code issu d'une recherche, le moins spécifique que nécessaire ; l'antécédent libre (sans searchType) n'est permis qu'après une recherche CIM-10 dont aucun résultat ne convient (et dans ce cas nom = exactement le terme recherché) ; une allergie n'est JAMAIS un antécédent libre ni CIM-10 : searchType 'allergieMolecule' (nom de molécule) ou 'allergiePrinceps' (si ça ressemble à un nom commercial), nom = uniquement le nom du médicament ; pour tout 'ajouter', data.onglet est OBLIGATOIRE : analyse les onglets existants (liste « Onglets disponibles ») et recopie le libellé exact de celui qui correspond le mieux au type d'antécédent (ex. pathologie, chirurgie, gynéco-obstétrique, familial, facteur de risque, allergie) ; ne laisse jamais le choix par défaut ; compatibilité des onglets selon leur type : CIM-10 → 'Pathologies actives', 'Antécédents', 'Antécédents familiaux' ou 'Prévention et dépistages' ; allergieMolecule → 'Allergies' ; allergiePrinceps → 'Allergies' ou 'Traitement' ; antécédent libre → tout onglet ; pour 'modifier'/'supprimer', nomCible est le titre exact d'un antécédent existant ; pour transformer un antécédent libre existant en antécédent codé, utilise {action:'convertirCim10', nomCible: <titre exact>, data:{nom: <code issu d'une recherche>}} (jamais 'ajouter' + 'supprimer')."
            }, {
                "name": "IAassistantContextLimit",
                "type": TYPE_SMALLTEXT,
                "description": "Avertisseur de dépassement de tokens de contexte.",
                "longDescription": "Nombre de tokens de contexte autorisés par le modèle d'IA utilisé. Par exemple qwen3.5:9b = 4096. Cette limite va simplement afficher un avertissement si le contexte dépasse cette limite, mais ne bloquera pas l'envoi de la requête.",
                "default": "4096"
            }, {
                "name": "IAassistantMaxTokensOutput",
                "type": TYPE_SMALLTEXT,
                "description": "Nombre max. de tokens de sorties autorisés.",
                "default": "4096",
                "longDescription": "Permet d’empêcher le modèle de générer des réponses trop longues. A augmenter si vous êtes trop souvent confronté à \"limite de tokens (maxTokens) a été atteinte\"."
            }, {
                "name": "IAassistantReasoningEffort",
                "type": TYPE_SELECT,
                "description": "Niveau de raisonnement (\"thinking\") demandé au modèle.",
                "longDescription": "Envoyé via le paramètre \"reasoning_effort\" de l'API. Uniquement pris en compte par les modèles compatibles \"reasoning\"/\"thinking\" (ex: gpt-oss, qwen3) ; ignoré silencieusement par les autres. \"Auto\" ne transmet pas le paramètre et laisse le modèle/serveur décider. Valeurs alignées sur la doc officielle Ollama (some sont des alias de compatibilité résolus par le serveur selon le modèle : \"minimal\"→\"low\", \"xhigh\"/\"ultra\"→\"max\" ou \"high\" selon le modèle). Peut aussi être changé depuis le menu déroulant du Chat.",
                "default": "none",
                "selectOptions": [{
                    "value": "auto",
                    "description": "Auto (ne pas envoyer le paramètre)"
                }, {
                    "value": "none",
                    "description": "Aucun (désactive le raisonnement)"
                }, {
                    "value": "minimal",
                    "description": "Minimal"
                }, {
                    "value": "low",
                    "description": "Bas"
                }, {
                    "value": "medium",
                    "description": "Moyen"
                }, {
                    "value": "high",
                    "description": "Haut"
                }, {
                    "value": "xhigh",
                    "description": "Très haut (xhigh)"
                }, {
                    "value": "ultra",
                    "description": "Ultra"
                }, {
                    "value": "max",
                    "description": "Maximum"
                }]
            }]
        }, {
            "name": "Raccourcis de prompt",
            "type": TYPE_TITLE,
            "description": "Prompts prédéfinis affichés sur le bord du chat.",
            "options": [{
                "name": "IAassistantPromptShortcut0",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°0, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": "Au vu du dossier du dernier mois (dateRange limité à un mois), avec les antécédents et l'état civil, dis-moi si le suivi prévu du patient est à jour."
            }, {
                "name": "IAassistantPromptShortcut1",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°1, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": "Fais-moi un résumé synthétique du dossier de ce patient (antécédents, traitements en cours, derniers événements notables)."
            }, {
                "name": "IAassistantPromptShortcut2",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°2, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": "au vu de ce document, vérifie que les antécédents soient à jour, et met à jour ou ajoute le nécessaire."
            }, {
                "name": "IAassistantPromptShortcut3",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°3, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": "Après avoir récupéré l'ensemble du dossier du patient (appelle recoverPatientData([\"consultations\", \"resultatsExamens\", \"courriers\",    \"documents\", \"antecedents\"]); met à jour tous les antécédents : Reprends les anciens antécédents et complète les informations si nécessaire. Si un des antécédent est libre et que tu trouve un code CIM-10 qui correspond, propose une modification de l'antécédent pour ajouter ce code. Ajoute Les antécédents qui manquent en mentionnant les dates si elles apparaissent dans le dossier. Pour chaque antécédent, choisis la catégorie (Médical, chirurgical, allergie, etc.) appropriée et rédige un court résumé des évènements en lien avec cet antécédent, le spécialiste qui assure le suivi s'il y'en a un et le suivi éventuel prévu pour la suite de la prise en charge. Ne mentionne une prise en charge thérapeutique que si tu en trouves une trace dans le dossier ou dans les courriers. Si le titre de l'antécédent est déjà explicite, ne le mentionne pas à nouveau dans le champ de commentaire. Si il n'y a pas de traitement spécifique ou si un élément de suivi est manquant, ne le mentionne pas dans le champ de commentaire."
            }, {
                "name": "IAassistantPromptShortcut4",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°4, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": ""
            }, {
                "name": "IAassistantPromptShortcut5",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°5, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": ""
            }, {
                "name": "IAassistantPromptShortcut6",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°6, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": ""
            }, {
                "name": "IAassistantPromptShortcut7",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°7, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": ""
            }, {
                "name": "IAassistantPromptShortcut8",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°8, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": ""
            }, {
                "name": "IAassistantPromptShortcut9",
                "type": TYPE_LARGETEXT,
                "description": "Raccourci de prompt n°9, affiché sur le bord du chat. Laisser vide pour ne pas l'afficher.",
                "default": ""
            }]
        }, {
            "name": "Analyse des documents (PDF Parser)",
            "type": TYPE_TITLE,
            "description": "Complément IA lors de l'import de documents.",
            "options": [{
                "name": "PdfParserAutoAIExtraction",
                "type": TYPE_BOOL,
                "description": "Complète via l'assistant IA local les champs du PDF Parser non trouvés par l'analyse automatique (date, nom du patient, commentaire...).",
                "longDescription": "N'est tenté que pour les champs restés vides après l'analyse par mots-clés/regex, et n'écrase jamais une valeur déjà trouvée (sauf en mode IA complet, voir ci-dessous). En cas d'échec (serveur IA indisponible, réponse invalide...), l'extraction se poursuit normalement sans ces champs.",
                "default": false,
                "subOptions": [{
                    "name": "PdfParserAutoAIExtractionPrompt",
                    "type": TYPE_LARGETEXT,
                    "description": "Prompt système envoyé à l'IA pour compléter les champs manquants du PDF Parser.",
                    "default": "Tu es un extracteur de données médicales. On te fournit le texte brut d'un document PDF importé dans un dossier patient. On va te demander de compléter certains champs à partir de ce texte. Pour le commentaire, tu dois décrire en une petite phrase la nature du document et sa conclusion si possible, sans y mettre nom du patient, nom du correspondant, date du document ou date de naissance."
                }, {
                    "name": "PdfParserAutoAIFullMode",
                    "type": TYPE_BOOL,
                    "description": "Mode IA complet : l'IA renseigne seule tous les champs (nom et date de naissance du patient, date du document, commentaire, titre, destination et classification), sans recourir à l'analyse par mots-clés pour ces champs.",
                    "longDescription": "Sans cette option, l'IA ne complète que les champs que l'analyse par mots-clés/regex n'a pas trouvés. Avec elle, tous ces champs sont demandés à l'IA à chaque document, et leur valeur remplace celle de l'analyse par mots-clés, y compris pour le nom du patient (l'IA doit le distinguer du médecin ou du correspondant). Aucun repli sur l'analyse par mots-clés : si l'IA ne renseigne pas un champ, il reste vide, et si elle est indisponible l'analyse est abandonnée ; la recherche du patient se fait alors à la main, sauf INS/NIR ou datamatrix, toujours lus directement dans le document. Le destinataire (liste déroulante) et les catégories (spécialité, imagerie, région...) restent déterminés par les mots-clés. La liste des classifications réellement disponibles dans Weda est transmise à l'IA pour qu'elle choisisse parmi celles-ci. Un modèle suffisamment capable est recommandé. Voir aussi les options 'Catégorie de classement' et 'Règles de classification : destination' pour n'activer l'IA que sur l'une de ces deux thématiques.",
                    "default": false
                }, {
                    "name": "PdfParserAIDesc_documentDate",
                    "type": TYPE_LARGETEXT,
                    "description": "Consigne IA pour documentDate (date du document)..",
                    "default": "Date du document, au format JJ/MM/AAAA"
                }, {
                    "name": "PdfParserAIDesc_dateOfBirth",
                    "type": TYPE_LARGETEXT,
                    "description": "Consigne IA pour dateOfBirth (date de naissance)..",
                    "default": "Date de naissance du patient, au format JJ/MM/AAAA"
                }, {
                    "name": "PdfParserAIDesc_nameMatches",
                    "type": TYPE_LARGETEXT,
                    "description": "Consigne IA pour nameMatches (nom du patient)..",
                    "default": "Nom complet (nom et prénom) du patient lui-même, jamais celui d'un médecin, d'un prescripteur ou d'un correspondant"
                }, {
                    "name": "PdfParserAIDesc_documentCommentaire",
                    "type": TYPE_LARGETEXT,
                    "description": "Consigne IA pour documentCommentaire (commentaire)..",
                    "default": "Bref commentaire (1 à 2 phrases) résumant le contenu du document. Pour un compte rendu d'examen (imagerie, biologie, exploration...), reprends la conclusion de l'examen (pas l'indication ni la technique), en l'abrégeant si elle est longue."
                }, {
                    "name": "PdfParserAIDesc_documentTitle",
                    "type": TYPE_LARGETEXT,
                    "description": "Consigne IA pour documentTitle (titre, mode complet)..",
                    "default": "Titre complet du document, tel qu'il doit apparaître dans le dossier patient. Pour un compte rendu d'examen, utilise l'intitulé de l'examen (type d'examen et région explorée, ex : IRM du genou droit), qui précède souvent l'indication ou la technique ; jamais le nom ni l'en-tête du centre ou du cabinet."
                }, {
                    "name": "PdfParserAIDesc_destinationClass",
                    "type": TYPE_LARGETEXT,
                    "description": "Consigne IA pour destinationClass (destination '1', '2' ou '3', mode complet)..",
                    "default": "Destination du classement : '1' pour Consultation, '2' pour Résultats d'examens, '3' pour Courrier"
                }, {
                    "name": "PdfParserAIDesc_documentType",
                    "type": TYPE_LARGETEXT,
                    "description": "Consigne IA pour documentType (classification, mode complet)..",
                    "default": "Classification du document, parmi les valeurs listées ci-dessous le cas échéant. Choisis la plus spécifique (ex : Imagerie pour un compte rendu de radiologie, d'échographie, d'IRM ou de scanner) ; n'utilise une classification administrative que pour un document réellement administratif."
                }, {
                    "name": "verifierEtMettreAJourAntecedents",
                    "type": TYPE_BOOL,
                    "description": "Après avoir renseigné un document, demande à l'IA de vérifier s'il est cohérent avec les antécédents du patient (sans rien modifier). Dans la messagerie sécurisée, un bouton « Antécédents ✅ / ⚠️ » s'affiche : en cas de différence, un clic met à jour les antécédents.",
                    "default": false,
                    "subOptions": [{
                        "name": "antecedentsPanelPlaceInMessagerie",
                        "type": TYPE_BOOL,
                        "description": "Ouvre automatiquement le panneau des antécédents à côté du message dans la messagerie sécurisée, dès que le bouton « Antécédents » apparaît. Le détail du message est réduit pour lui laisser la place.",
                        "default": false
                    }]
                }]
            }]
        }, {
            "name": "Analyse de masse des biologies",
            "type": TYPE_TITLE,
            "description": "Page des résultats HPRIM (biologies importées).",
            "options": [{
                "name": "biologieMasseAnalyse",
                "type": TYPE_BOOL,
                "description": "Sur la page des résultats HPRIM, permet d’analyser par IA les bilans cochés ou toute la liste. Le bouton 🔁 mémorise le mode automatique et analyse les nouveaux bilans tant que la page est ouverte (nécessite l’assistant IA).",
                "longDescription": "Choisit les résultats normaux à inclure et leur ordre si l’assistant IA est activé. Les chiffres, les anomalies et les antériorités restent contrôlés par Weda Helper. Le profil IA actif reçoit les résultats chiffrés reconnus du bilan, sans identité ni historique.",
                "default": true,
                "subOptions": [{
                    "name": "biologieMasseAnalyseTitre",
                    "type": TYPE_BOOL,
                    "description": "Après l'analyse, inscrit la synthèse dans le titre du résultat, précédée de [IA].",
                    "longDescription": "Le titre n'est modifié que si l'analyse a réussi. Il est enregistré dans Weda (le titre existant est remplacé).",
                    "default": true
                }, {
                    "name": "biologieMasseAnalysePrompt",
                    "type": TYPE_LARGETEXT,
                    "description": "Prompt envoyé à l'IA pour analyser chaque résultat de biologie.",
                    "default": "Prépare une synthèse biologique concise. Place les résultats signalés ou hors des normes du laboratoire en premier. Parmi les résultats dans les normes, retiens les valeurs utiles au suivi, notamment la glycémie, les lipides et la fonction rénale si elles sont présentes. Évite de répéter les mesures équivalentes."
                }]
            }]
        }]
    }, {
        "name": "Avancé",
        "description": "Ces options servent des usages très spécifiques, possiblement seulement utile pour les développeurs.",
        "type": TYPE_TITLE,
        "options": [{
            "name": "headLessSetup",
            "type": TYPE_BOOL,
            "description": "shunte le message de mise à jour de Weda sur les postes où vous souhaitez automatiser l'ouverture de Weda (désactivé par défaut). Cela ne correspond qu'à des usages très spécifiques, merci de ne pas l'activer sans en comprendre les implications.",
            "default": false
        }, {
            "name": "initTabPermissionTests",
            "type": TYPE_BOOL,
            "description": "Affiche l'interface de test des permissions des onglets.",
            "default": false
        }, {
            "name": "inhitAltKey",
            "type": TYPE_BOOL,
            "description": "La touche Alt ne met plus le focus sur le menu du navigateur",
            "default": true,
            "longDescription": "Cela règle deux problèmes : le focus était perdu lors de l'usage de Alt pour afficher l'aide, et lorsque le Companion tente de rendre le focus au navigateur (via un appuis simulé sur la touche Alt) cela entrainait parfois un focus sur le menu du navigateur."
        }, {
            "name": "debugModePdfParser",
            "type": TYPE_BOOL,
            "description": "Active le mode debug du PDF Parser.",
            "default": false,
            "longDescription": "Affiche un champ de test dans la page des imports pour tester rapidement l’algorithme d’analyse des PDF. Utile pour les développeurs.",
        }, {
            "name": "dataScrapperDebugger",
            "type": TYPE_BOOL,
            "description": "Active le mode debug du Data Scrapper.",
            "default": false,
            "longDescription": "Affiche un bouton pour tester rapidement le scrapper de données. Utile pour les développeurs.",
        }, {
            "name": "boutonTestAtcd",
            "type": TYPE_BOOL,
            "description": "Active le panneau de test d'insertion d'antécédents.",
            "longDescription": "Affiche, sur toutes les pages, un bouton ouvrant un panneau pour tester rapidement l'insertion des antécédents (avec option pour garder l'iframe ouverte). Utile pour les développeurs.",
            "default": false
        }, {
            "name": "boutonTestCotationsVtt",
            "type": TYPE_BOOL,
            "description": "Active le panneau de test d'ajout de cotations dans la FSE VTT.",
            "longDescription": "Affiche, sur la page de facturation /vtt/fse.aspx, un bouton ouvrant un panneau pour tester l'ajout de cotations personnalisées (ex. VG+MD+9IK), saisies une à une. Utile pour les développeurs.",
            "default": false
        }, {
            "name": "boutonTestDataInserter",
            "type": TYPE_BOOL,
            "description": "Active le panneau de test de dataInserter.",
            "longDescription": "Affiche un panneau pour tester rapidement l'insertion de documents (consultation, certificat, demande, courrier). Utile pour les développeurs.",
            "default": false
        }, {
            "name": "selfTestsIndicator",
            "type": TYPE_BOOL,
            "description": "Affiche la pastille des auto-tests.",
            "longDescription": "Affiche, sur la page d'accueil patient, une pastille verte (tous les auto-tests de l'extension réussis) ou rouge (au moins un échec ; le survol détaille les erreurs). Utile pour les développeurs.",
            "default": false
        }],
    }];
