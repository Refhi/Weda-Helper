/**
 * @file settingsTest.js
 * @description Auto-test : les paramètres avancés (advancedDefaultSettings) sont valides (nom, type, description et valeur par
 * défaut présents), via validateSettings (@see background/settings/settingsValidation.js).
 *
 * @requires selfTests.js (registerSelfTest)
 */

registerSelfTest('Validité des paramètres (settingsDefinitions)', () => validateSettings(advancedDefaultSettings));
