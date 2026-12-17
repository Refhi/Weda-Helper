/** Ne retenir que les liens de pièces identifiées dans l'historique du dossier courant. */
function createCopilotAttachments({ patientId, check, signal, progress, labels }) {
    const links = new Map();
    function observe(doc, entries) {
        // Les liens disparaissent au prochain changement d'onglet de l'historique.
        const ids = new Set(collectAttachmentFileIds(entries));
        if (!ids.size) return;
        for (const link of doc.querySelectorAll('[onclick*="OpenViewBinaryForm"], [onclick*="OpenPopupCdaViewerForm"]')) {
            const call = link.getAttribute("onclick").match(/\b(OpenViewBinaryForm|OpenPopupCdaViewerForm)\(\s*['"]([^'"]+)['"]/);
            if (!call) continue;
            const cda = call[1] === "OpenPopupCdaViewerForm";
            const url = new URL(cda ? "/Cda/CdaViewerForm.aspx" : "/FolderMedical/PopUpViewBinaryForm.aspx", location.origin);
            url.search = call[2];
            const id = url.searchParams.get(cda ? "id" : "Fil");
            if (!ids.has(id) || !/^\d+$/.test(id) || links.has(id)) continue;
            if (url.searchParams.has("PatDk") && extractPatDkFromUrl(url.href) !== patientId) continue;
            links.set(id, url);
        }
    }

    async function read(data, selectedFileId) {
        // Un même document est souvent présent dans le courrier, le résultat et l'onglet Documents.
        // Alterner les rubriques pour éviter que les examens n'épuisent tout le quota.
        const lists = ["courriers", "resultatsExamens", "documents", "consultations", "arretsTravail"].map(category =>
            (Array.isArray(data[category]) ? data[category] : []).flatMap(row => Array.from(iterateAttachments([row]), item => ({
                category, date: row.date, item
            }))).sort((a, b) => (parseFrenchDate(b.date) || 0) - (parseFrenchDate(a.date) || 0)));
        const candidates = new Map();
        for (let i = 0; i < Math.max(...lists.map(list => list.length)); i++) {
            for (const list of lists) {
                const entry = list[i];
                if (entry && !candidates.has(entry.item.fileId)) candidates.set(entry.item.fileId, entry);
            }
        }
        const quota = Number(await getOptionPromise("IAassistantMaxFileIds"));
        const limit = Number.isFinite(quota) ? Math.min(10, Math.max(0, Math.floor(quota))) : 0;
        const attachments = [];
        const deadline = Date.now() + 30000;
        let tried = 0, incomplete = 0, noLink = 0, unreadable = 0, errors = 0;
        for (const [fileId, entry] of candidates) {
            check();
            if (selectedFileId && String(fileId) !== selectedFileId) continue;
            if (tried >= limit || Date.now() >= deadline) break;
            if (!links.has(fileId)) { noLink++; continue; }
            progress("Lecture des pièces jointes · " + (++tried) + "/" + Math.min(limit, candidates.size));
            try {
                const result = await readCopilotAttachment(links.get(fileId), patientId, check, signal);
                check();
                if (result?.text?.trim()) {
                    attachments.push({ fileId: String(fileId), group: entry.category, date: entry.date,
                        source: labels[entry.category], description: entry.item.description,
                        texte: result.text, ...(result.partial && {lecturePartielle:true}) });
                    if (result.partial) incomplete++;
                } else unreadable++;
            } catch { check(); errors++; } // Une pièce illisible ne bloque pas la synthèse du reste du dossier.
        }
        check();
        const cleaned = await excludeAIGeneratedFields({ piecesJointes: attachments });
        check();
        data.piecesJointes = cleaned.piecesJointes.filter(item => item.texte);
        const count = data.piecesJointes.length;
        return { lus: count, reperes: candidates.size, partiels: incomplete, noLink, unreadable, errors,
            notTried: candidates.size - tried - noLink, readCount: attachments.length };
    }

    return { observe, read, links };
}

/** Lecteurs de Weda Helper, sans clic dans le dossier ni fenêtre de visualisation au premier plan. */
async function readCopilotAttachment(viewer, patientId, check, parentSignal) {
    const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(8500)]);
    const read = async url => {
        check();
        if (url.origin !== location.origin || (url.searchParams.has("PatDk") && extractPatDkFromUrl(url.href) !== patientId)) {
            throw new Error("Source de la pièce non vérifiée");
        }
        const res = await fetch(url, { signal, mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store" });
        if (!res.ok) throw new Error("Pièce inaccessible");
        return res;
    };
    let url = viewer;
    if (url.origin !== location.origin) return null;
    if (url.pathname.endsWith("/PopUpViewBinaryForm.aspx")) {
        const response = await read(url);
        const html = await response.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const src = doc.querySelector("#ViewPdfDocumentUCForm1_iFrameViewFile")?.getAttribute("src");
        if (!src) return null;
        url = new URL(src, url);
        if (url.origin !== location.origin || (url.searchParams.has("Fil")
            && url.searchParams.get("Fil") !== viewer.searchParams.get("Fil"))) return null;
    }
    check();
    let bytes;
    if (/\/CdaViewerForm\.aspx$/i.test(url.pathname)) {
        if (url.searchParams.has("PatDk") && extractPatDkFromUrl(url.href) !== patientId) return null;
        const frame = document.createElement("iframe");
        frame.hidden = true;
        frame.src = url.href;
        document.body.append(frame);
        try {
            signal.throwIfAborted();
            const content = await Promise.race([
                extractCdaContentUrl(() => frame.contentDocument),
                new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))
            ]);
            check();
            if (!content) return null;
            if (isTextContentUrl(content)) return resolveAttachmentContent(content);
            if (!/^data:application\/pdf;base64,/i.test(content)) return null;
            bytes = Uint8Array.from(atob(content.split(",")[1]), c => c.charCodeAt(0));
        } finally { frame.remove(); }
    } else {
        const response = await read(url);
        if (Number(response.headers.get("content-length")) > 16 * 1024 * 1024) return null;
        bytes = new Uint8Array(await response.arrayBuffer());
    }
    check();
    if (bytes.length > 16 * 1024 * 1024 || String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") return null;
    const pdfjs = await import(chrome.runtime.getURL("lib/pdf.mjs"));
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdf.worker.mjs");
    const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
    try {
        const pdf = await task.promise;
        if (pdf.numPages > 60) return null;
        const pages = await extractPageTextsFromPdfDocument(pdf, { exchange: true });
        signal.throwIfAborted();
        const texts = pages.filter(text => text?.trim().length >= 20);
        return { text: texts.join("\n").trim(), partial: texts.length !== pages.length };
    } finally { await task.destroy(); }
}
