/**
 * @file loadSelfTests.js
 * @description Point d'entrée unique des auto-tests côté service worker (une seule ligne dans l'importScripts de
 * background.js). Pour ajouter un fichier de test, l'ajouter ci-dessous : selfTests.js (le moteur) doit rester en premier.
 * Les chemins sont relatifs à src/ (dossier de background.js), pas à ce fichier.
 */
importScripts(
    'tests/selfTests.js',
    'tests/settingsTest.js',
    'tests/manifestPathsTest.js'
);
