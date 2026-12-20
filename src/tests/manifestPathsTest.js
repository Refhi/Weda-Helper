/**
 * @file manifestPathsTest.js
 * @description Auto-test : tous les fichiers référencés existent bien dans l'extension. Contrôle :
 * - le manifest.json (content scripts, service worker, popup, page d'options) ;
 * - les `importScripts` de background.js et de tests/loadSelfTests.js ;
 * - les balises `<script src>` des pages HTML de l'extension.
 * Détecte typiquement un fichier renommé ou déplacé sans que ses références soient mises à jour.
 *
 * @requires selfTests.js (registerSelfTest)
 */

// Pages HTML de l'extension non déclarées dans le manifest (ouvertes par leur URL, ex. chrome.offscreen.createDocument)
const SELF_TEST_EXTRA_HTML_PAGES = ['src/offscreen/offscreen.html', 'src/ui/markdownViewer.html'];

/** Lit un fichier de l'extension (null s'il est introuvable). */
async function readExtensionFile(path) {
    try {
        const response = await fetch(chrome.runtime.getURL(path));
        return response.ok ? await response.text() : null;
    } catch (error) {
        return null;
    }
}

/** Résout un chemin relatif (ex. "../utils/a.js") par rapport au dossier d'un fichier de l'extension. */
function resolveExtensionPath(fromFile, relativePath) {
    return new URL(relativePath, 'https://extension/' + fromFile).pathname.slice(1);
}

registerSelfTest('Fichiers référencés présents (manifest, background, pages HTML)', async () => {
    const manifest = chrome.runtime.getManifest();
    const errors = [];
    const checks = []; // { path, origin }

    const addCheck = (path, origin) => checks.push({ path, origin });
    manifest.content_scripts?.forEach(contentScript => {
        [...(contentScript.js || []), ...(contentScript.css || [])].forEach(path => addCheck(path, 'manifest.json (content_scripts)'));
    });
    [manifest.background?.service_worker, manifest.action?.default_popup, manifest.options_page]
        .filter(Boolean).forEach(path => addCheck(path, 'manifest.json'));
    manifest.web_accessible_resources?.forEach(entry => {
        entry.resources.filter(path => !path.includes('*')).forEach(path => addCheck(path, 'manifest.json (web_accessible_resources)'));
    });

    // importScripts (background.js et loadSelfTests.js) : chemins relatifs à src/ (dossier du service worker)
    for (const sourceFile of [manifest.background.service_worker, 'src/tests/loadSelfTests.js']) {
        const source = await readExtensionFile(sourceFile);
        if (source === null) {
            errors.push(`Fichier introuvable : ${sourceFile}`);
            continue;
        }
        const importScriptsCall = source.match(/importScripts\(([^)]*)\)/s);
        [...(importScriptsCall?.[1].matchAll(/['"]([^'"]+)['"]/g) || [])]
            .forEach(match => addCheck('src/' + match[1], `${sourceFile.split('/').pop()} (importScripts)`));
    }

    // Pages HTML : balises <script src>
    const htmlPages = [manifest.action?.default_popup, manifest.options_page, ...SELF_TEST_EXTRA_HTML_PAGES].filter(Boolean);
    for (const page of new Set(htmlPages)) {
        const html = await readExtensionFile(page);
        if (html === null) continue; // l'erreur "introuvable" est signalée par la vérification de la page elle-même
        for (const match of html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)) {
            if (/^https?:/.test(match[1])) continue;
            addCheck(resolveExtensionPath(page, match[1]), page);
        }
    }
    SELF_TEST_EXTRA_HTML_PAGES.forEach(path => addCheck(path, 'liste SELF_TEST_EXTRA_HTML_PAGES'));

    const uniqueChecks = [...new Map(checks.map(check => [check.path + '|' + check.origin, check])).values()];
    const contents = await Promise.all(uniqueChecks.map(check => readExtensionFile(check.path)));
    uniqueChecks.forEach((check, index) => {
        if (contents[index] === null) errors.push(`Fichier introuvable : ${check.path} (référencé par ${check.origin})`);
    });
    return errors;
});
