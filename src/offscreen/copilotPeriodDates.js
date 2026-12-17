// Une date de lettre récente ne suffit pas à dater les faits qu'elle rappelle.
// Garder les lignes mixtes à disposition pour relecture, sans tronquer de phrase.
function copilotDateReview(text, since, today = new Date()) {
    const key = day => day.split("/").reverse().join("");
    const start = key(since);
    const end = key(today.toLocaleDateString("fr-FR"));
    const review = [], emptyHeadings = [];
    let heading = null, hasCurrentFact = false;
    const finish = () => { if (heading !== null && !hasCurrentFact) emptyHeadings.push(heading); };
    const outside = line => {
        for (const [iso] of line.matchAll(/\b(?:19|20)\d{2}-\d{2}-\d{2}\b/g)) {
            const stamp = iso.replaceAll("-", "");
            if (stamp <= start || stamp > end) return true;
        }
        for (const [, d, m, y] of line.matchAll(/\b(\d{1,2})[./-](\d{1,2})[./-]((?:19|20)\d{2})\b/g)) {
            const stamp = y + m.padStart(2, "0") + d.padStart(2, "0");
            if (stamp <= start || stamp > end) return true;
        }
        // Un nombre à quatre chiffres isolé peut être un dosage ou une valeur biologique.
        const years = /(?:\b(?:en|depuis|vers|de|avant|après|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+|\()((?:19|20)\d{2})\b(?![.,]\d|\s*(?:mg|g|ml|ui|µg|mmol|ug|ng|mm|mgdl|kcal|m[l²]|l|kg|mUI)\b)/gi;
        for (const [,year] of line.matchAll(years)) {
            if (year < start.slice(0, 4) || year > end.slice(0, 4)) return true;
        }
        return false;
    };
    for (const [index, line] of text.split("\n").entries()) {
        if (outside(line.replace(/\*\*/g, ""))) review.push(index);
        else if (line.length < 80 && line === line.toUpperCase() && !/\[(INFO|JAUNE|ORANGE|ROUGE)\]/.test(line)) {
            finish();
            heading = index;
            hasCurrentFact = false;
        } else hasCurrentFact = true;
    }
    finish();
    return review.length ? { review, emptyHeadings } : null;
}
