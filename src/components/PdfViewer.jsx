import ProjectPlayground from '../playground/ProjectPlayground';
import ScratchPlayground from '../playground/ScratchPlayground';
import PlaygroundLauncher from '../playground/PlaygroundLauncher';
import PythonPlayground from '../playground/PythonPlayground';
import ReadingControls from './ReadingControls';
import { usePersistedState } from '../hooks/usePersistedState';
import { useState } from 'react';
import {
    ChevronLeft, ChevronRight, ZoomIn, ZoomOut,
    RotateCcw, Maximize, Minimize, MessageSquare, FileText, FileType, Columns2,
    Download, Trash2
} from 'lucide-react';
import WelcomeScreen from './WelcomeScreen';
import TextPageRenderer from './TextPageRenderer';
import MarkdownPageRenderer from './MarkdownPageRenderer';
import MarkdownReader from './MarkdownReader';
import IndexButton from './IndexButton';
import ConvertButton from './ConvertButton';
import PdfToolbarMenu from './PdfToolbarMenu';
import { WorkspaceNav } from './WorkspaceLink';

export default function PdfViewer({
    theme,
    darkMode,
    effectiveIsMobile,
    pdfDoc,
    fileType, pythonFile, docLoadId, lessonApi, lessonProjectId, lessonOwner, codingRef,
    textItems,
    currentSentenceIndex,
    currentPage, setCurrentPage, goToNextPage, goToPrevPage, goToPage,
    numPages,
    scale, setScale,
    canvasRef,
    textLayerRef,
    pdfContainerRef,
    playbackSpeed, onSpeed, sleepTimer, offline,
    fileInputRef,
    recentBooks,
    openFromLibrary,
    onOpenLibraryDoc,
    removeFromLibrary,
    markdownPageData,
    onAskAboutPage,
    indexEntry,
    onIndexDocument,
    // Optional project + tags picker (Task 9) — read by App.jsx's register
    // flow at click time. All optional; the picker only renders once there's
    // a register-capable action (index or convert) to attach it to.
    projects,
    docProjectId,
    setDocProjectId,
    docTagsText,
    setDocTagsText,
    // Docling conversion props (all optional — only render the controls when
    // the parent passed them down).
    docId,
    apiHost,
    apiPort,
    convertState,
    convertError,
    convertedPageCount,
    convertProgress,
    onOpenConvertDialog,
    onExportMarkdown,
    onDeleteMarkdown,
    viewMode, // 'pdf' | 'md' | 'both' (side by side; the PDF alone on a phone)
    setViewMode,
    distractionFree = false,
    openFolder,
    onOpenSample,
    canChat,
    banner = null, // in-flow notice above the toolbar (e.g. the old-version banner); shown in distraction-free too
}) {
    const [reading, setReading] = usePersistedState('readingStyle', {
        face: 'book', spacing: '1.75', width: '66', follow: true,
    });
    const [toolsOpen, setToolsOpen] = useState(false);
    const isText = fileType === 'text';
    const isMarkdown = fileType === 'markdown';
    const isPdf = !isText && !isMarkdown;
    const hasDoc = (isText || isMarkdown) ? numPages > 0 : !!pdfDoc;
    const [coding, setCoding] = useState(null);
    const lessonKey = JSON.stringify([lessonOwner, lessonProjectId, docLoadId]);
    const learning = hasDoc && !pythonFile && coding?.key === lessonKey;
    const split = learning && !distractionFree;
    const canShowConvert = isPdf && !!onOpenConvertDialog;
    const isConverted = convertState === 'converted';
    const showingMdView = viewMode === 'md' && isConverted;
    // Side by side needs room for two columns: a phone shows the PDF alone and isn't offered the choice.
    const canShowBoth = isConverted && !effectiveIsMobile;
    const showingBoth = viewMode === 'both' && canShowBoth;
    const pdfLit = viewMode !== 'md' && !showingBoth;
    // Secondary toolbar actions, surfaced in the mobile "⋯" dropdown so the bar
    // doesn't overflow on phones. The same actions stay as inline buttons at
    // md+ (below). Falsy entries are skipped by PdfToolbarMenu.
    const toolbarMenuActions = [
        { key: 'fit', label: 'Fit page', Icon: Minimize, active: Math.abs(scale - 0.8) < 0.001, onClick: () => setScale(0.8) },
        { key: 'width', label: 'Fit width', Icon: Maximize, active: Math.abs(scale - 1.2) < 0.001, onClick: () => setScale(1.2) },
        onAskAboutPage && { key: 'ask', label: 'Ask about this page', Icon: MessageSquare, onClick: () => onAskAboutPage(currentPage) },
        isConverted && setViewMode && { key: 'view-pdf', label: 'Show PDF', Icon: FileType, active: pdfLit, onClick: () => setViewMode('pdf') },
        canShowBoth && setViewMode && { key: 'view-both', label: 'Show both side by side', Icon: Columns2, active: showingBoth, onClick: () => setViewMode('both') },
        isConverted && setViewMode && { key: 'view-md', label: 'Show Markdown', Icon: FileText, active: viewMode === 'md', onClick: () => setViewMode('md') },
        isConverted && onExportMarkdown && { key: 'export-md', label: 'Download Markdown', Icon: Download, onClick: onExportMarkdown },
        isConverted && onDeleteMarkdown && { key: 'delete-md', label: 'Delete Markdown', Icon: Trash2, tone: 'danger', onClick: onDeleteMarkdown },
    ];
    const pdfPage = (
                            <>
                                <canvas
                                    ref={canvasRef}
                                    className="block"
                                    style={{
                                        maxWidth: effectiveIsMobile ? '100%' : undefined,
                                        height: effectiveIsMobile ? 'auto' : undefined,
                                    }}
                                />
                                <div
                                    ref={textLayerRef}
                                    className="textLayer absolute top-0 left-0 overflow-hidden opacity-25 leading-none"
                                    style={{ pointerEvents: 'auto' }}
                                />
                            </>
    );
    const mdReader = (
                            <MarkdownReader
                                theme={theme}
                                darkMode={darkMode}
                                apiHost={apiHost}
                                apiPort={apiPort}
                                docId={docId}
                                currentPage={currentPage}
                                setCurrentPage={setCurrentPage}
                                scale={scale}
                                effectiveIsMobile={effectiveIsMobile}
                            />
    );
    return (
        <section className={`@container/lesson min-w-0 flex-1 flex flex-col overflow-hidden ${theme.viewportBg} transition-colors duration-300`}>

            {banner}

            {/* PDF OPTIONS TOOLBAR */}
            {hasDoc && !distractionFree && (
                <div className={`flex flex-wrap items-center justify-start md:justify-between gap-2 px-2 md:px-4 py-0.5 md:py-2 ${theme.bgSecondary} border-b ${theme.border} shrink-0`}>
                    {/* LEFT: Page Navigation + Workspace Back/Forward */}
                    <div className="flex items-center gap-1 md:gap-2">
                        <WorkspaceNav />
                        <button
                            onClick={goToPrevPage}
                            disabled={currentPage <= 1}
                            className={`p-2 rounded-lg transition-all ${theme.hover} ${currentPage <= 1 ? 'opacity-30 cursor-not-allowed' : theme.textSecondary + ' hover:text-blue-500'}`}
                            title="Previous Page"
                        >
                            <ChevronLeft size={18} />
                        </button>
                        <div className={`flex items-center gap-1 px-1.5 md:px-3 py-1.5 rounded-lg ${theme.bgTertiary} border ${theme.border}`}>
                            <input
                                aria-label="Page number"
                                type="number"
                                min="1"
                                max={numPages}
                                value={currentPage}
                                onChange={(e) => {
                                    const val = parseInt(e.target.value);
                                    if (val >= 1 && val <= numPages) goToPage(val);
                                }}
                                className={`w-12 text-center text-sm font-bold ${theme.bgTertiary} ${theme.text} outline-none`}
                            />
                            <span className={`text-sm ${theme.textMuted}`}>/ {numPages}</span>
                        </div>
                        <button
                            onClick={goToNextPage}
                            disabled={currentPage >= numPages}
                            className={`p-2 rounded-lg transition-all ${theme.hover} ${currentPage >= numPages ? 'opacity-30 cursor-not-allowed' : theme.textSecondary + ' hover:text-blue-500'}`}
                            title="Next Page"
                        >
                            <ChevronRight size={18} />
                        </button>
                    </div>

                    {!pythonFile && lessonApi && <button type="button" aria-expanded={learning}
                        className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold ${theme.bgTertiary} ${theme.hover}`}
                        onClick={() => {
                            if (learning && !window.confirm('Close the workspace? Unsaved edits will be lost.')) return;
                            setCoding(learning ? null : {key: lessonKey, code: true});
                        }}>
                        <Columns2 size={16} aria-hidden="true" />{learning ? 'Close workspace' : 'Learn and Code'}
                    </button>}
                    {pythonFile && (
                        <PlaygroundLauncher key={docLoadId} theme={theme} label="Run Python" filename={pythonFile.entry.name}>
                            <PythonPlayground embedded {...pythonFile} />
                        </PlaygroundLauncher>
                    )}
                    {onSpeed && <ReadingControls theme={theme} reflow={isText || isMarkdown}
                        style={reading} setStyle={setReading} speed={playbackSpeed} onSpeed={onSpeed} sleepTimer={sleepTimer} offline={offline}
                        scale={scale} setScale={setScale} />}
                    <button className={`md:hidden ml-auto px-2 font-semibold rounded-lg ${theme.bgTertiary}`}
                        aria-expanded={toolsOpen} onClick={() => setToolsOpen(open => !open)}>
                        Tools
                    </button>
                    <div className={toolsOpen ? 'contents' : 'hidden md:contents'}>
                    {/* CENTER: Zoom Controls */}
                    <div className="flex items-center gap-1">
                        <button
                            onClick={() => setScale(s => Math.max(0.5, s - 0.2))}
                            className={`p-2 rounded-lg transition-all ${theme.hover} ${theme.textSecondary} hover:text-blue-500`}
                            title="Zoom Out (Ctrl+-)"
                        >
                            <ZoomOut size={18} />
                        </button>
                        <div className={`px-3 py-1.5 rounded-lg ${theme.bgTertiary} border ${theme.border} min-w-[70px] text-center`}>
                            <span className={`text-sm font-bold ${theme.text}`}>{Math.round(scale * 100)}%</span>
                        </div>
                        <button
                            onClick={() => setScale(s => Math.min(3, s + 0.2))}
                            className={`p-2 rounded-lg transition-all ${theme.hover} ${theme.textSecondary} hover:text-blue-500`}
                            title="Zoom In (Ctrl++)"
                        >
                            <ZoomIn size={18} />
                        </button>
                        <div className={`w-px h-6 ${theme.border} mx-2`}></div>
                        <button
                            onClick={() => setScale(1.0)}
                            className={`p-2 rounded-lg transition-all ${theme.hover} ${theme.textSecondary} hover:text-blue-500`}
                            title="Reset Zoom"
                        >
                            <RotateCcw size={16} />
                        </button>
                    </div>

                    {/* RIGHT: Fit Options + Chat actions. flex-wrap so this wide
                        cluster wraps within itself on narrow screens instead of
                        running past the right edge (mobile toolbar overflow). */}
                    <div className="flex flex-wrap items-center gap-1">
                      {/* Secondary controls: inline at md+, collapsed into the
                          "⋯" dropdown on narrow/mobile screens (see below). */}
                      <div className="hidden md:flex items-center gap-1">
                        <button
                            onClick={() => setScale(0.8)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${theme.hover} ${scale === 0.8 ? 'bg-blue-600 text-white' : theme.textSecondary}`}
                            title="Fit Page"
                        >
                            <Minimize size={14} className="inline mr-1" />
                            Fit
                        </button>
                        <button
                            onClick={() => setScale(1.2)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${theme.hover} ${scale === 1.2 ? 'bg-blue-600 text-white' : theme.textSecondary}`}
                            title="Fit Width"
                        >
                            <Maximize size={14} className="inline mr-1" />
                            Width
                        </button>
                        {(onAskAboutPage || onIndexDocument) && (
                            <div className={`w-px h-6 ${theme.border} mx-1`}></div>
                        )}
                        {onAskAboutPage && (
                            <button
                                onClick={() => onAskAboutPage(currentPage)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${theme.hover} ${theme.textSecondary} hover:text-blue-500`}
                                title="Ask the model about this page"
                            >
                                <MessageSquare size={14} className="inline mr-1" />
                                Ask page
                            </button>
                        )}
                      </div>
                        {((onIndexDocument && !isConverted) || canShowConvert) && setDocProjectId && setDocTagsText && (
                            <div className="flex items-center gap-1" title="Optional: attach this document to a project and/or tags when it's sent to the server">
                                <select
                                    value={docProjectId || ''}
                                    onChange={(e) => setDocProjectId(e.target.value)}
                                    aria-label="Project for this document"
                                    className={`text-xs px-1.5 py-1.5 rounded-lg border ${theme.border} ${theme.bgTertiary} ${theme.text} max-w-[110px]`}
                                >
                                    <option value="">No project</option>
                                    {(projects || []).map((p) => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </select>
                                <input
                                    type="text"
                                    value={docTagsText || ''}
                                    onChange={(e) => setDocTagsText(e.target.value)}
                                    placeholder="tags, comma-sep"
                                    aria-label="Tags for this document"
                                    className={`text-xs px-1.5 py-1.5 rounded-lg border ${theme.border} ${theme.bgTertiary} ${theme.text} w-24`}
                                />
                            </div>
                        )}
                        {onIndexDocument && !isConverted && (
                            <IndexButton
                                theme={theme}
                                state={indexEntry?.state || 'idle'}
                                chunkCount={indexEntry?.chunkCount}
                                embeddedCount={indexEntry?.embeddedCount}
                                queued={indexEntry?.queued}
                                queueAhead={indexEntry?.queueAhead}
                                onIndex={onIndexDocument}
                            />
                        )}
                        {canShowConvert && (
                            <ConvertButton
                                theme={theme}
                                state={convertState || 'idle'}
                                pageCount={convertedPageCount}
                                progress={convertProgress}
                                error={convertError}
                                onClick={onOpenConvertDialog}
                            />
                        )}
                      {/* Converted-doc view/export controls: inline at md+. */}
                      <div className="hidden md:flex items-center gap-1">
                        {isConverted && setViewMode && (
                            <div className={`flex items-center ml-1 rounded-lg border ${theme.border} overflow-hidden`}>
                                <button
                                    onClick={() => setViewMode('pdf')}
                                    className={`px-2 py-1.5 text-xs font-bold flex items-center transition-all ${
                                        pdfLit
                                            ? 'bg-blue-600 text-white'
                                            : `${theme.bgTertiary} ${theme.textSecondary} ${theme.hover}`
                                    }`}
                                    title="Show the original PDF rendering"
                                >
                                    <FileType size={12} className="inline mr-1" />
                                    PDF
                                </button>
                                {canShowBoth && (
                                    <button
                                        onClick={() => setViewMode('both')}
                                        className={`px-2 py-1.5 text-xs font-bold flex items-center transition-all ${
                                            showingBoth
                                                ? 'bg-blue-600 text-white'
                                                : `${theme.bgTertiary} ${theme.textSecondary} ${theme.hover}`
                                        }`}
                                        title="Show the PDF and the Markdown side by side"
                                    >
                                        <Columns2 size={12} className="inline mr-1" />
                                        Both
                                    </button>
                                )}
                                <button
                                    onClick={() => setViewMode('md')}
                                    className={`px-2 py-1.5 text-xs font-bold flex items-center transition-all ${
                                        viewMode === 'md'
                                            ? 'bg-blue-600 text-white'
                                            : `${theme.bgTertiary} ${theme.textSecondary} ${theme.hover}`
                                    }`}
                                    title="Show the docling-converted Markdown"
                                >
                                    <FileText size={12} className="inline mr-1" />
                                    MD
                                </button>
                            </div>
                        )}
                        {isConverted && onExportMarkdown && (
                            <button
                                onClick={onExportMarkdown}
                                className={`p-1.5 rounded-lg transition-all ${theme.hover} ${theme.textSecondary} hover:text-blue-500`}
                                title="Download the converted Markdown as a .md file"
                            >
                                <Download size={14} />
                            </button>
                        )}
                        {isConverted && onDeleteMarkdown && (
                            <button
                                onClick={onDeleteMarkdown}
                                className={`p-1.5 rounded-lg transition-all ${theme.hover} ${theme.textSecondary} hover:text-red-500`}
                                title="Delete the converted Markdown + embeddings from the server"
                            >
                                <Trash2 size={14} />
                            </button>
                        )}
                      </div>
                        <PdfToolbarMenu theme={theme} actions={toolbarMenuActions} />
                    </div>
                    </div>
                </div>
            )}

            {split && <div role="group" aria-label="Lesson view"
                className={`flex shrink-0 border-b @min-[52rem]/lesson:hidden ${theme.bgSecondary} ${theme.border}`}>
                {['Lesson', 'Code'].map((label, i) => <button key={label} type="button"
                    aria-pressed={coding.code === Boolean(i)}
                    onClick={() => setCoding({...coding, code: Boolean(i)})}
                    className={`min-h-10 flex-1 border-b-2 text-sm font-semibold ${coding.code === Boolean(i) ? 'border-blue-500' : 'border-transparent'}`}>
                    {label}
                </button>)}
            </div>}
            <div className="flex min-h-0 flex-1">
            <div className={`min-w-0 flex-1 flex-col ${split && coding.code ? 'hidden @min-[52rem]/lesson:flex' : 'flex'}`}>
            {/* SIDE BY SIDE: the PDF page and its Markdown, one column each. Each column scrolls on its own; the
                reader's one current page keeps them together (the Markdown scrolls to the page the PDF shows, and
                scrolling the Markdown turns the PDF page). */}
            {showingBoth && (
                <div className={`flex-1 flex min-h-0 ${darkMode ? 'bg-slate-900/50' : 'bg-slate-300/30'}`}>
                    <div ref={pdfContainerRef} data-pane="pdf" tabIndex={0} role="region" aria-label="PDF pages"
                        className="flex-1 min-w-0 overflow-auto p-2 md:p-4 flex justify-center-safe custom-scrollbar">
                        <div className={`relative ${theme.canvasBg} shadow-2xl rounded-sm border ${theme.border}`} style={{ height: 'fit-content' }}>
                            {pdfPage}
                        </div>
                    </div>
                    <div data-pane="md"
                        className={`@container flex-1 min-w-0 overflow-auto p-2 md:p-4 border-l ${theme.border} custom-scrollbar`}>
                        <div className={`${theme.canvasBg} shadow-2xl rounded-sm border ${theme.border}`}>
                            {mdReader}
                        </div>
                    </div>
                </div>
            )}

            {/* DOCUMENT CONTAINER (PDF canvas or text page). A query container,
                so a text page sizes to this column (100cqw), not the window:
                the chat beside the page narrows it. Safe centering: a page
                wider than the column starts at its left edge, scrollable,
                instead of being cut off on the left. */}
            {!showingBoth && (
            <div
                ref={pdfContainerRef}
                data-reading-pane=""
                data-focus-mode={distractionFree || undefined}
                data-face={reading.face}
                style={{ '--reading-width': reading.width + 'ch', '--reading-spacing': reading.spacing }}
                tabIndex={0}
                role="region"
                aria-label={hasDoc ? 'Document pages' : 'Open a document'}
                className={`@container flex-1 overflow-auto p-2 md:p-6 flex justify-center-safe custom-scrollbar ${hasDoc ? (darkMode ? 'bg-slate-900/50' : 'bg-slate-300/30') : theme.bg} `}
            >
                <div
                    className={hasDoc ? `relative ${theme.canvasBg} shadow-lg rounded-sm border ${theme.border}` : 'w-full min-w-0'}
                    style={{
                        height: hasDoc ? 'fit-content' : undefined,
                        maxWidth: effectiveIsMobile ? '100%' : undefined,
                        width: isText || isMarkdown ? '100%' : undefined,
                        maxInlineSize: isText || isMarkdown ? '68rem' : undefined,
                    }}
                >
                    {hasDoc ? (
                        showingMdView ? (
                            mdReader
                        ) : isMarkdown ? (
                            <MarkdownPageRenderer follow={reading.follow}
                                theme={theme}
                                darkMode={darkMode}
                                pageData={markdownPageData}
                                currentSentenceIndex={currentSentenceIndex}
                                scale={scale}
                                effectiveIsMobile={effectiveIsMobile}
                            />
                        ) : isText ? (
                            <TextPageRenderer follow={reading.follow}
                                theme={theme}
                                darkMode={darkMode}
                                sentences={textItems}
                                currentSentenceIndex={currentSentenceIndex}
                                scale={scale}
                                effectiveIsMobile={effectiveIsMobile}
                            />
                        ) : (
                            pdfPage
                        )
                    ) : (
                        <WelcomeScreen
                            theme={theme}
                            fileInputRef={fileInputRef}
                            recentBooks={recentBooks}
                            openFromLibrary={openFromLibrary}
                            onOpenLibraryDoc={onOpenLibraryDoc}
                            apiHost={apiHost} apiPort={apiPort}
                            removeFromLibrary={removeFromLibrary}
                            openFolder={openFolder}
                            onOpenSample={onOpenSample}
                            canChat={canChat}
                        />
                    )}
                </div>
            </div>
            )}
            </div>
            {learning && <aside key={lessonKey} ref={codingRef} data-coding-pane="" aria-label="Coding workspace" data-own-keys
                className={`min-w-0 flex-1 overflow-auto border-l p-2 md:p-4 ${theme.bg} ${theme.border} ${
                    distractionFree ? 'hidden' : coding.code ? 'block' : 'hidden @min-[52rem]/lesson:block'}`}>
                {lessonProjectId
                    ? <ProjectPlayground compact owner={lessonOwner} api={lessonApi} projectId={lessonProjectId} theme={theme} />
                    : <ScratchPlayground workspace={theme} />}
            </aside>}
            </div>
        </section>
    );
}
