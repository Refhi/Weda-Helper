/**
 * @file headlessSetup.js
 * @description Configuration spécifique pour un setup headless.
 * Gère le contournement de la page de mise à jour de Chrome
 * pour un poste dédié à l'importation automatique des HPRIM.
 * 
 * @requires tweaks.js (addTweak)
 * @requires optionalPermissions.js (closeCurrentTab)
 */
addTweak('/AccueilUserMessageForm.aspx', 'headLessSetup', function () {
    // Appuie sur le bouton <input type="submit" name="ButtonValider" value="Accéder à WEDA" id="ButtonValider" class="button valid" style="width:130px;">
    waitForElement({
        selector: '#ButtonValider',
        triggerOnInit: true,
        callback: function (elements) {
            elements[0].click();
            console.log('Button clicked on AccueilUserMessageForm page');
        }
    });
});