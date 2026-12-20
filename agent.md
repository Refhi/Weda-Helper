# Guide Agent - Weda Helper

*Guide complet pour les agents (Claude) travaillant sur Weda-Helper*

## 🎯 Vue d'ensemble du projet

**Weda-Helper** est une extension Chrome qui automatise et facilite les tâches quotidiennes sur **Weda** (un logiciel médical français). Développée par et pour des médecins, l'extension fournit des raccourcis clavier, des automatismes, et des améliorations UX pour gagner du temps.

- **Type** : Extension Chrome (Manifest V3), cf. manifest.json
- **Langage** : JavaScript (ES6+)

### Points clés
- Aucune destruction/modification sans validation utilisateur explicite
- Les données restent sous le contrôle de l'utilisateur (IA locale de préférence)

---

## 📁 Structure du projet

```
manifest.json          Liste (et ordre !) des scripts chargés ; tout fichier ajouté, renommé ou déplacé doit y être mis à jour
src/background.js     Service worker : charge background/ et tests/ via importScripts
src/background/       Handlers du service worker (onglets, permissions, offscreen, Heidi, ameli)
  settings/           Options par défaut (settingsDefinitions.js), raccourcis, dictionnaires par défaut
src/features/         Une fonctionnalité par page Weda (agenda, courrier, prescription...)
  fse/                Feuille de soins : fse, fseAutoscor, fseCommon, fseCotationHelper, fseHistory, fseVtt
  alertes/            Alertes ATCD et alertes de dates
  consultation/       Page de consultation et piano d'observation
  pdf/                Imports : PDF Parser, upload, boucle d'import, analyse de biologie, recherche patient
src/offscreen/        Document offpage qui héberge le moteur du chat IA
src/ui/               Popup, page d'options, viewer markdown, tooltips
src/tests/            Auto-tests (voir « Auto-tests » plus bas)
src/utils/            Utilitaires partagés
  ai/                 Chat IA, appels au modèle, outils (tool calling)
  data/               dataScrapper (lecture des données Weda) et dataInserters (écriture)
  dom/                domHelpers, domObserver (waitForElement...), iframeHelpers
  options/            storage (getOption), configs, optionUpdater, permissions optionnelles
  panels/             notifications, hoverInfoPanel (bulles d'info), floatingPanelLayout
  quickAccess/        Navigation rapide par raccourcis
FW_scripts/           « Fonctions Weda » injectées dans la page (accès à window.weda)
lib/                  Dépendances tierces (ne pas modifier)
resources/            Ressources chargées à l'exécution (base CIM-10)
docs/, Images/        Documentation et captures
```

Chaque fichier JS/HTML commence par un en-tête `/** @file ... @description ... */` (et, selon le cas, `@exports` / `@requires`) : lire les ~20 premières lignes d'un fichier suffit à savoir à quoi il sert. Tout nouveau fichier doit en avoir un, et un fichier déplacé doit voir ses références mises à jour.

**Conventions de nommage** : fichiers en camelCase (`domObserver.js`).

---

## 🔑 Concept central : `addTweak()`

La fonction `addTweak()` est le **cœur du système**. Elle:
1. Vérifie si l'URL correspond à un pattern spécifique
2. Vérifie si une option est activée par l'utilisateur
3. Exécute une fonction de callback si les conditions sont remplies

### Syntaxe

```javascript
addTweak(path, option, callback)
```

#### Paramètres

| Paramètre | Type | Description |
|-----------|------|-------------|
| `path` | `string \| string[]` | Chemin(s) URL (relatif à baseUrl). `'*'` = toutes les pages |
| `option` | `string \| array` | Nom de l'option ou tableau `[{option, callback}]` |
| `callback` | `function` | Fonction à exécuter si l'option est active |

### Cas d'usage simples

#### Cas 1 : Une fonctionnalité sur une page spécifique

```javascript
addTweak('/FolderGestion/RecetteForm.aspx', 'TweakRecetteForm', function () {
  console.log('Afficher la recette du jour');
  // Code du tweak ici
});
```

