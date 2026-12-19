import { useMemo, useState, type FormEvent } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  Moon,
  Plus,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { formatRoomCode } from '../api';
import { DIRECT_ZPRN_LOGIN_ENABLED } from '../authMode';
import { toFirstLastName } from '../lib/nameFormat';
import { getOriginFromEvent, type ThemeTransitionOrigin } from '../lib/themeTransition';
import { hasRoomCreatorKey } from '../lib/roomCreatorKeys';
import type { RoomPublicSummary, StudentRecord, UserSavedText } from '../types';
import type { ThemeMode } from './HomeWorkspace';

type RoomFilter = 'all' | 'mine' | 'open' | 'protected';

const EXPIRY_OPTIONS = [
  { minutes: 60, label: '1 hr' },
  { minutes: 720, label: '12 hr' },
  { minutes: 2880, label: '2 days' },
  { minutes: 10080, label: '7 days' },
] as const;

interface LoggedInHomeProps {
  uid: string;
  student: StudentRecord;
  theme: ThemeMode;
  onToggleTheme: (next: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  notice: string | null;
  onDismissNotice: () => void;

  // Shared saved texts state
  savedTexts: UserSavedText[];
  savedLoading: boolean;
  onOpenSavedTexts: (openComposer?: boolean) => void;

  // Create room
  roomTitle: string;
  onRoomTitleChange: (val: string) => void;
  inactivityMinutes: number;
  onInactivityMinutesChange: (val: number) => void;
  createPassword: string;
  onCreatePasswordChange: (val: string) => void;
  allowParticipantPosts: boolean;
  onAllowParticipantPostsChange: (val: boolean) => void;
  createLoading: boolean;
  createError: string | null;
  onCreateSubmit: (e: FormEvent) => void;

  // Join room
  joinCodeInput: string;
  onJoinCodeChange: (raw: string) => void;
  joinPassword: string;
  onJoinPasswordChange: (val: string) => void;
  preview: {
    summary: RoomPublicSummary;
    alreadyAdmitted: boolean;
    isBanned: boolean;
  } | null;
  joinLoading: boolean;
  joinError: string | null;
  onJoinSubmit: (e: FormEvent) => void;

  // Live rooms
  liveRooms: RoomPublicSummary[];
  liveRoomsLoading: boolean;
  nowTick: number;
  enteringRoomCode: string | null;
  promptRoomCode: string | null;
  promptPassword: string;
  liveRoomError: { code: string; message: string } | null;
  onEnterLiveRoom: (room: RoomPublicSummary, passwordAttempt?: string) => void;
  onPromptPasswordChange: (val: string) => void;
  onCancelPrompt: () => void;
}

function formatExpiryLabel(expiresAt: number, now = Date.now()): string {
  const diffMs = Math.max(0, expiresAt - now);
  const hours = Math.floor(diffMs / 3600000);
  if (hours >= 24) {
    const days = Math.ceil(hours / 24);
    return `${days}d left`;
  }
  if (hours >= 1) {
    return `${hours}h left`;
  }
  const mins = Math.max(1, Math.ceil(diffMs / 60000));
  return `${mins}m left`;
}

function getFirstName(student: StudentRecord): string {
  const source = student.firstName?.trim() || student.fullName.trim();
  const first = source.split(/\s+/)[0];
  if (!first) return 'Student';
  if (first === first.toUpperCase() && first.length > 1) {
    return first.charAt(0) + first.slice(1).toLowerCase();
  }
  return first;
}

function formatSnippetSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function LoggedInHome({
  uid,
  student,
  theme,
  onToggleTheme,
  notice,
  onDismissNotice,
  savedTexts,
  savedLoading,
  onOpenSavedTexts,
  roomTitle,
  onRoomTitleChange,
  inactivityMinutes,
  onInactivityMinutesChange,
  createPassword,
  onCreatePasswordChange,
  allowParticipantPosts,
  onAllowParticipantPostsChange,
  createLoading,
  createError,
  onCreateSubmit,
  joinCodeInput,
  onJoinCodeChange,
  joinPassword,
  onJoinPasswordChange,
  preview,
  joinLoading,
  joinError,
  onJoinSubmit,
  liveRooms,
  liveRoomsLoading,
  nowTick,
  enteringRoomCode,
  promptRoomCode,
  promptPassword,
  liveRoomError,
  onEnterLiveRoom,
  onPromptPasswordChange,
  onCancelPrompt,
}: LoggedInHomeProps) {
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [showJoinPassword, setShowJoinPassword] = useState(false);

  // Live rooms filters
  const [roomSearch, setRoomSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState<RoomFilter>('all');
  const [copiedSnippetId, setCopiedSnippetId] = useState<string | null>(null);

  async function handleCopySnippet(item: UserSavedText) {
    try {
      await navigator.clipboard.writeText(item.content);
      setCopiedSnippetId(item.id);
      window.setTimeout(() => {
        setCopiedSnippetId((curr) => (curr === item.id ? null : curr));
      }, 1600);
    } catch {
      // clipboard unavailable
    }
  }

  const isOwnRoom = (r: RoomPublicSummary) =>
    r.creatorUid === uid ||
    (r.creatorZprn === student.zprn &&
      (!DIRECT_ZPRN_LOGIN_ENABLED || hasRoomCreatorKey(student.zprn, r.code)));

  const hostedCount = useMemo(
    () => liveRooms.filter((r) => isOwnRoom(r)).length,
    [liveRooms, uid, student.zprn]
  );

  const openCount = useMemo(
    () => liveRooms.filter((r) => !r.hasPassword && !r.isLocked).length,
    [liveRooms]
  );

  const protectedCount = useMemo(
    () => liveRooms.filter((r) => r.hasPassword || r.isLocked).length,
    [liveRooms]
  );

  const filteredRooms = useMemo(() => {
    const q = roomSearch.trim().toLowerCase();
    return liveRooms.filter((r) => {
      if (roomFilter === 'mine' && !isOwnRoom(r)) return false;
      if (roomFilter === 'open' && (r.hasPassword || r.isLocked)) return false;
      if (roomFilter === 'protected' && !r.hasPassword && !r.isLocked) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        formatRoomCode(r.code).toLowerCase().includes(q) ||
        r.creatorName.toLowerCase().includes(q)
      );
    });
  }, [liveRooms, roomFilter, roomSearch, uid, student.zprn]);

  function jumpToSection(id: string, filter?: RoomFilter) {
    if (filter) setRoomFilter(filter);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const firstName = getFirstName(student);
  const metaParts = [student.zprn, student.department, student.year].filter(Boolean);
  const recentSnippets = useMemo(() => savedTexts.slice(0, 3), [savedTexts]);

  return (
    <main className="mx-auto max-w-[1160px] px-4 py-7 sm:px-6 lg:py-9">
      {/* Personalized Welcome Header */}
      <section
        aria-label="Welcome"
        className="qc-enter flex flex-col gap-5 border-b border-[var(--qc-border)] pb-6 lg:flex-row lg:items-end lg:justify-between"
      >
        <div className="min-w-0 max-w-2xl">
          <h1 className="font-display text-[clamp(1.65rem,2.7vw,2.2rem)] font-medium leading-[1.15] tracking-[-0.025em] text-[var(--qc-fg)] [text-wrap:balance]">
            Welcome, {firstName}
          </h1>
          {metaParts.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--qc-fg-muted)]">
              {metaParts.map((part, idx) => (
                <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span className={idx === 0 ? 'font-mono tabular-nums text-[var(--qc-fg-secondary)]' : ''}>
                    {part}
                  </span>
                </span>
              ))}
            </div>
          )}
          <p className="mt-2 text-sm leading-[1.55] text-[var(--qc-fg-secondary)]">
            Share smarter. Copy faster. Work anywhere.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onOpenSavedTexts(true)}
            className="inline-flex h-10 items-center gap-2 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-4 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] active:scale-[0.98] transition-[color,background-color,border-color,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
          >
            <Bookmark className="h-3.5 w-3.5 text-[var(--qc-accent)]" strokeWidth={1.75} aria-hidden="true" />
            <span>New snippet</span>
          </button>

          <div
            role="group"
            aria-label="Appearance"
            className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1"
          >
            <button
              type="button"
              onClick={(e) => onToggleTheme('light', getOriginFromEvent(e))}
              className={`inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                theme === 'light'
                  ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
              }`}
            >
              <Sun className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Light</span>
            </button>
            <button
              type="button"
              onClick={(e) => onToggleTheme('dark', getOriginFromEvent(e))}
              className={`inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                theme === 'dark'
                  ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
              }`}
            >
              <Moon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Dark</span>
            </button>
          </div>
        </div>
      </section>

      {/* Real Quick-Jump Summary Strip (flat, hairline-divided, zero fake metrics) */}
      <section
        aria-label="Workspace summary"
        className="qc-enter grid grid-cols-3 divide-x divide-[var(--qc-border)] border-b border-[var(--qc-border)]"
      >
        <button
          type="button"
          onClick={() => jumpToSection('live-rooms', 'all')}
          className="group flex flex-col items-start gap-0.5 py-4 pr-4 text-left transition-colors hover:bg-[var(--qc-raised)]/40 sm:px-4 sm:first:pl-0 cursor-pointer"
        >
          <span className="font-mono text-xl font-medium text-[var(--qc-fg)] tabular-nums sm:text-2xl">
            {liveRoomsLoading ? '–' : liveRooms.length}
          </span>
          <span className="text-xs text-[var(--qc-fg-muted)] group-hover:text-[var(--qc-fg-secondary)]">
            Active rooms
          </span>
        </button>

        <button
          type="button"
          onClick={() => jumpToSection('live-rooms', 'mine')}
          className="group flex flex-col items-start gap-0.5 px-4 py-4 text-left transition-colors hover:bg-[var(--qc-raised)]/40 cursor-pointer"
        >
          <span className="font-mono text-xl font-medium text-[var(--qc-accent)] tabular-nums sm:text-2xl">
            {liveRoomsLoading ? '–' : hostedCount}
          </span>
          <span className="text-xs text-[var(--qc-fg-muted)] group-hover:text-[var(--qc-fg-secondary)]">
            Your rooms
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenSavedTexts(false)}
          className="group flex flex-col items-start gap-0.5 py-4 pl-4 text-left transition-colors hover:bg-[var(--qc-raised)]/40 sm:px-4 cursor-pointer"
        >
          <span className="font-mono text-xl font-medium text-[var(--qc-fg)] tabular-nums sm:text-2xl">
            {savedLoading ? '–' : savedTexts.length}
          </span>
          <span className="text-xs text-[var(--qc-fg-muted)] group-hover:text-[var(--qc-fg-secondary)]">
            Saved texts
          </span>
        </button>
      </section>

      {notice && (
        <div
          role="status"
          className="mt-6 flex items-center justify-between gap-4 rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-raised)] px-4 py-3 text-xs text-[var(--qc-fg)]"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={onDismissNotice}
            className="font-medium text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)] underline underline-offset-2 cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Primary Action Workspace: Create Room (7 cols) + Join Room (5 cols) */}
      <div className="qc-enter qc-enter-delay-1 mt-7 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        <section
          id="create-room"
          className="qc-card flex flex-col justify-between rounded-2xl p-6 sm:p-7 lg:col-span-7"
        >
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="font-display text-lg font-medium tracking-[-0.015em] text-[var(--qc-fg)]">
                Create room
              </h2>
              <span className="text-xs text-[var(--qc-fg-muted)]">
                20 KB shared board
              </span>
            </div>

            <form id="create-room-form" onSubmit={onCreateSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="room-title"
                  className="block text-[13px] font-medium text-[var(--qc-fg)]"
                >
                  Room title
                </label>
                <input
                  id="room-title"
                  type="text"
                  maxLength={60}
                  value={roomTitle}
                  onChange={(e) => onRoomTitleChange(e.target.value)}
                  placeholder="Lab notes, DS assignment, project links"
                  className="mt-1.5 h-10 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <span className="block text-[13px] font-medium text-[var(--qc-fg)]">
                    Auto expire
                  </span>
                  <div className="mt-1.5 grid h-10 grid-cols-4 gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1">
                    {EXPIRY_OPTIONS.map((opt) => (
                      <button
                        key={opt.minutes}
                        type="button"
                        onClick={() => onInactivityMinutesChange(opt.minutes)}
                        className={`rounded-[6px] text-xs font-medium tabular-nums transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                          inactivityMinutes === opt.minutes
                            ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                            : 'text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="create-password"
                      className="text-[13px] font-medium text-[var(--qc-fg)]"
                    >
                      Password
                    </label>
                    <span className="text-xs text-[var(--qc-fg-muted)]">Optional</span>
                  </div>
                  <div className="relative mt-1.5">
                    <input
                      id="create-password"
                      type={showCreatePassword ? 'text' : 'password'}
                      maxLength={64}
                      value={createPassword}
                      onChange={(e) => onCreatePasswordChange(e.target.value)}
                      placeholder="Leave empty for open room"
                      className="h-10 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] py-2 pr-10 pl-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreatePassword((v) => !v)}
                      aria-label={showCreatePassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
                    >
                      {showCreatePassword ? (
                        <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2.5 pt-0.5 text-[13px] text-[var(--qc-fg-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allowParticipantPosts}
                  onChange={(e) => onAllowParticipantPostsChange(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--qc-border-strong)] accent-[var(--qc-accent)] focus:ring-[var(--qc-accent)]"
                />
                <span>Allow members to edit the shared board</span>
              </label>

              {createError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/10 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                >
                  {createError}
                </div>
              )}
            </form>
          </div>

          <div className="mt-6 flex flex-col gap-3 border-t border-[var(--qc-border)] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[var(--qc-fg-muted)]">
              Generates a 6-character code and share link instantly.
            </p>
            <button
              type="submit"
              form="create-room-form"
              disabled={createLoading}
              className="qc-btn-accent inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-[var(--qc-accent)] px-5 text-sm font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] active:scale-[0.98] disabled:opacity-60 transition-[color,background-color,border-color,opacity,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              <span>{createLoading ? 'Creating...' : 'Create room'}</span>
            </button>
          </div>
        </section>

        <section
          id="join-room"
          className="flex flex-col justify-between rounded-2xl border border-[var(--qc-border)] bg-[var(--qc-raised)]/65 p-6 sm:p-7 lg:col-span-5"
        >
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="font-display text-lg font-medium tracking-[-0.015em] text-[var(--qc-fg)]">
                Join room
              </h2>
              <span className="font-mono text-xs text-[var(--qc-fg-muted)] tabular-nums">
                6-char code
              </span>
            </div>

            <form id="join-room-form" onSubmit={onJoinSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="join-code-input"
                  className="block text-[13px] font-medium text-[var(--qc-fg)]"
                >
                  Room code
                </label>
                <input
                  id="join-code-input"
                  type="text"
                  maxLength={6}
                  value={joinCodeInput}
                  onChange={(e) => onJoinCodeChange(e.target.value)}
                  placeholder="A7K9M2"
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-1.5 h-13 w-full rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-4 text-center font-mono text-2xl font-medium tracking-[0.28em] text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)]/45 tabular-nums transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                />
                <p className="mt-1.5 text-xs text-[var(--qc-fg-muted)]">
                  Paste a code or full invite link.
                </p>
              </div>

              {preview && (
                <div className="rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--qc-fg)] truncate">
                      {preview.summary.name}
                    </span>
                    <span className="font-mono text-[var(--qc-fg-muted)] tabular-nums shrink-0">
                      {formatExpiryLabel(preview.summary.expiresAt, nowTick)}
                    </span>
                  </div>
                  {preview.summary.hasPassword && !preview.alreadyAdmitted && (
                    <p className="mt-1 inline-flex items-center gap-1.5 text-[var(--qc-fg-secondary)]">
                      <Lock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      <span>Password required</span>
                    </p>
                  )}
                </div>
              )}

              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor="join-password"
                    className="text-[13px] font-medium text-[var(--qc-fg)]"
                  >
                    Password
                  </label>
                  <span className="text-xs text-[var(--qc-fg-muted)]">If set</span>
                </div>
                <div className="relative mt-1.5">
                  <input
                    id="join-password"
                    type={showJoinPassword ? 'text' : 'password'}
                    value={joinPassword}
                    onChange={(e) => onJoinPasswordChange(e.target.value)}
                    placeholder="Enter room password"
                    className="h-10 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] py-2 pr-10 pl-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowJoinPassword((v) => !v)}
                    aria-label={showJoinPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
                  >
                    {showJoinPassword ? (
                      <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {joinError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/10 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                >
                  {joinError}
                </div>
              )}
            </form>
          </div>

          <button
            type="submit"
            form="join-room-form"
            disabled={joinLoading || Boolean(preview?.isBanned)}
            className="mt-6 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--qc-fg)] px-5 text-sm font-medium text-[var(--qc-bg)] hover:opacity-90 active:scale-[0.98] disabled:opacity-50 transition-[color,background-color,border-color,opacity,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
          >
            <LogIn className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>{joinLoading ? 'Joining...' : 'Join room'}</span>
          </button>
        </section>
      </div>

      {/* Recent Saved Snippets Quick-Copy Strip */}
      {recentSnippets.length > 0 && (
        <section
          aria-label="Recent saved snippets"
          className="qc-enter qc-enter-delay-2 mt-9"
        >
          <div className="flex items-baseline justify-between gap-4 border-b border-[var(--qc-border)] pb-3">
            <h2 className="font-display text-base font-medium tracking-[-0.01em] text-[var(--qc-fg)]">
              Recent saved texts
            </h2>
            <button
              type="button"
              onClick={() => onOpenSavedTexts(false)}
              className="text-xs font-medium text-[var(--qc-accent)] hover:underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
            >
              View all ({savedTexts.length})
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            {recentSnippets.map((item) => {
              const copied = copiedSnippetId === item.id;
              return (
                <div
                  key={item.id}
                  className="qc-card flex flex-col justify-between rounded-xl p-4"
                >
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--qc-fg-muted)]">
                      <span className="truncate font-medium text-[var(--qc-fg)]">
                        {item.roomName || 'Personal snippet'}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatSnippetSize(item.sizeBytes)}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 font-mono text-xs leading-[1.5] text-[var(--qc-fg-secondary)]">
                      {item.content}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--qc-border)] pt-2.5">
                    <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                      {item.roomCode === 'PERSONAL' ? 'Saved locally' : formatRoomCode(item.roomCode)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopySnippet(item)}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-[11px] font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3 w-3 text-[var(--qc-positive)]" strokeWidth={2} aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Live Rooms Directory with Search + Segmented Filters */}
      <section id="live-rooms" className="qc-enter qc-enter-delay-2 mt-10 scroll-mt-20">
        <div className="flex flex-col gap-3 border-b border-[var(--qc-border)] pb-3.5 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-4">
            <h2 className="font-display text-base font-medium tracking-[-0.01em] text-[var(--qc-fg)]">
              Live rooms
            </h2>
            <div
              role="tablist"
              aria-label="Filter rooms"
              className="inline-flex items-center gap-0.5 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-0.5"
            >
              {(
                [
                  { id: 'all', label: `All ${liveRooms.length}` },
                  { id: 'mine', label: `My rooms ${hostedCount}` },
                  { id: 'open', label: `Open ${openCount}` },
                  { id: 'protected', label: `Locked ${protectedCount}` },
                ] as const
              ).map((tab) => {
                const active = roomFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setRoomFilter(tab.id)}
                    className={`rounded-[6px] px-2.5 py-1 text-xs font-medium tabular-nums transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
                        : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="relative w-full md:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--qc-fg-muted)]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="text"
              value={roomSearch}
              onChange={(e) => setRoomSearch(e.target.value)}
              placeholder="Search code, title, host"
              aria-label="Search live rooms"
              className="h-9 w-full rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] py-1.5 pr-8 pl-8 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
            />
            {roomSearch && (
              <button
                type="button"
                onClick={() => setRoomSearch('')}
                aria-label="Clear room search"
                className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {liveRoomsLoading ? (
          <div className="divide-y divide-[var(--qc-border)] border-b border-[var(--qc-border)]">
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="flex h-14 items-center justify-between gap-4 py-3"
              >
                <div className="flex items-center gap-4">
                  <div className="h-3.5 w-16 rounded bg-[var(--qc-raised)]" />
                  <div className="h-3.5 w-48 rounded bg-[var(--qc-raised)]" />
                </div>
                <div className="h-7 w-16 rounded bg-[var(--qc-raised)]" />
              </div>
            ))}
          </div>
        ) : filteredRooms.length === 0 ? (
          <div className="flex flex-col items-start justify-between gap-3 border-b border-[var(--qc-border)] py-8 sm:flex-row sm:items-center">
            <p className="text-sm text-[var(--qc-fg-muted)]">
              {liveRooms.length === 0
                ? 'No active rooms right now. Create one above to start sharing.'
                : 'No rooms match your current filter.'}
            </p>
            {liveRooms.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setRoomFilter('all');
                  setRoomSearch('');
                }}
                className="h-8 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Clear filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => document.getElementById('room-title')?.focus()}
                className="h-8 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Start a room
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[var(--qc-border)] border-b border-[var(--qc-border)]">
            {filteredRooms.map((r) => {
              const isHost = isOwnRoom(r);
              const isLockedForUser = r.isLocked && !isHost;
              const isPrompting = promptRoomCode === r.code;
              const isEntering = enteringRoomCode === r.code;
              const rowError = liveRoomError?.code === r.code ? liveRoomError.message : null;

              return (
                <div
                  key={r.code}
                  className="py-3 transition-colors duration-150 hover:bg-[var(--qc-raised)]/35 sm:px-2 sm:-mx-2 sm:rounded-[8px]"
                >
                  <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[100px_minmax(0,1fr)_auto]">
                    <span className="font-mono text-sm font-medium tracking-[0.06em] text-[var(--qc-accent)] tabular-nums">
                      {formatRoomCode(r.code)}
                    </span>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="truncate text-sm font-medium text-[var(--qc-fg)]">
                          {r.name}
                        </span>
                        {isHost ? (
                          <span className="text-xs text-[var(--qc-fg-muted)]">
                            · Hosted by you
                          </span>
                        ) : r.creatorName ? (
                          <span className="text-xs text-[var(--qc-fg-muted)]">
                            · {toFirstLastName(r.creatorName)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 sm:justify-end">
                      <div className="flex items-center gap-3 text-xs text-[var(--qc-fg-muted)]">
                        {(r.hasPassword || r.isLocked) && (
                          <span className="inline-flex items-center gap-1">
                            <Lock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                            <span>{r.isLocked ? 'Locked' : 'Password'}</span>
                          </span>
                        )}
                        <span className="font-mono tabular-nums">
                          {formatExpiryLabel(r.expiresAt, nowTick)}
                        </span>
                      </div>

                      {isLockedForUser ? (
                        <span className="inline-flex h-8 items-center rounded-[8px] border border-[var(--qc-border)] px-3 text-xs font-medium text-[var(--qc-fg-muted)]">
                          Locked
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isEntering}
                          onClick={() => onEnterLiveRoom(r)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] active:scale-[0.98] disabled:opacity-50 transition-[color,background-color,border-color,opacity,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <LogIn className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                          <span>{isEntering ? 'Entering...' : 'Enter'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isPrompting && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        onEnterLiveRoom(r, promptPassword);
                      }}
                      className="mt-3 flex flex-wrap items-center gap-2 sm:pl-[112px]"
                    >
                      <input
                        type="password"
                        value={promptPassword}
                        onChange={(e) => onPromptPasswordChange(e.target.value)}
                        placeholder="Room password"
                        autoFocus
                        className="h-9 min-w-[200px] flex-1 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                      />
                      <button
                        type="submit"
                        disabled={isEntering || !promptPassword.trim()}
                        className="h-9 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 transition-colors duration-150 cursor-pointer"
                      >
                        {isEntering ? 'Joining...' : 'Join'}
                      </button>
                      <button
                        type="button"
                        onClick={onCancelPrompt}
                        className="h-9 rounded-[8px] border border-[var(--qc-border)] px-3 text-xs font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] transition-colors duration-150 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </form>
                  )}

                  {rowError && (
                    <p
                      role="alert"
                      className="mt-2 text-xs font-medium text-[var(--qc-danger)] sm:pl-[112px]"
                    >
                      {rowError}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
