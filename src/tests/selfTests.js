/**
 * @file selfTests.js
 * @description Moteur d'auto-tests de l'extension, exécutés dans le service worker (background) : chaque test vérifie
 * une cohérence du projet (paramètres valides, fichiers du manifest présents...). Les tests sont lancés à chaque démarrage du
 * service worker et leur résultat est stocké dans chrome.storage.local (clé `selfTestResults`), d'où les pages Weda le lisent
 * pour afficher une pastille verte ou rouge (@see selfTestsIndicator.js, appelé par features/accueil.js).
 *
 * Pour ajouter un test : appeler `registerSelfTest(nom, fonction)` dans un fichier de src/tests/ chargé par background.js.
 * La fonction (éventuellement async) renvoie la liste des erreurs détectées (tableau vide = test réussi).
 *
 * @exports registerSelfTest - Enregistre un test
 * @exports runSelfTests - Exécute tous les tests (résultat mémorisé jusqu'au redémarrage du service worker)
 * @exports SELF_TEST_RESULTS_KEY - Clé de chrome.storage.local où est stocké le résultat : { date, results: [{name, errors}] }
 */

/** Clé de chrome.storage.local (lisible depuis les content scripts, contrairement à chrome.storage.session). */
const SELF_TEST_RESULTS_KEY = 'selfTestResults';

const selfTests = [];
let selfTestResultsPromise = null;

/**
 * Enregistre un auto-test.
 * @param {string} name - Libellé affiché en cas d'échec
 * @param {() => string[] | Promise<string[]>} testFunction - Renvoie les erreurs détectées (vide si tout va bien)
 */
function registerSelfTest(name, testFunction) {
    selfTests.push({ name, testFunction });
}

/**
 * Exécute tous les tests enregistrés. Un test qui lève une exception est considéré comme échoué.
 * @returns {Promise<Array<{name: string, errors: string[]}>>} Un résultat par test, `errors` vide si réussi.
 */
function runSelfTests() {
    if (!selfTestResultsPromise) {
        selfTestResultsPromise = Promise.all(selfTests.map(async ({ name, testFunction }) => {
            try {
                return { name, errors: await testFunction() };
            } catch (error) {
                return { name, errors: [`Exception pendant le test : ${error.message}`] };
            }
        })).then(results => {
            const failures = results.filter(result => result.errors.length > 0);
            if (failures.length > 0) console.error('[selfTests] Tests en échec :', failures);
            else console.log(`[selfTests] ${results.length} tests réussis.`);
            return results;
        });
    }
    return selfTestResultsPromise;
}

// Les fichiers de test sont chargés après ce moteur mais de façon synchrone : à ce stade, tous sont enregistrés
// (importScripts ne rend la main qu'une fois tous les scripts exécutés), il suffit donc de différer d'un tick.
setTimeout(async () => {
    const results = await runSelfTests();
    await chrome.storage.local.set({ [SELF_TEST_RESULTS_KEY]: { date: Date.now(), results } });
}, 0);