#### Cas 2 : Plusieurs options/callbacks sur une même page

```javascript
addTweak('/FolderConsultation/Consultation.aspx', [
  {
    option: 'HistoriqueAuto',
    callback: function () {
      console.log('Ouvrir historique automatiquement');
    }
  },
  {
    option: 'TabNavigation',
    callback: function () {
      console.log('Modifier navigation Tab/Shift+Tab');
    }
  }
]);
```

#### Cas 3 : Plusieurs pages pour une même fonctionnalité

```javascript
addTweak([
  '/FolderConsultation/Consultation.aspx',
  '/FolderCourrier/Courrier.aspx',
  '/FolderCertificate/Certificate.aspx'
], 'HistoriqueAuto', function () {
  afficherHistorique();
});
```

#### Cas 4 : Option négative (fonction si option DÉSACTIVÉE)

```javascript
addTweak('/FolderConsultation/Consultation.aspx', '!AutoSave', function () {
  console.log('AutoSave est désactivé → ne pas sauvegarder');
});
```

#### Cas 5 : Callback obligatoire (sans vérification d'option)

```javascript
addTweak('*', '*AutoSave', function () {
  console.log('Code qui s\'exécute sur toutes les pages sans vérification');
});
```

### Points importants

- **Attente Weda** : `addTweak()` attend automatiquement que Weda soit chargé via `waitForWeda()`
- **Constantes** : Éviter les constantes globales.
- **Reçoit la valeur** : Le callback reçoit la valeur de l'option : `function (optionValue) { ... }`
- **Logs** : Chaque activation est loggée (cf. console browser)

---

## 🛠️ Comment ajouter une nouvelle option

### Étape 1 : Déclarer l'option dans `src/background/settings/settingsDefinitions.js`

L'option est ajoutée dans la catégorie (`advancedDefaultSettings`) qui convient. Elle sert à la fois de valeur par défaut et de définition de la page d'options (générée automatiquement).

```javascript
{
    "name": "MonNouvelleOption",
    "type": TYPE_BOOL,            // TYPE_BOOL, TYPE_TEXT, TYPE_SMALLTEXT, TYPE_SELECT, TYPE_JSON...
    "description": "Ce que fait l'option, affiché dans la page d'options.",
    "longDescription": "Facultatif : détail affiché au survol du point d'exclamation.",
    "default": true
}
```

Les propriétés `name`, `type`, `description` et `default` sont vérifiées au démarrage par un auto-test (voir plus bas).

### Étape 2 : Implémenter le tweak dans la feature correspondante

**Exemple** : Ajouter une option dans `consultation.js`

```javascript
// src/features/consultation/consultation.js

addTweak('/FolderConsultation/Consultation.aspx', 'MonNouvelleOption', function () {
  console.log('[MonNouvelleOption] Activation du tweak');
  
  // Code de la fonctionnalité
  montreFonctionnalite();
});

function montreFonctionnalite() {
  // Implémentation ici
}
```

### Étape 3 : Interface des options

Rien à faire : `src/ui/options.js` génère la page d'options à partir de `settingsDefinitions.js`.

### Exemple complet

```javascript
// Activation simple
addTweak('/FolderConsultation/Consultation.aspx', 'AfficherBMI', function () {
  afficherBMI();
});

function afficherBMI() {
  const poids = document.querySelector('[data-poids]');
  const taille = document.querySelector('[data-taille]');
  
  if (poids && taille) {
    const bmi = (poids.value / (taille.value * taille.value)) * 10000;
    console.log(`BMI: ${bmi.toFixed(1)}`);
  }
}
```

---

## 📚 Utilitaires essentiels

Lire l'en-tête (`@exports`) du fichier pour la liste complète.

### 1. **Storage & Options** (`utils/options/storage.js`)

```javascript
// Récupérer une option (callback)
getOption('MonOption', function (value) { console.log(value); });

// Plusieurs options à la fois
getOption(['Opt1', 'Opt2'], function (values) { console.log(values); });

// Version Promise
const valeur = await getOptionPromise('MonOption');
```

