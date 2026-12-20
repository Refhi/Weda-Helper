/**
 * @file selfTestsIndicator.js
 * @description Pastille reflétant le résultat des auto-tests (@see selfTests.js), lu dans chrome.storage.local : rouge si au
 * moins un test a échoué, verte si tous ont réussi. Au survol, un panneau d'information liste les tests (en échec avec leurs
 * erreurs, ou réussis). La pastille est déplaçable ; sa position est mémorisée (@see floatingPanelLayout.js).
 * Appelée par un addTweak de features/accueil.js : elle ne s'exécute qu'une fois Weda chargé.
 *
 * @exports showSelfTestsIndicator - Affiche la pastille (sans effet si elle l'est déjà ou si les résultats sont absents)
 *
 * @requires hoverInfoPanel.js (attachHoverInfo)
 * @requires floatingPanelLayout.js (attachPersistentFloatingPanel)
 */

const SELF_TESTS_INDICATOR_ID = 'wedaHelper-selftests-indicator';

async function showSelfTestsIndicator() {
    if (document.getElementById(SELF_TESTS_INDICATOR_ID)) return;
    // Clé dupliquée de SELF_TEST_RESULTS_KEY (selfTests.js, qui n'existe que dans le service worker)
    const { selfTestResults } = await chrome.storage.local.get('selfTestResults');
    const results = selfTestResults?.results;
    if (!results?.length) {
        console.warn('[selfTestsIndicator] Aucun résultat d\'auto-test en stockage.');
        return;
    }
    const failures = results.filter(result => result.errors.length > 0);
    const success = failures.length === 0;
    if (!success) console.warn(`[selfTestsIndicator] ${failures.length} auto-test(s) en échec :`, failures);

    const dot = document.createElement('div');
    dot.id = SELF_TESTS_INDICATOR_ID;
    Object.assign(dot.style, {
        position: 'fixed', left: '8px', bottom: '8px', width: '28px', height: '28px', borderRadius: '50%',
        background: success ? '#2e7d32' : '#d32f2f', border: '2px solid #fff', boxShadow: '0 0 4px rgba(0,0,0,.5)', cursor: 'help', zIndex: 2147483000
    });
    document.body.appendChild(dot);
    attachPersistentFloatingPanel(dot, { id: SELF_TESTS_INDICATOR_ID, suppressClickOnDrag: true, dragHandle: dot });
    attachHoverInfo(dot, {
        placement: 'top-right',
        content: success
            ? `Weda-Helper : ${results.length} auto-tests réussis\n\n` + results.map(result => `✓ ${result.name}`).join('\n')
            : 'Weda-Helper : auto-tests en échec\n\n' + failures.map(failure =>
                `✗ ${failure.name}\n${failure.errors.map(error => '   - ' + error).join('\n')}`).join('\n\n')
    });
    console.log(`[selfTestsIndicator] Pastille ${success ? 'verte' : 'rouge'} affichée (${results.length} tests).`);
}
