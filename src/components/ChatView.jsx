import { ReplyMedia, MediaLink, UserText } from "./chat/ChatMedia";
import SoundBook from "./SoundBook";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Send,
  SlidersHorizontal,
  RotateCcw,
  Square,
  Bot,
  User,
  Loader2,
  Pause, Play,
  Brain,
  ChevronDown,
  ChevronRight,
  Volume2,
  StopCircle,
  Copy,
  Paperclip,
  ImagePlus,
  Activity,
  FileText,
  X as XIcon,
  Wrench,
  Search,
  Download,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkCallouts } from "../utils/callouts";
import Callout from "./markdown/Callout";
import AttachmentPreview from "./AttachmentPreview";
import TextFileViewer from "./TextFileViewer";
import ScopeChip from "./chat/ScopeChip";
import ThinkingSwitch from "./chat/ThinkingSwitch";
import ReadAloudBubble from "./chat/ReadAloudBubble";
import ForestStrip from "./ForestStrip";
import ProfileChip from "./chat/ProfileChip";
import ProfileCards from "./chat/ProfileCards";
import WebOfferCard from "./chat/WebOfferCard";
import { sourceRows } from "../lib/sourceRows";
import { citationDocs, remarkCitations } from "../lib/citations";
import { fenceSvg } from "../utils/svgBlock";
import { estimateTokens } from "../hooks/inference";
import { buildPinPreamble } from "../hooks/pins";
import MicButton from "./chat/MicButton";
import { useVoiceInput } from "../hooks/useVoiceInput";
import { useMediaQuery } from "../hooks/useMediaQuery";
import TalkPanel, { TalkButton } from "./speech/TalkPanel";
import TalkPhone, { TalkGlow } from "./speech/TalkPhone";
import { SpeakingSwitch } from "./speech/SpeakingSwitch";
import { speakingOptions } from "../lib/speech/speaking";
import {
  fileToAttachment,
  IMAGE_ACCEPT,
  TEXT_ACCEPT,
  kindFromMime,
  textLimitBytes,
  sentTextOf,
  utf8Bytes,
  newAttachmentId,
} from "../utils/attachment";
import { heldBySwitch } from "../utils/heldBySwitch";
import { aboutInShort, profileInUse, projectGone } from "../lib/goesWith";
import { usePersistedState } from "../hooks/usePersistedState";
import { makeCodeOverrides } from "./markdown/codeOverrides";
import { loadHighlighter } from "./markdown/highlight";
import { CodeBlockContext } from "./markdown/CodeBlockContext";
import {
  TEXT_FILE_MAX_BYTES,
  TEXT_MESSAGE_MAX_BYTES,
  isTextFile,
  maskText,
  readTextFile,
} from "../utils/textAttachment";

// Limits of DiagramFixIn in server/routers/chat_turns.py (characters).
const DIAGRAM_FIX_SOURCE_MAX = 20000;
const DIAGRAM_FIX_ERROR_MAX = 1000;
const DIAGRAM_FIX_TEXT = "Fix the diagram that didn't draw in your last reply.";

const NOT_ATTACHABLE =
  "Only images and text files can be attached here. PDFs go in the Library.";

