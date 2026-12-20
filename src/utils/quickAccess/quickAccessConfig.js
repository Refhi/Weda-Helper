/**
 * @file quickAccessConfig.js
 * @description Retourne la configuration du Quick Access
 * hélas très granulaire et spécifique à chaque élément, pour
 * que les cibles soient réellement pertinentes
 */


// ============================================================================
// CONFIGURATION
// ============================================================================

function returnQuickAccessConfig() {
    /**
     * Configuration du Quick Access
     * Un Item correspond à un élément présent dans le DOM :
     * 
     * 'ceci_est_un_item': {     // ID de l'item, utilisé pour la navigation dans les niveaux
     *   selector: 'a.mon-lien', // sélecteur CSS pour trouver l'élément dans le DOM
     *   hotkey: 'c',            // lettre de raccourci (de préférence null pour génération automatique)
     *   onTap: 'mouseover',     // action à exécuter au tap (cf. executeAction)
     *   onDouble: 'clic',       // action à exécuter au double-tap (optionnel, cf. executeAction)
     *   subItems: {             // sous-éléments (optionnel, pour les items non-terminaux). Générés une seule fois puis mis en cache.
     *     'sous_item_1': { ... },
     *     'sous_item_2': { ... }
     *     },
     *   inlineSubTooltips: true // (optionnel) L'item n'affiche pas son propre tooltip, mais ses sous-items affichent
     *                           // la combinaison de touches parent+enfant (ex: "SI", "SL", "SW").
     *                           // Les hotkeys des sous-items sont générées automatiquement si absentes.
     *                           // La navigation reste inchangée : l'utilisateur appuie d'abord sur la hotkey du parent,
     *                           // puis sur celle du sous-item.
     *   priorityLvl: true       // (optionnel) Si au moins un item du niveau actuel a priorityLvl: true,
     *                           // tous les autres items sans priorityLvl: true sont inhibés (pas de tooltip,
     *                           // pas de raccourci). Utile quand une fenêtre est au premier plan et ne doit
     *                           // pas être perturbée par les raccourcis sous-jacents.
     *   }
     * 
     * Nomenclature : (à des fin de commentaire uniquement)
     * - un item de REGROUPEMENT est un item sans onTap ni onDoubleTap
     * - un item TERMINAL est un item sans subItems
     * - un item ACTION est un item avec une action onTap ou onDoubleTap, qu'il ait ou non des subItems
     */
    /** --------------------------------------------------------------------------------
    *                Configuration spécifique à la page d’accueil
    * ----------------------------------------------------------------------------------
    */

    // ================= Bandeau supérieur de la page d’accueil =================
    const urlPatternsBandeau = ['/FolderMedical/PatientViewForm.aspx', '/FolderTools/BiblioForm.aspx'];
    const bandeauSuperieurConfig = {
        // _urlPatterns: urlPatternsBandeau,
        'large_top_menu': {
            selector: 'table.bandeau',
            subItems: {
                'recherche_patient_input': {    
                    selector: '#TextBoxFindPatient',
                    onTap: function (element) {
                        element.focus();
                        element.select();
                    }
                },
                'coller_presse_papiers': {
                    selector: 'span[title="Coller le contenu du presse-papiers"]',
                    onTap: 'clic'
                },
                'aide': {
                    selector: '#ImageAide',
                    onTap: 'clic'
                },
                'vidal': {
                    selector: '#ImageVidal',
                    onTap: 'clic'
                },
                'vidal_recos': {
                    selector: '#ImageRoco',
                    onTap: 'clic'
                },
                'expert_weda': {
                    selector: '#ImageButtonExpertWeda',
                    onTap: 'clic'
                },
                'negatoscope': {
                    selector: '#ImageNegatoscope',
                    onTap: 'clic'
                },
                'messagerie': {
                    selector: '.messagerieWidget',
                    onTap: 'clic'
                },
                'postits': {
                    selector: '#postitWidget_divContainer',
                    onTap: 'clic'
                },
                'lecture_cps': {
                    selector: 'vz-lecture-cps-widget button[mat-raised-button]',
                    onTap: 'clic'
                },
                'idomed': {
                    selector: '#idomed_icon img[alt="idomed"]',
                    onTap: 'clic'
                },
                'resultats_icon': {
                    selector: 'resultats-icon div.icon',
                    onTap: 'clic'
                },
                'weda_connect': {
                    selector: 'weda-connect-update-invite div.icon',
                    onTap: 'clic'
                },
                'deconnexion': {
                    selector: '.imgDeconnexion',
                    onTap: 'clic'
                }
            }
        }
    };



    // ================= Menu vertical gauche (sidebar) de la page d’accueil =================
    const sidebarConfig = {
        _urlPatterns: urlPatternsBandeau,
        'menu_vertical_gauche': {
            selector: ".menu-sidebar",
            onTap: null,
            onDoubleTap: null,
            inlineSubTooltips: true,
            subItems: {
                // Menu W - Navigation événements
                'menu_w_sidebar': {
                    selector: '#ContentPlaceHolder1_MenuNavigate > ul.level1 > li > a.level1',
                    onTap: function (element, state) { WMenuPseudoMouseover(element, state); },
                    onDoubleTap: 'clic',
                    subItems: function (element) {
                        const parentLi = element.parentElement;
                        const submenu = parentLi?.querySelector('ul.level2.dynamic');
                        return submenu ? generateWMenuSubItems(submenu, 'menu_w_sidebar') : {};
                    }
                },

                // Fiche patient
                'modifier_patient': {
                    selector: '#ContentPlaceHolder1_ButtonModifierPatient',
                    onTap: 'clic'
                },

                // Carte Vitale
                'cv_sidebar': {
                    selector: '.cv',
                    onTap: 'clic'
                },

                // Menu périphériques (scanner, doctolib, DMP, omnidoc)
                'peripheriques': {
                    selector: '#ContentPlaceHolder1_DivMenuPeripherique',
                    onTap: function (element, state) { peripheriquesPseudoMouseover(element, state); },
                    onDoubleTap: 'clic',
                    subItems: function (element) {
                        const submenu = element.querySelector('#ContentPlaceHolder1_MenuPeripherique ul.level2.dynamic');
                        return submenu ? generateWMenuSubItems(submenu, 'peripheriques') : {};
                    }
                },

                // Recherche patient
                'recherche_sidebar': {
                    selector: '.imgChercher',
                    onTap: 'clic'
                },

                // Ajouter patient
                'ajouter_patient': {
                    selector: '.imgAddNewPatient',
                    onTap: 'clic'
                },

                // Documents
                'consultations': {
                    selector: '#ContentPlaceHolder1_ButtonConsultation',
                    onTap: 'clic'
                },

                'resultats_examen': {
                    selector: '#ContentPlaceHolder1_ButtonResultatExamen',
                    onTap: 'clic'
                },

                'courriers': {
                    selector: '#ContentPlaceHolder1_ButtonCourrier',
                    onTap: 'clic'
                },

                'vaccins': {
                    selector: '#ContentPlaceHolder1_ButtonVaccins',
                    onTap: 'clic'
                },

                'traitements': {
                    selector: '#ContentPlaceHolder1_ButtonPanneauxSynthetique',
                    onTap: 'clic'
                },

                'graphiques': {
                    selector: '#ContentPlaceHolder1_ButtonChart',
                    onTap: 'clic'
                },

                'documents_joints': {
                    selector: '#ButtonDocumentJointAction',
                    onTap: function (element, state) { documentsJointsPseudoMouseover(element, state); },
                    onDoubleTap: 'clic',
                    subItems: function (element) {
                        const submenu = document.querySelector('#DivMenuDocumentJoint table');
                        return submenu ? generateDocumentsJointsSubItems(submenu, 'documents_joints') : {};
                    }
                },

                'grossesse': {
                    selector: '#ContentPlaceHolder1_ButtonPregnant',
                    onTap: 'clic'
                },

                'arrets_travail': {
                    selector: '#ContentPlaceHolder1_ButtonAT',
                    onTap: 'clic'
                },

                // Menu impression
                'impression': {
                    selector: '#ContentPlaceHolder1_MenuPrint > ul.level1.static',
                    onTap: function (element, state) { impressionPseudoMouseover(element, state); },
                    onDoubleTap: 'clic',
                    subItems: function (element) {
                        const submenu = element.querySelector('ul.level2.dynamic');
                        return submenu ? generateWMenuSubItems(submenu, 'impression') : {};
                    }
                },

                // Recherche prescriptions
                'recherche_prescriptions': {
                    selector: '#ContentPlaceHolder1_ButtonHasStat',
                    onTap: 'clic'
                },

                // Séquenceur
                'sequenceur': {
                    selector: '#ContentPlaceHolder1_ButtonSequenceur',
                    onTap: 'clic'
                }
            }
        }
    };

    // ================= éléments internes page d’accueil =====================
    const internalElementsConfig = {
        _urlPatterns: urlPatternsBandeau,
        /** Éléments internes - Items terminaux
         * Cette partie gère les éléments avec lesquels l'utilisateur peut interagir à la souris.
         * 
         * cf. @generateInternalSubItems pour la logique de génération des subItems de ces éléments internes
         * 
         */
        'etat_civil': { // Le panneau en haut à gauche de la page d'accueil
            selector: '#ContentPlaceHolder1_EtatCivilUCForm1_FramePatient',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'colonne_de_gauche_sous_etat_civil' :{
            selector: '#ContentPlaceHolder1_PanelPatient',
            inlineSubTooltips: true,
            subItems:{
                '+1click_vsm': { // Certes dans le panneau état civil, mais on veut un accès direct
                    selector: '#oneClickVSMButton',
                    onTap: 'clic'
                },
                'lien_arrets_travail': { // Le panneau clicable emmenant vers les arrêts de travail, sous le panneau état civil
                    selector: '[title^="Dernier A.T."]',
                    onTap: 'clic'
                },
                'panneau_contacts': {
                    selector: '[title^="Cliquez ici pour renseigner les contacts du patient"]',
                    onTap: 'clic'
                },
                'services_imti': {
                    selector: '#ContentPlaceHolder1_imtiContainer',
                    inlineSubTooltips: true,
                    subItems: {
                        'recup_mt': {
                            selector: "[title^=\"Récupère l'identité du médecin traitant en interrogeant le téléservice IMTi\"]",
                            onTap: 'clic'
                        },
                        'decla_mt': {
                            selector: "[title^=\"Vous déclarer médecin traitant de ce patient grâce au téléservice DMTi\"]",
                            onTap: 'clic'
                        },
                        'consult_ALD': {
                            selector: "[title^=\"Permet de savoir quelles ALD sont reconnues par l’Assurance Maladie pour le patient dans le cadre d’un protocole de soins, en interrogeant le téléservice ALDi.\"]",
                            onTap: 'clic'
                        },
                        'decla_AT': {
                            selector: "[title^=\"Transmettre un avis d'arrêt de travail via le téléservice AATi\"]",
                            onTap: 'clic'
                        },
                        'decla_AT_sans_CV': {
                            selector: '#aati-lien-sans-cv', // le selecteur est différent car celui-ci est ajouté par WH
                            onTap: 'clic'
                        },
                        'ordo_numerique': {
                            selector: "[title^=\"Rechercher les ordonnances numériques liées à ce patient\"]",
                            onTap: 'clic'
                        }
                    }
                },
                'panneau_atcd': {
                    selector: '[title^="Cliquez ici pour modifier le volet médical du patient"]',
                    onTap: 'clic'
                }
            }
        },
        
        'documents_joints_meta_top_bar': { // Barre tout en haut marquée "Consultation" ou équivalent. A supprimer car peu utile ?
            selector: '#ContentPlaceHolder1_PanelVisuDocument tr',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'documents_joints_meta_etiquettes': { // Le panneau gérant les étiquettes juste en-dessous
            selector: '#ContentPlaceHolder1_PanelStatEtiquette',
            subItems: function (element) {
                const subItems = {};

                // Cibler spécifiquement les étiquettes et leurs éléments interactifs
                const etiquettes = element.querySelectorAll('.eti');

                etiquettes.forEach((eti, index) => {
                    // Pour chaque étiquette, on crée un sous-item pour la checkbox et la croix
                    const checkbox = eti.querySelector('input[type="checkbox"]');
                    const cross = eti.querySelector('.cross');

                    if (checkbox) { // Pour l'instant c'est bugé : ces items sont bizarrement hidden
                        subItems[checkbox.id] = {
                            selector: `#${checkbox.id}`,
                            onTap: 'clic'
                        };
                    }

                    if (cross) {
                        // Créer un id unique pour la croix, basée sur l'id de la checkbox
                        cross.id = `cross_${checkbox.id}`;
                        subItems[cross.id] = {
                            selector: `#${cross.id}`,
                            onTap: 'clic'
                        };
                    }
                });

                // Ajouter aussi les autres éléments interactifs génériques
                const otherItems = generateInternalSubItems(element);
                if (otherItems) {
                    Object.assign(subItems, otherItems);
                }

                const subItemObject = Object.keys(subItems).length > 0 ? subItems : null;
                console.log(`[QuickAccess] SubItems générés pour documents_joints_meta_etiquettes`, subItemObject);
                return subItemObject;
            }
        },
        'documents_joints_meta_bouton_suite_dossier': { // Le lien permettant de charger tout le dossier patient
            selector: '#ContentPlaceHolder1_HistoriqueUCForm1_LinkButtonSuiteWeda',
            onTap: 'clic',
        },
        'documents_joints_corps': { // Niveau 1 : le panneau contenant toutes les cs
            selector: '#ContentPlaceHolder1_HistoriqueUCForm1_UpdatePanelLiteralAfficheWeda',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateConsultationHistorySubItems(element, 'documents_joints_corps');
            }
        },
        'pieces_jointes': {
            selector: '#ContentPlaceHolder1_HistoriqueUCForm1_UpdatePanelLiteralAfficheWeda',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '.pjm > div',
                    onTap: 'mouseover',
                    onDoubleTap: 'clic',
                    subItems: function (pjElement) {
                        return generateMultipleSelectorSubItems({
                            parentElement: pjElement,
                            selector: '.soc1',
                            onTap: 'clic'
                        });
                    }
                });
            }
        },
        'copilot_vidal': { // Le pannneau 
            selector: '.copilot-vidal-project',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        }
    };

    // ================= choix du patient suite lecture CV =====================
    const choixPatientSuiteLectureCVConfig = generateMultipleSelectorSubItems({
        parentElement: document.body,
        selector: '.patientLink .mat-tooltip-trigger.sign',
        onTap: 'clic',
        priorityLvl: true,
    });

    /**
     * ----------------------------------------------------------------------------------
     *               Pages de consultation
     * ----------------------------------------------------------------------------------
     */
    const urlPatternsConsultation = ['/FolderMedical/ConsultationForm.aspx'];
    // =============== Les iframes =============================
    const iframeTextZonesConfig = {
        _urlPatterns: urlPatternsConsultation,
        // -------- pour la page des consultation ------------
        'consultation_iframe_text_config_area_1': {
            selector: '#ContentPlaceHolder1_divZone1',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'consultation_iframe_text_area_1': {
            selector: '#ContentPlaceHolder1_divZone1 iframe >> body',
            onTap: 'focus',
        },
        'consultation_iframe_text_config_area_2': {
            selector: '#ContentPlaceHolder1_divZone2',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'consultation_iframe_text_area_2': {
            selector: '#ContentPlaceHolder1_divZone2 iframe >> body',
            onTap: 'focus',
        },
        'consultation_iframe_text_config_area_3': {
            selector: '#ContentPlaceHolder1_divZone3',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'consultation_iframe_text_area_3': {
            selector: '#ContentPlaceHolder1_divZone3 iframe >> body',
            onTap: 'focus',
        },
        'consultation_iframe_text_config_area_4': {
            selector: '#ContentPlaceHolder1_divZone4',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'consultation_iframe_text_area_4': {
            selector: '#ContentPlaceHolder1_divZone4 iframe >> body',
            onTap: 'focus',
        },
        'consultation_iframe_text_config_area_5': {
            selector: '#ContentPlaceHolder1_PanelEvenementZone5',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'consultation_iframe_text_area_5': {
            selector: '#ContentPlaceHolder1_PanelEvenementZone5 iframe >> body',
            onTap: 'focus',
        },
        // ---------------- et pour les autres  ---------------
        'zone_texte_iframe_certif': { // Certif
            selector: '#CE_ContentPlaceHolder1_EditorCertificat_ID_Frame >> body',
            onTap: 'focus',
        },
        'zone_texte_iframe_prescription': { // Prescription
            selector: '#CE_ContentPlaceHolder1_EditorPrescription_ID_Frame >> body',
            onTap: 'focus',
        }
    }

    // ============== Les grandes zones (titres, items, etc.) =================
    const generalZonesConfig = {
        _urlPatterns: urlPatternsConsultation,
        'suivi_preferences': {
            selector: '#ContentPlaceHolder1_ButtonSuiviPreference',
            onTap: 'clic'
        },
        'zone_items': {
            selector: '#ContentPlaceHolder1_PanelBlocagePatientSuiviVisible',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '[id^="ContentPlaceHolder1_SuivisGrid_EditBoxGridSuiviReponse_"]',
                    onTap: 'focus'
                });
            }
        },
        'zone_cim10': {
            selector: '#ContentPlaceHolder1_UpdatePanelDiagnosticsGrid',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'piano_observation': { // panneau du piano (consultationPiano.js)
            selector: '#WHPianoPanel',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        }
    }

    /**
     * ----------------------------------------------------------------------------------
     *              Pages de certificats
     * ----------------------------------------------------------------------------------
     */
    const textZoneIframeConfigCertificat = {
        _urlPatterns: ['/FolderMedical/CertificatForm.aspx'],
        'certificat_iframe_text_area': {
            selector: '#CE_ContentPlaceHolder1_EditorCertificat_ID_Frame >> body',
            onTap: 'focus',
        }
    }

    /**
     * ----------------------------------------------------------------------------------
     *             Pages de Demandes
     * ----------------------------------------------------------------------------------
     */
    const textZoneIframeConfigDemande = {
        _urlPatterns: ['/FolderMedical/DemandeForm.aspx'],
        'demande_iframe_text_area': {
            selector: '#CE_ContentPlaceHolder1_EditorPrescription_ID_Frame >> body',
            onTap: 'focus',
        },
        'demande_iframe_text_area_ALD': {
            selector: '#CE_ContentPlaceHolder1_EditorPrescriptionBizone_ID_Frame >> body',
            onTap: 'focus',
        },
        'choix_ligne_renouvellement': {
            selector: '#ContentPlaceHolder1_RenouvellementUCForm1_PanelFindDocument',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '[id^="ContentPlaceHolder1_RenouvellementUCForm1_DocumentsGrid_LinkButtonDocumentEvenementTitre_"]',
                    onTap: 'clic',
                });
            }
        },
    }

    /**
     * ----------------------------------------------------------------------------------
     *            Pages de prescriptions médicamenteuses
     * ----------------------------------------------------------------------------------
     */
    const prescriptionMedicamenteuseConfig = {
        _urlPatterns: ['/FolderMedical/PrescriptionForm.aspx'],
        'zone_texte_poids': {
            selector: '#ContentPlaceHolder1_TextBoxPatientPoids',
            onTap: 'focus'
        },
        'zone_texte_taille': {
            selector: '#ContentPlaceHolder1_TextBoxPatientTaille',
            onTap: 'focus'
        },
        'zone_resultats_recherche_medicaments': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_UpdatePanelVidal',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '[id^="ContentPlaceHolder1_BaseVidalUcForm1_VidalPacksGrid_LinkButtonVidalPacksGridName_"]',
                    onTap: 'clic',
                });
            }
        },
        'zone_resultats_recherche_medicaments_fav': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_UpdatePanelVidal',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '[id^="ContentPlaceHolder1_BaseVidalUcForm1_VidalPacksGrid_LinkButtonVidalPacksGridPosologieType_"]',
                    onTap: 'clic',
                });
            }
        },
        'zone_options_recherche_medicaments': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_UpdatePanelVidal table',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'bouton_pharmacien': {
            selector: '#ContentPlaceHolder1_ImageButtonOpenPharmacie',
            onTap: 'clic'
        },
        'choix_ligne_renouvellement': {
            selector: '#ContentPlaceHolder1_RenouvellementUCForm1_DocumentsGrid',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '[id^="ContentPlaceHolder1_RenouvellementUCForm1_DocumentsGrid_LinkButtonDocumentEvenementTitre_"]',
                    onTap: 'clic',
                });
            }
        },
        'lignes_prescriptions_appliquees': {
            selector: '#ContentPlaceHolder1_PrescriptionsGrid',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '#ContentPlaceHolder1_PrescriptionsGrid > tbody > tr',
                    inlineSubTooltips: false,
                    subItems: function (trElement) {
                        const closestPertinentElement = trElement.querySelector('[id^="ContentPlaceHolder1_PrescriptionsGrid_LinkButtonPrescriptionCommonNameGroupName_"]');
                        const numbersAtEndOfId = closestPertinentElement ? closestPertinentElement.id.match(/\d+$/)?.[0] : null;
                        return {
                            'titre_medicament': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_LinkButtonPrescriptionCommonNameGroupName_${numbersAtEndOfId}"]`,
                                onTap: 'clic',
                            },
                            'ALD_trigger': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_LinkButtonPrescriptionBizone_${numbersAtEndOfId}"]`,
                                onTap: 'clic',
                            },
                            'TC_trigger': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_LinkButtonTC_${numbersAtEndOfId}"]`,
                                onTap: 'clic',
                            },
                            'impr_boites': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_PrescriptionPrintBoite_${numbersAtEndOfId}"]`,
                                onTap: 'clic',
                            },
                            '+boites': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_BoitePlusButtonGridPrescription_${numbersAtEndOfId}"]`,
                                onTap: 'clic',
                                hotkey: '+',
                            },
                            '-boites': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_MoinsPlusButtonGridPrescription_${numbersAtEndOfId}"]`,
                                onTap: 'clic',
                                hotkey: '-',
                            },
                            'menu': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_DivOptionMenu_${numbersAtEndOfId}"]`,
                                onTap: 'clic_centré',
                                subItems: function () {
                                    const menuElement = document.querySelector('#MenuPopupPrescription');
                                    return generateInternalSubItems(menuElement);
                                }
                            },
                            'supprimer_ligne': {
                                selector: `[id^="ContentPlaceHolder1_PrescriptionsGrid_DeleteButtonGridPrescription_${numbersAtEndOfId}"]`,
                                onTap: 'clic',
                            }
                        };
                    } 
                });
            }
        },
        'calculette_de_l_enfer': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_PanelPosologie [onmouseover="CloseRenouvellementDuree();"]',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'input:not(.cadreposomoment *)',
                    onTap: 'clic',
                    reQuickAction: 30,
                });
            }
        },            
        'calculette_durees_frequences': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_PanelPosologie > table:nth-child(8) > tbody > tr > td > table:nth-child(2)',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'input',
                    onTap: 'clic',
                    reQuickAction: 30,
                });
            }
        },
        'calculette_partie_basse_inputs': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_PanelPosologie > table:nth-child(8) > tbody > tr > td > table:nth-child(6)',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'input:not([type="text"]):not(.motNext)',
                    onTap: 'clic',
                    reQuickAction: 30,
                });
            }
        },
        'calculette_indications': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_PanelPrescritionIndications',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '[id^="ContentPlaceHolder1_BaseVidalUcForm1_CheckBoxListPrescriptionGroupIndications_"]',
                    onTap: 'clic',
                    reQuickAction: 30,
                });
            }
        },
        'calculette_indications_libres': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_TextBoxAutrePrescriptionIndications',
            onTap: 'focus',
            reQuickAction: 30,
            priorityLvl: true,
        },
        'monographie_calculette': {
            selector: 'a[style="text-decoration:underline; color:#000ff; cursor:help;"]',
            onTap: 'clic',
            priorityLvl: true,
            reQuickAction: 30,
        },
        'calculette_conditions': {
            selector: '#DivShowSi',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'input',
                    onTap: 'clic',
                    reQuickAction: 30,
                });
            }
        },
        'calculette_divers': {
            selector: '#ContentPlaceHolder1_BaseVidalUcForm1_PanelPosologie',
            onTap: 'clic',
            priorityLvl: true,
            inlineSubTooltips: true,
            subItems: {
                'avant_repas': {
                    selector: '.imgposorepasavant',
                    onTap: 'clic',
                    reQuickAction: 30,
                },
                'apres_repas': {
                    selector: '.imgposorepasapres',
                    onTap: 'clic',
                    reQuickAction: 30,
                },
                'pendant_repas': {
                    selector: '.imgposorepas',
                    onTap: 'clic',
                    reQuickAction: 30,
                },
                'champ_divers': {
                    selector: '#TextBoxComplementPosoStart',
                    onTap: 'focus',
                    reQuickAction: 30,
                },
                'champ_divers_fin': {
                    selector: '#TextBoxComplementPoso',
                    onTap: 'focus',
                    reQuickAction: 30,
                },
                'champ_prescripteur': {
                    selector: '#ContentPlaceHolder1_BaseVidalUcForm1_TextBoxPrescriptionPrescripteur',
                    onTap: 'focus',
                    reQuickAction: 30,
                },
            }
        },
        'wh-posologie-dose-input': {
            selector: '#wh-posologie-dose-input',
            priorityLvl: true,
            onTap: 'focus',
            reQuickAction: 30,
        },
        'poso_1': { selector: '.imgposo1', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '1' },
        'poso_2': { selector: '.imgposo2', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '2' },
        'poso_3': { selector: '.imgposo3', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '3' },
        'poso_4': { selector: '.imgposo4', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '4' },
        'poso_5': { selector: '.imgposo5', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '5' },
        'poso_6': { selector: '.imgposo6', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '6' },
        'poso_7': { selector: '.imgposo7', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '7' },
        'poso_8': { selector: '.imgposo8', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '8' },
        'poso_9': { selector: '.imgposo9', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '9' },
        'poso_0': { selector: '.imgposo0', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '0' },
        'poso_diviser': { selector: '.imgposodiv', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '/' },
        'poso_plus': { selector: '.imgposoplus', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: '+' },
        'poso_a': { selector: '.imgposoto', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: 'a' },
        'poso_virgule': { selector: '.imgposovirgule', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: ',' },
        // 'poso_annuler': { selector: '.imgposocancel', onTap: 'clic', priorityLvl: true, reQuickAction: 30, hotkey: 'backspace' },
        // la partie annuler est gérée par le backspace de sortie du QA puis de la calculette
    };

    const base_poso_type = generateMultipleSelectorSubItems({
        parentElement: document.body,
        selector: '[id^="ContentPlaceHolder1_BaseVidalUcForm1_PrescriptionsGrid_LabelPrescriptionPosoName_"]',
        onTap: 'clic',
        priorityLvl: true,
    }); 


    /**
     * ----------------------------------------------------------------------------------
     *             Pages de courriers
     * ----------------------------------------------------------------------------------
     */
    const textZoneIframeConfigCourrier = {
        _urlPatterns: ['/FolderMedical/CourrierForm.aspx'],
        'courrier_iframe_text_area': {
            selector: '#CE_ContentPlaceHolder1_EditorCourrier_ID_Frame >> body',
            onTap: 'focus',
        }
    }

    /**
     * ----------------------------------------------------------------------------------
     *            Pages de FSE
     * ----------------------------------------------------------------------------------
     */
    const fseConfig = {
        _urlPatterns: ['/vitalzen/fse.aspx', '/vtt/fse.aspx'],
        'amo_fse': {
            selector: '#mat-checkbox-1-input',
            onTap: 'clic'
        },
        'amc_fse': {
            selector: '#mat-checkbox-2-input',
            hotkey: 'd',
            onTap: 'clic'
        },
        'tableaux': { // un tableau
            selector: '.fseInnerContainer',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '.fseInnerContainer select',
                    onTap: 'focus',
                });
            }
        },
        'radio_inputs': {
            selector: '.fseInnerContainer',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '.fseInnerContainer [id^="mat-radio-"][id$="-input"]',
                    onTap: 'clic',
                });
            }
        },
        'cotations': {
            selector: 'vz-favoris-quick div, vtt-favoris-quick div',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'vz-favoris-quick > div > div.ng-star-inserted, vtt-favoris-quick > div > div.ng-star-inserted',
                    onTap: 'clic',
                });
            }
        },
        'lecture_cps_fse': {
            selector: '[weda-test="vitalzen/cps/lire/button"]',
            onTap: 'clic'
        },
        // ------------------ icônes du haut (page /vtt/fse.aspx) ------------------
        'adri_fse': {
            selector: 'vtt-lecture-cv-widget img[src*="adri"]',
            onTap: 'clic'
        },
        'apcv_fse': {
            selector: 'vtt-apcv-enabled > div',
            onTap: 'clic'
        },
        'mode_teletrans_fse': {
            selector: 'vtt-mode-teletrans > div',
            onTap: 'clic'
        },
        'lecture_cv_fse': {
            selector: 'vtt-lecture-cv-widget img[src*="vzvit"]',
            onTap: 'clic'
        },
        'amc_button_fse': {
            selector: 'vtt-amc-button .cartouche',
            onTap: 'clic'
        },
        'empreintes_fse': {
            selector: 'vtt-empreintes-icon a',
            onTap: 'clic'
        },
        'config_pyxvital_fse': {
            selector: 'vtt-widget-pyxvital-configuration a',
            onTap: 'clic'
        },
        'import_mutuelles_fse': {
            selector: 'vtt-mutuelles-upload-icon mat-icon',
            onTap: 'clic'
        }
    };

    // génère les items de cotations appliquées
    function generateFseCotationsAppliqueesConfig() {
        const actesListElement = document.querySelector('.actesList');
        
        // Si l'élément n'existe pas, retourner une config vide (ou avec juste _urlPatterns)
        if (!actesListElement) {
            return { _urlPatterns: ['/vitalzen/fse.aspx', '/vtt/fse.aspx'] };
        }
        
        // Générer les items directement au premier niveau
        const items = generateMultipleSelectorSubItems({
            parentElement: actesListElement,
            selector: 'vz-actes > table > tr, vtt-actes > table > tr',
            inlineSubTooltips: true,
            keyPrefix: 'cotation_appliquee',
            subItems: function (vzActesElement) {
                return {
                    ...generateMultipleSelectorSubItems({
                        parentElement: vzActesElement,
                        selector: '.mat-checkbox input',
                        onTap: 'clic',
                        keyPrefix: 'checkbox'
                    }),
                    ...generateMultipleSelectorSubItems({
                        parentElement: vzActesElement,
                        selector: 'input',
                        onTap: 'focus',
                        keyPrefix: 'input'
                    }),
                    ...generateMultipleSelectorSubItems({
                        parentElement: vzActesElement,
                        selector: '[mattooltip="Supprimer la ligne"]',
                        onTap: 'clic',
                        keyPrefix: 'delete'
                    })
                };
            }
        });
        
        return {
            _urlPatterns: ['/vitalzen/fse.aspx', '/vtt/fse.aspx'],
            ...items
        };
    }

    /**
     * ----------------------------------------------------------------------------------
     *            Pages des imports
     * ----------------------------------------------------------------------------------
     */
    const importConfig = {
        _urlPatterns: ['/FolderMedical/UpLoaderForm.aspx'],
        'panneau_valeurs_defaut': {
            selector: '.frameback',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'zone_import': {
            selector: '#ContentPlaceHolder1_UpdatePanelClassementGrid',
            inlineSubTooltips: true,
            subItems: function (element) {
                // Niveau intermédiaire : les lignes du tableau
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'tbody > tr',
                    inlineSubTooltips: true,
                    subItems: function (trElement) {
                        // Niveau final : les champs dans chaque ligne
                        return generateMultipleSelectorSubItems({
                            parentElement: trElement,
                            selector: [
                                '[id^="ContentPlaceHolder1_FileStreamClassementsGrid_EditBoxGridFileStreamClassementDate"]', // dates (document et rappel)
                                '[id^="ContentPlaceHolder1_FileStreamClassementsGrid_EditBoxGridFileStreamClassementTitre_"]:not([id$="_dropWrapper"])', // titre (sans dropWrapper)
                                '[id^="ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementEvenementType_"]', // type événement
                                '[id^="ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementLabelClassification_"]', // classification
                                '[id^="ContentPlaceHolder1_FileStreamClassementsGrid_DeleteButtonGridFileStreamClassement_"]', // bouton supprimer
                                '[id^="ContentPlaceHolder1_FileStreamClassementsGrid_DropDownListGridFileStreamClassementUser_"]', // utilisateur
                                '[id^="ContentPlaceHolder1_FileStreamClassementsGrid_LinkButtonFileStreamClassementsGridPatientNom_"]' // lien vers "patient à définir"
                            ].join(', '),
                            onTap: 'focus',
                        });
                    }
                });
            }
        },
        'zone_page_number': {
            selector: '.grid-pager',
            inlineSubTooltips: false,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '.grid-pager a',
                    onTap: 'clic',
                });
            }
        },
        'zone_recherche_patient': {
            selector: '[id^="ContentPlaceHolder1_FindPatientUcForm"][id$="_TextBoxRecherche"]',
            onTap: 'focus',
        },
        'zone_type_recherche_patient': {
            selector: '[id^="ContentPlaceHolder1_FindPatientUcForm"][id$="_DropDownListRechechePatient"]',
            onTap: 'focus',
        }
    }

    // échanges sécurisés
    const wedaEchangesConfig = {
        _urlPatterns: ['/FolderMedical/WedaEchanges/'],
        'zone_recherche_patient': {
            selector: '#messageContainer',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'input:not([type="text"]):not(we-postit *)',
                    onTap: 'clic',
                });
            }
        },
        'zone_recherche_patient_inputs': {
            selector: '#messageContainer',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: 'input[type="text"]',
                    onTap: 'focus',
                });
            }
        },
    }


    /**
     * ----------------------------------------------------------------------------------
     *              Documents du Cabinet
     * ----------------------------------------------------------------------------------
     */
    const documentsCabinetConfig = {
        _urlPatterns: ['/FolderTools/BiblioForm.aspx'],
        'documents_pdf': {
            selector: '#ContentPlaceHolder1_PanelTreeViewBiblio',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '[id^="ContentPlaceHolder1_TreeViewBibliot"][id$="i"]',
                    onTap: 'clic',
                });
            }
        },
        'boutons_impression': {
            selector: '#ContentPlaceHolder1_PanelTreeViewBiblio',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '.print-icon-addPrintIcon-wh',
                    onTap: 'clic',
                });
            }
        },
        'close_button' : {
            selector: '#ContentPlaceHolder1_ViewPdfDocumentUCForm1_ButtonClose',
            onTap: 'clic'
        }
    }

    /**
     * ----------------------------------------------------------------------------------
     *             Pages des antécédents
     * ----------------------------------------------------------------------------------
     */
    const antecedentsConfig = {
        _urlPatterns: ['/FolderMedical/AntecedentForm.aspx'],
        'divers_liens': {
            selector: '.flex-box', // très bas dans la page
            inlineSubTooltips: true,
            subItems: {
                'one_click_vsm': {
                    selector: '#oneClickVSMButton',
                    onTap: 'clic'
                },
                'conv_atcd_cim10': {
                    selector: '#ContentPlaceHolder1_LinkButtonConvertirVidalToCIM10',
                    onTap: 'clic'
                },
                'liste_cim10': {
                    selector: '#ContentPlaceHolder1_ImageButtonPathologieCIM10',
                    onTap: 'clic'
                },
                'liste_allergies': {
                    selector: '#ContentPlaceHolder1_ImageButtonAllergieMolecule',
                    onTap: 'clic'
                },
                'liste_medicaments': {
                    selector: '#ContentPlaceHolder1_ImageButtonMedicament',
                    onTap: 'clic'
                },
                'search_box': {
                    selector: '#ContentPlaceHolder1_TextBoxFind',
                    onTap: 'focus'
                }
            }
        },
        'liste_atcd_presents': {
            selector: '.sca',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '.sca > table',
                    onTap: 'clic',
                });
            }
        },
        'boutons_atcd_libre_and_co': {
            selector: '.sca',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    selector: '.sta > img',
                    parentElement: element,
                    onTap: 'clic',
                });
            }
        },
        'panneau_edition_atcd': {
            selector: '#ContentPlaceHolder1_PanelModifyAntecedent',
            inlineSubTooltips: true,
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        }
    }


    /**
     * ----------------------------------------------------------------------------------
     * transversalité : éléments présents à la fois en consultation et en hospitalisation, ou éléments génériques présents sur plusieurs pages
     * ----------------------------------------------------------------------------------
     */

    // ================= Eléments principaux du Bandeau supérieur =================
    const menuHorizontalConfig = {
        'medical': {
            selector: '#nav-menu > li > a.nav-icon__link--doctor',
            hotkey: 'm',
            onTap: function (element, state) { horizontalMenuPseudoMouseover(element, state); },
            onDoubleTap: 'clic',
            subItems: function (element) {
                const submenu = element.parentElement.querySelector('.nav-menu__submenu--level1');
                return submenu ? generateHorizMenuSubItems(submenu, 'medical') : {};
            }
        },

        'applicatifs': {
            selector: '#nav-menu > li > a.nav-icon__link--tools',
            hotkey: 'p',
            onTap: function (element, state) { horizontalMenuPseudoMouseover(element, state); },
            onDoubleTap: 'clic',
            subItems: function (element) {
                const submenu = element.parentElement.querySelector('.nav-menu__submenu--level1');
                return submenu ? generateHorizMenuSubItems(submenu, 'applicatifs') : {};
            }
        },

        'gestion': {
            selector: '#nav-menu > li > a.nav-icon__link--safe-open',
            hotkey: 'g',
            onTap: function (element, state) { horizontalMenuPseudoMouseover(element, state); },
            onDoubleTap: 'clic',
            subItems: function (element) {
                const submenu = element.parentElement.querySelector('.nav-menu__submenu--level1');
                return submenu ? generateHorizMenuSubItems(submenu, 'gestion') : {};
            }
        },

        'parametres': {
            selector: '#nav-menu > li > a.nav-icon__link--mixing-desk',
            hotkey: 'e',
            onTap: function (element, state) { horizontalMenuPseudoMouseover(element, state); },
            onDoubleTap: 'clic',
            subItems: function (element) {
                const submenu = element.parentElement.querySelector('.nav-menu__submenu--level1');
                return submenu ? generateHorizMenuSubItems(submenu, 'parametres') : {};
            }
        }
    };

    // =============== modèles de documents ==================
    const documentTemplatesConfig = {
        'search_certificat_template': {
            selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_TextBoxContient',
            onTap: 'focus',
        },
        'certificat_templates': {
            inlineSubTooltips: true,
            selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_TreeViewGlossaire',
            subItems:
                function (element) {
                    return generateMultipleSelectorSubItems({
                        parentElement: element,
                        selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_TreeViewGlossaire > table [id^="ContentPlaceHolder1_BaseGlossaireUCForm1_TreeViewGlossairet"]',
                        onTap: 'clic',
                        inlineSubTooltips: true,
                        subItems: function (folderElement) {
                            // Le <div id="...Nodes"> contenant les sous-modèles est le sibling immédiat de la table
                            const nodesDiv = folderElement.closest('table').nextElementSibling;
                            // On vérifie que ce sibling est bien un élément type div
                            if (!nodesDiv || nodesDiv.tagName !== 'DIV') return {};
                            return generateMultipleSelectorSubItems({
                                parentElement: nodesDiv,
                                selector: '[id^="ContentPlaceHolder1_BaseGlossaireUCForm1_TreeViewGlossairet"]',
                                onTap: 'clic'
                            });
                        }
                    });
                }
        },
        'prescription_top_templace_bar': {
            selector: '#ContentPlaceHolder1_PanelGlossaire > div > table > tbody > tr:nth-child(1) > td > table > tbody > tr',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'prescription_types_template_labo': {
            selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_ButtonDemandeAnalyseType',
            onTap: 'clic'
        },
        'prescription_types_template_img': {
            selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_ButtonDemandeRadioType',
            onTap: 'clic'
        },
        'prescription_types_template_para': {
            selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_ButtonDemandeKineType',
            onTap: 'clic'
        },
        'toClick_template': { // Les modèles où on clique pour remplir certains champs pré-définis
            selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_DivQuestionnaire',
            inlineSubTooltips: true,
            priorityLvl: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    selector: '#ContentPlaceHolder1_BaseGlossaireUCForm1_DivQuestionnaire tr td',
                    onTap: function (element) {
                        // .qt est la classe du <tr> titre de groupe, pas d'un enfant
                        // on remonte les siblings précédents pour trouver le <tr class="qt"> le plus proche
                        let qtRow = element.closest('tr');
                        while (qtRow && !qtRow.classList.contains('qt')) {
                            qtRow = qtRow.nextElementSibling;
                        }
                        if (qtRow) {
                            console.log(`[QuickAccess] Scrolling to the closest .qt element:`, qtRow);
                            qtRow.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
                        }
                        element.click();
                    },
                    reQuickAction: true,
                });
            }
        },
        'prescriptions_types_medicaments': {
            selector: '#ContentPlaceHolder1_BaseGlossaireUCForm2_UpdatePanelTreeViewGlossaire',
            inlineSubTooltips: true,
            priorityLvl: true,
            subItems: function (element) {
                return generateMultipleSelectorSubItems({
                    parentElement: element,
                    // doit commencer par ContentPlaceHolder1_BaseGlossaireUCForm2_TreeViewGlossairet
                    selector: '[id^="ContentPlaceHolder1_BaseGlossaireUCForm2_TreeViewGlossairet"]',
                    onTap: 'clic',
                });
            }
        }
    }

    // =============== Titres et sous-titres =================
    const mainTextZonesConfig = {
        'zone_titre': {
            selector: '#ContentPlaceHolder1_EvenementUcForm1_DivCadreEvenement',
            subItems: function (element) {
                return generateInternalSubItems(element);
            }
        },
        'titre_input': {
            selector: '#TextBoxEvenementTitre',
            onTap: 'focus'
        },
        'sous_titre_input': {
            selector: '#TextBoxDocumentTitre',
            onTap: 'focus'
        }
    }

    // =============== Boutons atcd et historique =================
    const atcdHistoriqueConfig = {
        'atcd_link': {
            selector: '#ContentPlaceHolder1_EvenementUcForm1_LinkButtonShowAntecedent',
            onTap: 'clic',
        },
        'historique_link': {
            selector: '#ContentPlaceHolder1_EvenementUcForm1_LinkButtonShowHistoriqueFrame',
            onTap: 'clic',
        }
    }

    // =============== iframes communes à plusieurs pages ==================
    const iframeConfig = {
        'consultation_history_iframe': {
            selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> #HistoriqueUCForm1_UpdatePanelLiteralAfficheWeda',
            subItems: function (element) {
                // Utiliser la fonction partagée avec le préfixe iframe pour les sélecteurs
                return generateConsultationHistorySubItems(
                    element,
                    'consultation_iframe',
                    '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> '
                );
            }
        },
        'weda_helper_iframe': { // L'historique affiché via WH
            selector: '#WedaHelperIframe >> #HistoriqueUCForm1_UpdatePanelLiteralAfficheWeda',
            subItems: function (element) {
                return generateConsultationHistorySubItems(
                    element,
                    'weda_helper_iframe',
                    '#WedaHelperIframe >> '
                );
            }
        },
        'consultation_iframe_sidebar': {
            selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> .cadreicon',
            subItems: {
                // Documents
                'Consultations': {
                    selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> #ButtonConsultation',
                    onTap: 'clic'
                },
                'resultats_examen': {
                    selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> #ButtonResultatExamen',
                    onTap: 'clic'
                },
                'courriers': {
                    selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> #ButtonCourrier',
                    onTap: 'clic'
                },
                'vaccins': {
                    selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> #ButtonVaccins',
                    onTap: 'clic'
                },
                'visugraphiques': {
                    selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> .imgChart',
                    onTap: 'clic'
                },
                'grossesse': {
                    selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> #ButtonPregnant',
                    onTap: 'clic'
                },
                'arretTravail': {
                    selector: '#ContentPlaceHolder1_PanelHistoriqueConsultationFrame iframe >> .imgAT',
                    onTap: 'clic'
                }
            }
        },
        'other_iframe_sidebar': { // L'historique affiché via WH
            selector: '#WedaHelperIframe >> .cadreicon',
            inlineSubTooltips: true,
            subItems: {
                // Documents
                'Consultations': {
                    selector: '#WedaHelperIframe >> #ButtonConsultation',
                    onTap: 'clic'
                },
                'resultats_examen': {
                    selector: '#WedaHelperIframe >> #ButtonResultatExamen',
                    onTap: 'clic'
                },
                'courriers': {
                    selector: '#WedaHelperIframe >> #ButtonCourrier',
                    onTap: 'clic'
                },
                'vaccins': {
                    selector: '#WedaHelperIframe >> #ButtonVaccins',
                    onTap: 'clic'
                },
                'visugraphiques': {
                    selector: '#WedaHelperIframe >> .imgChart',
                    onTap: 'clic'
                },
                'grossesse': {
                    selector: '#WedaHelperIframe >> #ButtonPregnant',
                    onTap: 'clic'
                },
                'arretTravail': {
                    selector: '#WedaHelperIframe >> .imgAT',
                    onTap: 'clic'
                }
            }
        }
    }

    // =============== icones communes commes W, renouvellement, print etc. ==================
    const menuIconsLeft = {
        'menuW': {
            selector: '#ContentPlaceHolder1_EvenementUcForm1_MenuNavigate a.level1',
            onTap: function (element, state) { WMenuPseudoMouseover(element, state); },
            onDoubleTap: 'clic',
            subItems: function (element) {
                console.log(`[QuickAccess] Génération des subItems pour menuW`, element);
                const submenu = element.parentElement.querySelector('ul.level2.dynamic');
                console.log(`[QuickAccess] Génération des subItems pour menuW`, submenu);
                return submenu ? generateWMenuSubItems(submenu, 'menuW') : {};
            }
        },
        'historique_popup': {
            selector: '#ContentPlaceHolder1_EvenementUcForm1_DivHistorique',
            onTap: 'clic'
        },
        'duplicata_ordo': {
            selector: '#ContentPlaceHolder1_ButtonDuplicata',
            onTap: 'clic'
        },
        'impression': {
            selector: '#ContentPlaceHolder1_MenuPrint li.has-popup',
            onTap: 'mouseover',
            subItems: function (element) {
                const submenu = element.querySelector('ul.level2.dynamic');
                return submenu ? generateImpressionSubItems(submenu, 'impression') : {};
            }
        },
        'suivi_specifique': {
            selector: '#ContentPlaceHolder1_ButtonSuivi',
            onTap: 'clic'
        },
        // ------------------ pour les prescriptions ------------------
        'bouton_bizone': {
            selector: '#ContentPlaceHolder1_ButtonBizone',
            onTap: 'clic'
        },
        'champ_date_atmp': {
            selector: '#ContentPlaceHolder1_TextBoxAccidentArretTravailDateDebut',
            onTap: 'focus'
        },
        'coche_atmp': {
            selector: '#ContentPlaceHolder1_CheckBoxAT',
            onTap: 'clic'
        },
        // ----------------- pour les médicaments -------------------
        'templates_medicaments': {
            selector: '#ContentPlaceHolder1_ButtonPrescritionType',
            onTap: 'clic'
        }
    }


    /**
     * ----------------------------------------------------------------------------------
     *              Importation des bios
     * ----------------------------------------------------------------------------------
     */
    const import_biosConfig = generateMultipleSelectorSubItems({
        parentElement: document.body,
        selector: '[id^="ContentPlaceHolder1_HprimsGrid_LinkButtonHprimNom_"]',
        onTap: 'clic',
    });



    // ================= Configuration finale avec filtrage =================
    /**
     * allConfigs peut contenir :
     * - des objets de configuration statiques
     * - des fonctions qui retournent des objets de configuration
     *
     */
    const allConfigs = [
        bandeauSuperieurConfig,
        menuHorizontalConfig,
        sidebarConfig,
        internalElementsConfig,
        iframeConfig,
        iframeTextZonesConfig,
        menuIconsLeft,
        generalZonesConfig,
        documentTemplatesConfig,
        mainTextZonesConfig,
        atcdHistoriqueConfig,
        textZoneIframeConfigCertificat,
        textZoneIframeConfigDemande,
        prescriptionMedicamenteuseConfig,
        textZoneIframeConfigCourrier,
        fseConfig,
        generateFseCotationsAppliqueesConfig, // fonction génératrice
        importConfig,
        documentsCabinetConfig,
        antecedentsConfig,
        base_poso_type,
        import_biosConfig,
        choixPatientSuiteLectureCVConfig,
        wedaEchangesConfig
    ];

    const quickAccessConfig = {};

    // Filtrer les configurations selon l'URL actuelle
    const currentUrl = window.location.pathname;
    for (const configGroupOrFunction of allConfigs) {
        // Si c'est une fonction, l'appeler pour obtenir la configuration
        const configGroup = typeof configGroupOrFunction === 'function' 
            ? configGroupOrFunction() 
            : configGroupOrFunction;

        // Ignorer si la fonction retourne null/undefined
        if (!configGroup) continue;

        const urlPatterns = configGroup._urlPatterns;

        // Si pas de restriction (_urlPatterns null/undefined) ou si l'URL correspond
        if (!urlPatterns || matchesUrlPatterns(currentUrl, urlPatterns)) {
            // Copier tous les items sauf _urlPatterns
            for (const [key, value] of Object.entries(configGroup)) {
                if (key !== '_urlPatterns') {
                    quickAccessConfig[key] = value;
                }
            }
        }
    }

    return quickAccessConfig;
}