### 2. **DOM Observer** (`utils/dom/domObserver.js`)

```javascript
// Attendre un élément
waitForElement({
  selector: '#monElement',
  callback: function (elements) { elements[0].addEventListener('click', () => console.log('Cliqué')); }
});

// Attendre que Weda soit chargé
await waitForWeda({ logWait: 'MonOption' });

// Agir une fois les mutations du DOM terminées
afterMutations({ delay: 100, callback: () => console.log('Mutations terminées') });

// Observer la disparition d'un élément
observeDisappearance(element, () => console.log('Élément disparu'));
```

### 3. **Date/Heure** (`utils/dateTimeHelpers.js`)

```javascript
await sleep(500);                 // délai asynchrone
convertDate('0512');              // date tronquée → date complète au format JJ/MM/AAAA
```

### 4. **DOM Helpers** (`utils/dom/domHelpers.js`)

```javascript
// Clic sur un élément que la CSP empêche de cliquer depuis le content script
clicCSPLockedElement('#monBouton');
clickElementByOnclick("valeur de l'attribut onclick");
getConnectedDoctorName();
```

### 5. **Données patient** (`utils/data/`)

```javascript
// Lire des données de l'historique patient (mises en cache par patient)
const data = await recoverData({ categories: ["consultations", "etatCivil"], fullPage: true });

// Écrire dans Weda via un point d'entrée unique
await insertData('toConsultation', { /* données propres à la cible */ });
```

### 6. **Interface** (`utils/panels/`)

```javascript
sendWedaNotif({ message: "Fait !", icon: "home", type: "success" });   // notification Weda
attachHoverInfo(element, { content: "Texte affiché au survol", placement: "bottom" });  // bulle d'information
recordMetrics({ clicks: 1, drags: 0, keyStrokes: 0 });                  // clics économisés (statistiques)
```

---

## 🎨 Bonnes pratiques de code

### ✅ À faire

1. **Utiliser `addTweak()` pour tout**
   ```javascript
   addTweak('/path', 'MonOption', function () {
     faireQuelquechose();
   });
   ```

2. **Nommer clairement les variables et fonctions**
   ```javascript
   // ✅ Bon
   const patientsWithDiabetes = filterPatients('diabète');
   
   // ❌ Mauvais
   const pts = filterPatients('diabète');
   ```

3. **Utiliser les utilitaires existants**
   ```javascript
   // ✅ Bon - utilise waitForElement
   waitForElement('#prescription-button', function (btn) {
     btn.addEventListener('click', handlePrescription);
   });
   
   // ❌ Mauvais - polling manual
   const btn = setInterval(() => {
     if (document.querySelector('#prescription-button')) {
       // ...
     }
   }, 100);
   ```

4. **Préférer les doubles quotes**
   ```javascript
   const message = "Bienvenue";  // ✅
   const message = 'Bienvenue'; // ❌
   ```

5. **Logs lisibles et préfixés**
   ```javascript
   console.log("[MonFeature] Action effectuée");
   console.log("[MonFeature] Erreur:", error);
   ```

6. **Permissions optionnelles** (préférer dans `optional_permissions`)
   ```json
   "optional_permissions": [
     "tabs",
     "scripting"
   ]
   ```

### ❌ À éviter

1. **Code trop long ou imbriqué** → Découper en fonctions
2. **Global scope pollution** → Utiliser des IIFE ou des namespaces
3. **DOM queries répétées** → Mettre en cache les références
4. **SetTimeout/polling** → Préférer observers et events
5. **Permissions trop larges** → Minimiser à ce qui est nécessaire
6. **Essentialiser le code** → rester KISS
7. Une fonctionnalité de + de 30 lignes = un fichier.js dédié.
8. Privilégier le stockage temporaire : variable => éventuellement sessionStorage => éventuellement chrome local storage.

---

## 🔄 Workflow de contribution

### 1. Créer une issue/PR liée

```bash
# Exemple
# Issue #763: Ajouter surveillance auto des bios entrantes
# PR liée: Référence #763 dans la PR
```