export default function ChatView({
  theme,
  darkMode,
  effectiveIsMobile,
  messages,
  isStreaming,
  followUp,
  selectedModel,
  // The picker's entries ({id, name, local, ...}): the text viewer words its
  // "send real values" question by whether the model runs on this machine.
  availableModels = [],
  reachable,
  inferenceBudget,
  sendMessage,
  stopStream,
  speakingMessageId,
  chatPaused,
  toggleChatPause,
  readAloudLook,
  talkPlace = 'behind',      // where a phone shows both voices in Talk: behind the text, or in a slim row
  onTalkPlace,
  speakMessage,
  stopSpeaking,
  downloadingMessageId,
  downloadMessageAudio,
  showToast,
  pins = [],
  onRemovePin,
  numCtx = null,
  // Composer in-progress state, owned by App so it survives ChatView's unmount
  // when the user switches tabs. Defaults keep the component renderable in
  // isolation (e.g. tests) without a controlling parent.
  draft = '',
  setDraft = () => {},
  pendingAttachments = [],
  setPendingAttachments = () => {},
  // (docId, page, docName) → opens that document at that page in the reader.
  // Without it, page citations in replies stay plain text.
  onOpenCitation = null,
  // What the chat is about (C2.1 Task 17; v2.4 Task E's "Use this document"
  // switch became this chip): the open document's name (null: none open) and
  // its projects, the chat's `scope` and `setScope` (from useChatEngine), and
  // `loadProjects` for the chip's "Choose a project…".
  openDocName = null,
  openDocVersion = null,
  allowLibrary = false,
  openDocProjects = [],
  scope = null,
  setScope = null,
  loadProjects = null, loadProjectFiles = null,
  // A narrow column (ChatSidePanel, beside the page): tighter padding, and
  // the model picker is above it rather than in the sidebar.
  compact = false,
  // Speak a message: where the speech routes live, and the person's Speech
  // language setting ('auto' or a code).
  apiHost = '',
  apiPort = '',
  speechLanguage = 'auto',
  // The Speaking switch (spec 2026-11-04-speech-choices): null hides it. `onOpenSpeechSettings`: All languages….
  setSpeechLanguage = null,
  onOpenSpeechSettings = null,
  // How much the model thinks (ThinkingSwitch): { levels, fallback, choice, onChange }. Null hides it.
  thinking = null,
  // Talk, the spoken conversation in this chat, for someone who may use it (App's canTalk), else null:
  // useTalk's { speech, status, settings, onOpenSettings }. App holds it, so it goes on when the chat is left.
  talk = null,
  // Who answers (character profiles spec, "Choosing in the chat"), from useChatEngine: the profiles an admin left
  // on, what the next message uses, a pick, a fresh read of the list, the chat's own and a deleted one's name.
  profiles = [],
  profileId = '',
  setProfile = null,
  refreshProfiles = null,
  currentProfile = null,
  removedProfile = null,
}) {
  // The list is read again whenever the chat opens (Chat view, the chat beside the page): a profile an admin just
  // added shows without a reload.
  const refreshProfilesRef = useRef(refreshProfiles);
  useEffect(() => { refreshProfilesRef.current?.(); }, []);
  const copyMessage = async (text) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast?.("Copied to clipboard", 1500);
    } catch (e) {
      console.error("Clipboard write failed:", e);
      showToast?.("Copy failed — clipboard blocked", 3000);
    }
  };
  const [isDragging, setIsDragging] = useState(false);
  const dragCounterRef = useRef(0); // robust drag-leave detection across child elements
  const listRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  // The attachments as of now, read by ingestFiles after its awaits: the render
  // closure's copy is stale by then (a later file in one drop must see the
  // earlier ones).
  const pendingRef = useRef(pendingAttachments);
  useEffect(() => { pendingRef.current = pendingAttachments; }, [pendingAttachments]);
  const [viewingId, setViewingId] = useState(null);
  const selectedModelRef = useRef(selectedModel);
  useEffect(() => { selectedModelRef.current = selectedModel; }, [selectedModel]);
  // Stick-to-bottom flag: when true, new messages/tokens auto-scroll the list to
  // the bottom (live "tailing"). When the user scrolls up, this flips to false
  // so they can read history without each token snapping them back down.
  const stickToBottomRef = useRef(true);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const STICK_THRESHOLD = 80; // px from bottom to count as "at bottom"

  const handleListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = dist < STICK_THRESHOLD;
    setAwayFromLatest(!stickToBottomRef.current);
  };

  // Follow-along auto-scroll: only fires when the user is already near the bottom. An empty chat has nothing to
  // follow: it starts at its top, where it asks who to talk to.
  useEffect(() => {
    if (!stickToBottomRef.current || messages.length === 0) return;
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages]);

  // ------ Speak a message ------
  // The transcript goes into the box at the caret as it is when the answer
  // arrives (the person may have typed or moved meanwhile): read from the
  // textarea itself, never from where the recording began. A selection is
  // never replaced. A space is added only where one is missing. Nothing is sent.
  const caretAfterRef = useRef(null);
  const insertTranscript = (text) => {
    const ta = textareaRef.current;
    const current = ta ? ta.value : "";
    const at = ta ? Math.min(ta.selectionEnd ?? current.length, current.length) : current.length;
    const before = current.slice(0, at);
    const after = current.slice(at);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^\s/.test(after) ? " " : "";
    caretAfterRef.current = before.length + lead.length + text.length;
    setDraft(before + lead + text + trail + after);
  };
  const voice = useVoiceInput({
    apiHost,
    apiPort,
    language: speechLanguage,
    onText: insertTranscript,
    showToast,
  });
  // Cancel, Escape and a failure end the recording with the focus gone from the page (the controls were
  // replaced): give it back to the box, as an answer does.
  // Only when nobody else has it: a transcription takes seconds, and a person who opened a dialog or moved to
  // another field meanwhile must not have focus pulled from under them. "Nobody" is the page itself (body),
  // the mic controls (which were just replaced), or the box.
  const micRef = useRef(null);
  const mayTakeFocus = () => {
    const active = document.activeElement;
    return !active || active === document.body || active === textareaRef.current || !!micRef.current?.contains(active);
  };
  const prevPhaseRef = useRef('idle');
  useEffect(() => {
    if (prevPhaseRef.current !== 'idle' && voice.phase === 'idle' && mayTakeFocus()) textareaRef.current?.focus();
    prevPhaseRef.current = voice.phase;
  }, [voice.phase]);
  // ------ Talk ------
  // The conversation runs in this chat: what is said goes in as messages, and the panel takes the typing box's
  // place until End. Its drawing reads both voices for itself, never through a render.
  const speech = talk?.speech;
  const talkLanguage = talk?.status?.window?.language || null;   // what Talk sends on Auto (SPEECH_WINDOW_LANGUAGE)
  const talking = Boolean(speech) && speech.phase !== 'off';
  // A phone, or the column beside the page.
  const narrowComposer = effectiveIsMobile || compact;
  // On a phone, upright or on its side, Talk leaves the screen to the text: its controls fold away, and by the
  // person's choice both voices lie faintly behind the messages.
  const shortScreen = useMediaQuery("(max-height: 500px)");
  const talkPhone = talking && (effectiveIsMobile || shortScreen);
  const talkBehind = talkPhone && talkPlace !== "row";
  // Over a moving drawing the greys are too pale to read.
  const listTheme = useMemo(() => (talkBehind ? { ...theme, textSecondary: theme.text, textMuted: theme.text } : theme), [theme, talkBehind]);
  // The list has another height now: someone at its end stays there.
  useLayoutEffect(() => {
    if (stickToBottomRef.current && listRef.current && messages.length > 0) listRef.current.scrollTop = listRef.current.scrollHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the layout changes; new messages have their own rule
  }, [talkPhone, talkBehind]);
  const speakingSwitch = setSpeechLanguage && voice.status?.enabled === true ? (
    <SpeakingSwitch theme={theme} value={speechLanguage} onChange={setSpeechLanguage} onMore={onOpenSpeechSettings}
      options={speakingOptions(voice.status, speechLanguage, voice.status?.window?.language ?? null)} />
  ) : null;
  // ------ One line ------
  // At rest the box is one line: the text between its buttons. A text that no longer fits there gets the whole width,
  // above the buttons, until the box is empty again: going back as soon as it fits would flip to and fro at the edge.
  // So do the words for why nothing can be sent, and on a narrow screen the recording with its clock.
  const lineRef = useRef(null);
  const [lineWidth, setLineWidth] = useState(0);
  const [outgrown, setOutgrown] = useState(false);
  const tall = outgrown || (narrowComposer && (voice.phase !== 'idle' || !selectedModel || reachable === false));
  useEffect(() => {
    if (!lineRef.current || typeof ResizeObserver === 'undefined') return undefined;
    const seen = new ResizeObserver(([line]) => setLineWidth(Math.round(line.contentRect.width)));
    seen.observe(lineRef.current);
    return () => seen.disconnect();
  }, [talking]);
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';                  // one row (rows={1}): its own height, whatever it holds
    const outgrows = draft !== '' && (outgrown || ta.scrollHeight > ta.clientHeight + 2);
    if (outgrows !== outgrown) setOutgrown(outgrows);          // measured again at its new width
    else if (draft !== '') ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, [draft, outgrown, tall, lineWidth, talking]);
  // The choices for the next messages, behind one button that remembers whether it was left open.
  const [settingsOpen, setSettingsOpen] = usePersistedState('chatSettingsOpen', false);
  const settingsId = useId();
  const wasTalkingRef = useRef(false);
  useEffect(() => {
    if (wasTalkingRef.current && !talking && mayTakeFocus()) textareaRef.current?.focus();
    wasTalkingRef.current = talking;
  }, [talking]);

  // After the new draft is rendered: focus the box, caret just after the text.
  useEffect(() => {
    const pos = caretAfterRef.current;
    const ta = textareaRef.current;
    if (pos === null || !ta || ta.value.length < pos) return;
    caretAfterRef.current = null;
    if (!mayTakeFocus()) return;   // the text is in the box either way
    ta.focus();
    ta.setSelectionRange(pos, pos);
  }, [draft]);

  // ------ Attachment helpers ------
  // Audio FILES are still refused here with a friendly toast: the model
  // can't decode audio bytes. Speaking a message (the microphone button) is
  // different: the server transcribes it and the text lands in the box.
  const ingestFiles = async (fileList) => {
    const all = Array.from(fileList || []).filter(Boolean);
    const isImage = (f) => kindFromMime(f.type) === "image";
    const isAudio = (f) => kindFromMime(f.type) === "audio";
    if (all.some(isAudio)) {
      showToast?.(
        "Audio attachments are not supported yet — coming soon.",
        4000,
      );
    }
    const files = all.filter(isImage);
    const texts = all.filter((f) => !isImage(f) && !isAudio(f) && isTextFile(f));
    if (all.some((f) => !isImage(f) && !isAudio(f) && !isTextFile(f))) {
      showToast?.(NOT_ATTACHABLE, 5000);
    }
    const accepted = [];
    if (files.length > 0) {
      const results = await Promise.all(files.map((f) => fileToAttachment(f)));
      for (const r of results) {
        if (r.ok) accepted.push(r.attachment);
        else showToast?.(r.error, 4000);
      }
    }
    // Text files, one after another: each is counted against the message limit
    // with everything staged so far, this batch included. The size that counts
    // is the larger of the original and masked text, so choosing real values
    // later can't push a message over what the server takes.
    let total = pendingRef.current
      .filter((a) => a.kind === "text")
      .reduce((n, a) => n + textLimitBytes(a), 0);
    for (const f of texts) {
      const r = await readTextFile(f);
      if (!r.ok) {
        showToast?.(r.error, 4000);
        continue;
      }
      if (r.text.length === 0) {
        showToast?.(`${f.name} is empty`, 4000);
        continue;
      }
      const m = maskText(f.name, r.text);
      const att = {
        id: newAttachmentId(),
        kind: "text",
        name: f.name,
        mimeType: "text/plain",
        size: f.size,
        originalText: r.text,
        maskedText: m.text,
        masked: m.masked,
        sendReal: false,
      };
      const size = textLimitBytes(att);
      if (size > TEXT_FILE_MAX_BYTES) {
        showToast?.(`${f.name} is over 64 KB`, 4000);
        continue;
      }
      if (total + size > TEXT_MESSAGE_MAX_BYTES) {
        showToast?.("The attached text is over 128 KB", 4000);
        continue;
      }
      total += size;
      accepted.push(att);
    }
    if (accepted.length) {
      pendingRef.current = [...pendingRef.current, ...accepted];
      setPendingAttachments((prev) => [...prev, ...accepted]);
    }
  };

  const removePending = (id) => {
    pendingRef.current = pendingRef.current.filter((a) => a.id !== id);
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  // Real values are agreed for a model that was named in the question. Another
  // model has not been agreed to, so masking goes back on for every file.
  const prevModelRef = useRef(selectedModel);
  useEffect(() => {
    if (prevModelRef.current === selectedModel) return;
    prevModelRef.current = selectedModel;
    if (!pendingRef.current.some((a) => a.kind === "text" && a.sendReal)) return;
    pendingRef.current = pendingRef.current.map((a) =>
      a.kind === "text" && a.sendReal ? { ...a, sendReal: false } : a,
    );
    setPendingAttachments((prev) =>
      prev.map((a) => (a.kind === "text" && a.sendReal ? { ...a, sendReal: false } : a)),
    );
    showToast?.("Masking is back on: you changed the model.", 4000);
  }, [selectedModel, setPendingAttachments, showToast]);

  const allowRealValues = (id) => {
    const on = (a) => (a.id === id ? { ...a, sendReal: true } : a);
    pendingRef.current = pendingRef.current.map(on);
    setPendingAttachments((prev) => prev.map(on));
  };

  const handleFileChange = (e) => {
    ingestFiles(e.target.files);
    // Reset so picking the same file twice still triggers onChange
    e.target.value = "";
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;
    const filesFromClipboard = [];
    for (const it of items) {
      if (it.kind === "file") {
        const f = it.getAsFile();
        if (f) filesFromClipboard.push(f);
      }
    }
    if (filesFromClipboard.length > 0) {
      e.preventDefault(); // we handled it; don't also paste a binary blob into the textarea
      ingestFiles(filesFromClipboard);
    }
  };

  // ------ Scoped drag & drop ------
  const handleDragEnter = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (
      !e.dataTransfer ||
      !Array.from(e.dataTransfer.types || []).includes("Files")
    )
      return;
    dragCounterRef.current += 1;
    setIsDragging(true);
  };
  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDragging(false);
  };
  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer?.files?.length) ingestFiles(e.dataTransfer.files);
  };

  // Counts what actually gets sent: message contents plus the FULL pin preamble
  // (buildPinPreamble wraps each excerpt in ~57 tokens of framing), both of
  // which are re-sent on every turn.
  // Staged text files count at what would be sent (the masked or the real text, in bytes) / 4, so the meter
  // shows a big file before Send. The new message is never trimmed: this is where the person sees it.
  const stagedTextTokens = Math.ceil(
    pendingAttachments
      .filter((a) => a.kind === "text")
      .reduce((n, a) => n + utf8Bytes(sentTextOf(a)), 0) / 4,
  );
  const ctxTokens =
    estimateTokens([
      ...messages.map((m) => m.content),
      ...buildPinPreamble(pins).map((m) => m.content),
    ]) + stagedTextTokens;
  const ctxRatio = numCtx ? ctxTokens / numCtx : 0;
  // The running total keeps a decimal so it visibly moves as the conversation
  // grows; the window is a fixed preset and reads better whole. This is a
  // difference of ROLE, not magnitude — 4096 is a window, 4096 tokens is not.
  const fmtTotal = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  // A context window is sized in binary units (4096 = 4*1024), not decimal —
  // dividing by 1000 turns 32768 into "33k", a size nobody calls it. Divide by
  // 1024 so the four presets read as 4k/8k/16k/32k.
  const fmtWindow = (n) => (n >= 1024 ? `${Math.round(n / 1024)}k` : String(n));

  // A pin counts as send-worthy on its own (e.g. user clicked "Ask page"
  // and just wants the model's take without typing anything).
  const replyPending = isStreaming || messages.at(-1)?.status === "streaming";
  const canQueue = replyPending && followUp?.queue && draft.trim() && !pendingAttachments.length
    && selectedModel && reachable !== false && inferenceBudget?.remaining_tokens !== 0;
  const enqueue = (steer) => {
    if (canQueue && followUp.queue(draft, steer)) setDraft("");
  };
  const canSend =
    (draft.trim().length > 0 ||
      pendingAttachments.length > 0 ||
      pins.length > 0) &&
    !replyPending &&
    !!selectedModel &&
    reachable !== false &&
    inferenceBudget?.remaining_tokens !== 0;

  const viewing =
    pendingAttachments.find((a) => a.id === viewingId && a.kind === "text") || null;
  const modelEntry = availableModels.find((m) => m.id === selectedModel);
  // Before the person sends: what this model won't be given, because real values were agreed for another one.
  const held = useMemo(() => heldBySwitch(messages, selectedModel), [messages, selectedModel]);
  const modelLabel = (id) => availableModels.find((m) => m.id === id)?.name || id;

  const handleSend = () => {
    if (!canSend) return;
    const text = draft;
    const atts = pendingAttachments;
    setViewingId(null);
    const sentModel = selectedModel;
    setDraft("");
    setPendingAttachments([]);
    // A refused turn (409, 413, …) never reached the chat: put the text and
    // attachments back, unless the user already started typing something new.
    Promise.resolve(sendMessage(text, atts)).then((r) => {
      if (!r?.refused) return;
      setDraft((d) => d || text);
      // Real values were agreed for the model the send was made with. If the
      // picker moved meanwhile, the R4 effect saw nothing staged: do it here.
      let back = atts;
      if (selectedModelRef.current !== sentModel && atts.some((a) => a.kind === "text" && a.sendReal)) {
        back = atts.map((a) => (a.kind === "text" && a.sendReal ? { ...a, sendReal: false } : a));
        showToast?.("Masking is back on: you changed the model.", 4000);
      }
      setPendingAttachments((a) => (a.length ? a : back));
    });
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (replyPending) enqueue(false);
      else handleSend();
    }
  };

  // The offer card's controls (C2.1 Task 18). "Search the web" is the user's
  // yes: the message they see says what was asked, and `web` carries the query
  // for this turn only (the server runs exactly that search). Either control
  // removes what had focus, so the cursor goes to the message box.
  const focusComposer = () => {
    if (!effectiveIsMobile) textareaRef.current?.focus();
  };
  const handleWebSearch = (query) => {
    sendMessage(`Search the web for: ${query}`, [], { web: { query } });
    focusComposer();
  };

  // "Fix diagram" (rich-markdown spec §6.5): a visible follow-up turn, with the
  // broken source and the error riding along as this turn's context only.
  // Outside the server's bounds (DIAGRAM_FIX_* above) the server answers 422
  // and the whole turn fails, so the details are cut or left off here and the
  // turn still goes (the model has its own reply in its history).
  const handleFixDiagram = ({ source, error } = {}) => {
    const src = typeof source === "string" ? source : "";
    const diagramFix =
      src.length >= 1 && src.length <= DIAGRAM_FIX_SOURCE_MAX
        ? {
            source: src,
            error: (error || "The diagram did not draw.").slice(0, DIAGRAM_FIX_ERROR_MAX),
          }
        : null;
    sendMessage(DIAGRAM_FIX_TEXT, [], diagramFix ? { diagramFix } : {});
  };

  // What the next message goes out with: its size, who answers, what about, and the pins. Behind the box's settings
  // button, or in Talk's tray.
  const nearlyFull = ctxRatio >= 0.75;
  const meter = ctxTokens > 0 && (
    <div
      data-testid="context-meter"
      className={`text-xs font-medium px-1 ${nearlyFull ? 'text-amber-500' : theme.textMuted}`}
      title="Estimated prompt size. Messages and pins are re-sent on every turn."
    >
      ~{fmtTotal(ctxTokens)}{numCtx ? ` / ${fmtWindow(numCtx)}` : ''} ctx
    </div>
  );
  const whoAndWhat = (
    <>
      {profiles.length > 0 && (
        <ProfileChip
          theme={theme}
          profiles={profiles}
          profileId={profileId}
          currentProfile={currentProfile}
          removedProfile={talking ? removedProfile : null}
          onChange={setProfile}
        />
      )}
      {scope && setScope && (
        <ScopeChip
          theme={theme}
          scope={scope}
          openDocName={openDocName}
          openDocVersion={openDocVersion}
          allowLibrary={allowLibrary}
          openDocProjects={openDocProjects}
          onChange={setScope}
          loadProjects={loadProjects} loadProjectFiles={loadProjectFiles}
        />
      )}
    </>
  );
  const hasWhoOrWhat = profiles.length > 0 || Boolean(scope && setScope);
  /* Pin row — docs/pages/selections pinned via "Ask page" or
     "Ask AI" on a selection. Persist across sends until
     explicitly removed. */
  const pinRow = pins.length > 0 && (
    <div className={`flex flex-col gap-1.5 ${talking ? "w-full max-h-24 overflow-y-auto" : ""}`}>
      {pins.map((p) => (
        <DocContextChip
          key={p.id}
          ctx={p}
          theme={theme}
          darkMode={darkMode}
          onRemove={() => onRemovePin?.(p.id)}
        />
      ))}
    </div>
  );
  const about = (
    <>
      {meter}
      {hasWhoOrWhat && <div data-testid="composer-chips" className="flex flex-wrap items-center gap-2">{whoAndWhat}</div>}
      {pinRow}
    </>
  );

  // The settings button says who answers and what about, so a closed row hides nothing a message depends on: beside
  // its icon where there is room, else in the empty line itself.
  const who = profileInUse(profiles, profileId, currentProfile)?.name ?? null;
  const what = scope && setScope ? aboutInShort(scope, openDocName) : null;
  const canThink = thinking && (thinking.levels?.length ?? 0) > 1 && modelEntry?.capabilities?.thinking !== false;
  const hasSettings = hasWhoOrWhat || Boolean(speakingSwitch) || canThink || ctxTokens > 0;
  const goesWith = [who, scope && setScope ? what ?? 'no document' : null].filter(Boolean).join(', ');
  const placeholder = reachable === false ? "Can't reach the model server."
    : !selectedModel ? (compact ? "Pick a model above to start." : "Pick a model in the sidebar to start.")
    : followUp?.queue ? (narrowComposer ? "Queue a follow-up…" : "Queue a follow-up or steer this reply…")
    : !narrowComposer ? "Ask the model, or attach a file…"
    : what ? `Ask about ${scope.kind === 'document' ? 'this document' : what}…` : `Ask ${who ?? 'the model'}…`;
  // Room for one of them on a narrow screen: Talk while there is nothing to send, Send once there is.
  const showTalk = Boolean(talk) && !(narrowComposer && (draft.trim() || replyPending));
  const showSend = !(narrowComposer && showTalk && !canSend);

  const talkProps = talking ? {
    theme, speech, silenceMs: talk.settings?.silence_ms ?? 0, look: readAloudLook, heardBy: talk.status?.heard_by,
    settings: talk.settings ?? null, onSettings: talk.onOpenSettings,
    speaking: setSpeechLanguage ? {
      value: speechLanguage, onChange: setSpeechLanguage, onMore: onOpenSpeechSettings,
      options: speakingOptions(talk.status, speechLanguage, talkLanguage),
      autoMeans: talk.status?.languages?.find((l) => l.code === talkLanguage)?.name ?? talkLanguage,
    } : null,
  } : null;

  return (
    <section
      className={`flex-1 flex flex-col overflow-hidden ${theme.bg} transition-colors duration-300 relative @container`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drop overlay — shown while dragging files over the chat view */}
      {isDragging && (
        <div
          className={`absolute inset-0 z-20 pointer-events-none flex items-center justify-center backdrop-blur-sm ${darkMode ? "bg-blue-900/30" : "bg-blue-100/60"}`}
        >
          <div
            className={`px-6 py-4 rounded-2xl border-2 border-dashed ${theme.border} ${theme.bgSecondary} flex items-center gap-3 shadow-xl`}
          >
            <ImagePlus size={20} className="text-blue-500" />
            <span className={`text-sm font-bold ${theme.text}`}>
              Drop an image or a text file to attach
            </span>
          </div>
        </div>
      )}

      {/* An empty chat has room for the look's forest. The side panel hasn't. */}
      {messages.length === 0 && !compact && <ForestStrip scene={theme.scene} />}

      {talkBehind && <TalkGlow theme={theme} look={readAloudLook} speech={speech} hidden={awayFromLatest && messages.length > 0} />}

      {/* MESSAGE LIST */}
      <div
        ref={listRef}
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        data-over-voices={talkBehind || undefined}
        onScroll={handleListScroll}
        className={`flex-1 overflow-y-auto custom-scrollbar ${talkBehind ? "relative z-[1]" : ""} ${compact ? "px-3 pt-3" : "px-4 md:px-8 pt-4 md:pt-6"} ${
          speakingMessageId ? (talkBehind ? "pb-40" : "pb-28") : talkBehind ? "pb-20" : compact ? "pb-3" : "pb-4 md:pb-6"}`}
      >
        {messages.length === 0 ? (
          <EmptyState
            theme={listTheme}
            darkMode={darkMode}
            reachable={reachable}
            selectedModel={selectedModel}
            profiles={profiles}
            profileId={profileId}
            onPickProfile={setProfile}
            onBriefing={(scope?.kind === "project" || scope?.kind === "projects") &&
              !draft && !pendingAttachments.length && !pins.length && !replyPending && !talking && voice.phase === 'idle'
              ? () => {
                  setDraft("Write a project briefing of up to 120 words for reading aloud. Use only the selected project documents. "
                    + "Summarize the key findings in short sentences. Cite each finding with its file and page. "
                    + "Flag conflicting or missing evidence without guessing.");
                  textareaRef.current?.focus();
                } : null}
          />
        ) : (
          <div className="max-w-3xl mx-auto space-y-6">
            {messages.map((m, i) => {
              const isLatestAssistant =
                m.role === "assistant" && i === messages.length - 1;
              return (
                <MessageBubble
                  key={m.id}
                  message={m}
                  apiHost={apiHost} apiPort={apiPort}
                  theme={listTheme}
                  darkMode={darkMode}
                  isStreamingNow={isStreaming && isLatestAssistant}
                  isSpeaking={speakingMessageId === m.id}
                  onSpeak={() => speakMessage(m.id)}
                  onStopSpeak={stopSpeaking}
                  chatPaused={chatPaused}
                  onPauseSpeak={toggleChatPause}
                  onCopy={() => copyMessage(m.content)}
                  isDownloading={downloadingMessageId === m.id}
                  onDownloadAudio={
                    downloadMessageAudio
                      ? () => downloadMessageAudio(m.id)
                      : null
                  }
                  onOpenCitation={onOpenCitation}
                  offerIsOpen={isLatestAssistant}
                  searchDisabled={replyPending}
                  onContinue={() => sendMessage("Continue from where your previous reply stopped, in the same language, without repeating it.")}
                  onRetry={isLatestAssistant && !replyPending && !talking && messages[i - 1]?.role === "user"
                    && (["error", "aborted"].includes(m.status) || ["length", "max-steps", "interrupted"].includes(m.finishReason))
                    ? () => sendMessage(messages[i - 1].content, m.retryAttachments || [], { retryOf: m.id })
                    : null}
                  onWebSearch={handleWebSearch}
                  onWebDismiss={focusComposer}
                  onFixDiagram={isLatestAssistant && !isStreaming ? handleFixDiagram : null}
                />
              );
            })}
            {isStreaming &&
              messages[messages.length - 1]?.role === "assistant" && (
                <div className="flex items-center gap-2 px-2 text-xs">
                  <Loader2 size={12} className="animate-spin text-blue-500" />
                  <span className={theme.textMuted}>Streaming…</span>
                </div>
              )}
          </div>
        )}
      </div>

      {/* The list's extra room at the bottom lets the last lines scroll clear of it. */}
      {speakingMessageId && toggleChatPause && (
        <div className="relative z-20">
          <ReadAloudBubble theme={theme} look={readAloudLook} paused={chatPaused} onToggle={toggleChatPause} onStop={stopSpeaking}
            className={`absolute ${talkBehind ? "bottom-20 right-3" : narrowComposer || talkPhone ? "bottom-14 right-3" : "bottom-3 right-6"}`} />
        </div>
      )}
      {awayFromLatest && messages.length > 0 && (
        <div className={`relative z-10 flex ${talkPhone ? "justify-start" : "justify-center"}`}>
          <button type="button" className={`absolute ${talkBehind ? "bottom-4 left-3" : talkPhone ? "bottom-1 left-3" : "bottom-1"} rounded-full px-4 py-2 text-sm font-semibold shadow-md border ${theme.border} ${theme.bgSecondary} ${theme.text}`}
            onClick={() => {
              const list = listRef.current;
              list.scrollTop = list.scrollHeight;
              stickToBottomRef.current = true;
              setAwayFromLatest(false);
              list.focus({ preventScroll: true });
            }}>
            Latest message ↓
          </button>
        </div>
      )}

      {talkPhone ? (
        <TalkPhone {...talkProps} place={talkPlace} onPlace={onTalkPlace} readingBack={awayFromLatest && messages.length > 0}>
          {about}
        </TalkPhone>
      ) : (
        /* INPUT BAR */
        <div
          className={`chat-input ${talking ? "chat-talk" : "max-h-[55%] overflow-y-auto"} ${theme.bg} ${compact ? "px-3 py-2" : "px-4 py-3"}`}
        >
          <div className={`chat-box max-w-3xl mx-auto flex gap-2 ${talking ? "flex-wrap items-center justify-center" : `flex-col p-1.5 rounded-2xl border ${theme.border} ${theme.bgSecondary} focus-within:border-blue-400`}`}>
            {talking ? (
              <>
                {about}
                <TalkPanel {...talkProps} />
              </>
            ) : (
              <>
                {settingsOpen && hasSettings && (
                  <div id={settingsId} data-testid="composer-chips" role="group" aria-label="Chat settings"
                    className="chat-settings flex flex-wrap items-center gap-2">
                    {whoAndWhat}
                    {speakingSwitch}
                    {thinking && <ThinkingSwitch theme={theme} {...thinking} modelThinks={modelEntry?.capabilities?.thinking} />}
                    {meter}
                  </div>
                )}
                {nearlyFull && !settingsOpen && meter}
                {removedProfile && (
                  <p className={`text-xs px-1 ${theme.textMuted}`}>The profile this chat used, {removedProfile}, was removed.</p>
                )}
                {scope && setScope && projectGone(scope) && (
                  <p className="text-xs px-1 text-amber-600 dark:text-amber-400">This chat&apos;s project is no longer available. Choose another in the chat settings.</p>
                )}
                {pinRow}
                {held.names.length > 0 && (
                  <p role="status" className="text-xs leading-relaxed text-amber-600 dark:text-amber-400">
                    {held.names.join(", ")} {held.names.length === 1 ? "was" : "were"} sent with{" "}
                    {held.names.length === 1 ? "its" : "their"} real values
                    {held.agreedFor.length > 0 && <> to {held.agreedFor.map(modelLabel).join(" and ")}</>}.{" "}
                    {modelLabel(selectedModel)} won't be sent {held.names.length === 1 ? "it" : "them"}
                    {held.replies > 0 && <>, or the {held.replies === 1 ? "reply" : `${held.replies} replies`} that read {held.names.length === 1 ? "it" : "them"}</>}.
                    {held.agreedFor.length > 0 && <> Switch back to {held.agreedFor.map(modelLabel).join(" or ")} to keep {held.replies > 0 || held.names.length > 1 ? "them" : "it"} in the conversation.</>}
                  </p>
                )}
                {viewing && (
                  <TextFileViewer
                    attachment={viewing}
                    theme={theme}
                    modelName={modelEntry?.name || selectedModel}
                    isCloud={modelEntry?.local === false}
                    onSendReal={() => allowRealValues(viewing.id)}
                    onClose={() => setViewingId(null)}
                  />
                )}
                {/* Pending attachments preview row */}
                {pendingAttachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {pendingAttachments.map((att) => (
                      <AttachmentPreview
                        key={att.id}
                        attachment={att}
                        theme={theme}
                        darkMode={darkMode}
                        onRemove={() => removePending(att.id)}
                        onOpen={() => setViewingId(att.id)}
                      />
                    ))}
                  </div>
                )}

                {followUp?.item && (
                  <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${theme.border} ${theme.textSecondary}`}>
                    <div className="min-w-0 flex-1" role="status">
                      <strong>{followUp.blocked ? "Unsent · review before sending" : followUp.item.steer
                        ? "Redirecting reply…" : "Queued in this tab"}</strong>
                      <p className="truncate" title={followUp.item.text}>{followUp.item.text}</p>
                    </div>
                    <button disabled={!!draft} className="p-2 text-blue-500 disabled:opacity-40"
                      onClick={() => { setDraft(followUp.item.text); followUp.remove(); }}>Edit</button>
                    <button className="p-2" onClick={followUp.remove} aria-label="Remove follow-up"><XIcon size={15} /></button>
                  </div>
                )}
                {canQueue && (
                  <div className={`flex flex-wrap items-center gap-2 text-xs ${theme.textSecondary}`}>
                    <button onClick={() => enqueue(false)} className="rounded-lg px-3 py-2 bg-blue-600 text-white">Queue (Enter)</button>
                    <button onClick={() => enqueue(true)} className={`rounded-lg border px-3 py-2 ${theme.border}`}>Steer now</button>
                    <span>Steer stops this reply and sends your update.</span>
                  </div>
                )}
                {/* The same field and buttons in both shapes, so the caret and the focus stay: only their places change
                    (.chat-line in index.css). */}
                <div ref={lineRef} className="chat-line" data-tall={tall || undefined}>
                  <textarea
                    aria-label="Message"
                    ref={textareaRef}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    placeholder={placeholder}
                    rows={1}
                    className={`w-full min-w-0 resize-none px-2 py-[9px] ${theme.text} text-base leading-relaxed outline-none`}
                    style={{ maxHeight: "min(200px, 24dvh)" }}
                  />
                  <div className={`chat-tools sticky bottom-0 min-w-0 flex items-center ${theme.bgSecondary}`}>
                    {/* Paperclip — opens the picker for images and text files (audio
                        files are refused; speaking is the microphone) */}
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={replyPending}
                      className={`shrink-0 p-3 rounded-xl ${theme.textSecondary} hover:text-blue-500 transition-colors disabled:opacity-50`}
                      title="Attach an image or a text file"
                    >
                      <Paperclip size={18} />
                    </button>
                    {hasSettings && (
                      // data-own-keys: Space opens it, and doesn't start the narration of the page beside it.
                      <button
                        type="button"
                        data-own-keys
                        aria-expanded={settingsOpen}
                        aria-controls={settingsOpen ? settingsId : undefined}
                        aria-label={`Chat settings${goesWith ? `: ${goesWith}` : ''}`}
                        title={`Chat settings${goesWith ? `: ${goesWith}` : ''}`}
                        onClick={() => setSettingsOpen((v) => !v)}
                        className={`min-w-11 min-h-11 px-3 rounded-xl flex items-center gap-2 text-xs font-semibold transition-colors ${
                          settingsOpen ? `${theme.bgTertiary} ${theme.text}` : theme.textSecondary} hover:text-blue-500`}
                      >
                        <SlidersHorizontal size={18} aria-hidden="true" className={`shrink-0 ${what ? 'text-blue-500' : ''}`} />
                        {(who || what) && (!narrowComposer || tall) && (
                          <span className="truncate">{[who, what].filter(Boolean).join(' · ')}</span>
                        )}
                      </button>
                    )}
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handleFileChange}
                      accept={`${IMAGE_ACCEPT},${TEXT_ACCEPT}`}
                      multiple
                      className="hidden"
                    />
                  </div>
                  <div className={`chat-tools sticky bottom-0 flex items-center ${theme.bgSecondary}`}>
                    <div ref={micRef} className="contents"><MicButton theme={theme} voice={voice} /></div>
                    {showTalk && (
                      <TalkButton theme={theme} status={talk.status} selectedModel={reachable === false ? '' : selectedModel}
                        busy={replyPending || voice.phase !== 'idle'} onStart={speech.start} />
                    )}
                    {replyPending ? (
                      <button
                        onClick={() => { if (followUp?.item) followUp.remove(); stopStream(); }}
                        className="p-3 rounded-xl bg-red-500 hover:bg-red-600 text-white shadow-md transition-colors"
                        title="Stop generation"
                      >
                        <Square size={18} fill="currentColor" />
                      </button>
                    ) : showSend && (
                      <button
                        onClick={handleSend}
                        disabled={!canSend}
                        className={`p-3 rounded-xl transition-all ${
                          canSend
                            ? "bg-blue-600 hover:bg-blue-700 text-white shadow-md"
                            : `${theme.textMuted} opacity-50 cursor-not-allowed`
                        }`}
                        title="Send (Enter)"
                      >
                        <Send size={18} />
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const toolLabels = {
  ask_user: "Clarification",
  search_documents: "Document search",
  read_document_pages: "Read document pages",
  extract_from_documents: "Extract from documents",
  document_outline: "Document outline",
  web_search: "Web search",
  read_web_pages: "Read web pages",
  offer_web_search: "Web search offer",
  current_time: "Time check",
  remember_about_user: "Update memory",
  generate_media: "Media proposal",
  search_media: "Media search",
  show_figure: "Document figure",
};

function ReplyParts({ message, calls, apiHost, apiPort, theme, darkMode, isStreamingNow, children }) {
  const content = message.content || "";
  const thinking = message.thinking || "";
  let offset = 0;
  let thought = 0;
  const parts = [];
  // Each model step can think, write, then request several tools at the same position.
  function step(end, thoughtEnd, active) {
    if (thoughtEnd > thought) parts.push(
      <ThinkingDisclosure key={`thought-${thought}`} text={thinking.slice(thought, thoughtEnd)}
        theme={theme} darkMode={darkMode} isStreamingNow={active} />
    );
    if (end > offset) parts.push(<Fragment key={offset}>{children(content.slice(offset, end))}</Fragment>);
    offset = end;
    thought = thoughtEnd;
  }
  for (const [index, call] of calls.entries()) {
    const media = ["generate_media", "search_media", "show_figure"].includes(call?.name)
      ? call.result_summary?.media : null;
    const position = call?.offset ?? media?.offset;
    if (!Number.isInteger(position)) continue;
    const end = Math.max(offset, Math.min(position, content.length));
    const thoughtEnd = Number.isInteger(call.thinkingOffset)
      ? Math.max(thought, Math.min(call.thinkingOffset, thinking.length)) : thinking.length;
    step(end, thoughtEnd, false);
    if (Number.isInteger(call.offset)) parts.push(
      <ToolCallsDisclosure key={`call-${index}`} toolCalls={[call]} theme={theme} darkMode={darkMode}
        inline pending={message.status === "streaming" && !call.result_summary} />
    );
    if (media) parts.push(<ReplyMedia key={`media-${index}`} item={media} apiHost={apiHost} apiPort={apiPort} />);
  }
  step(content.length, thinking.length, isStreamingNow && content.length === offset);
  return parts;
}

function MessageBubble({
  message, apiHost, apiPort,
  theme,
  darkMode,
  isStreamingNow,
  isSpeaking,
  onSpeak,
  onStopSpeak,
  chatPaused,
  onPauseSpeak,
  onCopy,
  isDownloading,
  onDownloadAudio,
  onOpenCitation,
  offerIsOpen = false,
  searchDisabled = false,
  onWebSearch,
  onWebDismiss,
  onFixDiagram = null,
  onRetry,
  onContinue,
}) {
  const isUser = message.role === "user";
  const Icon = isUser ? User : Bot;
  const hasContent = !!message.content;
  const hasThinking = !isUser && !!message.thinking;
  const attachments = Array.isArray(message.attachments)
    ? message.attachments
    : [];
  const hasAttachments = attachments.length > 0;
  const docContext = isUser ? message.docContext : null;
  const toolStatus = !isUser ? message.toolStatus : null;
  const toolCalls =
    !isUser && Array.isArray(message.toolCalls) ? message.toolCalls : null;
  const legacyCalls = toolCalls?.filter((call) => call && !Number.isInteger(call.offset));
  // Only a reply the server saved as having used a document gets clickable
  // "(page N)" citations — see src/lib/citations.js. A project reply's
  // "(Name, page N)" resolves against that reply's own scope note.
  const { docContext: savedContext, toolCalls: savedCalls } = message;
  const canCite = !isUser && !!onOpenCitation;
  const cite = useMemo(
    () => (canCite ? citationDocs({ docContext: savedContext, toolCalls: savedCalls }) : null),
    [canCite, savedContext, savedCalls],
  );
  // A web search the model offered (saved with the reply, so it survives a
  // reload). Only the newest reply can still be answered; an older one is a line.
  const offer = !isUser && Array.isArray(savedContext?.notes)
    ? savedContext.notes.findLast((n) => n?.kind === "web_offer")
    : null;
  return (
    <div className={`conversation-turn flex gap-3 ${isUser ? "flex-row-reverse" : ""}`}>
      <div
        aria-hidden="true"
        className={`turn-icon w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0 ${
          isUser
            ? "bg-gradient-to-br from-slate-600 to-slate-800"
            : "bg-gradient-to-br from-blue-500 to-cyan-600"
        }`}
      >
        <Icon size={16} />
      </div>
      <div
        className={`min-w-0 flex flex-col gap-2 ${isUser ? "max-w-[90%] items-end" : "reply-column flex-1 items-start"}`}
      >
        {hasAttachments && (
          <div
            className={`flex flex-wrap gap-2 ${isUser ? "justify-end" : ""}`}
          >
            {attachments.map((att) => (
              <AttachmentPreview
                key={att.id}
                attachment={att}
                theme={theme}
                darkMode={darkMode}
              />
            ))}
          </div>
        )}
        {docContext && (
          <DocContextChip
            ctx={docContext}
            theme={theme}
            darkMode={darkMode}
            compact
          />
        )}
        {!isUser && <ContextNotes notes={message.docContext?.notes} theme={theme} />}
        {toolStatus && !Number.isInteger(toolCalls?.at(-1)?.offset) && (
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold ${darkMode ? "bg-cyan-500/15 text-cyan-300" : "bg-cyan-50 text-cyan-700"}`}
          >
            <Loader2 size={11} className="animate-spin" />
            <span role="status">{toolStatus}</span>
          </div>
        )}
        {(hasContent || hasThinking || toolCalls?.length > 0 || (isUser && !hasAttachments)) && (
          <div
            className={`max-w-full ${isUser ? "px-4 py-3 rounded-2xl" : "reply-copy"} ${
              isUser
                ? darkMode
                  ? "bg-blue-600/30 text-white rounded-tr-sm"
                  : "bg-blue-100 text-slate-900 rounded-tr-sm"
                : `${theme.text}`
            }`}
          >
            {isUser ? (
              hasContent ? (
                <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                  <UserText text={message.content} />
                </p>
              ) : (
                <p className={`text-sm ${theme.textMuted} italic`}>
                  (attachment only)
                </p>
              )
            ) : (
              <ReplyParts message={message} calls={toolCalls || []} theme={theme} darkMode={darkMode} isStreamingNow={isStreamingNow} apiHost={apiHost} apiPort={apiPort}>
                {(content) => (
                  <AssistantMarkdown
                    content={content}
                    darkMode={darkMode}
                    citeDoc={cite?.single}
                    citeNames={cite?.names}
                    onOpenCitation={onOpenCitation}
                    complete={message.status !== "streaming"}
                    onFixDiagram={
                      onFixDiagram && !["streaming", "aborted", "error"].includes(message.status)
                        ? onFixDiagram
                        : null
                    }
                  />
                )}
              </ReplyParts>
            )}
          </div>
        )}
        {hasContent && (
          <div className="flex flex-wrap items-center gap-1">
            {!isUser && isSpeaking && onPauseSpeak && (
              <button
                onClick={onPauseSpeak}
                className="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-semibold text-blue-500"
                title={chatPaused ? "Resume reading" : "Pause reading"}
              >
                {chatPaused ? <Play size={14} /> : <Pause size={14} />}
                {chatPaused ? "Resume" : "Pause"}
              </button>
            )}
            {!isUser && (
              <button
                onClick={isSpeaking ? onStopSpeak : onSpeak}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-semibold transition-colors ${
                  isSpeaking
                    ? "text-red-500 hover:text-red-600"
                    : `${theme.textMuted} hover:text-blue-500`
                }`}
                title={isSpeaking ? "Stop reading" : "Read aloud"}
              >
                {isSpeaking ? <StopCircle size={12} /> : <Volume2 size={12} />}
                <span>{isSpeaking ? "Stop" : "Read aloud"}</span>
              </button>
            )}
            {!isUser && onDownloadAudio && (
              <button
                onClick={onDownloadAudio}
                disabled={isDownloading}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-semibold transition-colors ${
                  isDownloading
                    ? `${theme.textMuted} opacity-70 cursor-wait`
                    : `${theme.textMuted} hover:text-blue-500`
                }`}
                title={
                  isDownloading ? "Generating audio…" : "Download audio (.wav)"
                }
              >
                {isDownloading ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Download size={12} />
                )}
                <span>{isDownloading ? "Generating" : "Audio"}</span>
              </button>
            )}
            <button
              onClick={onCopy}
              className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-semibold transition-colors ${theme.textMuted} hover:text-blue-500`}
              title="Copy message"
            >
              <Copy size={12} />
              <span>Copy</span>
            </button>
          </div>
        )}
        {onRetry && (
          <div className={`flex flex-wrap items-center gap-2 text-xs font-semibold ${theme.textSecondary}`}>
            {hasContent && (
              <button type="button" onClick={onContinue} title="Keep this reply and ask the model to continue"
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 md:min-h-0 md:py-1.5 hover:text-blue-500 ${theme.border}`}>
                <Play size={14} /> Continue
              </button>
            )}
            <button type="button" onClick={onRetry} title="Replace this reply using the original message and attachments"
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 md:min-h-0 md:py-1.5 hover:text-blue-500 ${theme.border}`}>
              <RotateCcw size={14} /> Try again
            </button>
          </div>
        )}
        {!isUser && <ReplyStatus message={message} isStreamingNow={isStreamingNow} theme={theme} />}
        {!isUser && <SourceChips notes={savedContext?.notes} calls={savedCalls} content={message.content} cite={cite} theme={theme} onOpenCitation={onOpenCitation} />}
        {offer && (offerIsOpen ? (
          <WebOfferCard
            theme={theme}
            reason={offer.reason}
            query={offer.query}
            disabled={searchDisabled}
            onSearch={onWebSearch}
            onDismiss={onWebDismiss}
          />
        ) : (
          <p className={`text-[10px] italic ${theme.textMuted}`}>Offered a web search</p>
        ))}
        {legacyCalls && legacyCalls.length > 0 && (
          <ToolCallsDisclosure
            toolCalls={legacyCalls}
            theme={theme}
            darkMode={darkMode}
          />
        )}
        {!isUser && message.stats && (
          <MessageStatsDisclosure
            stats={message.stats}
            theme={theme}
            darkMode={darkMode}
          />
        )}
      </div>
    </div>
  );
}

// Compact, collapsed-by-default model-stats footer.
// Closed: a single line with token count, total time, and tokens/sec.
// Open: full breakdown — model, load, prompt eval, generation, done reason.
function MessageStatsDisclosure({ stats, theme, darkMode }) {
  const [open, setOpen] = useState(false);
  if (!stats) return null;

  const fmtNs = (ns) => {
    if (!ns && ns !== 0) return "—";
    const ms = ns / 1e6;
    if (ms < 1000) return `${Math.round(ms)} ms`;
    return `${(ms / 1000).toFixed(2)} s`;
  };
  const evalSec = stats.evalNs ? stats.evalNs / 1e9 : 0;
  const tokPerSec =
    evalSec > 0 && stats.evalCount
      ? (stats.evalCount / evalSec).toFixed(1)
      : null;

  const summaryParts = [];
  if (stats.evalCount != null) summaryParts.push(`${stats.evalCount} tok`);
  if (stats.totalNs != null) summaryParts.push(fmtNs(stats.totalNs));
  if (tokPerSec) summaryParts.push(`${tokPerSec} tok/s`);

  return (
    // `w-fit` keeps this disclosure sized to its content rather than stretching
    // the parent flex column. Without it, the inner grid's `1fr` (or any
    // intrinsic-grow child) makes the whole bubble expand to its max width.
    <div
      className={`w-fit max-w-full rounded-md ${darkMode ? "bg-slate-800/30" : "bg-slate-100/60"}`}
    >
      <button
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 px-2 py-1 text-[10px] font-bold ${theme.textMuted} hover:text-blue-500 transition-colors`}
        title={open ? "Hide details" : "Show details"}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        <Activity size={11} />
        <span>{summaryParts.join(" · ") || "details"}</span>
      </button>
      {open && (
        <dl
          className={`grid grid-cols-[max-content_max-content] gap-x-3 gap-y-0.5 px-3 pb-2 text-[10px] ${theme.textSecondary}`}
        >
          {stats.model && (
            <>
              <dt className={theme.textMuted}>Model</dt>
              <dd className="font-mono">{stats.model}</dd>
            </>
          )}
          <dt className={theme.textMuted}>Total</dt>
          <dd>{fmtNs(stats.totalNs)}</dd>
          {stats.loadNs != null && (
            <>
              <dt className={theme.textMuted}>Load</dt>
              <dd>{fmtNs(stats.loadNs)}</dd>
            </>
          )}
          {stats.promptEvalCount != null && (
            <>
              <dt className={theme.textMuted}>Prompt</dt>
              <dd>
                {stats.promptEvalCount} tok in {fmtNs(stats.promptEvalNs)}
              </dd>
            </>
          )}
          {stats.evalCount != null && (
            <>
              <dt className={theme.textMuted}>Generation</dt>
              <dd>
                {stats.evalCount} tok in {fmtNs(stats.evalNs)}
                {tokPerSec && ` (${tokPerSec} tok/s)`}
              </dd>
            </>
          )}
          {stats.doneReason && stats.doneReason !== "stop" && (
            <>
              <dt className={theme.textMuted}>Reason</dt>
              <dd>{stats.doneReason}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}

// Memoize the markdown component overrides — prevents react-markdown
// from rebuilding the renderer tree on every streaming token.
const PLAIN_PLUGINS = [remarkGfm, remarkCallouts];

const NO_NAMES = [];

export function AssistantMarkdown({ content, darkMode, citeDoc = null, citeNames = NO_NAMES, onOpenCitation, complete = true, onFixDiagram = null }) {
  // The renderer set below must stay the same object across renders — a new
  // one remounts the whole reply, on every streaming token. So it depends on
  // the cited documents' ids and names only; the click handler, which the
  // parent may recreate each render, is read through a ref.
  useEffect(() => { loadHighlighter(); }, []);
  const citeDocId = citeDoc?.docId;
  const citeDocName = citeDoc?.docName;
  // The names arrive as a new array whenever the reply's notes change; what
  // matters is what is in them.
  const namesKey = JSON.stringify(citeNames);
  const names = useMemo(() => JSON.parse(namesKey), [namesKey]);
  const openCitationRef = useRef(onOpenCitation);
  useEffect(() => { openCitationRef.current = onOpenCitation; }, [onOpenCitation]);
  // Diagrams wait for `complete`; a broken one offers Fix only when a handler
  // is given. The handler is read through a ref, so only the yes/no is in the
  // context value and a new handler each render changes nothing downstream.
  const fixDiagramRef = useRef(onFixDiagram);
  useEffect(() => { fixDiagramRef.current = onFixDiagram; }, [onFixDiagram]);
  const canFix = !!onFixDiagram;
  const fixDiagram = useCallback((details) => fixDiagramRef.current?.(details), []);
  const blockContext = useMemo(
    () => ({ complete, onFixDiagram: canFix ? fixDiagram : null }),
    [complete, canFix, fixDiagram],
  );
  const plugins = useMemo(
    () => (citeDocId || names.length ? [remarkGfm, remarkCallouts, [remarkCitations, { names }]] : PLAIN_PLUGINS),
    [citeDocId, names],
  );
  const docNames = useMemo(() => new Map(names.map((n) => [n.docId, n.name])), [names]);
  const shown = useMemo(() => fenceSvg(content), [content]);
  const components = useMemo(
    () => ({
      p: ({ children }) => (
        <p className="my-1 text-sm leading-relaxed break-words">{children}</p>
      ),
      img: ({ src, alt }) => src ? (
        <MediaLink href={src} picture>{alt ? `Picture: ${alt}` : "Picture"}</MediaLink>
      ) : <>{alt}</>,
      a: ({ children, href, "data-cite-page": citePage, "data-cite-doc": citeDocAttr, "data-cite-quote": quote }) => {
        if (citePage == null) return <MediaLink href={href}>{children}</MediaLink>;
        // A citation names its document, else it means the reply's one
        // document; with neither it is only text.
        const docId = citeDocAttr ? (docNames.has(citeDocAttr) ? citeDocAttr : null) : citeDocId;
        if (!docId) return <>{children}</>;
        const docName = citeDocAttr ? docNames.get(citeDocAttr) : citeDocName;
        return (
          <button
            type="button"
            onClick={() => openCitationRef.current?.(docId, Number(citePage), docName, ...(quote ? [quote] : []))}
            aria-label={`Open ${docName || "the document"} at page ${citePage}`}
            title={`Open page ${citePage}`}
            className="text-blue-500 underline decoration-dotted hover:decoration-solid"
          >
            {children}
          </button>
        );
      },
      ...makeCodeOverrides({ surface: "chat", darkMode }),
      ul: ({ children }) => (
        <ul className="list-disc pl-5 my-1 text-sm leading-relaxed">
          {children}
        </ul>
      ),
      ol: ({ children }) => (
        <ol className="list-decimal pl-5 my-1 text-sm leading-relaxed">
          {children}
        </ol>
      ),
      li: ({ children }) => <li className="my-0.5">{children}</li>,
      h1: ({ children }) => (
        <h1 className="text-base font-bold mt-2 mb-1">{children}</h1>
      ),
      h2: ({ children }) => (
        <h2 className="text-sm font-bold mt-2 mb-1">{children}</h2>
      ),
      h3: ({ children }) => (
        <h3 className="text-sm font-semibold mt-1.5 mb-1">{children}</h3>
      ),
      blockquote: ({ children, ...props }) => props["data-callout"] ? (
        <Callout type={props["data-callout"]} darkMode={darkMode}>{children}</Callout>
      ) : (
        <blockquote
          className={`border-l-2 pl-3 my-1 italic ${darkMode ? "border-slate-500 text-slate-300" : "border-slate-400 text-slate-700"}`}
        >
          {children}
        </blockquote>
      ),
      table: ({ children }) => (
        <div className="overflow-x-auto my-2">
          <table className="text-xs border-collapse">{children}</table>
        </div>
      ),
      th: ({ children }) => (
        <th className="border border-slate-500/40 px-2 py-1 font-semibold">
          {children}
        </th>
      ),
      td: ({ children }) => (
        <td className="border border-slate-500/40 px-2 py-1">{children}</td>
      ),
    }),
    [darkMode, citeDocId, citeDocName, docNames],
  );

  return (
    <div className="text-sm leading-relaxed">
      <CodeBlockContext.Provider value={blockContext}>
        <ReactMarkdown
          remarkPlugins={plugins}
          components={components}
        >
          {shown}
        </ReactMarkdown>
      </CodeBlockContext.Provider>
    </div>
  );
}

function ThinkingDisclosure({ text, theme, darkMode, isStreamingNow }) {
  // Auto-expanded while this assistant message is still streaming, auto-collapsed
  // once streaming ends — unless the user has explicitly toggled, in which case we
  // honor their choice. Derived without an effect (see react-hooks/set-state-in-effect).
  const [userOverride, setUserOverride] = useState(null); // null | true | false
  const open = userOverride !== null ? userOverride : isStreamingNow;

  return (
    <div
      className={`max-w-full rounded-xl border ${theme.border} ${darkMode ? "bg-slate-800/40" : "bg-slate-100/70"} overflow-hidden`}
    >
      <button
        aria-expanded={open}
        onClick={() => setUserOverride(!open)}
        className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold ${theme.textMuted} hover:text-blue-500 transition-colors`}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Brain size={12} />
        <span>{open ? "Thinking" : "Show thinking"}</span>
        {isStreamingNow && (
          <Loader2 size={10} className="animate-spin ml-auto" />
        )}
      </button>
      {open && (
        <div
          className={`px-3 pb-3 pt-0 text-sm leading-relaxed whitespace-pre-wrap break-words ${theme.textMuted}`}
        >
          {text}
        </div>
      )}
    </div>
  );
}

// Collapsed-by-default footer summarizing which tools the assistant called.
// Mirrors MessageStatsDisclosure's look so the bubble's footer-row treatments
// stay consistent. Click to expand and see per-tool args + a one-line result
// summary (e.g. "ok · 4 chunks" or "error: ...").
function ToolCallsDisclosure({ toolCalls, theme, darkMode, inline, pending }) {
  const [open, setOpen] = useState(false);
  if (!toolCalls?.length) return null;

  const call = toolCalls[0];
  const running = call.name === "web_search" ? "Running in background" : "Running";
  const state = pending ? running : !call.result_summary ? "Interrupted"
    : call.result_summary.error || call.result_summary.ok === false ? "Failed" : "Done";
  const summary = inline ? (toolLabels[call.name] || call.name) :
    toolCalls.length === 1
      ? `🔎 ${toolCalls[0].name}`
      : `🔎 ${toolCalls.length} tool calls`;

  return (
    <div
      className={`w-fit max-w-full rounded-md ${inline ? "my-3" : ""} ${darkMode ? "bg-cyan-500/10" : "bg-cyan-50"}`}
    >
      <button
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 px-2 py-1 text-[10px] font-bold ${theme.textMuted} hover:text-cyan-600 transition-colors`}
        title={open ? "Hide tool calls" : "Show tool calls"}
      >
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        {pending ? <Loader2 size={12} className="animate-spin" /> : <Wrench size={12} />}
        <span className={inline ? "text-xs" : ""}>{summary}</span>
        {inline && <span role="status" className={state === "Failed" ? "text-red-500" : "font-normal"}>· {state}</span>}
      </button>
      {open && (
        <ul
          className={`px-3 pb-2 text-[10px] ${theme.textSecondary} space-y-1`}
        >
          {toolCalls.map((tc, i) => {
            const argStr = tc.arguments
              ? Object.entries(tc.arguments)
                  .map(
                    ([k, v]) =>
                      `${k}=${typeof v === "string" ? `"${v.length > 60 ? v.slice(0, 60) + "…" : v}"` : v}`,
                  )
                  .join(", ")
              : "";
            const result = tc.result_summary || {};
            const resultLabel = !tc.result_summary ? state : result.error
              ? `error: ${result.error}`
              : Array.isArray(result.passages) // search_documents (v2.3): new passages only
                ? result.passages.length
                  ? `${result.passages.length} new passage${result.passages.length === 1 ? "" : "s"}`
                  : "nothing new"
              : result.chunk_count != null
                ? `${result.chunk_count} chunk${result.chunk_count === 1 ? "" : "s"}`
                : "ok";
            const resultSummaryText = result.summary_text
              ? result.summary_text
              : "";
            return (
              <li key={i} className="flex items-start gap-1.5">
                <Search
                  size={10}
                  className={`mt-0.5 shrink-0 ${theme.textMuted}`}
                />
                <span className="font-mono break-all">
                  <span className="font-bold">{tc.name}</span>({argStr}){" "}
                  <span className={theme.textMuted}>→ {resultLabel}</span><br />
                  <span className={theme.textSecondary}>
                    {resultSummaryText}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const sourceHints = {
  Cited: "The answer links to this page.",
  Read: "A page read or extraction returned evidence without an inline citation.",
  Matched: "Source tracking matched this page to the answer without an inline citation.",
  Searched: "Search returned a passage from this page without an inline citation.",
};

function SourceChips({ notes, calls, content, cite, theme, onOpenCitation }) {
  const sources = onOpenCitation && Array.isArray(notes)
    ? notes.findLast((n) => n?.kind === "sources" && (n.docId || Array.isArray(n.documents)))
    : null;
  const groups = useMemo(() => sourceRows(sources, calls, content, cite), [sources, calls, content, cite]);
  if (!Array.isArray(notes)) return null;
  const web = notes.findLast((n) => n?.kind === "web_sources" && Array.isArray(n.pages));
  const project = Array.isArray(sources?.documents);
  const rows = groups.map(([label, docs]) => (
    <div key={label} role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5 text-xs">
      <span title={sourceHints[label]} className={label === "Cited" ? `font-bold ${theme.textSecondary}` : theme.textMuted}>
        {label}
      </span>
      {docs.map((d) => (
        <span key={d.docId} className={project ? `inline-flex max-w-full flex-wrap items-center gap-1 px-2 py-0.5 rounded-xl border ${theme.border}` : "contents"}>
          {project && <span className={`wrap-anywhere ${theme.textSecondary}`}>{d.docName || "Document"}</span>}
          {d.pages.map(({ page, quote }) => (
            <Fragment key={page}>
              {project && <span aria-hidden="true" className={theme.textMuted}> · </span>}
              <button
                type="button"
                onClick={() => onOpenCitation(d.docId, page, d.docName, ...(quote ? [quote] : []))}
                aria-label={`Source: page ${page} of ${d.docName || "the document"}`}
                title={`${sourceHints[label]} Open page ${page}`}
                className={`${project ? "" : `px-2 py-0.5 rounded-full border ${theme.border}`} ${label === "Searched" ? theme.textMuted : "text-blue-500"} hover:underline`}
              >
                p. {page}
              </button>
            </Fragment>
          ))}
        </span>
      ))}
    </div>
  ));
  if (web?.pages.length) {
    // Several pages of one site would all read as the site's name: those get their result number.
    const links = web.pages.map((page) => webLink(page?.url));
    const perHost = new Map();
    for (const link of links) if (link?.host) perHost.set(link.host, (perHost.get(link.host) || 0) + 1);
    rows.push(
      <div key="web" className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className={`font-bold ${theme.textSecondary}`}>Web sources</span>
        {web.pages.map((page, i) => {
          const link = links[i];
          // Titles are text from the web: shown as text, never as markup.
          const title = typeof page?.title === "string" ? page.title : "";
          const key = `${page?.n}-${i}`;
          const shared = link?.host && perHost.get(link.host) > 1;
          const label = shared ? `${link.host} · ${Number.isFinite(page?.n) ? page.n : i + 1}` : link?.host || title || "web page";
          return link ? (
            <a
              key={key}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              title={title || undefined}
              aria-label={shared && title ? `${label}: ${title}` : undefined}
              className={`px-2 py-0.5 rounded-full border ${theme.border} text-blue-500 hover:underline`}
            >
              {label}
            </a>
          ) : (
            <span key={key} className={`px-2 py-0.5 rounded-full border ${theme.border} ${theme.textMuted}`}>
              {title || "web page"}
            </span>
          );
        })}
      </div>,
    );
  }
  return rows.length ? <>{rows}</> : null;
}

// A web page's link, or null when its address isn't an http(s) one: the server
// keeps only those, and a link that runs script ("javascript:") would be worse
// than no link, so this checks again.
function webLink(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return { href: u.href, host: u.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

function ContextNotes({ notes, theme }) {
  if (!Array.isArray(notes) || notes.length === 0) return null;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const lines = notes
    .map((n) => {
      if (n.kind === "prefetch") {
        // A project reply's note counts documents; a document's names it.
        const from = Array.isArray(n.documents) ? plural(n.documents.length, "document") : n.docName;
        return `Used ${plural(n.count, "passage")} from ${from}`;
      }
      if (n.kind === "trimmed") {
        const parts = [];
        if (n.messages) parts.push(`${plural(n.messages, "older message")}`);
        if (n.attachments) parts.push(`${plural(n.attachments, "older attachment")}`);
        return parts.length ? `Trimmed ${parts.join(" and ")} to fit` : null;
      }
      if (n.kind === "file_held_back") {
        // Real values were agreed for another model: the file, and any reply that read it, stayed out of this prompt.
        const names = Array.isArray(n.names) ? n.names : [];
        const sentences = [];
        if (names.length) {
          sentences.push(`${names.join(", ")} ${names.length === 1 ? "wasn't" : "weren't"} sent to this model: its real values were agreed for another one.`);
          if (n.replies > 0) sentences.push("Earlier replies that read it weren't sent either.");
        } else if (n.replies > 0) {
          sentences.push("Replies that read real values weren't sent to this model.");
        }
        return sentences.length ? sentences.join(" ") : null;
      }
      if (n.kind === "file_larger_than_context") {
        return `${n.name} is larger than this model's context: it may read only part of it.`;
      }
      return null;
    })
    .filter(Boolean);
  if (lines.length === 0) return null;
  return <p className={`text-[10px] italic ${theme.textMuted}`}>{lines.join(" · ")}</p>;
}

// Where a reply stands when it isn't simply complete (spec §7.3, §8).
function ReplyStatus({ message, isStreamingNow, theme }) {
  if (message.status === "streaming" && !isStreamingNow) {
    return (
      <p className={`flex items-center gap-1.5 text-[10px] font-bold ${theme.textMuted}`}>
        <Loader2 size={10} className="animate-spin" /> Still generating…
      </p>
    );
  }
  if (message.status === "aborted") return <p className={`text-[10px] italic ${theme.textMuted}`}>Stopped</p>;
  if (message.status === "error") {
    return <p className="text-[10px] font-bold text-red-400">{message.error?.message || "The reply failed."}</p>;
  }
  if (message.finishReason === "max-steps") {
    return (
      <p className={`text-[10px] italic ${theme.textMuted}`}>
        The model used its tool rounds without writing an answer. Try asking again more specifically.
      </p>
    );
  }
  return null;
}

export function DocContextChip({
  ctx,
  theme,
  darkMode,
  onRemove,
  compact = false,
}) {
  if (!ctx) return null;
  const label =
    ctx.kind === "selection" ? "Selection" : `Page ${ctx.page ?? "?"}`;
  const file = ctx.fileName || "document";
  const preview = (ctx.text || "").replace(/\s+/g, " ").slice(0, 120);
  return (
    <div
      className={`flex items-start gap-2 px-3 py-2 rounded-xl border text-xs ${theme.border} ${darkMode ? "bg-blue-500/10" : "bg-blue-50"} ${compact ? "max-w-[85%]" : "w-full"}`}
      title={ctx.text}
    >
      <FileText
        size={14}
        className={`shrink-0 mt-0.5 ${darkMode ? "text-blue-300" : "text-blue-600"}`}
      />
      <div className="flex-1 min-w-0">
        <p className={`font-bold truncate ${theme.text}`}>
          {label}{" "}
          <span className={`font-normal ${theme.textMuted}`}>· {file}</span>
        </p>
        {preview && (
          <p className={`text-[11px] mt-0.5 truncate ${theme.textSecondary}`}>
            {preview}
            {ctx.text.length > 120 ? "…" : ""}
          </p>
        )}
      </div>
      {onRemove && (
        <button
          onClick={onRemove}
          className={`shrink-0 p-1 rounded ${theme.hover} ${theme.textMuted} hover:text-red-500 transition-colors`}
          title="Remove context"
        >
          <XIcon size={12} />
        </button>
      )}
    </div>
  );
}

function EmptyState({ theme, darkMode, reachable, selectedModel, profiles = [], profileId = '', onPickProfile = null, onBriefing }) {
  return (
    // "Safe" centring: centred while it fits, top-aligned once the profile cards make it taller than the list, so
    // its top stays within scroll's reach on a phone.
    <div className="chat-empty min-h-full flex flex-col items-center justify-center-safe text-center gap-4 px-6">
      <SoundBook className="w-20 shrink-0 text-blue-500" />
      <div>
        <p className="reader-title mb-3">
          Chat with a model
        </p>
        <p className={`text-sm ${theme.textMuted} max-w-md`}>
          Type a question or use the microphone. You can listen to replies.
        </p>
      </div>
      {onBriefing && (
        <div className="flex flex-col items-center gap-1.5">
          <button type="button" onClick={onBriefing}
            className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold ${theme.border} ${theme.text} ${theme.hover}`}>
            <Volume2 size={16} aria-hidden="true" /> Draft a project briefing
          </button>
          <p className={`text-xs ${theme.textMuted}`}>Edit the request before sending. Choose Read aloud on the reply.</p>
        </div>
      )}
      {onPickProfile && <ProfileCards theme={theme} profiles={profiles} profileId={profileId} onPick={onPickProfile} />}
      <div
        className={`text-xs px-3 py-2 rounded-lg ${darkMode ? "bg-slate-800/50" : "bg-slate-100"} ${theme.textSecondary}`}
      >
        {reachable === false ? (
          <>Can't reach the model server. Check that the backend is running, or ask your admin.</>
        ) : !selectedModel ? (
          <>Pick a model in the sidebar to begin.</>
        ) : (
          <>
            Model: <span className="font-bold">{selectedModel}</span>
          </>
        )}
      </div>
    </div>
  );
}
