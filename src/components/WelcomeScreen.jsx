import { useState } from 'react';
import PlaygroundLauncher from '../playground/PlaygroundLauncher';
import ScratchPlayground from '../playground/ScratchPlayground';
import LibraryPicker from './LibraryPicker';
import ReadingSample from './ReadingSample';
import { FolderOpen, Upload, BookOpen, FileText, FileCode, Trash2, Library } from 'lucide-react';

export default function WelcomeScreen({
    theme,
    fileInputRef,
    recentBooks,
    openFromLibrary,
    onOpenLibraryDoc, apiHost, apiPort,
    removeFromLibrary,
    openFolder,
    onOpenSample,
    canChat,
}) {
    const [showLibrary, setShowLibrary] = useState(false);
    return (
        <div className="welcome">
            {theme.scene && <iframe className="welcome-forest" src={theme.scene}
                title="Forest landscape" aria-hidden="true" tabIndex={-1}
                onLoad={event => {
                    const frame = event.currentTarget;
                    frame.hidden = !frame.contentDocument?.documentElement.dataset.forest;
                }} />}
            <div className="welcome-layout">
                <div className="welcome-intro">
                    <h2 className="reader-title">{canChat ? 'Read, listen and ask questions.' : 'Read at your own pace.'}</h2>
                    <p className={theme.textSecondary}>
                        {canChat ? 'Listen to a document, pin a passage and ask AI to explain it in simpler terms.' : 'Open a document and follow the text as your chosen voice reads it aloud.'}
                    </p>
                    <div className="flex flex-wrap gap-2 text-sm">
                        <button onClick={() => fileInputRef.current.click()} className="bg-blue-600 text-white hover:bg-blue-700">
                            <Upload size={18} aria-hidden="true" /> Choose file
                        </button>
                        {onOpenLibraryDoc && (
                            <button aria-expanded={showLibrary} aria-controls="home-library"
                                onClick={() => setShowLibrary(value => !value)}
                                className={`border ${theme.border} ${theme.bgSecondary} ${theme.hover} aria-expanded:text-blue-600`}>
                                <Library size={18} aria-hidden="true" /> From Library
                            </button>
                        )}
                        <PlaygroundLauncher theme={theme} label="Python playground"
                            className={`border ${theme.border} ${theme.bgSecondary} ${theme.hover}`}>
                            <ScratchPlayground />
                        </PlaygroundLauncher>
                        {openFolder && (
                            <button onClick={openFolder} className={`border ${theme.border} ${theme.bgSecondary} ${theme.hover}`}>
                                <FolderOpen size={18} aria-hidden="true" /> Open folder
                            </button>
                        )}
                    </div>
                    <div id="home-library" hidden={!showLibrary} data-own-keys
                        className={`mt-3 rounded-xl border p-2 text-sm ${theme.border} ${theme.bgSecondary}`}>
                        {showLibrary && <LibraryPicker theme={theme} apiHost={apiHost} apiPort={apiPort} onOpen={onOpenLibraryDoc} />}
                    </div>
                    <div className={`mt-4 text-sm ${theme.textMuted}`}>
                        <span className="hidden md:inline">Or drop a file here · </span>PDF, TXT, Markdown or Python
                    </div>
                    <details className="mt-4 text-sm">
                        <summary className="cursor-pointer py-3 font-semibold text-blue-600">Getting started</summary>
                        <ol className={`list-decimal pl-5 space-y-2 leading-relaxed ${theme.textSecondary}`}>
                            <li>Choose a file, open a saved document from Library or try the sample story.</li>
                            <li>Press play to listen. Open Reading preferences to adjust the speed.</li>
                            {canChat && <li>Select a passage and choose Ask AI to add it to a chat. Review the passage before sending.</li>}
                        </ol>
                    </details>
                </div>
                {onOpenSample && <ReadingSample theme={theme} onOpenSample={onOpenSample} canChat={canChat} />}
            </div>

            {/* LIBRARY - Recent Books */}
            {recentBooks.length > 0 && (
                <div className={`w-full mt-8 border-t ${theme.borderSecondary} pt-6`}>
                    <div className="flex items-center gap-2 mb-4">
                        <Library size={18} className={theme.textMuted} />
                        <h3 className={`text-sm font-bold ${theme.textSecondary}`}>Recently opened</h3>
                    </div>
                    <div className="recent-grid">
                        {recentBooks.map((book) => {
                            const isText = book.fileType === 'text';
                            const isMarkdown = book.fileType === 'markdown';
                            const Icon = isMarkdown ? FileCode : isText ? FileText : BookOpen;
                            const tileGradient = isMarkdown
                                ? 'from-teal-600 to-slate-800'
                                : isText
                                    ? 'from-emerald-500 to-teal-600'
                                    : 'from-blue-500 to-cyan-600';
                            const displayName = book.fileName.replace(/\.(pdf|txt|md|markdown)$/i, '');
                            return (
                            <div key={book.fileName} className={`flex min-w-0 items-center rounded-xl ${theme.bgSecondary}`}>
                                <button
                                    aria-label={`Open ${displayName}`}
                                    onClick={() => openFromLibrary(book.fileName)}
                                    className={`flex flex-1 items-center min-w-0 gap-3 p-3 rounded-xl text-left ${theme.hover}`}
                                >
                                    <div className={`w-10 h-10 rounded-lg bg-gradient-to-br ${tileGradient} flex items-center justify-center text-white flex-shrink-0`}>
                                        <Icon size={18} />
                                    </div>
                                    <div className="overflow-hidden">
                                        <p className={`font-medium text-sm ${theme.text} truncate`}>
                                            {displayName}
                                        </p>
                                        <p className={`text-xs ${theme.textMuted}`}>
                                            {(book.size / 1024 / 1024).toFixed(1)} MB • {new Date(book.lastOpened).toLocaleDateString()}
                                        </p>
                                    </div>
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); removeFromLibrary(book.fileName, e); }}
                                    aria-label={`Remove ${book.fileName} from library`}
                                    className={`p-3 rounded-lg mr-1 ${theme.textSecondary} ${theme.hover} hover:text-red-600`}
                                    title="Remove from library"
                                >
                                    <Trash2 size={14} />
                                </button>
                            </div>
                            );
                        })}
                    </div>

                </div>
            )}
        </div>
    );
}
