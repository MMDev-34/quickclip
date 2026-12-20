import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, LogIn, Moon, Plus, Sun } from 'lucide-react';
import { Lockers, Padlock, Phosphor, Riffle } from '@lucasmarkes/hairline/react';
import { formatRoomCode } from '../api';
import { DIRECT_ZPRN_LOGIN_ENABLED } from '../authMode';
import { getOriginFromEvent, type ThemeTransitionOrigin } from '../lib/themeTransition';
import { getStudentShortName } from '../lib/nameFormat';
import { hasRoomCreatorKey } from '../lib/roomCreatorKeys';
import { captureUserError } from '../services/errorReporter';
import {
  createFirestoreRoom,
  joinFirestoreRoom,
  previewFirestoreRoom,
  subscribeToLiveRooms,
} from '../services/firestoreRooms';
import type { RoomPublicSummary, RoomState, StudentRecord, UserSavedText } from '../types';
import type { VerifyIntent } from './ZprnModal';
import { LoggedInHome } from './LoggedInHome';

export type ThemeMode = 'light' | 'dark';

interface HomeWorkspaceProps {
  uid: string | null;
  student: StudentRecord | null;
  theme: ThemeMode;
  onToggleTheme: (next: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  initialJoinCode: string | null;
  verifyOpen: boolean;
  autoJoinInviteSeq: number;
  notice: string | null;
  onDismissNotice: () => void;
  onRequestVerify: (intent?: VerifyIntent, roomCode?: string) => void;
  onEnterRoom: (room: RoomState) => void;
  onLogout: () => void;
  onDeleteAccount: () => Promise<void>;
  savedTexts: UserSavedText[];
  savedLoading: boolean;
  onOpenSavedTexts: (openComposer?: boolean) => void;
}

const EXPIRY_OPTIONS = [
  { minutes: 60, label: '1 hr' },
  { minutes: 720, label: '12 hr' },
  { minutes: 2880, label: '2 days' },
  { minutes: 10080, label: '7 days' },
] as const;

const WORKFLOW_STEPS = [
  {
    index: '01',
    title: 'Verify with ZPRN',
    body: 'Sign in with your college identifier to unlock campus rooms.',
  },
  {
    index: '02',
    title: 'Open or join by code',
    body: 'Share a 6-character code, invite link, or optional room password.',
  },
  {
    index: '03',
    title: 'Paste, sync, expire',
    body: 'Everyone in the room sees updates live until the timer runs out.',
  },
] as const;

function extractRoomCode(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/[?&]room=([A-Za-z0-9-]+)/i);
  const candidate = match ? match[1] : trimmed;
  return candidate.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

const SAFE_ROOM_MESSAGES = new Set([
  'Room not found or expired.',
  'Room has expired.',
  'Room is locked by the host.',
  'Password required.',
  'Incorrect room password.',
  'You were removed from this room.',
  'Account is suspended.',
]);

function formatFriendlyError(err: unknown, context = 'Room action'): string {
  if (err instanceof Error) {
    const raw = err.message.trim();
    if (SAFE_ROOM_MESSAGES.has(raw)) {
      return raw;
    }
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error && parsed.error.toLowerCase().includes('permission')) {
        return captureUserError(err, context, 'firestore');
      }
    } catch {
      // non-JSON
    }
  }
  return captureUserError(err, context, 'action');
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

