import SoundBook from './SoundBook';
import {
    Play, Pause, Square, Upload, SkipForward, SkipBack,
    Loader2, Download, Keyboard, Clock,
    PanelLeftClose, Menu, Home, Headphones, X, Maximize2, Settings as SettingsIcon, MessagesSquare
} from 'lucide-react';
import HeaderOverflowMenu from './HeaderOverflowMenu';
import ProfileMenu from './ProfileMenu';
import NotificationBell from './NotificationBell';
import ViewSwitcher, { ViewMenu } from './ViewSwitcher';
import NarrationMiniPlayer from './NarrationMiniPlayer';

export default function Header({
    theme,
    darkMode,
    hasDocument,
    status,
    isPlaying,
    isLocalhost, setIsLocalhost,
    isDownloading,
    textItems,
    showHeaderControlsOnMobile,
    appName = 'Natural Reader',
    sidebarOpen, setSidebarOpen,
    showShortcuts, setShowShortcuts,
    fileInputRef,
    // View mode
    viewMode, setViewMode,
    isAdmin,
    canReader,
    canChat,
    // Playback controls
    handlePlayPause,
    stopPlayback,
    skipToNextSentence,
    skipToPrevSentence,
    setDarkMode,
    downloadPageAudio,
    handleFileUpload,
    calculateEstimatedTimeRemaining,
    playbackSpeed,
    onGoHome,
    onDownloadBookAudio,
    bookProgress,
    onCancelBookDownload,
    onEnterDistractionFree,
    workspaceName,
    onCloseWorkspace,
    user,
    apiHost, apiPort,
    onLogout,
    // { held, docName, currentPage, numPages, pausedForChat }: the narration
    // outside the reader (NarrationMiniPlayer).
    narration = null,
    onOpenSettings,
    // The profile menu's "Phone lines" (shown to someone who manages a line).
    onOpenPhoneLines,
    // The bell (useNotifications' {count, action, refresh}); null while nobody is signed in hides it.
    notifications = null,
    onOpenNotice,
    // Chat beside the page (reader, wide screens): null hides the toggle.
    chatPanelOpen = false,
    onToggleChatPanel = null,
}) {
    const isExportingBook = !!bookProgress;
    // Reader-only chrome (playback, downloads, overflow menu, upload) shows
    // in the reader view only — not in chat, not in the admin console.
    const inReader = viewMode === 'reader';
    return (
        <header className={`reader-header min-h-[52px] md:min-h-16 max-lg:flex-wrap shrink-0 ${theme.bgSecondary} border-b ${theme.border} px-2 md:px-3 flex items-center justify-between z-20 sticky top-0 transition-colors duration-300`}>
            <div className="flex items-center gap-0 md:gap-2 shrink-0">
                <div className="w-11 flex justify-center items-center">
                    {(viewMode === 'chat' || (inReader && hasDocument)) ? (
                        <button
                            aria-expanded={sidebarOpen}
                            onClick={() => setSidebarOpen(!sidebarOpen)}
                            className={`p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${theme.textSecondary} hover:text-blue-500`}
                            title={sidebarOpen ? "Hide Sidebar" : "Show Sidebar"}
                        >
                            {sidebarOpen ? <PanelLeftClose size={20} /> : <Menu size={20} />}
                        </button>
                    ) : (
                        <SoundBook className="w-10 text-blue-500" />
                    )}
                </div>
                <div className="hidden min-[1440px]:block w-36">
                    <h1 className={`text-base max-w-full truncate font-semibold tracking-tight ${theme.text}`} title={appName}>{appName}</h1>
                    <p className="text-[10px] font-bold text-blue-500 truncate max-w-full">{status}</p>
                </div>
                <ViewSwitcher theme={theme} viewMode={viewMode} setViewMode={setViewMode} isAdmin={isAdmin} canReader={canReader} canChat={canChat}
                    className="hidden lg:flex" />
                <ViewMenu theme={theme} viewMode={viewMode} setViewMode={setViewMode} isAdmin={isAdmin} canReader={canReader} canChat={canChat}
                    className="lg:hidden" />
            </div>
            {workspaceName && (
                <div className="max-lg:order-last max-lg:w-full min-w-0 flex items-center gap-1 text-xs px-2 py-1 rounded bg-blue-500/10 text-blue-500">
                    <span title={workspaceName} className="truncate max-w-[140px]">📁 {workspaceName}</span>
                    <button onClick={onCloseWorkspace} aria-label="Close folder" title="Close folder" className="shrink-0 size-7 hover:opacity-70">×</button>
                </div>
            )}

            {/* PLAYBACK CONTROLS — reader mode only */}
            {inReader && hasDocument && (
            <div className={`max-md:order-last max-md:w-full max-md:justify-center ${showHeaderControlsOnMobile ? 'flex' : 'hidden md:flex'} items-center gap-2 ${theme.bgTertiary} p-1 rounded-xl border ${theme.border} shadow-inner`}>
                <button
                    onClick={skipToPrevSentence}
                    className={`p-2 ${theme.hover} rounded-lg transition-colors ${theme.textSecondary}`}
                    title="Previous (Shift+←)"
                >
                    <SkipBack size={18} />
                </button>
                <button
                    onClick={handlePlayPause}
                    className={`px-6 py-2 rounded-lg font-bold flex items-center gap-2 transition-all min-w-[120px] justify-center ${isPlaying
                        ? `${theme.bgSecondary} text-amber-500 shadow-sm`
                        : 'bg-blue-600 text-white shadow-md hover:bg-blue-700 hover:shadow-lg'
                        }`}
                    title="Play/Pause (Space)"
                >
                    {isPlaying ? <><Pause size={18} fill="currentColor" /> Pause</> : <><Play size={18} fill="currentColor" /> Read</>}
                </button>
                <button
                    onClick={skipToNextSentence}
                    className={`p-2 ${theme.hover} rounded-lg transition-colors ${theme.textSecondary}`}
                    title="Next (Shift+→)"
                >
                    <SkipForward size={18} />
                </button>
                <div className={`w-px h-6 ${theme.border} mx-1`}></div>
                <button
                    onClick={stopPlayback}
                    className={`p-2 ${theme.hover} ${theme.textMuted} hover:text-red-500 rounded-lg`}
                    title="Stop (Esc)"
                >
                    <Square size={16} fill="currentColor" />
                </button>
            </div>
            )}

            {/* NARRATION — outside the reader, while it has a place in the document */}
            {!inReader && hasDocument && narration?.held && (
                <NarrationMiniPlayer
                    theme={theme}
                    docName={narration.docName}
                    currentPage={narration.currentPage}
                    numPages={narration.numPages}
                    isPlaying={isPlaying}
                    pausedForChat={narration.pausedForChat}
                    onPlayPause={handlePlayPause}
                    onStop={stopPlayback}
                    onShowReader={() => setViewMode('reader')}
                />
            )}

            {/* RIGHT CONTROLS */}
            <div className="header-actions flex items-center gap-0.5 md:gap-1">
                {inReader && onToggleChatPanel && (
                    <button
                        onClick={onToggleChatPanel}
                        aria-pressed={chatPanelOpen}
                        className={`p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${chatPanelOpen ? 'text-blue-500' : `${theme.textSecondary} hover:text-blue-500`}`}
                        title={chatPanelOpen ? 'Close the chat beside the page' : 'Chat beside the page'}
                    >
                        <MessagesSquare size={20} />
                    </button>
                )}
                {/* Estimated Time */}
                {inReader && hasDocument && calculateEstimatedTimeRemaining(playbackSpeed) && (
                    <div className={`hidden 2xl:flex items-center gap-2 px-3 py-1.5 rounded-lg border ${theme.border} text-[10px] font-bold ${theme.textSecondary}`}>
                        <Clock size={12} />
                        {calculateEstimatedTimeRemaining(playbackSpeed)}
                    </div>
                )}

                {/* Download Page Audio */}
                {inReader && hasDocument && isLocalhost && (
                    <button
                        onClick={downloadPageAudio}
                        disabled={isDownloading || textItems.length === 0 || isExportingBook}
                        className={`hidden xl:block p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${isDownloading || isExportingBook ? 'opacity-50 cursor-wait' : theme.textSecondary + ' hover:text-green-500'}`}
                        title="Download Page Audio"
                    >
                        {isDownloading ? <Loader2 size={20} className="animate-spin" /> : <Download size={20} />}
                    </button>
                )}

                {/* Download Book Audio — full document → single .wav.
                    While exporting, this slot morphs into a small progress
                    indicator with a Cancel button. */}
                {inReader && hasDocument && isLocalhost && onDownloadBookAudio && (
                    isExportingBook ? (
                        <div className={`hidden xl:flex items-center gap-2 px-3 py-1.5 rounded-xl border ${theme.border} ${theme.bgTertiary} ${theme.textSecondary}`}>
                            <Loader2 size={14} className="animate-spin text-green-500" />
                            <div className="text-[10px] leading-tight">
                                {bookProgress.total ? (
                                    <div className="font-bold">
                                        {bookProgress.current}/{bookProgress.total}
                                    </div>
                                ) : null}
                                <div className={`max-w-20 truncate ${theme.textMuted}`} title={bookProgress.label}>{bookProgress.label}</div>
                            </div>
                            <button
                                onClick={onCancelBookDownload}
                                className={`p-1 rounded-md ${theme.hover} hover:text-red-500`}
                                title="Cancel audiobook export"
                            >
                                <X size={14} />
                            </button>
                        </div>
                    ) : (
                        <button
                            onClick={onDownloadBookAudio}
                            disabled={isDownloading}
                            className={`hidden xl:block p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${theme.textSecondary} hover:text-green-500 disabled:opacity-50`}
                            title="Export the entire document as a single audiobook .wav"
                        >
                            <Headphones size={20} />
                        </button>
                    )
                )}

                {/* Keyboard Shortcuts */}
                <button
                    onClick={() => setShowShortcuts(!showShortcuts)}
                    className={`hidden ${inReader ? 'xl:block' : 'lg:block'} p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${theme.textSecondary} hover:text-blue-500`}
                    title="Keyboard Shortcuts"
                >
                    <Keyboard size={20} />
                </button>

                {/* Distraction-free mode — hides Header, sidebar, bottom nav,
                    and the PDF toolbar. Keyboard shortcut F also toggles.
                    Desktop only — mobile uses the overflow menu. */}
                {onEnterDistractionFree && inReader && hasDocument && (
                    <button
                        onClick={onEnterDistractionFree}
                        className={`hidden xl:block p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${theme.textSecondary} hover:text-blue-500`}
                        title="Distraction-free mode (F)"
                    >
                        <Maximize2 size={20} />
                    </button>
                )}

                {/* Home Button — desktop only; mobile uses the overflow menu. */}
                {inReader && hasDocument && onGoHome && (
                    <button
                        onClick={onGoHome}
                        className={`hidden xl:block p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${theme.textSecondary} hover:text-blue-500`}
                        title="Close document and return to your library"
                    >
                        <Home size={20} />
                    </button>
                )}

                {inReader && (
                    <HeaderOverflowMenu
                        theme={theme}
                        darkMode={darkMode}
                        isLocalhost={isLocalhost}
                        setIsLocalhost={setIsLocalhost}
                        setDarkMode={setDarkMode}
                        onOpenFile={() => fileInputRef.current.click()}
                        onDownloadPageAudio={downloadPageAudio}
                        isDownloading={isDownloading}
                        downloadEnabled={hasDocument && isLocalhost && textItems.length > 0}
                        onShowShortcuts={() => setShowShortcuts(true)}
                        onEnterDistractionFree={onEnterDistractionFree}
                        onGoHome={onGoHome}
                        onDownloadBookAudio={onDownloadBookAudio}
                        onCancelBookDownload={onCancelBookDownload}
                        bookProgress={bookProgress}
                        hasDocument={hasDocument}
                    />
                )}

                {/* Upload Button — reader mode only */}
                {inReader && (
                    <button
                        aria-label="Open file"
                        onClick={() => fileInputRef.current.click()}
                        className="hidden xl:block p-2.5 bg-gradient-to-r from-slate-700 to-slate-800 text-white rounded-xl hover:from-slate-600 hover:to-slate-700 transition-all shadow-md"
                    >
                        <Upload size={20} />
                    </button>
                )}
                {/* Notifications, Settings gear, profile menu — persistent, all widths */}
                {notifications && (
                    <NotificationBell theme={theme} apiHost={apiHost} apiPort={apiPort}
                        count={notifications.count} action={notifications.action}
                        onRefresh={notifications.refresh} onOpenTarget={onOpenNotice} />
                )}
                {/* On phones Settings is in the account menu. */}
                <button
                    onClick={() => onOpenSettings?.()}
                    className={`p-2.5 ${theme.bgTertiary} rounded-xl ${theme.hover} transition-all ${theme.textSecondary} hover:text-blue-500 hidden md:block`}
                    title="Settings"
                >
                    <SettingsIcon size={20} />
                </button>
                <ProfileMenu theme={theme} user={user} apiHost={apiHost} apiPort={apiPort} darkMode={darkMode} setDarkMode={setDarkMode} onOpenSettings={onOpenSettings} onOpenPhoneLines={onOpenPhoneLines} onLogout={onLogout} />

                <input type="file" ref={fileInputRef} onChange={handleFileUpload} accept=".pdf,.txt,.py,.md,.markdown,text/plain,text/markdown,application/pdf" className="hidden" />
            </div>
        </header>
    );
}
