import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Code2,
  Copy,
  Eraser,
  Link2,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Save,
  Sun,
  Type,
  Upload,
} from 'lucide-react';
import { formatRoomCode } from '../api';
import { toFirstLastName } from '../lib/nameFormat';
import { captureUserError } from '../services/errorReporter';
import {
  clearClipsFirestore,
  expireRoomNowFirestore,
  extendRoomTimerFirestore,
  markParticipantOffline,
  markParticipantOnline,
  reclaimRoomOwnershipFirestore,
  saveRoomBoardFirestore,
  saveUserTextFirestore,
  subscribeToRoom,
  subscribeToRoomActivities,
  subscribeToRoomBoard,
  updateRoomSettingsFirestore,
} from '../services/firestoreRooms';
import type {
  RoomActivityItem,
  RoomBoard,
  RoomState,
  StudentRecord,
} from '../types';
import { CreatorControlsPanel } from './CreatorControlsPanel';
import { getOriginFromEvent, type ThemeTransitionOrigin } from '../lib/themeTransition';
import type { ThemeMode } from './HomeWorkspace';

interface ClipRoomProps {
  uid: string;
  student: StudentRecord;
  initialRoom: RoomState;
  theme: ThemeMode;
  onToggleTheme: (next: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  onUploadFromSaved: (currentRoom: RoomState) => void;
  initialUploadedContent?: { seq: number; content: string } | null;
  onExitRoom: (reason?: string) => void;
}

type SyncStatus = 'connecting' | 'live' | 'error';
type RailTab = 'activity' | 'members';
type EditorFont = 'sans' | 'mono';

function formatCountdown(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  if (hours > 0) return `${hours}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getInitials(name: string): string {
  const parts = toFirstLastName(name).split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return (parts[0] || 'U').slice(0, 2).toUpperCase();
}

function extractReadableError(err: unknown, context = 'Room action'): string {
  return captureUserError(err, context, 'action');
}

function formatActivityText(item: RoomActivityItem): string {
  switch (item.action) {
    case 'created':
      return 'created this room';
    case 'connected':
      return 'joined';
    case 'left':
      return 'left';
    case 'board_saved':
      return 'updated the board';
    case 'board_cleared':
      return 'cleared the board';
    case 'expired':
      return 'ended the room';
    default:
      return item.detail;
  }
}

export function ClipRoom({
  uid,
  student,
  initialRoom,
  theme,
  onToggleTheme,
  onUploadFromSaved,
  initialUploadedContent = null,
  onExitRoom,
}: ClipRoomProps) {
  const [room, setRoom] = useState<RoomState>(initialRoom);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('connecting');
  const [actionError, setActionError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Shared Room Board state
  const [board, setBoard] = useState<RoomBoard | null>(null);
  const [boardDraft, setBoardDraft] = useState(
    () => initialUploadedContent?.content ?? ''
  );
  const lastSyncedContentRef = useRef(initialUploadedContent?.content ?? '');
  const [savingBoard, setSavingBoard] = useState(false);
  const [boardSavedFlash, setBoardSavedFlash] = useState(
    () => Boolean(initialUploadedContent)
  );
  const [editorFont, setEditorFont] = useState<EditorFont>('sans');

  // Personal copy state
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [personalSavedFlash, setPersonalSavedFlash] = useState(false);

  // Contextual right rail (Activity + People)
  const [railOpen, setRailOpen] = useState(true);
  const [railTab, setRailTab] = useState<RailTab>('activity');
  const [activities, setActivities] = useState<RoomActivityItem[]>([]);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const onExitRoomRef = useRef(onExitRoom);
  onExitRoomRef.current = onExitRoom;
  const studentRef = useRef(student);
  studentRef.current = student;
  const roomClosedRef = useRef(false);
  const navigatingAwayForUploadRef = useRef(false);
  const uploadedSeqRef = useRef<number | null>(initialUploadedContent?.seq ?? null);
  const reclaimAttemptedRef = useRef<string | null>(null);

  const isCreator = room.creatorUid === uid;
  const canEditBoard = room.allowParticipantPosts || isCreator;
  const contentBytes = useMemo(() => new TextEncoder().encode(boardDraft).length, [boardDraft]);
  const exceedsMaxBytes =
    contentBytes > room.maxTextBytes || boardDraft.length > room.maxTextBytes;
  const usageRatio = Math.min(1, room.maxTextBytes > 0 ? contentBytes / room.maxTextBytes : 0);

  const lineCount = useMemo(
    () => (boardDraft.length === 0 ? 0 : boardDraft.split('\n').length),
    [boardDraft]
  );
  const wordCount = useMemo(() => {
    const trimmed = boardDraft.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [boardDraft]);

  const hasUnsavedChanges = boardDraft !== lastSyncedContentRef.current;
  const serverAhead = board !== null && board.content !== lastSyncedContentRef.current;

  const sortedParticipants = useMemo(
    () =>
      room.participants.slice().sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        if (a.isCreator !== b.isCreator) return a.isCreator ? -1 : 1;
        return toFirstLastName(a.fullName).localeCompare(toFirstLastName(b.fullName));
      }),
    [room.participants]
  );

  useEffect(() => {
    if (!initialUploadedContent) return;
    if (uploadedSeqRef.current === initialUploadedContent.seq && boardSavedFlash) {
      const t = window.setTimeout(() => setBoardSavedFlash(false), 2200);
      return () => window.clearTimeout(t);
    }
    uploadedSeqRef.current = initialUploadedContent.seq;
    lastSyncedContentRef.current = initialUploadedContent.content;
    setBoardDraft(initialUploadedContent.content);
    setBoardSavedFlash(true);
    const t = window.setTimeout(() => setBoardSavedFlash(false), 2200);
    return () => window.clearTimeout(t);
  }, [initialUploadedContent]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= room.expiresAt && !roomClosedRef.current) {
        roomClosedRef.current = true;
        void expireRoomNowFirestore(room.code, uid, studentRef.current).finally(() => {
          onExitRoomRef.current('Room expired.');
        });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [room.code, room.expiresAt, uid]);

  useEffect(() => {
    setSyncStatus('connecting');
    if (!initialUploadedContent) {
      lastSyncedContentRef.current = '';
      setBoardDraft('');
    }
    setBoard(null);
    setActivities([]);
    roomClosedRef.current = false;
    navigatingAwayForUploadRef.current = false;

    void markParticipantOnline(initialRoom.code, uid);

    const reclaimKey = `${initialRoom.code}:${uid}`;
    if (
      initialRoom.creatorUid !== uid &&
      initialRoom.creatorZprn === studentRef.current.zprn &&
      reclaimAttemptedRef.current !== reclaimKey
    ) {
      reclaimAttemptedRef.current = reclaimKey;
      void reclaimRoomOwnershipFirestore(
        initialRoom.code,
        uid,
        studentRef.current,
        initialRoom.creatorZprn
      ).then((reclaimed) => {
        if (reclaimed) {
          setRoom((prev) => ({ ...prev, creatorUid: uid }));
        }
      });
    }

    const unsubscribeRoom = subscribeToRoom(initialRoom.code, uid, {
      onRoomMeta: (meta) => {
        setRoom((prev) => ({ ...prev, ...meta }));
        setSyncStatus('live');
      },
      onParticipants: (participants) => {
        setRoom((prev) => ({ ...prev, participants }));
        setSyncStatus('live');
      },
      onClips: (clips) => {
        setRoom((prev) => ({ ...prev, clips }));
        setSyncStatus('live');
      },
      onRoomClosed: (reason) => {
        roomClosedRef.current = true;
        onExitRoomRef.current(reason);
      },
      onError: (err) => {
        setSyncStatus('error');
        setActionError(extractReadableError(err, 'ClipRoom sync'));
      },
    });

    const unsubscribeBoard = subscribeToRoomBoard(
      initialRoom.code,
      (nextBoard) => {
        const nextText = nextBoard?.content ?? '';
        setBoard(nextBoard);
        setBoardDraft((currentDraft) => {
          if (currentDraft === lastSyncedContentRef.current) {
            lastSyncedContentRef.current = nextText;
            return nextText;
          }
          return currentDraft;
        });
        setSyncStatus('live');
      },
      (err) => {
        setActionError(extractReadableError(err, 'ClipRoom board sync'));
      }
    );

    const unsubscribeActivities = subscribeToRoomActivities(
      initialRoom.code,
      (items) => {
        setActivities(items);
      },
      (err) => {
        setActionError(extractReadableError(err, 'ClipRoom activity sync'));
      }
    );

    function handlePageHide() {
      if (!roomClosedRef.current && !navigatingAwayForUploadRef.current) {
        void markParticipantOffline(initialRoom.code, uid, studentRef.current);
      }
    }

    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      unsubscribeRoom();
      unsubscribeBoard();
      unsubscribeActivities();
      if (!roomClosedRef.current && !navigatingAwayForUploadRef.current) {
        void markParticipantOffline(initialRoom.code, uid, studentRef.current);
      }
    };
  }, [initialRoom.code, uid]);

  async function copyText(key: string, text: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1800);
    } catch {
      setActionError('Clipboard permission denied.');
    }
  }

  async function handleSaveBoard() {
    if (!canEditBoard || savingBoard) return;
    if (exceedsMaxBytes) {
      setActionError(`Exceeds ${Math.floor(room.maxTextBytes / 1024)} KB limit.`);
      return;
    }

    setSavingBoard(true);
    setActionError(null);
    const snapshot = boardDraft;
    try {
      lastSyncedContentRef.current = snapshot;
      await saveRoomBoardFirestore(room, uid, student, snapshot);
      setBoardSavedFlash(true);
      window.setTimeout(() => setBoardSavedFlash(false), 1800);
    } catch (err) {
      setActionError(extractReadableError(err, 'ClipRoom save board'));
    } finally {
      setSavingBoard(false);
    }
  }

  function handleClearBoardBox() {
    if (!canEditBoard) return;
    setBoardDraft('');
    setActionError(null);
  }

  function handleLoadLatestBoard() {
    const latest = board?.content ?? '';
    lastSyncedContentRef.current = latest;
    setBoardDraft(latest);
  }

  async function handleSaveUserText() {
    if (!boardDraft.trim() || savingPersonal) return;
    if (exceedsMaxBytes) {
      setActionError(`Exceeds ${Math.floor(room.maxTextBytes / 1024)} KB limit.`);
      return;
    }
    setSavingPersonal(true);
    setActionError(null);
    try {
      await saveUserTextFirestore(uid, room, boardDraft);
      setPersonalSavedFlash(true);
      window.setTimeout(() => setPersonalSavedFlash(false), 1800);
    } catch (err) {
      setActionError(extractReadableError(err, 'ClipRoom save personal text'));
    } finally {
      setSavingPersonal(false);
    }
  }

  async function handleClearRoomBoardAsCreator() {
    setActionError(null);
    try {
      lastSyncedContentRef.current = '';
      setBoardDraft('');
      await saveRoomBoardFirestore(room, uid, student, '');
      if (room.clips.length > 0) {
        await clearClipsFirestore(room);
      }
    } catch (err) {
      setActionError(extractReadableError(err, 'ClipRoom clear board'));
    }
  }

  async function runAction(fn: () => Promise<void>) {
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(extractReadableError(err, 'ClipRoom host action'));
    }
  }

  const remainingMs = Math.max(0, room.expiresAt - nowMs);
  const expiringSoon = remainingMs > 0 && remainingMs <= 5 * 60 * 1000;
  const inviteUrl = `${window.location.origin}/?room=${room.code}`;
  const onlineCount = room.participants.filter((p) => p.online).length;

  return (
    <main className="mx-auto max-w-[1160px] px-4 py-6 sm:px-6 lg:py-8">
      {/* Open Unslop Room Command Header */}
      <section className="qc-enter flex flex-col gap-4 border-b border-[var(--qc-border)] pb-5 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="font-display text-[clamp(1.45rem,2.4vw,1.95rem)] font-medium leading-[1.15] tracking-[-0.025em] text-[var(--qc-fg)] break-words">
              {room.name}
            </h1>
            <button
              type="button"
              onClick={() => void copyText('room-code-inline', room.code)}
              title="Copy room code"
              className="font-mono text-sm font-medium tracking-[0.08em] text-[var(--qc-accent)] hover:underline underline-offset-4 tabular-nums cursor-pointer shrink-0"
            >
              {copiedKey === 'room-code-inline'
                ? 'Copied'
                : formatRoomCode(room.code)}
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--qc-fg-muted)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--qc-fg-secondary)]">
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  syncStatus === 'live'
                    ? 'bg-[var(--qc-positive)]'
                    : syncStatus === 'connecting'
                    ? 'bg-[var(--qc-warning)]'
                    : 'bg-[var(--qc-danger)]'
                }`}
              />
              {syncStatus === 'live'
                ? 'Live'
                : syncStatus === 'connecting'
                ? 'Connecting'
                : 'Offline'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-mono tabular-nums ${
                expiringSoon
                  ? 'font-medium text-[var(--qc-warning)]'
                  : 'text-[var(--qc-fg-secondary)]'
              }`}
            >
              {formatCountdown(remainingMs)} left
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{onlineCount} online</span>
            <span aria-hidden="true">·</span>
            <span>
              {room.isLocked
                ? 'Locked'
                : room.hasPassword
                ? 'Password protected'
                : 'Open room'}
            </span>
            {!room.allowParticipantPosts && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[var(--qc-warning)]">
                  Read-only board
                </span>
              </>
            )}
          </div>
        </div>

        {/* Focused Room Header Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={(e) =>
              onToggleTheme(
                theme === 'light' ? 'dark' : 'light',
                getOriginFromEvent(e)
              )
            }
            aria-label={
              theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'
            }
            title={theme === 'light' ? 'Dark mode' : 'Light mode'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
          >
            {theme === 'light' ? (
              <Moon className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <Sun className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void copyText('room-code', room.code)}
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] active:scale-[0.98] transition-[color,background-color,border-color,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
          >
            {copiedKey === 'room-code' ? (
              <Check className="h-3.5 w-3.5 text-[var(--qc-positive)]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[var(--qc-fg-muted)]" strokeWidth={1.6} aria-hidden="true" />
            )}
            <span>{copiedKey === 'room-code' ? 'Copied' : 'Copy code'}</span>
          </button>

          <button
            type="button"
            onClick={() => void copyText('invite-link', inviteUrl)}
            className="qc-btn-accent inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-3.5 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] active:scale-[0.98] transition-[color,background-color,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
          >
            {copiedKey === 'invite-link' ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Link2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            )}
            <span>{copiedKey === 'invite-link' ? 'Link copied' : 'Invite'}</span>
          </button>
        </div>
      </section>

      {actionError && (
        <div
          role="alert"
          className="mt-5 flex items-center justify-between gap-4 rounded-[10px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-4 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="underline underline-offset-2 cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Workspace: Precision-aligned Equal-Height Board + Side Panel */}
      <div className="qc-enter qc-enter-delay-1 mt-6 flex flex-col gap-6 lg:flex-row lg:items-stretch lg:h-[600px]">
        {/* Primary Editor Sheet */}
        <section className="qc-card flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl">
          {/* Sheet Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--qc-border)] px-5 py-3">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
              <h2 className="font-display text-sm font-semibold text-[var(--qc-fg)] whitespace-nowrap">
                Shared board
              </h2>
              <span aria-hidden="true" className="text-[var(--qc-border-strong)]">
                ·
              </span>
              {hasUnsavedChanges ? (
                <span className="text-xs font-medium text-[var(--qc-warning)] whitespace-nowrap">
                  Unsaved changes
                </span>
              ) : boardSavedFlash ? (
                <span className="text-xs font-medium text-[var(--qc-positive)] whitespace-nowrap">
                  Saved
                </span>
              ) : (
                <span className="text-xs text-[var(--qc-fg-muted)] whitespace-nowrap">
                  Synced
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Upload Saved Text Button */}
              <button
                type="button"
                disabled={!canEditBoard}
                onClick={() => {
                  navigatingAwayForUploadRef.current = true;
                  onUploadFromSaved(room);
                }}
                title={
                  canEditBoard
                    ? 'Pick a saved text from your library to upload onto this board'
                    : 'Board is read-only (host-only editing active)'
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
              >
                <Upload className="h-3.5 w-3.5 text-[var(--qc-accent)]" strokeWidth={1.7} aria-hidden="true" />
                <span>Upload saved text</span>
              </button>

              {/* Plain / Code Typography Toggle */}
              <div
                role="group"
                aria-label="Editor font"
                className="inline-flex items-center gap-0.5 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setEditorFont('sans')}
                  title="Plain text font"
                  aria-pressed={editorFont === 'sans'}
                  className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                    editorFont === 'sans'
                      ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                  }`}
                >
                  <Type className="h-3 w-3" strokeWidth={1.7} aria-hidden="true" />
                  <span>Text</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditorFont('mono')}
                  title="Monospace code font"
                  aria-pressed={editorFont === 'mono'}
                  className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                    editorFont === 'mono'
                      ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                  }`}
                >
                  <Code2 className="h-3 w-3" strokeWidth={1.7} aria-hidden="true" />
                  <span>Code</span>
                </button>
              </div>

              {!railOpen && (
                <button
                  type="button"
                  onClick={() => setRailOpen(true)}
                  aria-label="Show room panel"
                  title="Show room panel"
                  className="hidden lg:inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] px-2.5 text-xs font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <PanelRightOpen className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                  <span>Panel</span>
                </button>
              )}
            </div>
          </div>

          {/* Server-Ahead Sync Notice */}
          {serverAhead && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--qc-border)] bg-[var(--qc-accent-subtle)] px-5 py-2.5 text-xs">
              <span className="font-medium text-[var(--qc-fg)]">
                {board?.updatedByName ? toFirstLastName(board.updatedByName) : 'A member'} saved a newer version on the board.
              </span>
              <button
                type="button"
                onClick={handleLoadLatestBoard}
                className="inline-flex items-center gap-1.5 font-semibold text-[var(--qc-accent)] hover:underline underline-offset-2 cursor-pointer shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Load latest</span>
              </button>
            </div>
          )}

          {/* Frameless Editor Surface filling exact remaining card height */}
          <div className="flex min-h-[340px] flex-1 flex-col bg-[var(--qc-surface)] lg:min-h-0">
            <label htmlFor="shared-board-textarea" className="sr-only">
              Shared room clipboard board
            </label>
            <textarea
              id="shared-board-textarea"
              value={boardDraft}
              readOnly={!canEditBoard}
              onChange={(e) => setBoardDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault();
                  void handleSaveBoard();
                }
              }}
              spellCheck={editorFont === 'sans'}
              placeholder={
                canEditBoard
                  ? 'Paste notes, links, or code here and save to share with everyone in this room...'
                  : 'This board is currently read-only. Only the host can edit.'
              }
              className={`min-h-[340px] w-full flex-1 resize-none border-0 bg-transparent px-5 py-4 text-[14px] leading-[1.65] text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:outline-none lg:min-h-0 ${
                editorFont === 'mono' ? 'font-mono text-[13px]' : 'font-sans'
              } ${!canEditBoard ? 'cursor-default text-[var(--qc-fg-secondary)]' : ''}`}
            />
          </div>

          {/* Flush Capacity Hairline Bar */}
          <div className="h-[2px] w-full shrink-0 bg-[var(--qc-border)]">
            <div
              className={`h-full transition-[width,background-color] duration-200 ${
                exceedsMaxBytes
                  ? 'bg-[var(--qc-danger)]'
                  : usageRatio > 0.85
                  ? 'bg-[var(--qc-warning)]'
                  : 'bg-[var(--qc-accent)]'
              }`}
              style={{ width: `${Math.round(usageRatio * 1000) / 10}%` }}
            />
          </div>

          {/* Calm Bottom Action & Metrics Footer */}
          <div className="flex shrink-0 flex-col gap-2.5 bg-[var(--qc-raised)]/40 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="flex min-w-0 items-center gap-x-2 text-xs text-[var(--qc-fg-muted)] whitespace-nowrap shrink-0">
              <span
                className={`font-mono tabular-nums ${
                  exceedsMaxBytes
                    ? 'font-semibold text-[var(--qc-danger)]'
                    : 'text-[var(--qc-fg-secondary)]'
                }`}
              >
                {formatBytes(contentBytes)} / {formatBytes(room.maxTextBytes)}
              </span>
              <span className="hidden items-center gap-x-2 md:inline-flex lg:hidden xl:inline-flex">
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{lineCount} lines</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{wordCount} words</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap shrink-0">
              <button
                type="button"
                disabled={!boardDraft}
                onClick={() => void copyText('board-copy', boardDraft)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] active:scale-[0.98] disabled:opacity-40 transition-[color,background-color,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
              >
                {copiedKey === 'board-copy' ? (
                  <Check className="h-3.5 w-3.5 text-[var(--qc-positive)]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-[var(--qc-fg-muted)]" strokeWidth={1.6} aria-hidden="true" />
                )}
                <span>{copiedKey === 'board-copy' ? 'Copied' : 'Copy'}</span>
              </button>

              <button
                type="button"
                disabled={!canEditBoard || boardDraft.length === 0}
                onClick={handleClearBoardBox}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--qc-border)] bg-transparent px-2.5 text-xs font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-surface)] hover:text-[var(--qc-fg)] disabled:opacity-40 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
              >
                <Eraser className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                <span>Clear</span>
              </button>

              <button
                type="button"
                disabled={!boardDraft.trim() || exceedsMaxBytes || savingPersonal}
                onClick={() => void handleSaveUserText()}
                title="Save a personal copy to your Saved texts library"
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] active:scale-[0.98] disabled:opacity-40 transition-[color,background-color,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
              >
                {personalSavedFlash ? (
                  <Check className="h-3.5 w-3.5 text-[var(--qc-positive)]" aria-hidden="true" />
                ) : (
                  <BookmarkPlus className="h-3.5 w-3.5 text-[var(--qc-fg-muted)]" strokeWidth={1.6} aria-hidden="true" />
                )}
                <span>
                  {savingPersonal
                    ? 'Saving...'
                    : personalSavedFlash
                    ? 'Saved copy'
                    : 'Save copy'}
                </span>
              </button>

              <button
                type="button"
                disabled={!canEditBoard || exceedsMaxBytes || savingBoard}
                onClick={() => void handleSaveBoard()}
                title="Save to board (Ctrl+S)"
                className="qc-btn-accent inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-[var(--qc-accent)] px-3 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] active:scale-[0.98] disabled:opacity-50 transition-[color,background-color,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
              >
                <Save className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                <span>{savingBoard ? 'Saving...' : 'Save to board'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right Contextual Rail: Equal height to Shared Board on desktop */}
        {railOpen ? (
          <aside className="qc-card flex w-full shrink-0 flex-col overflow-hidden rounded-2xl lg:w-[340px]">
            {/* Tabbed Header (Activity | People) */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--qc-border)] px-3.5 py-2.5">
              <div
                role="tablist"
                aria-label="Room panel"
                className="grid flex-1 grid-cols-2 gap-0.5 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-0.5"
              >
                {(
                  [
                    { id: 'activity', label: 'Activity' },
                    { id: 'members', label: `People ${room.participants.length}` },
                  ] as const
                ).map((tab) => {
                  const selected = railTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setRailTab(tab.id)}
                      className={`h-7 rounded-[6px] px-2 text-xs font-medium tabular-nums transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40 ${
                        selected
                          ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                          : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setRailOpen(false)}
                aria-label="Hide room panel"
                title="Hide panel"
                className="hidden lg:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
              >
                <PanelRightClose className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable Body filling remaining space above Host Controls */}
            <div
              className={`min-h-[200px] max-h-[300px] flex-1 overflow-y-auto px-5 py-3.5 lg:max-h-none lg:min-h-0 ${
                railTab === 'activity' ? 'qc-no-scrollbar' : ''
              }`}
            >
              {railTab === 'activity' && (
                <>
                  {activities.length === 0 ? (
                    <p className="py-10 text-center text-xs text-[var(--qc-fg-muted)]">
                      Room events will appear here as members join and edit.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--qc-border)]">
                      {activities.map((item) => {
                        const actor = toFirstLastName(item.actorName);
                        const detail = formatActivityText(item);
                        return (
                          <li
                            key={item.id}
                            className="flex items-baseline justify-between gap-3 py-2.5 first:pt-0 last:pb-0 text-xs"
                          >
                            <p
                              title={`${actor} ${detail}`}
                              className="min-w-0 truncate text-[var(--qc-fg-secondary)]"
                            >
                              <span className="font-medium text-[var(--qc-fg)]">
                                {actor}
                              </span>{' '}
                              {detail}
                            </p>
                            <span className="shrink-0 font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                              {formatTime(item.createdAt)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}

              {railTab === 'members' && (
                <>
                  {sortedParticipants.length === 0 ? (
                    <p className="py-10 text-center text-xs text-[var(--qc-fg-muted)]">
                      No participants listed yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--qc-border)]">
                      {sortedParticipants.map((p) => {
                        const shortName = toFirstLastName(p.fullName);
                        return (
                          <li
                            key={p.uid}
                            className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                aria-hidden="true"
                                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border font-display text-[11px] font-semibold ${
                                  p.uid === uid
                                    ? 'border-[var(--qc-accent)]/40 bg-[var(--qc-accent-subtle)] text-[var(--qc-accent)]'
                                    : 'border-[var(--qc-border-strong)] bg-[var(--qc-raised)] text-[var(--qc-fg-secondary)]'
                                }`}
                              >
                                {getInitials(shortName)}
                              </span>
                              <div className="min-w-0">
                                <p className="truncate text-xs font-medium text-[var(--qc-fg)]">
                                  {shortName}
                                  {p.uid === uid && (
                                    <span className="ml-1.5 font-normal text-[var(--qc-fg-muted)]">
                                      (you)
                                    </span>
                                  )}
                                </p>
                                <p className="truncate text-[11px] text-[var(--qc-fg-muted)]">
                                  {[
                                    p.isCreator ? 'Host' : null,
                                    p.department || null,
                                    p.year || null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || p.zprn}
                                </p>
                              </div>
                            </div>

                            <span
                              className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] ${
                                p.online
                                  ? 'font-medium text-[var(--qc-positive)]'
                                  : 'text-[var(--qc-fg-muted)]'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`h-1.5 w-1.5 rounded-full ${
                                  p.online
                                    ? 'bg-[var(--qc-positive)]'
                                    : 'bg-[var(--qc-border-strong)]'
                                }`}
                              />
                              {p.online ? 'Online' : 'Away'}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
            </div>

            {/* Host Controls / Room Details anchored cleanly at bottom */}
            <div className="mt-auto shrink-0 border-t border-[var(--qc-border)] bg-[var(--qc-raised)]/25">
              <CreatorControlsPanel
                room={room}
                isCreator={isCreator}
                hasBoardContent={Boolean(
                  (board && board.content.length > 0) || room.clips.length > 0
                )}
                onUpdateSettings={(settings) =>
                  void runAction(() =>
                    updateRoomSettingsFirestore(room, uid, settings, student)
                  )
                }
                onExtendTimer={(minutes) =>
                  void runAction(() =>
                    extendRoomTimerFirestore(room, minutes, uid, student)
                  )
                }
                onClearBoard={() => void handleClearRoomBoardAsCreator()}
                onExpireRoom={() =>
                  void runAction(() => {
                    roomClosedRef.current = true;
                    return expireRoomNowFirestore(room.code, uid, student);
                  })
                }
              />
            </div>
          </aside>
        ) : (
          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setRailOpen(true)}
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-4 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors cursor-pointer"
            >
              <PanelRightOpen className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
              <span>Show room panel</span>
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