### 2. Implémenter en suivant CONTRIBUTING.md

- Créer une branche `feature/xxx` ou `fix/xxx`
- Code propre avec double quotes
- Utiliser `addTweak()` maximalement
- Tester la fonctionnalité manuellement sur Weda

### 3. Commits clairs

```bash
git commit -m "Ajouter surveillance auto des bios entrantes

- Vérifier l'historique des bios entrantes
- Afficher une alerte si nouvelle bio
- Intégré avec addTweak

Fixes #763"
```

### 4. PR et revue

- Inclure un changelog dans la PR
- Être prêt aux retours
- Tests manuels validés

---

## 🧪 Tester la fonctionnalité

### Local

1. **Charger l'extension en dev mode**
   - `chrome://extensions`
   - Activer "Mode développeur"
   - "Charger l'extension non empaquetée" → `/home/refhi/Documents/gitSync/Weda-Helper`

2. **Accéder à Weda**
   - https://secure.weda.fr/

3. **Ouvrir la console** (F12)
   - Les logs `[addTweak]` confirmez l'activation
   - Les logs `[MonFeature]` vérifiez le fonctionnement

4. **Options de l'extension**
   - Clic droit sur l'icône → Options
   - Vérifier que l'option est bien présente et active

---

## 🧪 Auto-tests

Les auto-tests vérifient la cohérence du projet à chaque démarrage du service worker, dans `src/tests/`. Leur résultat est stocké dans `chrome.storage.local` (clé `selfTestResults`) et lu par les pages Weda, le service worker n'étant pas une page :

| Fichier | Rôle |
|---------|------|
| `loadSelfTests.js` | Point d'entrée unique (une ligne dans l'`importScripts` de `background.js`) : importe le moteur et tous les fichiers de test |
| `selfTests.js` | Moteur : `registerSelfTest(nom, fonction)` et `runSelfTests()` |
| `settingsTest.js` | Les paramètres de `settingsDefinitions.js` sont valides (`validateSettings`) |
| `manifestPathsTest.js` | Les fichiers cités par `manifest.json`, les `importScripts` de `background.js` et de `loadSelfTests.js` et les `<script src>` des pages HTML existent |
| `selfTestsIndicator.js` | Content script (`showSelfTestsIndicator`) : affiche sur Weda une pastille déplaçable en bas à gauche, **rouge** si un test échoue, **verte** si tout réussit ; le survol liste les tests et leurs erreurs. Appelé par un `addTweak` de `features/accueil.js`, uniquement si l'option `selfTestsIndicator` (désactivée par défaut) est cochée |

Pour ajouter un test : créer un fichier dans `src/tests/`, y appeler `registerSelfTest('Libellé', () => [...erreurs])` (liste vide = test réussi, fonction async possible), puis l'ajouter à l'`importScripts` de `src/tests/loadSelfTests.js`.

**Après tout renommage, déplacement ou ajout de fichier** : recharger l'extension et vérifier (option `selfTestsIndicator` cochée) que la pastille de Weda est verte (et lire `[selfTests]` dans la console du service worker).

---

## 🐛 Debugging

### Logs de base

```javascript
// Dans addTweak - voir si ça s'active
console.log("[MonFeature] Activé");

// Dans le callback
function maFonction() {
  console.log("[MonFeature] maFonction appelée");
  console.log("[MonFeature] element:", element);
}
```

### Vérifier l'URL

```javascript
// Si le tweak ne s'active pas, vérifier l'URL
console.log(window.location.href);
// → Doit commencer par https://secure.weda.fr/FolderConsultation/Consultation.aspx
```

### Vérifier l'option

```javascript
// Depuis la console du browser
chrome.storage.local.get(null, (all) => console.log(all));
// Vérifier que 'MonOption' existe et vaut true
```

### Vérifier waitForWeda

```javascript
// Si waitForWeda timeout, Weda n'est pas chargé
// Vérifier qu'on est bien sur secure.weda.fr
// Vérifier qu'une page de Weda a chargé (pas une 404)
```

---

