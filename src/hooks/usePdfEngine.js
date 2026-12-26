import { useState, useEffect, useRef, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { saveBook, getBook, getRecentBooks, deleteBook, updateBookMeta, detectFileType } from '../db';
import { localProgressId, loadReadingProgress, saveReadingProgress } from './usePersistedState';
import { SENTENCES_PER_TEXT_PAGE } from '../constants';
import { forgetDocHash } from '../utils/docHash';
import { segmentSentences, paginateSentences, segmentMarkdown, paginateMarkdownBlocks } from '../utils/segmentation';

// Configure PDF.js worker for offline use
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
).toString();

/**
 * Manages PDF document loading, rendering, text extraction, outline, and library.
 */
export function usePdfEngine({ scale, setStatus, setToastMessage }) {
    const [pdfDoc, setPdfDoc] = useState(null);
    const [pdfFileName, setPdfFileName] = useState('');
    // Bumped on every document load, even one under the name already open (a
    // Library or citation open of a different document called "report.pdf"):
    // App keys the open document's hash on it, not on the name.
    const [docLoadId, setDocLoadId] = useState(0);
    // Whether the open document's bytes are in the local library (picked,
    // opened from the server, reopened from "Your Library"). A file opened
    // from a workspace folder isn't, so App mustn't hash a same-named book
    // for it (v2.2 Task C).
    const [docInLibrary, setDocInLibrary] = useState(false);
    // The bytes of a document opened outside the library (a workspace file),
    // which App hashes and uploads to index it. null for a library document:
    // its bytes are in the library.
    const [docBytes, setDocBytes] = useState(null);
    const [fileType, setFileType] = useState('pdf'); // 'pdf' | 'text' | 'markdown'
    // Narration normalizes whitespace. Keep exact Python text for the editor.
    const [pdfProject, setPdfProject] = useState(null);
    const [pythonFile, setPythonFile] = useState(null);
    const [textPages, setTextPages] = useState([]); // sentences[][] for .txt files
    const [markdownPages, setMarkdownPages] = useState([]); // page objects for .md files
    const [currentPage, setCurrentPage] = useState(1);
    const [numPages, setNumPages] = useState(0);
    const [textItems, setTextItems] = useState([]);
    // The page `textItems` belongs to; null while a page's text is still loading. The narration needs it to
    // tell a page with nothing to read (pass it over) from one that hasn't arrived (wait).
    const [textItemsPage, setTextItemsPage] = useState(null);
    const [isLibLoaded, setIsLibLoaded] = useState(false);
    const [pdfOutline, setPdfOutline] = useState([]);
    const [recentBooks, setRecentBooks] = useState([]);
    const [currentSentenceIndex, setCurrentSentenceIndex] = useState(-1);

    const canvasRef = useRef(null);
    const textLayerRef = useRef(null);
    const fileInputRef = useRef(null);
    const pdfjsLibRef = useRef(null);
    const sentenceRefs = useRef([]);
    const playbackIndexRef = useRef(-1);

    // Bumped every time the <canvas> DOM node attaches. Toggling Reader ↔ Chat
    // unmounts PdfViewer and remounts a *fresh* canvas; without this signal,
    // the render-on-deps useEffect below doesn't notice (none of pdfDoc /
    // currentPage / scale / fileType changed) and the new canvas stays blank
    // until the user manually steps the page. The callback ref `setCanvasNode`
    // (returned in place of canvasRef) updates both the existing ref AND this
    // nonce so the render effect re-fires on every mount.
    const [canvasMountNonce, setCanvasMountNonce] = useState(0);
    const setCanvasNode = useCallback((node) => {
        canvasRef.current = node;
        if (node) setCanvasMountNonce((n) => n + 1);
    }, []);

    // --- ENGINE INITIALIZATION ---
    useEffect(() => {
        pdfjsLibRef.current = pdfjsLib;
        setIsLibLoaded(true);
        setStatus('Ready to read');

        // Load recent books from IndexedDB
        const loadRecentBooks = async () => {
            const books = await getRecentBooks();
            setRecentBooks(books);
        };
        loadRecentBooks();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // --- READING PROGRESS PERSISTENCE ---
    const [progressId, setProgressId] = useState(null);
    const [positionSyncStatus, setPositionSyncStatus] = useState(null);
    const [position, setPosition] = useState(null);
    useEffect(() => {
        if (!position) return;
        const unsubscribe = position.onSyncStatus(setPositionSyncStatus);
        const hide = () => { if (document.hidden) position.flush(); };
        document.addEventListener('visibilitychange', hide);
        window.addEventListener('pagehide', position.flush);
        return () => {
            unsubscribe();
            document.removeEventListener('visibilitychange', hide);
            window.removeEventListener('pagehide', position.flush);
            position.flush();
        };
    }, [position]);
    useEffect(() => {
        if (position) position.update(currentPage, currentSentenceIndex);
        else saveReadingProgress(progressId, currentPage, currentSentenceIndex);
    }, [progressId, currentPage, currentSentenceIndex, position]);

    // --- AUTO-SCROLL TO CURRENT SENTENCE ---
    useEffect(() => {
        if (currentSentenceIndex >= 0 && sentenceRefs.current[currentSentenceIndex]) {
            sentenceRefs.current[currentSentenceIndex].scrollIntoView({
                behavior: 'smooth',
                block: 'center',
            });
        }
    }, [currentSentenceIndex]);

    // Sync ref with state when state changes externally
    useEffect(() => {
        playbackIndexRef.current = currentSentenceIndex;
    }, [currentSentenceIndex]);

    // Clear text items immediately when page changes to prevent stale TTS playback.
    // Without this, the TTS loop could re-run with the old page's text before
    // renderPage finishes extracting the new page's text.
    const prevPageRef = useRef(currentPage);
    useEffect(() => {
        if (prevPageRef.current !== currentPage) {
            prevPageRef.current = currentPage;
            setTextItems([]);
            setTextItemsPage(null);
        }
    }, [currentPage]);

    // --- PDF RENDERING ---
    // pdf.js refuses a second render() on a canvas that is still drawing
    // ("Cannot use the same canvas during multiple render() operations"), and
    // a quick page step or zoom starts one before the last has finished. So
    // the running RenderTask is kept here and cancelled before the next one
    // starts, and `renderSeqRef` lets a superseded render skip the text layer.
    const renderTaskRef = useRef(null);
    const renderSeqRef = useRef(0);
    useEffect(() => () => renderTaskRef.current?.cancel(), []);

    // Visual render: canvas + text selection layer (runs on page, scale, or doc change)
    const renderPageVisual = async (pageNum, doc) => {
        if (!doc || !pdfjsLibRef.current) return;
        const seq = ++renderSeqRef.current;
        try {
            setStatus("Rendering page...");
            const page = await doc.getPage(pageNum);
            if (seq !== renderSeqRef.current) return; // a newer render took over
            const viewport = page.getViewport({ scale });
            const canvas = canvasRef.current;
            if (!canvas) return;
            renderTaskRef.current?.cancel(); // releases the canvas synchronously
            const context = canvas.getContext('2d');
            canvas.height = viewport.height;
            canvas.width = viewport.width;

            const task = page.render({ canvasContext: context, viewport });
            renderTaskRef.current = task;
            try {
                await task.promise;
            } finally {
                if (renderTaskRef.current === task) renderTaskRef.current = null;
            }
            if (seq !== renderSeqRef.current) return;

            // Render text layer for text selection
            const textContent = await page.getTextContent();
            if (seq !== renderSeqRef.current) return;
            const textLayerDiv = textLayerRef.current;
            if (textLayerDiv) {
                textLayerDiv.dataset.page = String(pageNum);
                textLayerDiv.innerHTML = '';
                textLayerDiv.style.width = `${viewport.width}px`;
                textLayerDiv.style.height = `${viewport.height}px`;

                textContent.items.forEach((item) => {
                    if (!item.str) return;

                    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
                    const fontHeight = Math.sqrt((tx[2] * tx[2]) + (tx[3] * tx[3]));
                    const angle = Math.atan2(tx[1], tx[0]);

                    const span = document.createElement('span');
                    span.textContent = item.str;
                    span.style.left = `${tx[4]}px`;
                    span.style.top = `${tx[5] - fontHeight}px`;
                    span.style.fontSize = `${fontHeight}px`;
                    span.style.fontFamily = item.fontName || 'sans-serif';

                    if (angle !== 0) {
                        span.style.transform = `rotate(${angle}rad)`;
                    }

                    textLayerDiv.appendChild(span);
                });
            }

            setStatus(`Page ${pageNum} Ready`);
        } catch (err) {
            // Cancelled because a newer render started — expected, not an error.
            if (err?.name === 'RenderingCancelledException') return;
            console.error(err);
            setStatus("Render Error");
        }
    };

    // Text extraction: only runs when the page or document changes (NOT on scale change)
    // This prevents zoom from destroying the TTS audio cache and interrupting playback.
    // Like renderSeqRef: a citation's page jump right after an open starts a
    // second extraction, and the older one must not land last.
    const extractSeqRef = useRef(0);
    const extractPageText = async (pageNum, doc) => {
        if (!doc || !pdfjsLibRef.current) return;
        const seq = ++extractSeqRef.current;
        try {
            const page = await doc.getPage(pageNum);
            const textContent = await page.getTextContent();
            if (seq !== extractSeqRef.current) return;
            const rawText = textContent.items.map(item => item.str).join(' ');
            const sentences = segmentSentences(rawText);
            setTextItems(sentences);
            setTextItemsPage(pageNum);
            sentenceRefs.current = sentences.map(() => null);
        } catch (err) {
            console.error('Text extraction error:', err);
            // A page whose text can't be read has nothing to narrate: say so, so reading moves past it.
            if (seq === extractSeqRef.current) {
                setTextItems([]);
                setTextItemsPage(pageNum);
            }
        }
    };

    // Release a PDF when another document replaces it or the reader goes away. pdf.js keeps a parsed
    // document in its worker until destroy() is called, so without this every PDF opened in a session
    // stayed in memory. Work still running on the old document then rejects, as a cancelled render does.
    useEffect(() => {
        if (!pdfDoc) return undefined;
        return () => { Promise.resolve(pdfDoc.destroy?.()).catch(() => {}); };
    }, [pdfDoc]);

    // Visual render on any of: doc, page, or scale change (PDF only — txt has no canvas).
    // `canvasMountNonce` in deps re-fires this whenever the <canvas> DOM node
    // is replaced (Reader ↔ Chat toggle, MD ↔ PDF view swap, etc.) so the
    // fresh canvas gets painted without a manual page step.
    useEffect(() => {
        if (fileType === 'pdf' && pdfDoc && canvasRef.current) {
            renderPageVisual(currentPage, pdfDoc);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pdfDoc, currentPage, scale, fileType, canvasMountNonce]);


    // Sentence source per file type. For PDF we re-extract on page change; for text
    // and markdown we slice the pre-paginated array.
    useEffect(() => {
        if (fileType === 'pdf') {
            if (pdfDoc) extractPageText(currentPage, pdfDoc);
            return;
        }
        if (fileType === 'text' && textPages.length > 0) {
            const sentences = textPages[currentPage - 1] || [];
            setTextItems(sentences);
            setTextItemsPage(currentPage);
            sentenceRefs.current = sentences.map(() => null);
            setStatus(`Page ${currentPage} Ready`);
            return;
        }
        if (fileType === 'markdown' && markdownPages.length > 0) {
            const page = markdownPages[currentPage - 1];
            const sentences = page?.sentences || [];
            setTextItems(sentences);
            setTextItemsPage(currentPage);
            sentenceRefs.current = sentences.map(() => null);
            setStatus(`Page ${currentPage} Ready`);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pdfDoc, currentPage, fileType, textPages, markdownPages]);

    // --- FILE PROCESSING ---
    // Apply saved reading progress (or reset to page 1) for the just-loaded document.
    const applySavedProgress = (id, totalPages, session = null) => {
        setPositionSyncStatus(null);
        setPosition(session);
        setProgressId(id);
        const savedProgress = session?.initial ?? loadReadingProgress(id);
        // Restore both fields in the document load. A delayed update can
        // overwrite an intervening citation, playback or another document.
        const valid = Number.isInteger(savedProgress?.page) &&
            savedProgress.page >= 1 && savedProgress.page <= totalPages;
        const index = valid && Number.isInteger(savedProgress.sentenceIndex)
            ? Math.max(-1, savedProgress.sentenceIndex) : -1;
        setCurrentPage(valid ? savedProgress.page : 1);
        setCurrentSentenceIndex(index);
        playbackIndexRef.current = index;
        if (valid) setStatus(`Resumed from page ${savedProgress.page}`);
    };

    // Load a plain-text document from a UTF-8 string: paginate, set state,
    // and clear PDF-only state so the viewer renders the text path.
    const loadTextDocument = (rawText, fileName, { inLibrary = false, bytes = null, session, pythonProject } = {}) => {
        const sentences = segmentSentences(rawText);
        const pages = paginateSentences(sentences, SENTENCES_PER_TEXT_PAGE);
        setPdfDoc(null);
        setPdfOutline([]);
        setMarkdownPages([]);
        setPythonFile(/\.py$/i.test(fileName)
            ? { source: rawText, entry: { name: fileName }, ...pythonProject } : null);
        setTextPages(pages);
        setNumPages(pages.length);
        setFileType('text');
        setPdfFileName(fileName);
        setDocLoadId((n) => n + 1);
        setDocInLibrary(inLibrary);
        setDocBytes(inLibrary ? null : bytes);
        applySavedProgress(session ? null : localProgressId(fileName, rawText), pages.length, session);
        return pages.length;
    };

    // Load a markdown document: parse blocks, paginate paragraph-aware, then
    // hand off to the markdown renderer. segmentMarkdown() gives the spoken
    // sentences (plain text from the AST; tables row by row, code announced).
    const loadMarkdownDocument = (rawText, fileName, { inLibrary = false, bytes = null, session } = {}) => {
        const blocks = segmentMarkdown(rawText);
        const pages = paginateMarkdownBlocks(blocks, SENTENCES_PER_TEXT_PAGE);
        setPdfDoc(null);
        setPdfOutline([]);
        setPythonFile(null);
        setTextPages([]);
        setMarkdownPages(pages);
        setNumPages(pages.length);
        setFileType('markdown');
        setPdfFileName(fileName);
        setDocLoadId((n) => n + 1);
        setDocInLibrary(inLibrary);
        setDocBytes(inLibrary ? null : bytes);
        applySavedProgress(session ? null : localProgressId(fileName, rawText), pages.length, session);
        return pages.length;
    };

    // Write the file to IndexedDB and wait for it to land *before* the caller
    // flips `pdfFileName`. App.jsx's "document changed" effect is keyed on
    // `pdfFileName` and reads the bytes straight back out of IndexedDB
    // (`ensureDocHash()` → `getBook`) the instant it changes; if that effect
    // runs before this write lands, it finds nothing, `currentDocId` stays
    // null for the whole session, and the Index button never leaves "Index"
    // until the file is reopened. `saveBook` currently swallows its own
    // errors and resolves to `false` rather than throwing (see db.js), so
    // both are treated as failure here.
    const persistBook = async (file, progress) => {
        try {
            const ok = await saveBook(file, progress);
            if (ok === false) throw new Error('saveBook returned false');
        } catch (e) {
            console.error('Failed to save book locally:', e);
            setToastMessage("Couldn't save this file locally — Index and chat about it may not work until you reopen it.");
            setTimeout(() => setToastMessage(null), 5000);
        } finally {
            // These bytes replace whatever was saved under this name. Only
            // now: a hash taken while the write was in flight read the old
            // record, and must not outlive it.
            forgetDocHash(file.name);
        }
    };

    // Resolves `{ numPages }` once the document is open in the reader, null
    // if it couldn't be (callers that pick a file ignore it; opening a
    // server document or a citation waits on it — see App.jsx openServerDoc).
    const processFile = (file, session = null, project = null) => new Promise((resolve) => {
        if (!file || !isLibLoaded) { resolve(null); return; }
        const detected = detectFileType(file);
        const fileName = file.name;

        if (detected === 'pdf') {
            const reader = new FileReader();
            reader.onerror = () => resolve(null);
            reader.onload = async (ev) => {
                try {
                    // PDF.js may transfer the buffer to its worker.
                    const id = session ? null : localProgressId(fileName, ev.target.result);
                    const loadingTask = pdfjsLibRef.current.getDocument({ data: ev.target.result });
                    const doc = await loadingTask.promise;

                    // Save to IndexedDB for library persistence *before*
                    // opening the document — see persistBook above.
                    await persistBook(file, { page: 1, sentenceIndex: -1 });

                    setFileType('pdf');
                    setPdfProject(project);
                    setPythonFile(null);
                    setTextPages([]);
                    setMarkdownPages([]);
                    setPdfDoc(doc);
                    setNumPages(doc.numPages);
                    setPdfFileName(fileName);
                    setDocLoadId((n) => n + 1);
                    setDocInLibrary(true);
                    setDocBytes(null);

                    applySavedProgress(id, doc.numPages, session);

                    getRecentBooks().then(setRecentBooks);

                    // Fetch PDF outline (Table of Contents)
                    try {
                        const outline = await doc.getOutline();
                        setPdfOutline(outline && outline.length > 0 ? outline : []);
                    } catch (e) {
                        console.warn('Could not load outline:', e);
                        setPdfOutline([]);
                    }
                    resolve({ numPages: doc.numPages });
                } catch {
                    setStatus("Error loading PDF");
                    resolve(null);
                }
            };
            reader.readAsArrayBuffer(file);
            return;
        }

        if (detected === 'text' || detected === 'markdown') {
            const reader = new FileReader();
            reader.onerror = () => resolve(null);
            reader.onload = async (ev) => {
                try {
                    const rawText = ev.target.result;

                    // Save first — loadTextDocument/loadMarkdownDocument set
                    // pdfFileName internally; see persistBook above.
                    await persistBook(file, { page: 1, sentenceIndex: -1 });

                    const numPages = detected === 'markdown'
                        ? loadMarkdownDocument(rawText, fileName, { inLibrary: true, session })
                        : loadTextDocument(rawText, fileName, { inLibrary: true, session });
                    getRecentBooks().then(setRecentBooks);
                    resolve({ numPages });
                } catch (e) {
                    console.error('Failed to load file:', e);
                    setStatus(detected === 'markdown' ? "Error loading markdown file" : "Error loading text file");
                    resolve(null);
                }
            };
            reader.readAsText(file);
        }
    });

    // --- LIBRARY OPERATIONS ---
    const openFromLibrary = async (fileName) => {
        setStatus(`Loading ${fileName}...`);
        try {
            const bookData = await getBook(fileName);
            if (!bookData) {
                setStatus("Book not found in library");
                setToastMessage("Book not found. Please re-upload.");
                setTimeout(() => setToastMessage(null), 4000);
                return;
            }

            const storedType = bookData.fileType || 'pdf';

            if (storedType === 'text' || storedType === 'markdown') {
                const rawText = new TextDecoder().decode(bookData.data);
                if (storedType === 'markdown') {
                    loadMarkdownDocument(rawText, fileName, { inLibrary: true });
                } else {
                    loadTextDocument(rawText, fileName, { inLibrary: true });
                }
                updateBookMeta(fileName, {}).then(() => {
                    getRecentBooks().then(setRecentBooks);
                });
                return;
            }

            const id = localProgressId(fileName, bookData.data);
            const loadingTask = pdfjsLibRef.current.getDocument({ data: bookData.data });
            const doc = await loadingTask.promise;

            setFileType('pdf');
            setPdfProject(null);
            setPythonFile(null);
            setTextPages([]);
            setMarkdownPages([]);
            setPdfDoc(doc);
            setNumPages(doc.numPages);
            setPdfFileName(fileName);
            setDocLoadId((n) => n + 1);
            setDocInLibrary(true);
            setDocBytes(null);

            applySavedProgress(id, doc.numPages);

            updateBookMeta(fileName, {}).then(() => {
                getRecentBooks().then(setRecentBooks);
            });

            try {
                const outline = await doc.getOutline();
                setPdfOutline(outline && outline.length > 0 ? outline : []);
            } catch {
                setPdfOutline([]);
            }
        } catch (e) {
            console.error("Failed to open from library:", e);
            setStatus("Failed to load book");
        }
    };

    // Re-reads the library list from IndexedDB — needed whenever the signed-in
    // user changes (sign-in, sign-out, switch), since `getRecentBooks` is
    // scoped to whoever `setLibraryOwner` currently names (see db.js) and
    // that name changes independently of anything usePdfEngine itself does.
    const refreshLibrary = useCallback(() => {
        getRecentBooks().then(setRecentBooks);
    }, []);

    const removeFromLibrary = async (fileName, e) => {
        e.stopPropagation();
        await deleteBook(fileName);
        const books = await getRecentBooks();
        setRecentBooks(books);
        setToastMessage(`Removed "${fileName}" from library`);
        setTimeout(() => setToastMessage(null), 3000);
    };

    const handleFileUpload = (e) => {
        const file = e.target.files[0];
        processFile(file);
    };

    // --- READING STATISTICS ---
    const calculateReadingProgress = () => {
        if (textItems.length === 0) return 0;
        return Math.round(((currentSentenceIndex + 1) / textItems.length) * 100);
    };

    const calculateEstimatedTimeRemaining = (playbackSpeed) => {
        if (textItems.length === 0 || currentSentenceIndex < 0) return null;

        const remainingSentences = textItems.slice(currentSentenceIndex + 1);
        const remainingWords = remainingSentences.reduce((acc, s) => acc + s.split(' ').length, 0);

        const wordsPerMinute = 150 * playbackSpeed;
        const minutesRemaining = remainingWords / wordsPerMinute;

        if (minutesRemaining < 1) return 'Less than 1 min';
        if (minutesRemaining < 60) return `~${Math.ceil(minutesRemaining)} min`;
        const hours = Math.floor(minutesRemaining / 60);
        const mins = Math.ceil(minutesRemaining % 60);
        return `~${hours}h ${mins}m`;
    };

    // Current markdown page object (rawMarkdown + paragraphMap) — null for non-md files
    const markdownPageData = fileType === 'markdown' ? (markdownPages[currentPage - 1] || null) : null;

    // Extract chunks across the entire document for backend indexing. One row per
    // PDF/TXT page, one row per markdown block (code blocks excluded). Order
    // (`ord`) is monotonic across the whole doc; `page` is the 1-based page that
    // chunk belongs to so we can cite back to it in retrieval. Empty chunks are
    // skipped so we don't waste embedding compute on whitespace.
    const extractAllChunks = async () => {
        if (fileType === 'pdf') {
            if (!pdfDoc) return [];
            const out = [];
            let ord = 0;
            for (let p = 1; p <= pdfDoc.numPages; p++) {
                const page = await pdfDoc.getPage(p);
                const content = await page.getTextContent();
                const text = content.items
                    .map(i => i.str)
                    .join(' ')
                    .replace(/\s+/g, ' ')
                    .trim();
                if (text) out.push({ ord: ord++, page: p, chunk_type: 'page', text });
            }
            return out;
        }
        if (fileType === 'markdown') {
            const out = [];
            let ord = 0;
            markdownPages.forEach((pageObj, pi) => {
                for (const block of pageObj.blocks || []) {
                    if (block.type === 'code') continue;
                    const text = (block.plain || '').replace(/\s+/g, ' ').trim();
                    if (text) out.push({ ord: ord++, page: pi + 1, chunk_type: 'block', text });
                }
            });
            return out;
        }
        if (fileType === 'text') {
            const out = [];
            let ord = 0;
            textPages.forEach((sentences, pi) => {
                const text = (sentences || []).join(' ').replace(/\s+/g, ' ').trim();
                if (text) out.push({ ord: ord++, page: pi + 1, chunk_type: 'page', text });
            });
            return out;
        }
        return [];
    };

    // Close the currently open document and drop back to the welcome screen.
    // Reading progress was already persisted by the progress effect, so the
    // doc will resume at the right spot the next time the user opens it.
    const closeDocument = () => {
        setPosition(null);
        setProgressId(null);
        setPdfDoc(null);
        setPdfFileName('');
        setDocBytes(null);
        setFileType('pdf');
        setNumPages(0);
        setCurrentPage(1);
        setTextItems([]);
        setTextItemsPage(null);
        setPythonFile(null);
        setTextPages([]);
        setMarkdownPages([]);
        setPdfOutline([]);
        setCurrentSentenceIndex(-1);
        sentenceRefs.current = [];
        playbackIndexRef.current = -1;
        setStatus('Ready to read');
        // Refresh the library snapshot so the welcome screen shows the latest
        // lastOpened ordering when the user lands back on it.
        getRecentBooks().then(setRecentBooks).catch(() => {});
    };

    return {
        // State
        pdfDoc,
        pdfFileName,
        docLoadId,
        flushReadingPosition: position?.flush,
        positionSyncStatus: position && positionSyncStatus,
        retryPosition: position?.retry,
        docInLibrary,
        docBytes,
        pdfProject: pdfDoc ? pdfProject : null,
        pythonFile,
        fileType,
        currentPage, setCurrentPage,
        numPages,
        textItems, textItemsPage,
        isLibLoaded,
        pdfOutline,
        recentBooks,
        currentSentenceIndex, setCurrentSentenceIndex,
        markdownPageData,

        // Refs — `canvasRef` is exposed as a callback ref so we can re-fire
        // the render effect whenever the <canvas> DOM node is replaced
        // (Reader ↔ Chat toggle, etc.). React accepts both ref objects and
        // callback functions in `ref={...}`, so PdfViewer keeps its existing
        // `ref={canvasRef}` usage unchanged.
        canvasRef: setCanvasNode,
        textLayerRef,
        fileInputRef,
        sentenceRefs,
        playbackIndexRef,

        // Actions
        processFile,
        loadMarkdownDocument,
        loadTextDocument,
        openFromLibrary,
        removeFromLibrary,
        refreshLibrary,
        handleFileUpload,
        calculateReadingProgress,
        calculateEstimatedTimeRemaining,
        extractAllChunks,
        closeDocument,
    };
}
