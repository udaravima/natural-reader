import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Loader2 } from 'lucide-react';

// Hooks
import { usePersistedState, migratePersisted, resetPersisted, runOnce } from './hooks/usePersistedState';
import { useMobileDetect } from './hooks/useMobileDetect';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { usePageTurns } from './hooks/usePageTurns';
import ScratchPlayground from './playground/ScratchPlayground'
import { useTheme } from './hooks/useTheme';
import { usePdfEngine } from './hooks/usePdfEngine';
import { useReaderMediaSession } from './hooks/useReaderMediaSession';
import { useTtsEngine } from './hooks/useTtsEngine';
import { useChatEngine } from './hooks/useChatEngine';
import { useAuth } from './hooks/useAuth';
import { useViewModeGuard } from './hooks/useViewModeGuard';
import { useSpeechStatus } from './hooks/useSpeechWindow';
import { useTalk } from './hooks/useTalk';
import { useDocMetaPicker } from './hooks/useDocMetaPicker';
import { makePin } from './hooks/pins';
import { migrateModelId } from './lib/modelIds';

// Constants
import { serverContextSize } from './lib/inferenceLimits';
import { useDeploymentDefaults } from './hooks/useDeploymentDefaults';
import { useDiagramSettings } from './hooks/useDiagramSettings';

// Utils
import { apiFetch } from './utils/apiFetch';
import { noDocIdMessage, openDocHash, readOpenDocBytes } from './utils/docHash';
import { useWorkspaceRestore } from './hooks/useWorkspaceRestore';
import { useUserDraft } from './hooks/useUserDraft';
import { ownedBy, visibleTo } from './lib/visibleTo';
import { getBook } from './db';
import { saveWorkspaceState, clearWorkspaceState, getWorkspaceState } from './db';
import {
  registerDocument, linkDocToProject, parseTagsInput, requestReindex, deleteConvertedMarkdown,
} from './lib/docMeta';
import { describeRefusal } from './lib/apiErrors';
import { pollIndexUntilSettled, pollConvertUntilSettled } from './lib/docStatusPoller';
import { WorkspaceProvider } from './lib/WorkspaceContext';
import { createFsaWorkspace, createSnapshotWorkspace, pickEntryFile, isMarkdownPath } from './lib/workspace';

// Components
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import { AuthGate } from './components/auth/AuthGate';
import { useAppIdentity } from './lib/appIdentity';
import { hasAccess } from './lib/access';
import PdfViewer from './components/PdfViewer';
import { DebugChat } from './playground/debugChat';
import ChatView from './components/ChatView';
import ChatSidebar from './components/ChatSidebar';
import { AdminConsole } from './components/admin/AdminConsole';
import LibraryPage from './components/library/LibraryPage';
import PhoneLinesPage from './components/phone/PhoneLinesPage';
import { openPosition } from './lib/readingPosition';
import { fetchDocFile } from './lib/serverDocFile';
import { highlightQuote } from './lib/citedQuote';
import { openServerDoc, openCitation, openNoticeTarget } from './lib/openDoc';
import { useNotifications } from './hooks/useNotifications';
import SettingsDialog from './components/settings/SettingsDialog';
import ChatSidePanel from './components/chat/ChatSidePanel';
import ReadAloudBubble from './components/chat/ReadAloudBubble';
import FloatingTalk from './components/speech/FloatingTalk';
import { ProfilePanel } from './components/account/ProfilePanel';
import MobileBottomNav from './components/MobileBottomNav';
import DoclingConvertDialog from './components/DoclingConvertDialog';
import { useConvertLimits } from './hooks/useConvertLimits';
import NameMatchDialog from './components/projects/NameMatchDialog';
import { useProjectFiling } from './hooks/useProjectFiling';
import { useVersionStatus } from './hooks/useVersionStatus';
import OldVersionBanner from './components/OldVersionBanner';
import { projectsApi } from './lib/projectsApi';
import DistractionFreeBar from './components/DistractionFreeBar';

// Overlays
import DragOverlay from './components/overlays/DragOverlay';
import ToastNotification from './components/overlays/ToastNotification';
import ContextMenu from './components/overlays/ContextMenu';
import KeyboardShortcutsModal from './components/overlays/KeyboardShortcutsModal';
import ReadSelectionButton from './components/overlays/ReadSelectionButton';

const NO_TALK_CHOICES = {};   // one object, so Talk's settings don't change on every render

