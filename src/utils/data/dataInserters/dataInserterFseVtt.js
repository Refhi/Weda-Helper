/**
 * @file dataInserterFseVtt.js
 * @description Remplacement des cotations par des cotations personnalisées dans la page de facturation /vtt/fse.aspx (liste d'actes Angular).
 * Les cotations existantes sont écrasées ligne par ligne, les résiduelles supprimées. Chaque acte validé sur la ligne vide
 * fait apparaître une nouvelle ligne : les cotations sont donc saisies une à une, en attendant la ligne suivante
 * (ex. "VG+MD+9IK" = 3 tours).
 * Enregistré comme cible 'toFseVttCotations' de dataInserter.js (@see INSERT_TARGETS) ; un panneau de test est
 * proposé via l'option boutonTestCotationsVtt.
 *
 * @requires tweaks.js (addTweak)
 * @requires dateTimeHelpers.js (sleep)
 * @requires floatingPanelLayout.js (createFloatingWindow, closeFloatingWindow)
 * @requires dataScrapper.js (addTestButton)
 */

const FseVttSelectors = {
    // Une ligne par acte ; la dernière est la ligne vide où saisir la cotation suivante
    ligne: 'tr[vtt-acte]',
    // Champ de saisie du code de l'acte (cotation) dans une ligne
    champActe: 'td.acteCell input[matinput]',
    // Icône (mat-icon "cancel") qui supprime la ligne ; elle ouvre une boîte de confirmation
    iconeSupprimer: 'mat-icon',
    // Bouton "Confirmer" de la boîte de dialogue de suppression d'un acte
    confirmerSuppression: 'mat-dialog-container .targetValider',
};

const FSE_VTT_PATH = '/vtt/fse.aspx';

/**
 * Découpe une saisie "VG+MD+9IK" en liste de codes (espaces ignorés, codes vides écartés).
 * @param {string|string[]} cotations
 * @returns {string[]}
 */
function parseCotationsFseVtt(cotations) {
    const liste = Array.isArray(cotations) ? cotations : String(cotations || '').split('+');
    return liste.map(code => String(code).trim()).filter(Boolean);
}

function lignesActesVtt() {
    return Array.from(document.querySelectorAll(FseVttSelectors.ligne));
}

/** Dernière ligne d'actes si son champ de cotation est vide (prête à être remplie), sinon null. */
function ligneActeVideVtt() {
    const derniere = lignesActesVtt().at(-1);
    const champ = derniere?.querySelector(FseVttSelectors.champActe);
    return champ && !champ.value.trim() ? derniere : null;
}

/** Lignes d'actes dont le champ de cotation est rempli (la ligne vide finale est exclue). */
function lignesRempliesVtt() {
    return lignesActesVtt().filter(ligne => ligne.querySelector(FseVttSelectors.champActe)?.value.trim());
}

/** Attend (par interrogation régulière) qu'une condition soit remplie ; renvoie sa valeur, ou null après le délai. */
async function attendreVtt(condition, timeoutMs = 8000, intervalMs = 100) {
    const debut = Date.now();
    while (Date.now() - debut < timeoutMs) {
        const valeur = condition();
        if (valeur) return valeur;
        await sleep(intervalMs);
    }
    return null;
}

/**
 * Saisit un code dans le champ (valeur écrite via le setter natif pour qu'Angular voie le changement) puis le valide
 * comme le ferait l'utilisateur : touche Entrée, puis perte du focus.
 */
function saisirEtValiderActeVtt(champ, code) {
    champ.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(champ, code);
    champ.dispatchEvent(new Event('input', { bubbles: true }));
    const touche = type => champ.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    touche('keydown');
    touche('keypress');
    touche('keyup');
    champ.dispatchEvent(new Event('change', { bubbles: true }));
    champ.blur();
}

/**
 * Supprime une ligne d'acte : clic sur son icône de suppression, puis sur « Confirmer » dans la boîte de dialogue.
 * @returns {Promise<boolean>} true si la ligne a disparu
 */
async function supprimerLigneActeVtt(ligne, timeoutMs) {
    const nbLignes = lignesActesVtt().length;
    const icone = Array.from(ligne.querySelectorAll(FseVttSelectors.iconeSupprimer)).find(i => i.textContent.trim() === 'cancel');
    if (!icone) return false;
    icone.click();
    const confirmer = await attendreVtt(() => document.querySelector(FseVttSelectors.confirmerSuppression), timeoutMs);
    if (!confirmer) return false;
    confirmer.click();
    return Boolean(await attendreVtt(() => lignesActesVtt().length < nbLignes, timeoutMs));
}

