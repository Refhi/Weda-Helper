/**
 * @file fse_common.js
 * @description Utilitaires partagés par les pages de facturation (/vitalzen/fse.aspx et /vtt/fse.aspx) :
 * patientAgeInFSE, patientAgeInDaysAndMonthsInFSE, estMTdeclareOuReferent, tpesender.
 *
 * @requires storage.js (getOptionPromise)
 * @requires companionLink.js (sendtpeinstruction)
 */

/**
 * Calcule et retourne l'âge du patient depuis la FSE.
 * Extrait la date de naissance de l'interface et calcule l'âge en années.
 * 
 * @returns {number|null} - Âge du patient en années, ou null si indisponible
 */
function patientAgeInFSE() {
    // Étape 1: Sélectionner le span et extraire la date de naissance du title
    let spanWithTitle = document.querySelector('#LabelInfoPatientNom > span > span:last-child');
    let title = spanWithTitle.getAttribute('title');
    let birthDateString = title.match(/(\d{2}\/\d{2}\/\d{4})/)[0];

    // Étape 2: Convertir la chaîne de date en un objet Date
    let birthDateParts = birthDateString.split('/');
    let birthDate = new Date(birthDateParts[2], birthDateParts[1] - 1, birthDateParts[0]);

    // Étape 3: Calculer l'âge
    let today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    let m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
    }

    console.log('Age du patient :', age, 'ans');

    // Étape 4: Retourner l'âge
    return age;
}

/**
 * Âge du patient en jours et en mois révolus, pour les nourrissons.
 * @returns {{days: number, months: number}}
 */
function patientAgeInDaysAndMonthsInFSE() {
    const title = document.querySelector('#LabelInfoPatientNom > span > span:last-child').getAttribute('title');
    const [day, month, year] = title.match(/(\d{2}\/\d{2}\/\d{4})/)[0].split('/').map(Number);
    const birthDate = new Date(year, month - 1, day);
    const today = new Date();
    let months = (today.getFullYear() - birthDate.getFullYear()) * 12 + today.getMonth() - birthDate.getMonth();
    if (today.getDate() < birthDate.getDate()) months--;
    const days = Math.floor((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - birthDate) / 86400000);
    return { days, months };
}

/**
 * Vérifie si l'utilisateur connecté est le médecin traitant déclaré ou le référent.
 * 
 * @param {string} userName - Nom de l'utilisateur connecté
 * @returns {boolean} - True si MT déclaré ou référent, false sinon
 */
function estMTdeclareOuReferent(userName) {
    // Recherche dans les éléments .ng-star-inserted si le nom du MT est présent en text
    let elements = document.querySelectorAll('.ng-star-inserted');
    for (let i = 0; i < elements.length; i++) {
        if (elements[i].textContent.includes(userName)) {
            return true;
        }
    }
    return false;
}

/**
 * Envoie automatiquement le montant au TPE après sécurisationou facturation FSE.
 * Surveille les boutons de sécurisation et facturation pour déclencher l'envoi TPE.
 */
async function tpesender() {
    // Sans le sélecteur de mode de règlement (interface VTT), on ne peut pas filtrer : on envoie
    let modeReglement = document.querySelector("vz-facturation select")?.value;
    let TPEOnlyForCB = await getOptionPromise('TPEOnlyForCB');
    if (TPEOnlyForCB && modeReglement && modeReglement != "CB") {
        return;
    }
    console.log('tpe_sender activé');
    var montantElement = document.querySelector('input[placeholder="Montant"]');
    if (!montantElement) {
        console.warn('tpe_sender : champ Montant introuvable, rien envoyé au TPE');
        return;
    }
    // extraire le montant de l'élément
    var amount = montantElement.value;
    // retirer la virgule de amount
    amount = amount.replace(/\./g, '');
    console.log('amount', amount);
    sendtpeinstruction(amount);
}