## 📝 Exemple complet d'une feature

**Objectif** : Ajouter une option "AfficherDateLastVSM" pour afficher la date du dernier VSM dans les antécédents.

### 1. `src/background/settings/settingsDefinitions.js`
```javascript
{
  "name": "AfficherDateLastVSM",
  "type": TYPE_BOOL,
  "description": "Affiche la date du dernier VSM dans les antécédents.",
  "default": true
}
```

### 2. `src/features/antecedent.js` (ou le fichier de la page concernée)
```javascript
// À la fin du fichier
addTweak('/FolderAntecedent/Antecedent.aspx', 'AfficherDateLastVSM', function () {
  afficherDateLastVSM();
});

function afficherDateLastVSM() {
  console.log("[AfficherDateLastVSM] Activation");
  
  waitForElement('.vsmHistory', function (vsmHistory) {
    // vsmHistory contient "Dernier VSM: 2026-01-15"
    const dateText = vsmHistory.textContent;
    const dateMatch = dateText.match(/(\d{4}-\d{2}-\d{2})/);
    
    if (dateMatch) {
      const date = dateMatch[1];
      const badge = document.createElement('span');
      badge.className = 'vsm-badge';
      badge.textContent = `📅 ${date}`;
      badge.style.cssText = 'background: #e0e0e0; padding: 4px 8px; border-radius: 3px; margin-left: 8px;';
      
      vsmHistory.appendChild(badge);
      console.log("[AfficherDateLastVSM] Badge ajouté: " + date);
    }
  });
}
```

### 3. Test
- Charger l'extension en dev mode
- Aller dans antécédents d'un patient
- Vérifier que le badge apparaît
- Désactiver l'option → le badge disparaît
- Logs console : `[AfficherDateLastVSM] Activation` ✅

---

## 🚀 Ressources et liens

| Ressource | Lien |
|-----------|------|
| **GitHub du projet** | https://github.com/Refhi/Weda-Helper |
| **CONTRIBUTING** | Voir CONTRIBUTING.md |
| **Changelog** | Voir CHANGELOG.md |
| **Documentation IA** | Voir docs/IA-distante-wiki.md |
| **Communauté Weda** | https://communaute.weda.fr/ |

---

## 🎓 Checklist pour les agents

Avant de toucher du code :

- [ ] Lire ce guide `agent.md` (vous êtes ici ✅)
- [ ] Lire `CONTRIBUTING.md` pour la philosophie
- [ ] Lire `README.md` pour comprendre les features
- [ ] Localiser le fichier feature ou util concerné
- [ ] Vérifier l'URL cible pour le tweak
- [ ] Vérifier qu'une option existe (ou la créer dans `src/background/settings/settingsDefinitions.js`)
- [ ] Utiliser `waitForElement()` ou `afterMutations()` si besoin d'attendre le DOM
- [ ] Préférer les utilitaires existants dans `utils/`
- [ ] Tester localement avant de soumettre (pastille d'auto-test verte sur Weda, option `selfTestsIndicator` cochée)
- [ ] Logs préfixés `[MonFeature]` dans la console

---

## 📞 Questions fréquentes

**Q: Dois-je créer une nouvelle option pour chaque fonction?**  
A: Oui, pour permettre à l'utilisateur de contrôler chaque fonctionnalité. Une option = un comportement optionnel.

**Q: Comment appeler une fonction d'un autre fichier?**  
A: Les fonctions doivent être déclarées dans le scope global (ne pas les enfermer dans une IIFE). Elles seront accessibles après que tous les scripts content soient chargés (voir manifest.json).

**Q: Quelle est la différence entre `addTweak()` et `waitForElement()`?**  
A: `addTweak()` gère le matching d'URL + l'option utilisateur. `waitForElement()` attend juste qu'un élément existe. Utilisez les deux ensemble.

**Q: Comment tester une option spécifique?**  
A: Dans la console du browser:
```javascript
chrome.storage.local.set({ 'MonOption': false }, () => {
  window.location.reload();
});
```


*Dernière mise à jour : 2026-12-20*
