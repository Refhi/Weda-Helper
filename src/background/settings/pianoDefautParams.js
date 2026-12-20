/**
 * @file pianoDefautParams.js
 * @description Valeurs par défaut du piano de consultation (@see features/consultation/consultationPiano.js).
 * Format TYPE_LARGETEXT : une ligne "libellé du bouton : texte inséré" par bouton (texte vide = rien n'est écrit).
 * Les boutons sont regroupés en blocs, chacun introduit par un en-tête : aucun (début du texte) ou [-] = lignes,
 * [#] à [########] ou [# - ###] = titres de ces niveaux, [:] = type_section (ligne "xxx :" ou élément de liste avec sous-éléments).
 * Jetons : {item} = libellé de la ligne, {de} = "de " ou "d'" selon la première lettre du libellé,
 * {:} = ":" et {,} = "," (facultatifs, hérités de l'ancien format JSON).
 * Un "*" après le libellé d'un bouton le déclare par défaut pour son bloc : tant qu'aucun bouton n'est cliqué sur un titre ou
 * une type_section, son texte est écrit dès qu'une de ses lignes est renseignée (sans bouton par défaut, rien n'est écrit).
 */
const pianoButtonsDefault = `Présent : - {item}
Absent : - pas {de}{item}
NR :

##
Fait : {item} : Fait
Non fait : {item} : non fait

[# - ########]
Affiché* : {item} :
Caché :

[:]
Affiché* : {item} :
Caché :
`;

// Source markdown : "#" à "########" = titres (le niveau le plus haut utilisé donne les sections du menu),
// ligne finissant par ":" ou élément de liste avec sous-éléments = type_section,
// chaque item de liste sans enfant = une ligne de boutons. Le texte entre parenthèses ou après " : " devient une info-bulle.
// Des boutons propres à une ligne (qui remplacent ceux de son type) se placent en fin de ligne, entre crochets, séparés par « | » :
// "- Fièvre [Oui : - {item} | Non : - pas {de}{item} | NR :]"
const pianoSourceDefault = `# Check-List
## État civil
## Antécédents
## Documents intégrés
## Vaccins
## Patient en attente


# Appareil ORL

Signes fonctionnels :
- Toux
- Rhinite
- Douleurs oreilles
- Douleurs gorge/sinus
- Larmoiement
Tolérance :
- Dysgueusie
- Dysosmie
- Trismus (ne pas pouvoir ouvrir la bouche à cause des douleurs)

# Appareil pulmonaire

Signes fonctionnels :
- Crachats / expectoration
- Sifflement
Tolérance :
- Dyspnée, orthopnée (respire plus fort/vite au moindre effort ou à la parole)
- Douleurs thoraciques
- Hémoptysie (crachat avec sang)
- Désaturation
- Tirage thoraco-abdominal

# Appareil cardiovasculaire

Signes fonctionnels :
- Palpitations
- Crampes de mollets
- Malaises
- Prise de poids anormale [Oui : - prise de poids anormale | Non : - poids stable | NR :]
Tolérance :
- Douleurs thoraciques (pouvant irradier mâchoire/bras)
- Dyspnée
- Trouble de la parole
- Faiblesse d'un bras ou d'une jambe

# Hyperthermie

Standard :
- Frissons (trembler franchement sans pouvoir se retenir)
- Marbrures
- T > 38,5°C [Oui : - fièvre > 38,5°C | Non : - apyrétique | NR :]
- Hallucinations
- Trouble de conscience
Gravité adulte :
- AEG
- Dyspnée
- Confusion
- Tachycardie
- Troubles digestifs
Gravité enfant :
- Somnolence
- Comportement altéré
- Alimentation < 1/3 [Oui : - alimentation < 1/3 | Non : - alimentation conservée | NR :]
- Faciès vultueux ou pâle, gris, cyanose péribuccale
- Cris plaintifs, geignards
- Troubles du tonus/de la coloration

# Gynécologie

- Odeur
- Aspect jaunâtre/verdâtre
- Démangeaisons
- Brûlures mictionnelles
- Fièvre
- Hématurie
- Douleurs du bas-ventre

# Cutané

- Rougeur / plaque
- Gonflement
- Suintement
- Éruption cutanée (boutons)

# Urologie

Tolérance :
- Dysurie (difficulté à uriner, poussée, jet diminué)
- Pollakiurie (fréquence augmentée, faible volume)
- Polyurie (plus de 3 L/jour)
- Anurie
- Oligurie (diurèse < 500 mL/24 h)
- Impériosité
- Rétention d'urine
Signes fonctionnels :
- Brûlures mictionnelles
- Hématurie
- Pyurie
- Odeur
- Démangeaisons

# Certificats médicaux

- Antécédents familiaux (infarctus, mort subite, AVC)
- Palpitations
- Douleurs thoraciques
- Essoufflement inapproprié
- Malaises
- Activité physique habituellement sans problème [Oui : - activité physique habituelle sans problème | Non : - activité physique limitée | NR :]
`;