export default function App() {
  // One-time migration: 'localhost' was the pre-auth default apiHost, but every
  // /v1 call now sends credentials — a cross-origin localhost:5173 →
  // localhost:8000 fetch is always CORS-blocked (credentials + wildcard origin
  // is rejected by browsers) and the OIDC session cookie only rides same-origin
  // requests. Blank = same-origin (Vite dev proxy / reverse proxy), the
  // supported setup. Must run before the usePersistedState hook reads the key.
  migratePersisted('apiHost', 'localhost', '');
  // Same trap, different spelling: '127.0.0.1' is also a cross-origin host for
  // the cookie (localhost ≠ 127.0.0.1), so it needs the same rewrite.
  migratePersisted('apiHost', '127.0.0.1', '');
  // Until 2.3.x every setting saved its default on first load as if chosen, so
  // the new defaults (auto-read off, read once the reply is complete) would
  // never reach an existing browser. Those two forget their stored value once.
  runOnce('2.4-chat-tts-defaults', () => {
    resetPersisted('chatAutoTts');
    resetPersisted('chatTtsMode');
  });

  // --- PERSISTED SETTINGS ---
  const [darkMode, setDarkMode] = usePersistedState('darkMode', false);
  const [volume, setVolume] = usePersistedState('volume', 1.0);
  const [scale, setScale] = usePersistedState('scale', 1.2);
  const [isLocalhost, setIsLocalhost] = usePersistedState('isLocalhost', true);
  const [apiHost, setApiHost] = usePersistedState('apiHost', '');
  const [apiPort, setApiPort] = usePersistedState('apiPort', '8000');
  const auth = useAuth(apiHost, apiPort);
  const appIdentity = useAppIdentity(apiHost, apiPort);
  const signedInUserId = auth.state === 'active' ? auth.user?.id : null;
  // The header's bell (spec 2026-11-06): counts polled while someone is signed in and the tab is visible.
  const notifications = useNotifications(apiHost, apiPort, auth.state === 'active');
  // After this page's own Index / Convert / Retry settles, ask the bell again. The server writes the notice just
  // after the job ends, so wait a moment; the 60 s poll catches anything later.
  const refreshNoticesRef = useRef(null);
  useEffect(() => { refreshNoticesRef.current = notifications.refresh; });
  const refreshNoticesSoon = useCallback(() => { setTimeout(() => refreshNoticesRef.current?.(), 1500); }, []);
  // A notice asked the admin console for a section: {id, n}; cleared once the console has opened it.
  const [adminOpenRequest, setAdminOpenRequest] = useState(null);
  // Reader / Chat top-level view
  const [viewMode, setViewMode] = usePersistedState('viewMode', 'reader');
  // Admin → Defaults: what a setting the user hasn't chosen follows. Read again on leaving the console, so an admin
  // sees a change in their own chat without a reload.
  const deploymentDefaults = useDeploymentDefaults({
    active: auth.state === 'active', apiHost, apiPort, version: viewMode === 'admin',
  });
  // How diagrams draw their labels (Admin -> Deployment); the diagrams read it from the renderer.
  useDiagramSettings(apiHost, apiPort, auth.state === 'active');
  const [playbackSpeed, setPlaybackSpeed] = usePersistedState('playbackSpeed', deploymentDefaults.playbackSpeed);
  const [selectedVoice, setSelectedVoice] = usePersistedState('selectedVoice', deploymentDefaults.selectedVoice);
  const [requestTimeout, setRequestTimeout] = usePersistedState('requestTimeout', 15);
  const [unlimitedBatchTimeout, setUnlimitedBatchTimeout] = usePersistedState('unlimitedBatchTimeout', true);
  const [mobileBreakpoint, setMobileBreakpoint] = usePersistedState('mobileBreakpoint', 768);
  const [layoutMode, setLayoutMode] = usePersistedState('layoutMode', 'auto');
  const [showHeaderControlsOnMobile, setShowHeaderControlsOnMobile] = usePersistedState('showHeaderControlsOnMobile', false);
  // The admin console sets this while it is mounted. The header's exits (view buttons, Log out) run
  // through it so a dirty console asks before they unmount it; outside the console it runs them straight.
  const adminLeaveRef = useRef(null);
  const leaveAdmin = (run) => (adminLeaveRef.current ? adminLeaveRef.current(run) : run());
  const [selectedModel, setSelectedModel] = usePersistedState('selectedModel', '');
  const [chatTtsMode, setChatTtsMode] = usePersistedState('chatTtsMode', deploymentDefaults.chatTtsMode);
  const [chatAutoTts, setChatAutoTts] = usePersistedState('chatAutoTts', deploymentDefaults.chatAutoTts);
  // The thinking level picked in the message box, for all chats; null follows the admin's default. Sent only while the
  // server offers levels, and the server lowers one above what the admin allows (services/user_defaults.py).
  const [chatThink, setChatThink] = usePersistedState('chatThink', null);
  const thinkLevels = deploymentDefaults.thinkOptions ?? [];
  // 'auto' (the engine detects it) or a language code; sent with each voice-input recording.
  const [speechLanguage, setSpeechLanguage] = usePersistedState('speechLanguage', deploymentDefaults.speechLanguage);
  // Google's voice for this person's replies, when an admin has Google read them; '' for the admin's (Settings → Chat).
  const [googleVoice, setGoogleVoice] = usePersistedState('googleVoice', '');
  const [googleAccent, setGoogleAccent] = usePersistedState('googleAccent', '');   // '' : the admin's
  // Settings, Talk: what this person changed about how Talk listens, on this device; the server's are the defaults.
  const [talkChoices, setTalkChoices] = usePersistedState('talkSettings', NO_TALK_CHOICES);
  // Composer in-progress state lives here (not in ChatView) so switching tabs —
  // which unmounts ChatView — doesn't discard a half-typed message. The text
  // draft is persisted (survives a reload too); pending attachments (images and
  // text files) are in-memory only, to avoid packing their contents into localStorage.
  // Per signed-in user: the next user on this browser never sees it.
  const [chatDraft, setChatDraft] = useUserDraft(signedInUserId);
  const [chatPendingAttachments, setChatPendingAttachments] = useState([]);
  // Distraction-free reading: hides Header, sidebars, mobile bottom nav, and
  // the PdfViewer toolbar so only the page content + a small floating exit
  // pill remain. Persisted across reloads (some users prefer the immersive
  // layout as their default).
  const [codingOpen, setCodingOpen] = useState(false);
  const codingRef = useCallback(node => setCodingOpen(Boolean(node)), []);
  const [distractionFree, setDistractionFree] = usePersistedState('distractionFree', false);

  // --- TRANSIENT UI STATE ---
  const [status, setStatus] = useState('Initializing PDF Engine...');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [backendAvailable, setBackendAvailable] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);

  // Centralized toast helper — avoids scattered setTimeout patterns
  const showToast = useCallback((message, duration = 4000) => {
    setToastMessage(message);
    setTimeout(() => setToastMessage(null), duration);
  }, []);
  const [contextMenu, setContextMenu] = useState(null);
  const [sidebarTab, setSidebarTab] = useState('sentences');

  // Per-document index status keyed by sha256 doc_id. Shape:
  //   { state: 'idle' | 'uploading' | 'stored' | 'extracting' | 'extracted' | 'indexing' | 'indexed' | 'failed',
  //     chunkCount, embeddedCount }
  const [docIndexByDocId, setDocIndexByDocId] = useState({});
  // Computed hash for the currently open document — null until lazily hashed.
  // The open document's hash, tagged with the load it belongs to (see
  // usePdfEngine's docLoadId): a new load, even under the same file name, has
  // no id until its own bytes are hashed — never the previous document's.
  const [docHash, setDocHash] = useState({ loadId: -1, docId: null });

  // Per-document docling conversion status. Shape mirrors index:
  //   { state: 'idle' | 'uploading' | 'converting' | 'converted' | 'failed',
  //     pageCount, error, options }
  const [docConvertByDocId, setDocConvertByDocId] = useState({});
  // Whether the reader is showing the original PDF canvas or the converted MD.
  // Keyed by doc_id so the choice survives doc switches.
  const [docViewByDocId, setDocViewByDocId] = useState({});
  // Modal visibility for the docling options dialog.
  const [convertDialogOpen, setConvertDialogOpen] = useState(false);
  // What the admin lets the dialog offer; fetched each time it opens.
  const convertLimits = useConvertLimits(apiHost, apiPort, convertDialogOpen);

  // Project list for the optional register/upload picker (Task 9). Session-
  // level (not per-document): fetched once when signed in (below) — null while
  // loading, [] once loaded with no projects. The per-document picker *state*
  // lives in useDocMetaPicker, wired after pdfFileName is available.
  const [projects, setProjects] = useState(null);
  // Bumped when the Library creates a project, so the reader's picker refetches.
  const [projectsVersion, setProjectsVersion] = useState(0);

  const pdfContainerRef = useRef(null);
  // The open workspace folder and the reconnect banner belong to the user they
  // were opened for (src/lib/visibleTo.js): another user sees neither, from
  // the moment they sign in, even if a restore for the previous user lands late.
  const [ownedWorkspace, setOwnedWorkspace] = useState(null); // ownedBy(userId, ws)
  const workspace = visibleTo(ownedWorkspace, signedInUserId);
  const workspaceRef = useRef(null);
  const [workspaceEntryPath, setWorkspaceEntryPath] = useState(null);
  const folderInputRef = useRef(null);
  const [ownedReconnect, setOwnedReconnect] = useState(null); // ownedBy(userId, { rootName })
  const reconnect = visibleTo(ownedReconnect, signedInUserId);
  // Who is signed in now, for async work that started for someone else.
  const signedInUserRef = useRef(signedInUserId);
  useEffect(() => { signedInUserRef.current = signedInUserId; }, [signedInUserId]);

  // Mirror workspace into a ref so async restore/reconnect effects can check
  // whether a manual open happened during the await without reading stale state.
  useEffect(() => { workspaceRef.current = workspace; }, [workspace]);

  // --- HOOKS ---
  const [storedLook, setLook] = usePersistedState('appearance', 'classic');
  const look = ['blackforest', 'polarbear', 'both'].includes(storedLook) ? storedLook : 'classic';
  const [showForest, setShowForest] = usePersistedState('showForest', true);
  const theme = useTheme(darkMode, look, showForest);
  const [readAloudButton, setReadAloudButton] = usePersistedState('readAloudButton', 'rings');
  const [readAloudMovement, setReadAloudMovement] = usePersistedState('readAloudMovement', 1);
  const [talkPlace, setTalkPlace] = usePersistedState('talkPlace', 'behind');      // on a phone (TalkPhone)

  const { effectiveIsMobile, sidebarOpen, setSidebarOpen } = useMobileDetect(mobileBreakpoint, layoutMode);

  const pdfEngine = usePdfEngine({ scale, setStatus, setToastMessage });

  const {
    pdfDoc, pdfFileName, docLoadId, flushReadingPosition, docInLibrary, docBytes, fileType, currentPage, setCurrentPage, numPages,
    textItems, textItemsPage, isLibLoaded, pdfOutline, recentBooks,
    currentSentenceIndex, setCurrentSentenceIndex,
    canvasRef, textLayerRef, fileInputRef, sentenceRefs, playbackIndexRef,
    processFile, openFromLibrary, removeFromLibrary, refreshLibrary, handleFileUpload,
    calculateReadingProgress, calculateEstimatedTimeRemaining,
    markdownPageData,
    extractAllChunks,
    closeDocument,
    loadMarkdownDocument,
    loadTextDocument,
  } = pdfEngine;
  const currentDocId = pdfFileName && docHash.loadId === docLoadId ? docHash.docId : null;

  // The local library (src/db.js) is scoped to whichever user `setLibraryOwner`
  // currently names — set by useAuth as soon as /v1/auth/me resolves (and
  // cleared on logout/session loss). usePdfEngine's own recentBooks state
  // only reflects that the moment it's told to re-read, so re-fetch it
  // whenever the signed-in identity changes (sign-in, sign-out, user switch).
  useEffect(() => {
    refreshLibrary();
  }, [auth.user?.id, auth.state, refreshLibrary]);

  // Per-document project/tags picker: resets whenever the loaded document
  // (pdfFileName) changes, so a selection made for one doc can't silently
  // carry over and mis-tag the next (Task 9 review).
  const {
    projectId: docProjectId, setProjectId: setDocProjectId,
    tagsText: docTagsText, setTagsText: setDocTagsText,
  } = useDocMetaPicker(pdfFileName);

  // V1 §4.2: filing from the reader can hit a name or bytes the project already has.
  const projectApi = useMemo(() => projectsApi(apiHost, apiPort), [apiHost, apiPort]);
  const projectFiling = useProjectFiling({
    fileDoc: projectApi.fileDoc,
    onFiled: (_filed, t) => showToast(`Filed ${t.label} into ${t.projectName}.`, 3000),
    // A dropped connection surfaces as the browser's raw text ("Failed to fetch"); say it plainly.
    onError: (message) => showToast(
      `Could not file into the project: ${/failed to fetch|networkerror|load failed|network request failed/i.test(message) ? 'the server could not be reached.' : message}`,
      5000,
    ),
  });
  const promptFiling = projectFiling.prompt;
  const askAboutFiling = useCallback((projectId, docId, label, conflict) => {
    const projectName = (projects || []).find((p) => p.id === projectId)?.name || 'the project';
    promptFiling({ projectId, projectName, docId, label }, conflict);
  }, [projects, promptFiling]);

  const inChat = viewMode === 'chat';
  const inAdmin = viewMode === 'admin';
  // Library, unlike admin, is available to any authenticated active user — it's
  // a capability-free view, listed in useViewModeGuard's CAP_FREE_VIEWS so the
  // guard doesn't bounce it to reader for lack of a matching capability.
  const inLibrary = viewMode === 'library';
  // Phone lines (the line managers' page, from the profile menu) is capability-free too: see CAP_FREE_VIEWS.
  const inPhone = viewMode === 'phone';
  // Settings is a dialog over the current view (it used to be a view of its
  // own, which unmounted the reader and stopped the narration). The last tab
  // opened is remembered; `settingsOpen` says whether the dialog is showing.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = usePersistedState('settingsTab', 'voice');
  const openSettings = useCallback((tab) => {
    if (tab) setSettingsTab(tab);
    setSettingsOpen(true);
  }, [setSettingsTab]);

  // Capabilities granted to the current user. The auth gate below already
  // guarantees at least one of reader/chat/admin once the app renders, but
  // hooks run before that gate, so this is computed unconditionally.
  const caps = auth.user?.capabilities ?? [];
  const canReader = caps.includes('reader');
  const canChat = caps.includes('chat');
  const canAdmin = caps.includes('admin');
  // Talk, the spoken conversation in the chat: the `talk` role (an admin never needs it), the chat for its words,
  // the reader for its voice, and voice input on. The server refuses a spoken turn without the role, too.
  const mayTalk = canChat && canReader && (canAdmin || caps.includes('talk'));
  const speechStatus = useSpeechStatus({ apiHost, apiPort, allowed: mayTalk });
  const canTalk = mayTalk && speechStatus?.enabled === true;

  // Chat beside the page (ChatSidePanel): the reader on a wide screen only;
  // a phone has no room for both, so its Chat button opens the Chat view
  // (where the narration keeps playing anyway). Open/closed is remembered.
  const [chatPanelOpen, setChatPanelOpen] = usePersistedState('chatPanelOpen', false);
  const chatPanelAvailable = canChat && !effectiveIsMobile;
  const showChatPanel = viewMode === 'reader' && chatPanelAvailable && chatPanelOpen && !distractionFree;
  // Where "Ask about this page / selection" lands: beside the page when it
  // can, else the Chat view.
  const showChat = useCallback(() => {
    if (viewMode === 'reader' && chatPanelAvailable) setChatPanelOpen(true);
    else setViewMode('chat');
  }, [viewMode, chatPanelAvailable, setChatPanelOpen, setViewMode]);
  // The open document's banner item, and the projects it is filed in (the chat's scope menu offers them).
  const { old: versionOld, projects: docProjects } = useVersionStatus({
    apiHost, apiPort, docId: currentDocId, enabled: Boolean(canReader), refreshKey: projectsVersion,
  });

  // Boot coercion (admin-console spec §3, generalized to all three views): a
  // persisted viewMode the user no longer (or never did) have the capability
  // for gets coerced to the first permitted view (reader, then chat, then
  // admin). Waits for the auth probe to resolve so a loading session isn't
  // bounced before /v1/auth/me answers.
  useViewModeGuard({ viewMode, setViewMode, authState: auth.state, caps });

  // Populate the optional project picker (Task 9) once the user is signed
  // in. Mirrors LibraryPage's loadProjects — same endpoint/shape, same
  // fail-soft-to-empty-list behavior so the picker just shows "No project"
  // options if this fetch fails rather than breaking the reader.
  // Only projects the user may file into (A0 §10): a Reader is never offered
  // a project that would refuse them.
  useEffect(() => {
    if (auth.state !== 'active') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(apiHost, apiPort, '/v1/projects');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled) setProjects(data.filter((p) => p.can?.file_docs));
      } catch {
        if (!cancelled) setProjects([]);
      }
    })();
    return () => { cancelled = true; };
  }, [auth.state, apiHost, apiPort, projectsVersion]);

  const ttsEngine = useTtsEngine({
    textItems, textItemsPage, currentSentenceIndex, setCurrentSentenceIndex,
    playbackIndexRef, currentPage, setCurrentPage, numPages, docLoadId, readerId: canReader ? signedInUserId : null,
    selectedVoice, playbackSpeed, googleVoice, googleAccent, isLocalhost, volume,
    apiHost, apiPort, requestTimeout, unlimitedBatchTimeout,
    backendAvailable, pdfFileName,
    setStatus, showToast,
  });

  const {
    isPlaying, isDownloading, isReadingSelection, isPreviewingVoice,
    downloadingMessageId, bookProgress, pausedForChat, narrationHeld,
    handlePlayPause, pauseNarration, stopPlayback, skipToNextSentence,
    readSelection, stopSelectionRead,
    previewVoice, stopVoicePreview, downloadPageAudio, downloadTextAudio,
    downloadBookAudio, cancelBookDownload, clearCache,
    synthesizeChat, playChatUrl, playChatSpeech, holdChat, stopChatPlayback,
  } = ttsEngine;

  useEffect(() => {
    if (narrationHeld && !isPlaying) flushReadingPosition?.();
  }, [narrationHeld, isPlaying, flushReadingPosition]);

  const chatEngine = useChatEngine({
    authReady: auth.state === 'active',
    selectedModel,
    chatTtsMode, chatAutoTts,
    think: thinkLevels.length > 1 ? chatThink : null,
    isLocalhost, selectedVoice, playbackSpeed, requestTimeout,
    apiHost, apiPort,
    currentDocId,
    userId: auth.user?.id ?? null,
    // The chat's replies speak with the chat voice (Kokoro, or Google when an admin chose it); documents don't.
    synthesizeText: synthesizeChat, playChatUrl, playChatSpeech, holdChat, stopChatPlayback,
    showToast,
  });

  const {
    messages: chatMessages,
    isStreaming: chatIsStreaming,
    availableModels,
    inferenceBudget: chatInferenceBudget,
    reachable: ollamaReachable,
    followUp: chatFollowUp,
    sendMessage: chatSendMessage,
    stopStream: chatStopStream,
    clearHistory: chatClearHistory,
    refreshModels,
    speakingMessageId,
    speakMessage,
    stopSpeaking,
    sessions: chatSessions,
    activeSessionId: chatActiveSessionId,
    scope: chatScope,
    setScope: chatSetScope,
    startProjectChat: chatStartProjectChat,
    events: chatEvents,
    newSession: chatNewSession,
    activeSession: chatActiveSession,
    switchToSession: chatSwitchToSession,
    deleteSession: chatDeleteSession,
    renameSession: chatRenameSession,
    helperOn: chatHelperOn,
    refreshHelper: chatRefreshHelper,
    generateTitle: chatGenerateTitle,
    profiles: chatProfiles,
    profileId: chatProfileId,
    setProfile: chatSetProfile,
    refreshProfiles: chatRefreshProfiles,
    currentProfile: chatCurrentProfile,
    removedProfile: chatRemovedProfile,
    pins: chatPins,
    addPin: chatAddPin,
    removePin: chatRemovePin,
  } = chatEngine;

  const talk = useTalk({
    allowed: auth.state === 'active' && canTalk,
    status: speechStatus,
    choices: talkChoices,
    sessionId: chatActiveSessionId,
    otherVoice: isPlaying || isReadingSelection || isPreviewingVoice || Boolean(speakingMessageId),
    onListening: () => {
      if (isPlaying) pauseNarration();
      if (isReadingSelection) stopSelectionRead();
      if (isPreviewingVoice) stopVoicePreview();
      if (speakingMessageId) stopSpeaking();
    },
    onOpenSettings: () => openSettings('talk'),
    apiHost, apiPort, showToast,
    sendMessage: chatSendMessage, stopStream: chatStopStream,
    synthesizeText: synthesizeChat, voice: selectedVoice, speed: playbackSpeed, volume, requestTimeout,
    language: speechLanguage === 'auto' ? null : speechLanguage,
  });
  const endTalk = talk?.speech.end;

  const debugBlocked = chatDraft || chatPendingAttachments.length
    ? 'There is already a draft or attachment in Chat. Finish or clear it first.'
    : chatIsStreaming || chatFollowUp?.item ? 'Wait for the current chat to finish first.' : '';
  const debugChat = canChat && signedInUserId ? {
    blocked: debugBlocked,
    open(text) {
      if (debugBlocked) return;
      endTalk?.();   // the draft is for the typing box
      chatNewSession();
      chatEngine.docUse.setEnabledFor(null, false);
      setChatDraft(text);
      setViewMode('chat');
    },
  } : null;

  // Library → a project → "Ask about this project": a new chat about it, in the Chat view.
  const handleAskProject = useCallback((project) => {
    endTalk?.();     // said in another chat, even one with nothing in it yet
    chatStartProjectChat(project);
    setViewMode('chat');
  }, [chatStartProjectChat, setViewMode, endTalk]);

  const modelContext = serverContextSize(availableModels.find((model) => model.id === selectedModel));

  // Model ids became `provider:name` in C1. Carry a saved pre-C1 selection
  // ("qwen2.5:7b") over to the matching id once.
  useEffect(() => {
    if (!availableModels.length) return;
    const next = migrateModelId(selectedModel, availableModels);
    if (next === selectedModel) return;
    setSelectedModel(next);
  }, [availableModels, selectedModel, setSelectedModel]);

  const signOut = () => {
    ttsEngine.offline.clear();
    try {
      localStorage.setItem('reader-sign-out', String(Date.now()));
    } catch {
      // Storage can be blocked. Sign out of this tab regardless.
    }
    auth.logout();
  };

  // A reply keeps streaming, and keeps being read aloud, whichever view is
  // open: the chat engine lives here, not in ChatView. One voice at a time:
  // a reply read aloud pauses the narration (useTtsEngine), and starting the
  // narration stops the reply's read-aloud.
  const narrationPlayPause = () => {
    if (!isPlaying) stopSpeaking();
    handlePlayPause();
  };

  useReaderMediaSession({
    active: narrationHeld && !pausedForChat && !speakingMessageId && !isReadingSelection &&
      !isPreviewingVoice && isLocalhost && (backendAvailable !== false || ttsEngine.offline.saved.includes(currentPage)),
    playing: isPlaying, toggle: narrationPlayPause, stop: stopPlayback,
  });

  // Opening another document pauses the narration. It used to stop on its
  // own, because the Library (where most opens start) switched it off; now
  // that it plays in every view, it would carry on into the new document.
  const narratedLoadRef = useRef(docLoadId);
  useEffect(() => {
    if (narratedLoadRef.current === docLoadId) return;
    narratedLoadRef.current = docLoadId;
    pauseNarration();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docLoadId]);

  // Page turns (the reader's arrows, the phone's bottom bar and the page keys) all go through this one path.
  const { goToNextPage, goToPrevPage, goToPage } = usePageTurns({ currentPage, numPages, setCurrentPage, setCurrentSentenceIndex });
  useKeyboardShortcuts({
    handlePlayPause: narrationPlayPause, stopPlayback, skipToNextSentence,
    setCurrentSentenceIndex, goToNextPage, goToPrevPage, setScale, setDarkMode,
    setDistractionFree,
    numPages,
    viewMode,
  });

  // True when any document (PDF, .txt, or .md) is loaded — used as a gate by UI
  // bits that don't care about file type. pdfDoc stays the source of truth for
  // code that actually needs the pdf.js object (e.g. chapter navigation).
  const hasDocument = !!pdfDoc || ((fileType === 'text' || fileType === 'markdown') && numPages > 0);

  // --- BACKEND HEALTH CHECK ---

  const skipToPrevSentence = useCallback(() => setCurrentSentenceIndex(prev => Math.max(-1, prev - 1)), [setCurrentSentenceIndex]);

  const checkBackend = async () => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), requestTimeout * 1000);
      const response = await apiFetch(apiHost, apiPort, '/v1/health', {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (response.ok) {
        const data = await response.json();
        if (data.status === 'ok') {
          setBackendAvailable(true);
          return true;
        }
      }
      throw new Error('Backend error');
    } catch (e) {
      console.warn('Backend not available:', e.message);
      setBackendAvailable(false);
      showToast('Kokoro backend not detected. Using browser voice.', 5000);
      return false;
    }
  };

  // Initial backend check
  useEffect(() => {
    checkBackend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-switch to chapters tab when outline is available
  useEffect(() => {
    if (pdfOutline.length > 0) {
      setSidebarTab('chapters');
    }
  }, [pdfOutline]);

  // Close context menu when clicking elsewhere
  useEffect(() => {
    const handleClick = () => setContextMenu(null);
    if (contextMenu) {
      window.addEventListener('click', handleClick);
      return () => window.removeEventListener('click', handleClick);
    }
  }, [contextMenu]);

  // --- EVENT HANDLERS ---
  // In chat mode, ChatView owns drag/drop for image and text-file attachments. We bail
  // out at the window level so the reader's DragOverlay never appears and the
  // file isn't routed through processFile() (which expects PDF/TXT).
  const handleDragOver = (e) => {
    if (inChat || inAdmin || inLibrary || inPhone || settingsOpen) return;
    e.preventDefault(); e.stopPropagation(); setIsDragging(true);
  };
  const handleDragLeave = (e) => {
    if (inChat || inAdmin || inLibrary || inPhone || settingsOpen) return;
    e.preventDefault(); e.stopPropagation(); setIsDragging(false);
  };
  const handleDrop = (e) => {
    if (inChat || inAdmin || inLibrary || inPhone || settingsOpen) return;
    e.preventDefault(); e.stopPropagation(); setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files.length === 0) return;
    const file = files[0];
    const name = (file.name || '').toLowerCase();
    const isSupported =
      file.type === 'application/pdf' ||
      file.type === 'text/plain' ||
      file.type === 'text/markdown' ||
      name.endsWith('.pdf') ||
      name.endsWith('.txt') || name.endsWith('.py') ||
      name.endsWith('.md') ||
      name.endsWith('.markdown');
    if (isSupported) {
      processFile(file);
    } else {
      setStatus("Please drop a PDF, TXT, Markdown or Python file");
    }
  };

  // Opening a server document — Library → Open, or a "(page N)" citation in
  // a chat reply — goes through src/lib/openDoc.js: fetch the stored bytes,
  // open them like a picked file, then show the reader (a refusal is a toast
  // and the view stays put).
  const readPosition = useCallback(async docId => {
    const session = await openPosition(apiHost, apiPort, docId, signedInUserId, showToast);
    if (signedInUserRef.current !== signedInUserId) throw new Error('Account changed.');
    return session;
  }, [apiHost, apiPort, signedInUserId, showToast]);
  const openDocDeps = {
    fetchDocFile: (docId, name) => fetchDocFile(apiHost, apiPort, docId, name),
    processFile: async (file, docId, project = null) => {
      const opened = await processFile(file, await readPosition(docId), project);
      if (opened && workspace?.kind === 'project') {
        setOwnedWorkspace(null);
        setWorkspaceEntryPath(null);
      }
      return opened;
    },
    showToast,
    showReader: () => setViewMode('reader'),
    goToPage,
  };
  const handleOpenLibraryDoc = async doc => {
    if (doc.projectId && (isMarkdownPath(doc.file_name) || /\.(py|txt)$/i.test(doc.file_name))) {
      try {
        const rows = await projectApi.documents(doc.projectId);
        const byPath = new Map(rows.map(row => [row.name, row]));
        const chosen = rows.find(row => row.name === doc.file_name && row.doc_id === doc.doc_id);
        if (!chosen) throw new Error('The file changed. Reopen the project.');
        // A project can contain multiple current rows with the same path.
        byPath.set(doc.file_name, chosen);
        const ws = {
          kind: 'project', projectId: doc.projectId, documents: rows, rootName: doc.file_name.split('/')[0],
          hasFile: path => byPath.has(path),
          listFiles: () => [...byPath.keys()],
          readable: path => byPath.get(path)?.state !== 'attachment' && !/\.pdf$/i.test(path),
          entry: path => byPath.get(path),
          docId: path => byPath.get(path).doc_id,
          readBlob: path => projectApi.readFile(byPath.get(path).doc_id),
        };
        setOwnedWorkspace(ownedBy(signedInUserId, ws));
        setWorkspaceEntryPath(doc.file_name);
        setViewMode('reader');
        return;
      } catch (error) {
        showToast(error.message, 5000);
        return;
      }
    }
    if (doc.projectId && /\.pdf$/i.test(doc.file_name)) {
      const project = ownedBy(signedInUserId, doc.projectId);
      return openServerDoc({...openDocDeps, processFile: (file, id) => openDocDeps.processFile(file, id, project)},
        doc.doc_id, doc.file_name);
    }
    return openServerDoc(openDocDeps, doc.doc_id, doc.file_name);
  };
  const [citation, setCitation] = useState(null);
  useEffect(() => {
    if (!citation || viewMode !== 'reader' || currentDocId !== citation.docId ||
        currentPage !== citation.page || textItemsPage !== currentPage) return;
    return highlightQuote(textLayerRef.current || document.querySelector('.reading-page'), citation.quote, currentPage);
  }, [citation, viewMode, currentDocId, currentPage, textItemsPage, textLayerRef]);
  const handleOpenCitation = (docId, page, docName, quote) => openCitation({
    ...openDocDeps,
    goToPage: target => {
      goToPage(target);
      setCitation(quote && page === target ? { docId, page, quote } : null);
    },
  }, {
    docId, page, docName, openDocId: pdfFileName ? currentDocId : null, numPages,
  });
  // A notification was clicked: a document opens as from the Library, an admin notice opens its console section.
  // Leaving the console goes through its unsaved-changes prompt, as the view switcher does.
  const openAdminSection = (section) => {
    setAdminOpenRequest((prev) => ({ id: section, n: (prev?.n ?? 0) + 1 }));
    setViewMode('admin');
  };
  const handleOpenNotice = (target) => {
    const go = () => openNoticeTarget({ ...openDocDeps, openAdmin: openAdminSection }, target);
    if (target?.admin) go();
    else leaveAdmin(go);
  };

  const handleMobileSentenceClick = (index) => {
    setCurrentSentenceIndex(index - 1);
    stopSpeaking();
    ttsEngine.setIsPlaying(true);
    if (effectiveIsMobile) setSidebarOpen(false);
  };

  const handleSentenceContextMenu = (e, sentenceIndex) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, sentenceIndex });
  };

  const continueFromHere = (sentenceIndex) => {
    setCurrentSentenceIndex(sentenceIndex - 1);
    playbackIndexRef.current = sentenceIndex - 1;
    stopSpeaking();
    ttsEngine.setIsPlaying(true);
    setContextMenu(null);
    setStatus(`Starting from sentence ${sentenceIndex + 1}`);
  };

  const handleChapterNavigation = (pageNum, title) => {
    setCurrentPage(pageNum);
    setCurrentSentenceIndex(-1);
    setStatus(`Jumped to: ${title}`);
  };

  // ---------- DOC-AWARE CHAT HANDLERS ----------
  // Cap the excerpt before sending — small models choke on a wall of text and
  // even big ones waste tokens on a whole dense PDF page.
  const CONTEXT_CHAR_CAP = 8000;

  // The open document's bytes — from IndexedDB, or the ones a workspace file
  // was opened with (utils/docHash) — and their sha256 hash. Null when there
  // are none (nothing open, or a library book that has gone).
  const docSource = useMemo(() => ({ fileName: pdfFileName, inLibrary: docInLibrary, bytes: docBytes, getBook }),
    [pdfFileName, docInLibrary, docBytes]);
  const ensureDocHash = useCallback(() => openDocHash(docSource), [docSource]);

  const handleAskAboutPage = useCallback(async (page) => {
    if (!pdfFileName) return;
    // textItems holds the sentences for the currently rendered page across PDF,
    // text, and markdown — joining gives us the full page text.
    const fullText = (textItems || []).join(' ').trim();
    if (!fullText) {
      showToast('Nothing to ask about — page has no text.', 3000);
      return;
    }
    const text = fullText.length > CONTEXT_CHAR_CAP
      ? fullText.slice(0, CONTEXT_CHAR_CAP) + ' [truncated]'
      : fullText;
    const docId = await ensureDocHash();
    chatAddPin(makePin({ doc_id: docId, fileName: pdfFileName, page, kind: 'page', text }));
    showChat();
  }, [pdfFileName, textItems, ensureDocHash, showChat, showToast, chatAddPin]);

  const handleAskAboutSelection = useCallback(async () => {
    const sel = (typeof window !== 'undefined') ? window.getSelection() : null;
    const selectedText = sel ? sel.toString().trim() : '';
    if (!selectedText) {
      showToast('Select some text first, then click again.', 3000);
      return;
    }
    if (!pdfFileName) return;
    const text = selectedText.length > CONTEXT_CHAR_CAP
      ? selectedText.slice(0, CONTEXT_CHAR_CAP) + ' [truncated]'
      : selectedText;
    const docId = await ensureDocHash();
    chatAddPin(makePin({ doc_id: docId, fileName: pdfFileName, page: currentPage, kind: 'selection', text }));
    showChat();
  }, [pdfFileName, currentPage, ensureDocHash, showChat, showToast, chatAddPin]);

  // Synthesize the WHOLE document as a single audiobook .wav.
  // Pulls per-page text via the existing extractAllChunks helper (works for
  // PDF, TXT, and MD), then hands the page list to the TTS engine which
  // synthesizes one batch per page and concatenates the WAVs client-side.
  const handleDownloadBookAudio = useCallback(async () => {
    if (!pdfFileName) return;
    // extractAllChunks returns one chunk per page for PDF/TXT and one per
    // block for MD. Group by page so each `downloadBookAudio` iteration is a
    // page-sized batch — a single MD page can have many blocks. Passed as a
    // loader so reading a long book shows progress and can be cancelled.
    const loadPages = async () => {
      const chunks = await extractAllChunks();
      const byPage = new Map();
      for (const c of chunks || []) {
        const p = c.page ?? 0;
        const prev = byPage.get(p) || '';
        byPage.set(p, prev ? `${prev}\n\n${c.text}` : c.text);
      }
      return Array.from(byPage.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([page, text]) => ({ page, text }));
    };
    const base = pdfFileName.replace(/\.(pdf|txt|md|markdown)$/i, '');
    await downloadBookAudio(loadPages, `${base}_audiobook`);
  }, [pdfFileName, extractAllChunks, downloadBookAudio]);

  // Synthesize a single chat message into a downloadable .wav. Filename is
  // derived from the active session title and message position so multiple
  // exports from the same chat don't clobber each other in the user's
  // Downloads folder.
  const handleDownloadMessageAudio = useCallback((messageId) => {
    const msg = chatMessages.find((m) => m.id === messageId);
    if (!msg || !msg.content) return;
    const session = chatSessions.find((s) => s.id === chatActiveSessionId);
    const sessionTitle = session?.title || 'chat';
    const index = chatMessages
      .filter((m) => m.role === 'assistant')
      .findIndex((m) => m.id === messageId);
    const seq = index >= 0 ? `_msg${index + 1}` : '';
    const base = `${sessionTitle}${seq}`;
    downloadTextAudio(msg.content, base, messageId);
  }, [chatMessages, chatSessions, chatActiveSessionId, downloadTextAudio]);

  // Close the active document and return to the library/welcome screen.
  // Stops TTS first so audio doesn't keep playing into nothingness, then
  // clears the in-flight doc id (the index/convert toolbar disappears when
  // hasDocument flips to false).
  const handleGoHome = useCallback(() => {
    stopPlayback();
    stopChatPlayback();
    if (workspace?.kind === 'project') { setOwnedWorkspace(null); setWorkspaceEntryPath(null); }
    closeDocument(); // pdfFileName '' → currentDocId null
  }, [stopPlayback, stopChatPlayback, closeDocument, workspace]);

  // ---------- WORKSPACE (folder open) ----------
  // Loads a workspace-relative file into the reader WITHOUT touching the
  // 5-doc library (synthesized docs are workspace-scoped). Reused for initial
  // open, link navigation, and Back/Forward.
  const onOpenDoc = useCallback(async (path, { anchor } = {}) => {
    if (!workspace) return;
    try {
      // The bytes as well as the text: Index uploads them (the file isn't in the local library).
      const bytes = await (await workspace.readBlob(path)).arrayBuffer();
      const text = new TextDecoder().decode(bytes);
      const name = path.split('/').pop();
      const session = workspace.kind === 'project' ? await readPosition(workspace.docId(path)) : null;
      if (isMarkdownPath(path)) loadMarkdownDocument(text, name, { bytes, session });
      else loadTextDocument(text, name, {
        bytes, session,
        pythonProject: workspace.kind === 'project' ? {
          api: projectApi, projectId: workspace.projectId, documents: workspace.documents,
          entry: workspace.entry(path),
        } : null,
      });
      if (workspace.kind !== 'project') saveWorkspaceState({ rootName: workspace.rootName, handle: workspace.handle || null, lastPath: path });
      if (anchor) {
        setTimeout(() => {
          const el = document.getElementById(anchor);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
      }
    } catch {
      showToast('Could not open that file from the folder.', 3000);
    }
  }, [workspace, projectApi, loadMarkdownDocument, loadTextDocument, showToast, readPosition]);

  const adoptWorkspace = useCallback((ws) => {
    const entry = pickEntryFile(ws.listFiles());
    if (!entry) {
      showToast('No Markdown files found in that folder.', 4000);
      return;
    }
    setOwnedWorkspace(ownedBy(signedInUserId, ws));
    setOwnedReconnect(null); // a folder is open: no older one to reconnect
    setWorkspaceEntryPath(entry);
    setViewMode('reader');
  }, [showToast, setViewMode, signedInUserId]);

  const openFolder = useCallback(async () => {
    if (typeof window !== 'undefined' && window.showDirectoryPicker) {
      try {
        const handle = await window.showDirectoryPicker({ mode: 'read' });
        adoptWorkspace(await createFsaWorkspace(handle));
      } catch (e) {
        if (e?.name !== 'AbortError') showToast('Could not open folder.', 3000);
      }
    } else {
      folderInputRef.current?.click(); // webkitdirectory fallback
    }
  }, [adoptWorkspace, showToast]);

  const handleFolderInput = useCallback((e) => {
    const files = e.target.files;
    if (files && files.length) adoptWorkspace(createSnapshotWorkspace(files));
    e.target.value = '';
  }, [adoptWorkspace]);

  // Restore a saved workspace on load. If the FSA handle still has permission,
  // silently re-open it; otherwise surface a one-click reconnect affordance.
  // The saved workspace belongs to the signed-in user (src/db.js):
  // useWorkspaceRestore looks it up once /v1/auth/me has named them, and
  // again for a new user. Whatever it opens is tagged with `userId`, so a
  // late result for a previous user stays invisible to the next one.
  const restoreWorkspace = useCallback(async (saved, userId) => {
    if (!saved) return;
    // After each await: if another user signed in meanwhile, their state is
    // theirs — this restore neither shows nor overwrites it.
    const stale = () => signedInUserRef.current !== userId;
    if (saved.handle && saved.handle.queryPermission) {
      const perm = await saved.handle.queryPermission({ mode: 'read' });
      if (stale()) return;
      if (perm === 'granted') {
        const ws = await createFsaWorkspace(saved.handle);
        if (stale() || workspaceRef.current) return; // or the user opened a folder during the await
        setOwnedWorkspace(ownedBy(userId, ws));
        setWorkspaceEntryPath(saved.lastPath || pickEntryFile(ws.listFiles()));
      } else {
        setOwnedReconnect(ownedBy(userId, { rootName: saved.rootName })); // needs a user gesture
      }
    } else {
      setOwnedReconnect(ownedBy(userId, { rootName: saved.rootName })); // snapshot: must re-pick
    }
  }, []);
  useWorkspaceRestore({
    ready: isLibLoaded, userId: signedInUserId, getSaved: getWorkspaceState, onSaved: restoreWorkspace,
  });

  const reconnectFolder = useCallback(async () => {
    try {
      const saved = await getWorkspaceState();
      if (saved?.handle?.requestPermission) {
        const perm = await saved.handle.requestPermission({ mode: 'read' });
        if (perm === 'granted') {
          const ws = await createFsaWorkspace(saved.handle);
          if (workspaceRef.current) return; // user opened a folder during the await
          setOwnedWorkspace(ownedBy(signedInUserId, ws));
          setWorkspaceEntryPath(saved.lastPath || pickEntryFile(ws.listFiles()));
          setOwnedReconnect(null);
          return;
        }
      }
      openFolder(); // snapshot or denied: full re-pick
    } catch (e) {
      console.warn('Reconnect failed:', e);
      openFolder();
    }
  }, [openFolder, signedInUserId]);

  // ---------- INDEXING ----------
  // When the open document changes, lazily hash it and fetch its backend
  // status so the toolbar button shows the right label on load.
  useEffect(() => {
    let cancelled = false;
    if (!pdfFileName) return undefined;
    const loadId = docLoadId;
    (async () => {
      const docId = await ensureDocHash();
      if (cancelled || !docId) return;
      setDocHash({ loadId, docId });
      if (docIndexByDocId[docId] && docConvertByDocId[docId]) return; // already cached
      try {
        const res = await apiFetch(apiHost, apiPort, `/v1/docs/${encodeURIComponent(docId)}`);
        if (cancelled) return;
        if (res.status === 404) {
          setDocIndexByDocId((prev) => ({ ...prev, [docId]: { state: 'idle' } }));
          setDocConvertByDocId((prev) => ({ ...prev, [docId]: { state: 'idle' } }));
          return;
        }
        if (!res.ok) return; // backend offline; leave state undefined
        const data = await res.json();
        setDocIndexByDocId((prev) => ({
          ...prev,
          [docId]: {
            state: data.state || 'idle',
            chunkCount: data.chunk_count,
            embeddedCount: data.embedded_count,
          },
        }));
        setDocConvertByDocId((prev) => ({
          ...prev,
          [docId]: {
            // Backend null → 'idle' so the button shows the inviting "Convert" label.
            state: data.conversion_state || 'idle',
            pageCount: data.converted_page_count || 0,
            error: data.conversion_error || null,
            options: data.conversion_options || null,
            hasPdf: !!data.has_pdf,
            progress: data.conversion_progress || null,
          },
        }));
      } catch {
        // Backend unreachable — leave entry undefined. Clicking Index later
        // will attempt the network call and surface a toast.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfFileName, docLoadId, ensureDocHash]);

  const handleIndexDocument = useCallback(async () => {
    if (!pdfFileName) return;
    const docId = await ensureDocHash();
    if (!docId) { showToast(noDocIdMessage(), 4000); return; }
    const setIndex = (id, patch) =>
      setDocIndexByDocId((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }));

    // Re-index an indexed doc: the server re-extracts from its stored bytes.
    // Only the sole holder or an admin may — others get a notice saying why.
    // A server without the bytes (most docs indexed before A1: the browser
    // sent chunks, never the file) says bytes_missing; then upload the local
    // copy below instead — that restores the bytes and, for legacy content,
    // re-extracts from them.
    let reuploadForReindex = false;
    if (docIndexByDocId[docId]?.state === 'indexed') {
      const out = await requestReindex({ apiHost, apiPort, docId });
      if (out.notice) { showToast(out.notice, 6000); return; }
      if (out.started) {
        setIndex(docId, { state: 'extracting' });
        await pollIndexUntilSettled({ apiDocId: docId, stateKey: docId, apiHost, apiPort, setDocIndexByDocId, showToast });
        refreshNoticesSoon();
        return;
      }
      reuploadForReindex = true;
    }

    setIndex(docId, { state: 'uploading' });
    let result;
    try {
      const data = await readOpenDocBytes(docSource);
      if (!data) throw new Error('File is not in the local library — re-open it and try again.');
      result = await registerDocument({
        apiHost, apiPort, file: new Blob([data]), fileName: pdfFileName,
        clientDocId: docId, projectId: docProjectId, tags: parseTagsInput(docTagsText),
      });
    } catch (e) {
      setIndex(docId, { state: 'failed' });
      showToast(`Indexing failed: ${e.message}`, 6000);
      return;
    }
    // The server's hash is authoritative for every API call (spec §8), but
    // IndexButton reads its state from docIndexByDocId[currentDocId], and
    // currentDocId is never repointed to the server's id — it stays the
    // local hash this flow started with. So progress is written under
    // `docId`, not `serverId`: writing under the server's id would leave the
    // button reading a key nothing updates if the two ever disagree.
    const serverId = result.docId;
    if (serverId !== docId) console.warn('Server doc id differs from local hash', { docId, serverId });
    if (result.link?.conflict) askAboutFiling(docProjectId, serverId, pdfFileName, result.link.conflict);
    setIndex(docId, { state: result.state, queued: result.queued });
    if (result.dedup && result.state === 'indexed' && !reuploadForReindex) {
      showToast('Already indexed — added to your library.', 4000);
      return;
    }
    await pollIndexUntilSettled({ apiDocId: serverId, stateKey: docId, apiHost, apiPort, setDocIndexByDocId, showToast });
    refreshNoticesSoon();
  }, [refreshNoticesSoon, pdfFileName, docSource, ensureDocHash, docIndexByDocId, showToast, apiHost, apiPort, docProjectId, docTagsText, askAboutFiling]);

  // ---------- DOCLING CONVERSION ----------
  // Mirror of handleIndexDocument: uploads (registers) the PDF bytes →
  // starts /convert → polls until conversion+indexing finish. Auto-switches
  // the reader to the MD view on success.
  const handleConvertDocument = useCallback(async (options) => {
    if (!pdfFileName || fileType !== 'pdf') return;
    const docId = await ensureDocHash();
    if (!docId) {
      showToast(noDocIdMessage(), 4000);
      return;
    }
    setDocConvertByDocId((prev) => ({
      ...prev,
      [docId]: { ...(prev[docId] || {}), state: 'uploading', error: null },
    }));

    // 1. Register (upload) the document — but don't link the project yet.
    // Linking has to wait until after the convert kick-off below succeeds:
    // linking first would make the uploader's own convert fail with
    // in_project (a content-changing op on shared/in-project content is
    // refused — spec §5).
    let result;
    try {
      const data = await readOpenDocBytes(docSource);
      if (!data) throw new Error('File is not in the local library — re-open it and try again.');
      result = await registerDocument({
        apiHost, apiPort, file: new Blob([data], { type: 'application/pdf' }), fileName: pdfFileName,
        clientDocId: docId, tags: parseTagsInput(docTagsText), linkProject: false,
      });
    } catch (e) {
      console.error('Doc register failed:', e);
      setDocConvertByDocId((prev) => ({
        ...prev,
        [docId]: { ...(prev[docId] || {}), state: 'failed', error: e.message },
      }));
      showToast(`Convert failed: ${e.message}`, 5000);
      return;
    }
    // Same split as handleIndexDocument: convertDocId (the server's hash) is
    // authoritative for every API call below, but the convert button reads
    // docConvertByDocId[currentDocId] — the local hash — so all UI state
    // stays keyed by `docId`.
    const convertDocId = result.docId;
    if (convertDocId !== docId) console.warn('Server doc id differs from local hash', { docId, convertDocId });

    // 2. Kick off the conversion job.
    setDocConvertByDocId((prev) => ({
      ...prev,
      [docId]: { ...(prev[docId] || {}), state: 'converting', options, error: null },
    }));
    try {
      const res = await apiFetch(apiHost, apiPort, `/v1/docs/${encodeURIComponent(convertDocId)}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      });
      if (!res.ok) throw new Error(await describeRefusal(res));
    } catch (e) {
      console.error('Convert kick-off failed:', e);
      setDocConvertByDocId((prev) => ({
        ...prev,
        [docId]: { ...(prev[docId] || {}), state: 'failed', error: e.message },
      }));
      showToast(`Could not start conversion: ${e.message}`, 6000);
      return;
    }

    // Now that the kick-off succeeded, link the project (fail-soft — see linkDocToProject).
    if (docProjectId) {
      linkDocToProject({ apiHost, apiPort, projectId: docProjectId, docId: convertDocId })
        .then((out) => { if (out?.conflict) askAboutFiling(docProjectId, convertDocId, pdfFileName, out.conflict); });
    }

    showToast('Converting with Docling — this can take a few minutes.', 4000);

    // 3. Poll (server id for the network call, local hash for the UI keys —
    // see the comment above convertDocId).
    await pollConvertUntilSettled({
      apiDocId: convertDocId, stateKey: docId, apiHost, apiPort,
      setDocConvertByDocId, setDocIndexByDocId, setDocViewByDocId, showToast,
    });
    refreshNoticesSoon();
  }, [refreshNoticesSoon, pdfFileName, fileType, docSource, ensureDocHash, showToast, apiHost, apiPort, docProjectId, docTagsText, askAboutFiling]);

  const openConvertDialog = useCallback(() => setConvertDialogOpen(true), []);
  const closeConvertDialog = useCallback(() => setConvertDialogOpen(false), []);
  const submitConvertDialog = useCallback((options) => {
    setConvertDialogOpen(false);
    handleConvertDocument(options);
  }, [handleConvertDocument]);

  // Download the docling-converted Markdown for the current doc. Uses an
  // ObjectURL + temporary <a> rather than data: URIs so large MD files don't
  // bloat memory or hit URL length limits.
  const handleExportMarkdown = useCallback(async () => {
    if (!currentDocId) return;
    try {
      const res = await apiFetch(apiHost, apiPort, `/v1/docs/${encodeURIComponent(currentDocId)}/markdown`);
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const data = await res.json();
          if (data?.detail) detail = data.detail;
        } catch {
          /* keep status */
        }
        throw new Error(detail);
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const baseName = (pdfFileName || 'document').replace(/\.[^.]+$/, '');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // The URL needs to outlive the click() handler in some browsers; release
      // it on the next macrotask.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (e) {
      console.error('Markdown export failed:', e);
      showToast(`Could not export Markdown: ${e.message}`, 5000);
    }
  }, [currentDocId, apiHost, apiPort, pdfFileName, showToast]);

  // Wipe the converted markdown + derived chunks for this doc. Keeps the row
  // and any retained PDF so reconversion is one click.
  const handleDeleteMarkdown = useCallback(async () => {
    if (!currentDocId) return;
    // Confirm before destroying — once chunks are gone the chat can't search
    // this doc until it's re-indexed or reconverted.
    const ok = typeof window !== 'undefined'
      ? window.confirm('Delete the converted Markdown and its embeddings? The PDF stays in your library.')
      : true;
    if (!ok) return;

    try {
      await deleteConvertedMarkdown({ apiHost, apiPort, docId: currentDocId });
    } catch (e) {
      console.error('Markdown delete failed:', e);
      showToast(`Could not delete Markdown: ${e.message}`, 5000);
      return;
    }

    setDocConvertByDocId((prev) => ({
      ...prev,
      [currentDocId]: { ...(prev[currentDocId] || {}), state: 'idle', pageCount: 0, error: null, options: null },
    }));
    // The server falls back to its own extraction from the stored bytes and
    // re-indexes: follow that instead of showing the doc as never indexed.
    setDocIndexByDocId((prev) => ({
      ...prev,
      [currentDocId]: { state: 'extracting', chunkCount: 0, embeddedCount: 0 },
    }));
    // If the user was reading the MD view, drop back to the PDF rendering.
    setDocViewByDocId((prev) => ({ ...prev, [currentDocId]: 'pdf' }));
    showToast('Converted Markdown deleted — re-indexing from the file.', 3000);
    await pollIndexUntilSettled({
      apiDocId: currentDocId, stateKey: currentDocId, apiHost, apiPort, setDocIndexByDocId, showToast,
    });
    refreshNoticesSoon();
  }, [currentDocId, apiHost, apiPort, showToast, refreshNoticesSoon]);

  const currentConvertEntry = currentDocId ? docConvertByDocId[currentDocId] : null;
  const currentDocView = currentDocId ? docViewByDocId[currentDocId] || 'pdf' : 'pdf';
  const setCurrentDocView = useCallback((mode) => {
    if (!currentDocId) return;
    setDocViewByDocId((prev) => ({ ...prev, [currentDocId]: mode }));
  }, [currentDocId]);

  // --- AUTH GATE ---
  // Runs after all hooks (rules-of-hooks safe) and before every render branch,
  // so an unauthenticated visitor sees the login/pending/disabled screen rather
  // than the app or its loading spinner. With AUTH_ENABLED=false on a loopback
  // backend, /v1/auth/me returns the seed admin → state 'active' → app renders.
  // Also gate active users with no capability that opens a view — they see NoAccessScreen.
  if (auth.state !== 'active' || !hasAccess(auth.user)) {
    return (
      <AuthGate
        darkMode={darkMode}
        scene={theme.scene}
        state={auth.state}
        user={auth.user}
        onLogin={auth.login}
        onLogout={signOut}
        onRetry={auth.refresh}
        identity={appIdentity}
      />
    );
  }

  if (new URLSearchParams(window.location.search).has('playground')) {
    return <main data-own-keys className={`h-dvh overflow-auto p-3 md:p-6 ${theme.bg} ${theme.text}`}>
      <div className="mx-auto max-w-6xl">
        <h1 className="mb-2 text-xl font-semibold">Python playground</h1>
        <ScratchPlayground workspace={theme} />
      </div>
    </main>
  }

  // --- LOADING STATE ---
  if (!isLibLoaded) {
    return (
      <div className={`h-dvh w-full flex flex-col items-center justify-center ${theme.bg} gap-4`}>
        <Loader2 className="animate-spin text-blue-600" size={48} />
        <p className={`${theme.textSecondary} font-medium`} role="status">Preparing your reader…</p>
      </div>
    );
  }

  // --- RENDER ---
  // The chat, as the Chat view and as the column beside the page.
  const voiceLook = { button: readAloudButton, movement: readAloudMovement };
  const readAloudLook = { ...voiceLook, player: ttsEngine.chatAudioRef };
  const chatViewProps = {
    // Who answers: the chip beside the message box and the cards in an empty chat (character profiles spec).
    profiles: chatProfiles,
    profileId: chatProfileId,
    setProfile: chatSetProfile,
    refreshProfiles: chatRefreshProfiles,
    currentProfile: chatCurrentProfile,
    removedProfile: chatRemovedProfile,
    theme,
    darkMode,
    effectiveIsMobile,
    chatId: chatActiveSessionId,
    messages: chatMessages,
    isStreaming: chatIsStreaming,
    selectedModel,
    availableModels,
    inferenceBudget: chatInferenceBudget,
    reachable: ollamaReachable,
    followUp: chatFollowUp,
    sendMessage: chatSendMessage,
    stopStream: chatStopStream,
    speakingMessageId,
    speakMessage,
    stopSpeaking,
    chatPaused: ttsEngine.chatPaused,
    toggleChatPause: ttsEngine.toggleChatPause,
    readAloudLook,
    talkPlace,
    onTalkPlace: setTalkPlace,
    downloadingMessageId,
    downloadMessageAudio: isLocalhost ? handleDownloadMessageAudio : null,
    showToast,
    pins: chatPins,
    onRemovePin: chatRemovePin,
    numCtx: modelContext?.fixedNumCtx ?? modelContext?.autoNumCtx ?? null,
    draft: chatDraft,
    setDraft: setChatDraft,
    pendingAttachments: chatPendingAttachments,
    setPendingAttachments: setChatPendingAttachments,
    onOpenCitation: handleOpenCitation,
    apiHost,
    apiPort,
    speechLanguage,
    // The Speaking switch beside the microphone and in Talk sets it; All languages… opens Settings → Chat.
    setSpeechLanguage,
    onOpenSpeechSettings: () => openSettings('chat'),
    thinking: { levels: thinkLevels, fallback: deploymentDefaults.think, choice: chatThink, onChange: setChatThink },
    openDocName: currentDocId ? pdfFileName : null,
    openDocVersion: currentDocId && versionOld ? versionOld.version : null,
    allowLibrary: canReader,
    openDocProjects: docProjects,
    scope: chatScope,
    setScope: chatSetScope,
    loadProjects: projectApi.list,
    loadProjectFiles: projectApi.documents,
    talk,
  };
  const chatHidden = !inChat && !showChatPanel;

  return (
    <div
      className={`flex flex-col h-dvh ${darkMode ? "reader-dark" : ""} ${theme.bg} ${theme.text} font-sans ${theme.selection} transition-colors duration-300`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <a className="skip-link" href="#reader-main">Skip to main content</a>
      <DragOverlay isDragging={isDragging} theme={theme} />

      {/* Reading Progress Bar */}
      {hasDocument && (
        <div className="h-1 bg-slate-300/20 w-full fixed top-0 left-0 z-50">
          <div
            className="h-full bg-gradient-to-r from-blue-500 via-cyan-500 to-teal-500 transition-all duration-500 ease-out"
            style={{ width: `${calculateReadingProgress()}%` }}
          />
        </div>
      )}

      <ToastNotification message={toastMessage} darkMode={darkMode} onClose={() => setToastMessage(null)} />

      <ContextMenu
        contextMenu={contextMenu}
        theme={theme}
        textItems={textItems}
        onContinueFromHere={continueFromHere}
        onCopySentence={() => showToast('Copied to clipboard', 2000)}
        onClose={() => setContextMenu(null)}
      />

      {/* A reply keeps being read aloud with the chat off screen, and Talk goes on: their controls go along. */}
      {chatHidden && (
        <div className={`floating-voices ${viewMode === 'reader' ? '' : 'floating-voices-low'} fixed bottom-24 right-4 md:right-6 z-[150] flex flex-col items-end gap-3`}>
          {speakingMessageId && (
            <ReadAloudBubble theme={theme} look={readAloudLook} paused={ttsEngine.chatPaused} onToggle={ttsEngine.toggleChatPause} onStop={stopSpeaking} />
          )}
          {talk && talk.speech.phase !== 'off' && (
            <FloatingTalk theme={theme} look={readAloudLook} speech={talk.speech} />
          )}
        </div>
      )}

      <ReadSelectionButton
        hasDocument={hasDocument && !settingsOpen && (viewMode === "reader" || isReadingSelection)}
        selectionOnly={effectiveIsMobile || distractionFree || codingOpen}
        isReadingSelection={isReadingSelection}
        darkMode={darkMode}
        onReadSelection={readSelection}
        onStopSelectionRead={stopSelectionRead}
        onAskAboutSelection={inChat || !canChat ? null : handleAskAboutSelection}
        besideChatPanel={showChatPanel}
        inChat={inChat}
      />

      {!distractionFree && (
        <Header
          theme={theme}
          darkMode={darkMode}
          hasDocument={hasDocument}
          viewMode={viewMode} setViewMode={(mode) => (mode === 'admin' ? setViewMode(mode) : leaveAdmin(() => setViewMode(mode)))}
          isAdmin={canAdmin}
          canReader={canReader}
          canChat={canChat}
          status={status}
          isPlaying={isPlaying}
          isLocalhost={isLocalhost} setIsLocalhost={setIsLocalhost}
          isDownloading={isDownloading}
          textItems={textItems}
          showHeaderControlsOnMobile={showHeaderControlsOnMobile}
          appName={appIdentity.name}
          sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen}
          showShortcuts={showShortcuts} setShowShortcuts={setShowShortcuts}
          fileInputRef={fileInputRef}
          handlePlayPause={narrationPlayPause}
          stopPlayback={stopPlayback}
          skipToNextSentence={skipToNextSentence}
          skipToPrevSentence={skipToPrevSentence}
          setDarkMode={setDarkMode}
          downloadPageAudio={downloadPageAudio}
          handleFileUpload={handleFileUpload}
          calculateEstimatedTimeRemaining={calculateEstimatedTimeRemaining}
          playbackSpeed={playbackSpeed}
          onGoHome={handleGoHome}
          onDownloadBookAudio={handleDownloadBookAudio}
          bookProgress={bookProgress}
          onCancelBookDownload={cancelBookDownload}
          onEnterDistractionFree={() => setDistractionFree(true)}
          workspaceName={workspace?.rootName}
          onCloseWorkspace={() => { setOwnedWorkspace(null); setWorkspaceEntryPath(null); clearWorkspaceState(); }}
          user={auth.user}
          apiHost={apiHost} apiPort={apiPort}
          onLogout={() => leaveAdmin(signOut)}
          narration={{ held: narrationHeld, docName: pdfFileName, currentPage, numPages, pausedForChat }}
          notifications={auth.state === 'active' ? notifications : null}
          onOpenNotice={handleOpenNotice}
          onOpenSettings={openSettings}
          onOpenPhoneLines={() => leaveAdmin(() => setViewMode('phone'))}
          chatPanelOpen={showChatPanel}
          onToggleChatPanel={chatPanelAvailable && canReader ? () => setChatPanelOpen((v) => !v) : null}
        />
      )}

      <KeyboardShortcutsModal show={showShortcuts} theme={theme} onClose={() => setShowShortcuts(false)} />

      <SettingsDialog
        theme={theme}
        appIdentity={appIdentity}
        tab={settingsOpen ? settingsTab : null}
        onTab={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
        profile={auth.user ? (
          <ProfilePanel theme={theme} apiHost={apiHost} apiPort={apiPort} user={auth.user}
            onUserChanged={auth.patchUser} showToast={showToast} />
        ) : null}
        voiceSettings={{ selectedVoice, setSelectedVoice, playbackSpeed, setPlaybackSpeed, volume, setVolume, isLocalhost, setIsLocalhost, requestTimeout, setRequestTimeout, unlimitedBatchTimeout, setUnlimitedBatchTimeout, isPreviewingVoice, previewVoice, stopVoicePreview, clearCache }}
        chatSettings={{ chatTtsMode, setChatTtsMode, chatAutoTts, setChatAutoTts, speechLanguage, setSpeechLanguage, googleVoice, setGoogleVoice, googleAccent, setGoogleAccent, playbackSpeed, apiHost, apiPort, canChat }}
        talkSettings={canTalk ? { defaults: speechStatus?.window ?? null, choices: talkChoices, setChoices: setTalkChoices } : null}
        connectionSettings={{ apiHost, setApiHost, apiPort, setApiPort, backendAvailable }}
        appearanceSettings={{ look, setLook, showForest, setShowForest, readAloudButton, setReadAloudButton, readAloudMovement, setReadAloudMovement, darkMode, setDarkMode, layoutMode, setLayoutMode, mobileBreakpoint, setMobileBreakpoint, showHeaderControlsOnMobile, setShowHeaderControlsOnMobile }}
        accountProps={{ apiHost, apiPort, user: auth.user }}
      />

      {viewMode === 'reader' && pdfEngine.positionSyncStatus && (
        <div className={`flex shrink-0 items-center justify-center gap-3 px-3 py-2 text-sm ${theme.bgSecondary}`}>
          <span role="status">
            {pdfEngine.positionSyncStatus === 'retry' && 'Position save unconfirmed. Reconnect and retry before closing.'}
            {pdfEngine.positionSyncStatus === 'saving' && 'Saving reading position…'}
            {pdfEngine.positionSyncStatus === 'conflict' && 'Reading position changed elsewhere. Reopen from the Library to resume.'}
            {pdfEngine.positionSyncStatus === 'blocked' && 'Position sync stopped. Reopen from the Library to check access.'}
          </span>
          {pdfEngine.positionSyncStatus === 'retry' && (
            <button type="button" className="shrink-0 min-h-11 px-2 font-semibold underline" onClick={pdfEngine.retryPosition}>
              Retry save
            </button>
          )}
        </div>
      )}

      <main id="reader-main" tabIndex={-1} className="flex-1 flex overflow-hidden relative">
        {!distractionFree && (inChat ? (
          // Mount gate mirroring the admin console below: hiding via
          // ViewSwitcher is cosmetic, this is the render-time boundary that
          // covers the brief window before useViewModeGuard's effect fires.
          canChat && <ChatSidebar
            theme={theme}
            darkMode={darkMode}
            effectiveIsMobile={effectiveIsMobile}
            sidebarOpen={sidebarOpen}
            onClose={() => setSidebarOpen(false)}
            selectedModel={selectedModel} setSelectedModel={setSelectedModel}
            availableModels={availableModels}
            inferenceBudget={chatInferenceBudget}
            reachable={ollamaReachable}
            refreshModels={refreshModels}
            messages={chatMessages}
            clearHistory={chatClearHistory}
            sessions={chatSessions}
            activeSessionId={chatActiveSessionId}
            events={chatEvents}
            newSession={chatNewSession}
            switchToSession={chatSwitchToSession}
            deleteSession={chatDeleteSession}
            renameSession={chatRenameSession}
            helperOn={chatHelperOn}
            refreshHelper={chatRefreshHelper}
            generateTitle={chatGenerateTitle}
          />
        ) : inAdmin || inLibrary || inPhone ? null : (
        canReader && hasDocument && <Sidebar
          theme={theme}
          darkMode={darkMode}
          effectiveIsMobile={effectiveIsMobile}
          sidebarOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          sidebarTab={sidebarTab} setSidebarTab={setSidebarTab}
          hasDocument={hasDocument}
          pdfDoc={pdfDoc}
          pdfOutline={pdfOutline}
          textItems={textItems}
          currentSentenceIndex={currentSentenceIndex}
          sentenceRefs={sentenceRefs}
          calculateReadingProgress={calculateReadingProgress}
          handleMobileSentenceClick={handleMobileSentenceClick}
          handleSentenceContextMenu={handleSentenceContextMenu}
          handleChapterNavigation={handleChapterNavigation}
        />
        ))}

        {inChat ? (
          // Mount gate mirroring the admin console below: hiding via
          // ViewSwitcher is cosmetic, this is the render-time boundary that
          // covers the brief window before useViewModeGuard's effect fires.
          canChat && <ChatView {...chatViewProps} />
        ) : inAdmin ? (
          // Mount gate: the console renders nothing when the current user
          // isn't an admin — hiding is cosmetic, server rails are the
          // boundary, and the guard hook flips viewMode back to reader.
          auth.user?.role === 'admin' && (
            <AdminConsole
              theme={theme}
              apiHost={apiHost}
              apiPort={apiPort}
              currentUserId={auth.user.id}
              onBack={() => setViewMode('reader')}
              leaveRef={adminLeaveRef}
              showToast={showToast}
              openSection={adminOpenRequest}
              onSectionOpened={() => setAdminOpenRequest(null)}
            />
          )
        ) : inPhone ? (
          <PhoneLinesPage
            theme={theme}
            apiHost={apiHost}
            apiPort={apiPort}
            showToast={showToast}
            onBack={() => setViewMode('library')}
          />
        ) : inLibrary ? (
          <DebugChat.Provider value={debugChat}>
            <LibraryPage
              theme={theme}
              apiHost={apiHost}
              apiPort={apiPort}
              showToast={showToast}
              onOpen={handleOpenLibraryDoc}
              currentUserId={auth.user?.id}
              isAdmin={canAdmin}
              onProjectsChanged={() => setProjectsVersion((v) => v + 1)}
              onAskProject={canChat ? handleAskProject : undefined}
            />
          </DebugChat.Provider>
        ) : (
        // Mount gate mirroring the admin console above: hiding via
        // ViewSwitcher is cosmetic, this is the render-time boundary that
        // covers the brief window before useViewModeGuard's effect fires.
        canReader && (
        <DebugChat.Provider value={debugChat}>
        <WorkspaceProvider workspace={workspace} initialPath={workspaceEntryPath} onOpenDoc={onOpenDoc} onMissing={(path) => showToast(`"${path}" isn't in this folder`, 3000)}>
          <PdfViewer
            theme={theme}
            darkMode={darkMode}
            effectiveIsMobile={effectiveIsMobile}
            pdfDoc={pdfDoc}
            pythonFile={pdfEngine.pythonFile}
            lessonOwner={signedInUserId}
            codingRef={codingRef}
            lessonApi={projectApi}
            lessonProjectId={pdfDoc ? visibleTo(pdfEngine.pdfProject, signedInUserId)
              : workspace?.kind === 'project' ? workspace.projectId : null}
            docLoadId={docLoadId}
            fileType={fileType}
            textItems={textItems}
            currentSentenceIndex={currentSentenceIndex}
            currentPage={currentPage} setCurrentPage={setCurrentPage}
            goToNextPage={goToNextPage} goToPrevPage={goToPrevPage} goToPage={goToPage}
            numPages={numPages}
            scale={scale} setScale={setScale}
            canvasRef={canvasRef}
            textLayerRef={textLayerRef}
            pdfContainerRef={pdfContainerRef}
            playbackSpeed={playbackSpeed}
            offline={ttsEngine.offline}
            sleepTimer={ttsEngine.sleepTimer}
            onSpeed={speed => { setPlaybackSpeed(speed); clearCache(); }}
            fileInputRef={fileInputRef}
            recentBooks={recentBooks}
            openFromLibrary={openFromLibrary}
            onOpenLibraryDoc={handleOpenLibraryDoc}
            removeFromLibrary={removeFromLibrary}
            markdownPageData={markdownPageData}
            onAskAboutPage={handleAskAboutPage}
            indexEntry={currentDocId ? docIndexByDocId[currentDocId] : null}
            onIndexDocument={handleIndexDocument}
            projects={projects}
            docProjectId={docProjectId}
            setDocProjectId={setDocProjectId}
            docTagsText={docTagsText}
            setDocTagsText={setDocTagsText}
            docId={currentDocId}
            apiHost={apiHost}
            apiPort={apiPort}
            convertState={currentConvertEntry?.state || 'idle'}
            convertError={currentConvertEntry?.error}
            convertedPageCount={currentConvertEntry?.pageCount}
            convertProgress={currentConvertEntry?.progress}
            onOpenConvertDialog={fileType === 'pdf' ? openConvertDialog : null}
            onExportMarkdown={handleExportMarkdown}
            onDeleteMarkdown={handleDeleteMarkdown}
            viewMode={currentDocView}
            setViewMode={setCurrentDocView}
            distractionFree={distractionFree}
            openFolder={openFolder}
            onOpenSample={(text, name) => {
              loadTextDocument(text, name, { bytes: new TextEncoder().encode(text).buffer });
              pdfContainerRef.current?.focus();
            }}
            canChat={canChat}
            banner={<OldVersionBanner old={versionOld}
              onOpenCurrent={(o) => openServerDoc(openDocDeps, o.current_doc_id, o.current_name)} />}
          />
          {reconnect && !workspace && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-4 py-2 rounded-lg shadow-lg bg-white/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700">
              <button onClick={reconnectFolder} className="text-sm underline text-blue-500">
                Reconnect folder &ldquo;{reconnect.rootName}&rdquo;
              </button>
            </div>
          )}
        </WorkspaceProvider>
        </DebugChat.Provider>
        )
        )}
        {showChatPanel && (
          <ChatSidePanel
            theme={theme}
            title={chatActiveSession?.title || 'New chat'}
            selectedModel={selectedModel} setSelectedModel={setSelectedModel}
            availableModels={availableModels}
            onNewChat={chatNewSession}
            onExpand={() => setViewMode('chat')}
            onClose={() => setChatPanelOpen(false)}
          >
            <ChatView {...chatViewProps} compact effectiveIsMobile={false} />
          </ChatSidePanel>
        )}
      </main>

      <DoclingConvertDialog
        theme={theme}
        darkMode={darkMode}
        open={convertDialogOpen}
        onClose={closeConvertDialog}
        onSubmit={submitConvertDialog}
        pageCount={numPages}
        initialOptions={currentConvertEntry?.options}
        limits={convertLimits}
      />
      {projectFiling.dialog && <NameMatchDialog theme={theme} {...projectFiling.dialog} />}

      {!distractionFree && (
        <MobileBottomNav
          theme={theme}
          effectiveIsMobile={effectiveIsMobile}
          remaining={calculateEstimatedTimeRemaining(playbackSpeed)}
          hasDocument={hasDocument && !inChat && !inAdmin && !inLibrary && !inPhone}
          currentPage={currentPage} setCurrentPage={setCurrentPage}
          numPages={numPages}
          currentSentenceIndex={currentSentenceIndex}
          textItems={textItems}
          isPlaying={isPlaying}
          look={{ ...voiceLook, player: ttsEngine.audioRef }}
          handlePlayPause={narrationPlayPause}
          skipToNextSentence={skipToNextSentence}
          skipToPrevSentence={skipToPrevSentence}
          goToNextPage={goToNextPage}
          goToPrevPage={goToPrevPage}
        />
      )}

      {/* Floating control bar — only visible in distraction-free mode.
          Carries prev/play/next + page indicator + Exit when reading; just
          Exit in chat mode or with no doc open. F also toggles. */}
      {distractionFree && (
        <DistractionFreeBar
          onExit={() => setDistractionFree(false)}
          hasDocument={hasDocument}
          inChat={inChat}
          isPlaying={isPlaying}
          handlePlayPause={narrationPlayPause}
          skipToNextSentence={skipToNextSentence}
          skipToPrevSentence={skipToPrevSentence}
          currentPage={currentPage}
          numPages={numPages}
          goToPage={goToPage}
        />
      )}

      {/* Hidden folder input — webkitdirectory fallback when showDirectoryPicker is unavailable */}
      <input
        ref={folderInputRef}
        type="file"
        webkitdirectory=""
        directory=""
        multiple
        style={{ display: 'none' }}
        onChange={handleFolderInput}
      />
    </div>
  );
}