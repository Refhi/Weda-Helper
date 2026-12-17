/**
 * Ne transmettre que la réponse du chat. Certains serveurs placent les pensées
 * dans content au lieu de reasoning_content. Une balise peut arriver en plusieurs
 * fragments SSE. N'émettre aucun de ces fragments avant de connaître leur nature.
 * Les messages utilisateur et les résultats des outils ne passent pas par ce filtre.
 */
function createChatReplyFilter() {
    const blocks = new Map([
        ["<think>", "</think>"],
        ["<thinking>", "</thinking>"],
        ["<reasoning>", "</reasoning>"],
        ["<analysis>", "</analysis>"],
        ["<thought>", "</thought>"],
        ["<|channel>thought", "<channel|>"],
        ["<|channel|>analysis", "<|channel|>final<|message|>"]
    ]);
    const starts = [...blocks.keys()];
    let closing = null;
    let prefix = "";

    return function visibleReply(text = "", end = false) {
        let visible = "";
        for (const char of text) {
            if (!prefix && char !== "<") {
                if (!closing) visible += char;
                continue;
            }

            prefix += char;
            const key = prefix.toLowerCase();
            if (closing && key === closing) {
                closing = null;
                prefix = "";
            } else if (!closing && blocks.has(key)) {
                closing = blocks.get(key);
                prefix = "";
            } else if (closing ? !closing.startsWith(key) : !starts.some(tag => tag.startsWith(key))) {
                // Une comparaison telle que « valeur < 10 » est du texte ordinaire.
                const next = prefix.endsWith("<") ? "<" : "";
                if (!closing) visible += prefix.slice(0, prefix.length - next.length);
                prefix = next;
            }
        }
        if (end) {
            if (!closing) visible += prefix;
            closing = null;
            prefix = "";
        }
        return visible;
    };
}