export function HomeWorkspace({
  uid,
  student,
  theme,
  onToggleTheme,
  initialJoinCode,
  verifyOpen,
  autoJoinInviteSeq,
  notice,
  onDismissNotice,
  onRequestVerify,
  onEnterRoom,
  onLogout,
  onDeleteAccount,
  savedTexts,
  savedLoading,
  onOpenSavedTexts,
}: HomeWorkspaceProps) {
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deleteAccountLoading, setDeleteAccountLoading] = useState(false);
  const [liveRooms, setLiveRooms] = useState<RoomPublicSummary[]>([]);
  const [liveRoomsLoading, setLiveRoomsLoading] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [enteringRoomCode, setEnteringRoomCode] = useState<string | null>(null);
  const [promptRoomCode, setPromptRoomCode] = useState<string | null>(null);
  const [promptPassword, setPromptPassword] = useState('');
  const [liveRoomError, setLiveRoomError] = useState<{ code: string; message: string } | null>(null);

  // Create Room state
  const [roomTitle, setRoomTitle] = useState('');
  const [inactivityMinutes, setInactivityMinutes] = useState<number>(60);
  const [createPassword, setCreatePassword] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [allowParticipantPosts, setAllowParticipantPosts] = useState(true);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Join Room state
  const [joinCodeInput, setJoinCodeInput] = useState(
    initialJoinCode ? formatRoomCode(initialJoinCode) : ''
  );
  const [joinPassword, setJoinPassword] = useState('');
  const [showJoinPassword, setShowJoinPassword] = useState(false);
  const [preview, setPreview] = useState<{
    summary: RoomPublicSummary;
    alreadyAdmitted: boolean;
    isBanned: boolean;
  } | null>(null);
  const [joinLoading, setJoinLoading] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [pendingIntent, setPendingIntent] = useState<'create' | 'join' | null>(null);

  const normalizedJoinCode = extractRoomCode(joinCodeInput);

  useEffect(() => {
    if (!verifyOpen && !student) {
      setPendingIntent(null);
    }
  }, [verifyOpen, student]);

  useEffect(() => {
    if (!uid || !student || !pendingIntent) return;
    const action = pendingIntent;
    setPendingIntent(null);
    if (action === 'create') {
      void executeCreate(uid, student);
    } else {
      void executeJoin(uid, student);
    }
  }, [uid, student, pendingIntent]);

  useEffect(() => {
    if (autoJoinInviteSeq > 0 && uid && student && normalizedJoinCode.length === 6) {
      void executeJoin(uid, student);
    }
  }, [autoJoinInviteSeq, uid, student]);

  useEffect(() => {
    if (!uid || !student) {
      setLiveRooms([]);
      setLiveRoomsLoading(false);
      setPromptRoomCode(null);
      setPromptPassword('');
      setLiveRoomError(null);
      setCreateError(null);
      setJoinError(null);
      return;
    }

    setLiveRoomsLoading(true);
    setNowTick(Date.now());
    const unsub = subscribeToLiveRooms(
      (rooms) => {
        setLiveRooms(rooms);
        setLiveRoomsLoading(false);
      },
      () => {
        setLiveRooms([]);
        setLiveRoomsLoading(false);
      }
    );

    const timer = window.setInterval(() => {
      setNowTick(Date.now());
    }, 15000);

    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [uid, student]);

  useEffect(() => {
    if (!uid || !student || normalizedJoinCode.length !== 6) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setJoinError(null);
    previewFirestoreRoom(uid, normalizedJoinCode)
      .then((data) => {
        if (!cancelled) {
          setPreview(data);
          if (!data) {
            setJoinError('Room not found or expired.');
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          setJoinError(formatFriendlyError(err, 'Preview room'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [normalizedJoinCode, uid, student]);

  async function executeCreate(activeUid: string, activeStudent: StudentRecord) {
    setCreateLoading(true);
    setCreateError(null);
    try {
      const room = await createFirestoreRoom(activeUid, activeStudent, {
        name: roomTitle,
        password: createPassword,
        inactivityMinutes,
        allowParticipantPosts,
      });
      onEnterRoom(room);
    } catch (err) {
      setCreateError(formatFriendlyError(err, 'Create room'));
    } finally {
      setCreateLoading(false);
    }
  }

  async function executeJoin(
    activeUid: string,
    activeStudent: StudentRecord,
    targetCode?: string,
    overridePassword?: string
  ) {
    const code = targetCode || normalizedJoinCode;
    if (code.length !== 6) {
      setJoinError('Enter a 6-character room code.');
      return;
    }
    setJoinLoading(true);
    setJoinError(null);
    try {
      const passwordToUse =
        overridePassword !== undefined ? overridePassword : joinPassword || undefined;
      const room = await joinFirestoreRoom(
        activeUid,
        activeStudent,
        code,
        passwordToUse
      );
      onEnterRoom(room);
    } catch (err) {
      setJoinError(formatFriendlyError(err, 'Join room'));
    } finally {
      setJoinLoading(false);
    }
  }

  async function executeLiveJoin(room: RoomPublicSummary, passwordAttempt?: string) {
    if (!uid || !student) return;
    setEnteringRoomCode(room.code);
    setLiveRoomError(null);
    try {
      const joined = await joinFirestoreRoom(
        uid,
        student,
        room.code,
        passwordAttempt?.trim() ? passwordAttempt : undefined
      );
      onEnterRoom(joined);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      if (rawMsg === 'Password required.') {
        setPromptRoomCode(room.code);
        setPromptPassword('');
        setLiveRoomError(null);
      } else {
        setLiveRoomError({
          code: room.code,
          message: formatFriendlyError(err, 'Join live room'),
        });
      }
    } finally {
      setEnteringRoomCode(null);
    }
  }

  function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    if (!uid || !student) {
      setPendingIntent('create');
      onRequestVerify('create');
      return;
    }
    void executeCreate(uid, student);
  }

  function handleJoinSubmit(e: FormEvent) {
    e.preventDefault();
    if (normalizedJoinCode.length !== 6) {
      setJoinError('Enter a 6-character room code.');
      return;
    }
    if (!uid || !student) {
      setPendingIntent('join');
      onRequestVerify('join', normalizedJoinCode);
      return;
    }
    void executeJoin(uid, student);
  }

  const visibleLiveRooms = liveRooms.filter(
    (r) => r.status === 'active' && r.expiresAt > nowTick
  );

  if (uid && student) {
    return (
      <LoggedInHome
        uid={uid}
        student={student}
        theme={theme}
        onToggleTheme={onToggleTheme}
        notice={notice}
        onDismissNotice={onDismissNotice}
        savedTexts={savedTexts}
        savedLoading={savedLoading}
        onOpenSavedTexts={onOpenSavedTexts}
        roomTitle={roomTitle}
        onRoomTitleChange={setRoomTitle}
        inactivityMinutes={inactivityMinutes}
        onInactivityMinutesChange={setInactivityMinutes}
        createPassword={createPassword}
        onCreatePasswordChange={setCreatePassword}
        allowParticipantPosts={allowParticipantPosts}
        onAllowParticipantPostsChange={setAllowParticipantPosts}
        createLoading={createLoading}
        createError={createError}
        onCreateSubmit={handleCreateSubmit}
        joinCodeInput={joinCodeInput}
        onJoinCodeChange={(raw) => {
          setJoinCodeInput(extractRoomCode(raw));
          setJoinError(null);
        }}
        joinPassword={joinPassword}
        onJoinPasswordChange={setJoinPassword}
        preview={preview}
        joinLoading={joinLoading}
        joinError={joinError}
        onJoinSubmit={handleJoinSubmit}
        liveRooms={visibleLiveRooms}
        liveRoomsLoading={liveRoomsLoading}
        nowTick={nowTick}
        enteringRoomCode={enteringRoomCode}
        promptRoomCode={promptRoomCode}
        promptPassword={promptPassword}
        liveRoomError={liveRoomError}
        onEnterLiveRoom={(room, passwordAttempt) => void executeLiveJoin(room, passwordAttempt)}
        onPromptPasswordChange={setPromptPassword}
        onCancelPrompt={() => {
          setPromptRoomCode(null);
          setPromptPassword('');
          setLiveRoomError(null);
        }}
      />
    );
  }

  return (
    <main className="mx-auto max-w-[1160px] px-4 py-8 sm:px-6 lg:py-12">
      {/* Editorial Intro + Seamless Custom Hairline Stage */}
      <section className="qc-enter grid grid-cols-1 gap-8 border-b border-[var(--qc-border)] pb-8 lg:grid-cols-[minmax(0,1fr)_minmax(340px,420px)] lg:items-center">
        <div className="max-w-xl">
          <h1 className="font-display text-[clamp(2rem,3.6vw,2.75rem)] font-medium leading-[1.08] tracking-[-0.025em] text-[var(--qc-fg)] [text-wrap:balance]">
            Temporary clipboard rooms for campus
          </h1>
          <p className="mt-3 text-[15px] leading-[1.6] text-[var(--qc-fg-secondary)]">
            Share smarter. Copy faster. Work anywhere.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--qc-fg-muted)]">
            <span className="font-mono tabular-nums">20 KB shared board</span>
            <span aria-hidden="true">·</span>
            <span>1 hr to 7 days expiry</span>
            <span aria-hidden="true">·</span>
            <span>Real-time sync</span>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-4">
            {/* Light / Dark Mode Switch */}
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

            {student && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--qc-fg-secondary)]">
                <span className="font-medium text-[var(--qc-fg)]">{getStudentShortName(student)}</span>
                <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                <span className="font-mono text-[var(--qc-fg-muted)] tabular-nums">{student.zprn}</span>
                <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                <button
                  type="button"
                  onClick={() => onRequestVerify()}
                  className="text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)] underline underline-offset-2 decoration-[var(--qc-border-strong)] cursor-pointer"
                >
                  Switch
                </button>
                <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                <button
                  type="button"
                  onClick={onLogout}
                  className="text-[var(--qc-danger)] hover:underline underline-offset-2 cursor-pointer"
                >
                  Logout
                </button>
                {!DIRECT_ZPRN_LOGIN_ENABLED && (
                  <>
                    <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                    {!confirmDeleteAccount ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccount(true)}
                        className="text-[var(--qc-fg-muted)] hover:text-[var(--qc-danger)] underline underline-offset-2 cursor-pointer"
                      >
                        Delete account
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={deleteAccountLoading}
                          onClick={async () => {
                            setDeleteAccountLoading(true);
                            try {
                              await onDeleteAccount();
                              setConfirmDeleteAccount(false);
                            } catch (err) {
                              setCreateError(formatFriendlyError(err, 'Delete account'));
                            } finally {
                              setDeleteAccountLoading(false);
                            }
                          }}
                          className="font-medium text-[var(--qc-danger)] underline underline-offset-2 disabled:opacity-50 cursor-pointer"
                        >
                          {deleteAccountLoading ? 'Deleting...' : 'Confirm delete'}
                        </button>
                        <button
                          type="button"
                          disabled={deleteAccountLoading}
                          onClick={() => setConfirmDeleteAccount(false)}
                          className="text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] hover:underline cursor-pointer"
                        >
                          Cancel
                        </button>
                      </span>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Seamless Borderless Hairline Phosphor Surface */}
        <div className="w-full max-w-[420px] justify-self-start lg:justify-self-end">
          <div className="aspect-[5/4] w-full">
            <Phosphor
              intensity={0.75}
              theme={theme}
              label="Interactive Hairline phosphor dot matrix surface that glows where your pointer moves"
              className="h-full w-full"
            />
          </div>
        </div>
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

      {/* Asymmetric Primary Workspace: Create Room (7 cols) + Join by Code (5 cols) */}
      <div className="qc-enter qc-enter-delay-1 mt-8 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Primary Focal Card: Create Room */}
        <section
          id="create-room"
          className="qc-card flex flex-col justify-between rounded-2xl p-6 sm:p-8 lg:col-span-7"
        >
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="font-display text-xl font-medium tracking-[-0.015em] text-[var(--qc-fg)]">
                Create room
              </h2>
              <span className="text-xs text-[var(--qc-fg-muted)]">
                Host controls included
              </span>
            </div>

            <form id="create-room-form" onSubmit={handleCreateSubmit} className="mt-6 space-y-5">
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
                  onChange={(e) => setRoomTitle(e.target.value)}
                  placeholder="Lab notes, DS assignment, project links"
                  className="mt-2 h-11 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                />
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <span className="block text-[13px] font-medium text-[var(--qc-fg)]">
                    Auto expire
                  </span>
                  <div className="mt-2 grid h-11 grid-cols-4 gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1">
                    {EXPIRY_OPTIONS.map((opt) => (
                      <button
                        key={opt.minutes}
                        type="button"
                        onClick={() => setInactivityMinutes(opt.minutes)}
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
                  <div className="relative mt-2">
                    <input
                      id="create-password"
                      type={showCreatePassword ? 'text' : 'password'}
                      maxLength={64}
                      value={createPassword}
                      onChange={(e) => setCreatePassword(e.target.value)}
                      placeholder="Leave empty for open room"
                      className="h-11 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] py-2 pr-10 pl-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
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

              <label className="flex items-center gap-2.5 pt-1 text-[13px] text-[var(--qc-fg-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allowParticipantPosts}
                  onChange={(e) => setAllowParticipantPosts(e.target.checked)}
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

          <div className="mt-8 flex flex-col gap-3 border-t border-[var(--qc-border)] pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[var(--qc-fg-muted)]">
              Generates a unique 6-character code and share link.
            </p>
            <button
              type="submit"
              form="create-room-form"
              disabled={createLoading}
              className="qc-btn-accent inline-flex h-11 items-center justify-center gap-2 rounded-[8px] bg-[var(--qc-accent)] px-6 text-sm font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] active:scale-[0.98] disabled:opacity-60 transition-[color,background-color,border-color,opacity,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qc-surface)]"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              <span>{createLoading ? 'Creating...' : 'Create room'}</span>
            </button>
          </div>
        </section>

        {/* Secondary Focused Card: Join Room by Signature 6-Char Code */}
        <section
          id="join-room"
          className="flex flex-col justify-between rounded-2xl border border-[var(--qc-border)] bg-[var(--qc-raised)]/70 p-6 sm:p-8 lg:col-span-5"
        >
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="font-display text-xl font-medium tracking-[-0.015em] text-[var(--qc-fg)]">
                Join room
              </h2>
              <span className="font-mono text-xs text-[var(--qc-fg-muted)] tabular-nums">
                6-char code
              </span>
            </div>

            <form id="join-room-form" onSubmit={handleJoinSubmit} className="mt-6 space-y-5">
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
                  onChange={(e) => {
                    setJoinCodeInput(extractRoomCode(e.target.value));
                    setJoinError(null);
                  }}
                  placeholder="A7K9M2"
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-2 h-14 w-full rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-4 text-center font-mono text-2xl font-medium tracking-[0.28em] text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)]/45 tabular-nums transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                />
                <p className="mt-2 text-xs text-[var(--qc-fg-muted)]">
                  Paste a room code or full invite URL.
                </p>
              </div>

              {preview && (
                <div className="rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-4 py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--qc-fg)] truncate">
                      {preview.summary.name}
                    </span>
                    <span className="font-mono text-[var(--qc-fg-muted)] tabular-nums shrink-0">
                      {formatExpiryLabel(preview.summary.expiresAt)}
                    </span>
                  </div>
                  {preview.summary.hasPassword && !preview.alreadyAdmitted && (
                    <p className="mt-1.5 inline-flex items-center gap-1.5 text-[var(--qc-fg-secondary)]">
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
                <div className="relative mt-2">
                  <input
                    id="join-password"
                    type={showJoinPassword ? 'text' : 'password'}
                    value={joinPassword}
                    onChange={(e) => setJoinPassword(e.target.value)}
                    placeholder="Enter room password"
                    className="h-11 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] py-2 pr-10 pl-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] transition-colors duration-150 focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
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
            className="mt-8 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--qc-fg)] px-5 text-sm font-medium text-[var(--qc-bg)] hover:opacity-90 active:scale-[0.98] disabled:opacity-50 transition-[color,background-color,border-color,opacity,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
          >
            <LogIn className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>{joinLoading ? 'Joining...' : 'Join room'}</span>
          </button>
        </section>
      </div>

      {/* Live Rooms Ledger (logged in) OR Quiet 3-Step Workflow Strip (logged out) */}
      {uid && student ? (
        <section
          id="live-rooms"
          className="qc-enter qc-enter-delay-2 mt-10"
        >
          <div className="flex items-baseline justify-between gap-4 border-b border-[var(--qc-border)] pb-3">
            <h2 className="font-display text-base font-medium tracking-[-0.01em] text-[var(--qc-fg)]">
              Live rooms
            </h2>
            <span className="font-mono text-xs text-[var(--qc-fg-muted)] tabular-nums">
              {liveRoomsLoading ? 'Loading...' : `${visibleLiveRooms.length} active`}
            </span>
          </div>

          {liveRoomsLoading ? (
            <div className="divide-y divide-[var(--qc-border)]">
              {[0, 1].map((row) => (
                <div
                  key={row}
                  className="flex h-14 items-center justify-between gap-4 py-3"
                >
                  <div className="h-3.5 w-48 rounded bg-[var(--qc-raised)]" />
                  <div className="h-3.5 w-20 rounded bg-[var(--qc-raised)]" />
                </div>
              ))}
            </div>
          ) : visibleLiveRooms.length === 0 ? (
            <div className="border-b border-[var(--qc-border)] py-8 text-sm text-[var(--qc-fg-muted)]">
              No active rooms right now. Create one above to start sharing text.
            </div>
          ) : (
            <div className="divide-y divide-[var(--qc-border)] border-b border-[var(--qc-border)]">
              {visibleLiveRooms.map((r) => {
                const isHost =
                  r.creatorUid === uid ||
                  Boolean(
                    student &&
                      r.creatorZprn === student.zprn &&
                      (!DIRECT_ZPRN_LOGIN_ENABLED || hasRoomCreatorKey(student.zprn, r.code))
                  );
                const isLockedForUser = r.isLocked && !isHost;
                const isPrompting = promptRoomCode === r.code;
                const isEntering = enteringRoomCode === r.code;
                const rowError = liveRoomError?.code === r.code ? liveRoomError.message : null;

                return (
                  <div key={r.code} className="py-3.5 transition-colors duration-150">
                    <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[100px_minmax(0,1fr)_auto]">
                      <span className="font-mono text-sm font-medium tracking-[0.06em] text-[var(--qc-accent)] tabular-nums">
                        {formatRoomCode(r.code)}
                      </span>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="truncate text-sm font-medium text-[var(--qc-fg)]">
                            {r.name}
                          </span>
                          {isHost && (
                            <span className="text-xs text-[var(--qc-fg-muted)]">
                              Your room
                            </span>
                          )}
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
                            onClick={() => void executeLiveJoin(r)}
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
                          void executeLiveJoin(r, promptPassword);
                        }}
                        className="mt-3 flex flex-wrap items-center gap-2 sm:pl-[112px]"
                      >
                        <input
                          type="password"
                          value={promptPassword}
                          onChange={(e) => setPromptPassword(e.target.value)}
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
                          onClick={() => {
                            setPromptRoomCode(null);
                            setPromptPassword('');
                            setLiveRoomError(null);
                          }}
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
      ) : (
        <section
          aria-label="How QuickClip works"
          className="qc-enter qc-enter-delay-2 mt-10 grid grid-cols-1 gap-8 border-t border-[var(--qc-border)] pt-8 sm:grid-cols-3"
        >
          {WORKFLOW_STEPS.map((step) => (
            <div key={step.index} className="flex flex-col gap-3">
              <div className="aspect-[5/4] w-full max-w-[180px]">
                {step.index === '01' && (
                  <Padlock
                    intensity={0.6}
                    theme={theme}
                    label="Padlock opening as the pointer moves near"
                    className="h-full w-full"
                  />
                )}
                {step.index === '02' && (
                  <Lockers
                    intensity={0.6}
                    theme={theme}
                    label="Campus room lockers opening under the pointer"
                    className="h-full w-full"
                  />
                )}
                {step.index === '03' && (
                  <Riffle
                    intensity={0.6}
                    theme={theme}
                    label="Tray of clipboard cards fanning up under the pointer"
                    className="h-full w-full"
                  />
                )}
              </div>
              <div className="space-y-1">
                <span className="font-mono text-xs text-[var(--qc-fg-muted)] tabular-nums">
                  {step.index}
                </span>
                <h3 className="font-display text-sm font-medium text-[var(--qc-fg)]">
                  {step.title}
                </h3>
                <p className="text-[13px] leading-[1.55] text-[var(--qc-fg-secondary)]">
                  {step.body}
                </p>
              </div>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