/**
 * Remplace les cotations de la FSE par celles fournies : la cotation 1 écrase celle de la ligne 1, la 2 celle de la ligne 2,
 * etc. Quand il n'y a plus de ligne remplie, on remplit la ligne vide finale, et on attend la nouvelle ligne vide qu'un acte
 * validé fait apparaître avant de saisir la suivante (ex. "VG+MD+9IK" = 3 tours). Les cotations résiduelles (lignes
 * remplies au-delà de celles fournies) sont ensuite supprimées, de bas en haut ; la ligne vide finale est conservée.
 * S'arrête à la première étape qui échoue.
 * @param {{cotations: string|string[]}} data "VG+MD+9IK" ou ["VG", "MD", "9IK"]
 * @param {{timeoutMs?: number}} [options] timeoutMs : délai d'attente de chaque étape (8 s par défaut)
 * @returns {Promise<{ajoutees: string[], supprimees: number, echec: string|null}>}
 *   ajoutees : codes validés ; supprimees : nombre de lignes résiduelles supprimées ; echec : message si le flux s'est arrêté
 * @throws si la page n'est pas /vtt/fse.aspx
 */
async function insertToFseVttCotations(data = {}, { timeoutMs = 8000 } = {}) {
    if (!window.location.pathname.includes(FSE_VTT_PATH)) throw new Error(`Cette insertion ne fonctionne que sur ${FSE_VTT_PATH}.`);
    const codes = parseCotationsFseVtt(data.cotations);
    if (!codes.length) throw new Error('Aucune cotation fournie.');

    const ajoutees = [];
    for (const [index, code] of codes.entries()) {
        const ligneExistante = lignesRempliesVtt()[index];
        if (ligneExistante) {
            // Écrase la cotation existante (aucune ligne n'apparaît : il n'y a pas de signal de validation à attendre)
            const champ = ligneExistante.querySelector(FseVttSelectors.champActe);
            // Déjà la bonne cotation : rien à faire
            if (champ.value.trim().toUpperCase() === code.toUpperCase()) {
                ajoutees.push(code);
                continue;
            }
            champ.focus();
            champ.select();
            saisirEtValiderActeVtt(champ, code);
        } else {
            const ligne = await attendreVtt(ligneActeVideVtt, timeoutMs);
            if (!ligne) return { ajoutees, supprimees: 0, echec: `Aucune ligne vide disponible pour "${code}".` };
            const nbLignes = lignesActesVtt().length;
            saisirEtValiderActeVtt(ligne.querySelector(FseVttSelectors.champActe), code);
            // Un acte validé ajoute une ligne vide : c'est la confirmation que la cotation a été acceptée.
            const nouvelleLigne = await attendreVtt(() => lignesActesVtt().length > nbLignes && ligneActeVideVtt(), timeoutMs);
            if (!nouvelleLigne) return { ajoutees, supprimees: 0, echec: `La cotation "${code}" n'a pas été validée (pas de nouvelle ligne).` };
        }
        ajoutees.push(code);
    }

    // Cotations résiduelles : de bas en haut pour ne pas décaler les lignes restantes
    let supprimees = 0;
    for (let residuelles = lignesRempliesVtt(); residuelles.length > codes.length; residuelles = lignesRempliesVtt()) {
        if (!await supprimerLigneActeVtt(residuelles.at(-1), timeoutMs)) {
            return { ajoutees, supprimees, echec: `Suppression de la cotation résiduelle ${residuelles.length} impossible.` };
        }
        supprimees++;
    }
    return { ajoutees, supprimees, echec: null };
}

// ─── Panneau de test ─────────────────────────────────────────────────────────

async function afficherPanneauTestFseVtt() {
    const idFenetre = 'WedaHelperFseVttTestPanel';
    // Un second clic sur le bouton ferme la fenêtre
    if (closeFloatingWindow(idFenetre)) return;

    const { content: panneau } = await createFloatingWindow({
        id: idFenetre, title: 'Test cotations FSE VTT', defaultPosition: { right: 150, bottom: 10 }
    });

    const label = document.createElement('label');
    label.textContent = 'Cotations (séparées par +) ';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'VG+MD+9IK';
    input.style.width = '160px';
    label.appendChild(input);

    const resultat = document.createElement('div');
    resultat.style.marginTop = '4px';

    const bouton = document.createElement('button');
    bouton.textContent = 'Exécuter';
    bouton.style.cssText = 'margin-top: 4px; width: 100%;';
    bouton.addEventListener('click', async () => {
        bouton.disabled = true;
        resultat.textContent = 'En cours…';
        const reponse = await insertData('toFseVttCotations', { cotations: input.value });
        console.log('[dataInserterFseVtt] Résultat du test :', reponse);
        resultat.textContent = reponse.error
            ? `Erreur : ${reponse.error}`
            : `Saisies : ${reponse.details.ajoutees.join(', ') || '(aucune)'} ; supprimées : ${reponse.details.supprimees}${reponse.details.echec ? ` — ${reponse.details.echec}` : ''}`;
        bouton.disabled = false;
    });
    panneau.append(label, bouton, resultat);
}

addTweak(FSE_VTT_PATH, 'boutonTestCotationsVtt', function () {
    addTestButton('Test cotations VTT', afficherPanneauTestFseVtt, 3);
});
