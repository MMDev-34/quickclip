import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { MessageSquare } from 'lucide-react';
import { AdminPage } from './components/AdminPage';
import { ClipRoom } from './components/ClipRoom';
import { FeedbackModal } from './components/FeedbackModal';
import { HomeWorkspace, type ThemeMode } from './components/HomeWorkspace';
import { SavedTextsPage } from './components/SavedTextsPage';
import { SettingsPage } from './components/SettingsPage';
import { TopBar } from './components/TopBar';
import { ZprnModal, type VerifyIntent } from './components/ZprnModal';
import {
  checkZprnAccountStatus,
  directLoginWithZprn,
  recordSelfAccountDeleted,
  recordVisitTelemetry,
} from './api';
import {
  DIRECT_ZPRN_LOGIN_ENABLED,
  clearDirectSessionStudent,
  loadDirectSessionStudent,
  saveDirectSessionStudent,
} from './authMode';
import { auth, signOutSession } from './firebase';
import { mirrorVisitToFirestore } from './services/firestoreAdmin';
import {
  deleteStudentAccount,
  deleteStudentPinSession,
  hasValidPinSession,
  loadUserProfile,
  markParticipantOffline,
  saveRoomBoardFirestore,
  saveUserProfile,
  subscribeToUserSavedTexts,
  updateStudentSettingsFirestore,
} from './services/firestoreRooms';
import {
  runThemeTransition,
  type ThemeTransitionOrigin,
} from './lib/themeTransition';
import type { RoomState, StudentRecord, UserSavedText } from './types';

function getOrCreateVisitorId(): string {
  try {
    const existing = localStorage.getItem('qc-visitor-id');
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `v_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`
        : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem('qc-visitor-id', generated);
    return generated;
  } catch {
    return `v_${Date.now().toString(36)}`;
  }
}

function readRoomInviteFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('room');
    if (!raw) return null;
    const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return cleaned.length === 6 ? cleaned : null;
  } catch {
    return null;
  }
}

function isQuAdminUrl(): boolean {
  try {
    const cleanPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    const portalParam = new URLSearchParams(window.location.search).get('portal')?.trim().toLowerCase();
    return cleanPath === '/qu-admin' || portalParam === 'qu-admin';
  } catch {
    return false;
  }
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem('quickclip-theme');
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // fallback light
  }
  return 'light';
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [authReady, setAuthReady] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const [activeRoom, setActiveRoom] = useState<RoomState | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyIntent, setVerifyIntent] = useState<VerifyIntent>('verify');
  const [verifyTargetCode, setVerifyTargetCode] = useState<string | null>(null);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() =>
    readRoomInviteFromUrl()
  );
  const [autoJoinInviteSeq, setAutoJoinInviteSeq] = useState(0);
  const [lobbyNotice, setLobbyNotice] = useState<string | null>(null);
  const [pageView, setPageView] = useState<'home' | 'saved' | 'settings' | 'admin'>(() =>
    isQuAdminUrl() ? 'admin' : 'home'
  );
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [openSavedComposer, setOpenSavedComposer] = useState(false);
  const [savedTexts, setSavedTexts] = useState<UserSavedText[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [uploadTargetRoom, setUploadTargetRoom] = useState<RoomState | null>(null);
  const [uploadedBoardPayload, setUploadedBoardPayload] = useState<{
    seq: number;
    content: string;
  } | null>(null);

  const autoPromptedInviteRef = useRef(false);
  const autoInviteActiveRef = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
    try {
      localStorage.setItem('quickclip-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  function handleToggleTheme(next: ThemeMode, origin?: ThemeTransitionOrigin) {
    runThemeTransition(next, theme, setTheme, origin);
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setStudent(null);
        setActiveRoom(null);
        setProfileLoaded(true);
        return;
      }

      if (DIRECT_ZPRN_LOGIN_ENABLED) {
        const cached = loadDirectSessionStudent(user.uid);
        setStudent(cached);
        setProfileLoaded(true);
        if (cached && cached.middleName === undefined) {
          directLoginWithZprn(cached.zprn)
            .then((res) => {
              saveDirectSessionStudent(user.uid, res.student);
              setStudent((current) =>
                current && current.zprn === res.student.zprn ? res.student : current
              );
            })
            .catch(() => undefined);
        }
        return;
      }

      setProfileLoaded(false);
      loadUserProfile(user.uid)
        .then(async (profile) => {
          if (!profile) {
            setStudent(null);
            return;
          }
          const validPin = await hasValidPinSession(user.uid, profile.zprn);
          setStudent(validPin ? profile : null);
        })
        .catch(() => {
          setStudent(null);
        })
        .finally(() => {
          setProfileLoaded(true);
        });
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser || !student) {
      setSavedTexts([]);
      setSavedLoading(false);
      setSavedError(null);
      return;
    }

    setSavedLoading(true);
    setSavedError(null);
    const unsub = subscribeToUserSavedTexts(
      firebaseUser.uid,
      (items) => {
        setSavedTexts(items);
        setSavedLoading(false);
      },
      () => {
        setSavedError('Could not load your saved texts.');
        setSavedLoading(false);
      }
    );
    return unsub;
  }, [authReady, firebaseUser, student]);

  // Record one site visit per browser tab session
  useEffect(() => {
    try {
      if (sessionStorage.getItem('qc-visit-recorded') === '1') return;
      sessionStorage.setItem('qc-visit-recorded', '1');
    } catch {
      // continue best-effort if sessionStorage is restricted
    }
    const device = window.innerWidth < 768 ? 'mobile' : 'desktop';
    const referrerType = readRoomInviteFromUrl() ? 'invite' : 'direct';
    void recordVisitTelemetry({
      visitorId: getOrCreateVisitorId(),
      path: window.location.pathname || '/',
      device,
      referrerType,
    });
  }, []);

  // Best-effort Firestore visit mirror once Firebase anonymous/authenticated session is ready
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    try {
      if (sessionStorage.getItem('qc-fs-visit-recorded') === '1') return;
      sessionStorage.setItem('qc-fs-visit-recorded', '1');
    } catch {
      // ignore
    }
    void mirrorVisitToFirestore({
      path: window.location.pathname || '/',
      device: window.innerWidth < 768 ? 'mobile' : 'desktop',
      zprn: student?.zprn,
    });
  }, [authReady, firebaseUser, student?.zprn]);

  // Enforce bans, registry deletions, and admin profile updates for active/cached student sessions
  useEffect(() => {
    if (!student?.zprn) return;
    let cancelled = false;
    checkZprnAccountStatus(student.zprn)
      .then(async (status) => {
        if (cancelled) return;
        if (status.banned || !status.exists) {
          const targetZprn = student.zprn;
          const userToClear = firebaseUser;
          setActiveRoom(null);
          setUploadTargetRoom(null);
          setUploadedBoardPayload(null);
          setStudent(null);
          if (userToClear) {
            clearDirectSessionStudent(userToClear.uid);
            if (!DIRECT_ZPRN_LOGIN_ENABLED) {
              await deleteStudentPinSession(userToClear.uid, targetZprn).catch(() => undefined);
            }
          }
          await signOutSession().catch(() => undefined);
          if (!cancelled) {
            setLobbyNotice(
              status.banned
                ? `Account ${targetZprn} is banned${status.banReason ? `: ${status.banReason}` : '.'}`
                : `Account ${targetZprn} is no longer in the student registry.`
            );
          }
          return;
        }

        if (status.student) {
          const authoritative = status.student;
          const changed =
            authoritative.fullName !== student.fullName ||
            (authoritative.firstName ?? '') !== (student.firstName ?? '') ||
            (authoritative.middleName ?? '') !== (student.middleName ?? '') ||
            (authoritative.surname ?? '') !== (student.surname ?? '') ||
            authoritative.department !== student.department ||
            authoritative.year !== student.year;

          if (changed) {
            const merged: StudentRecord = {
              ...authoritative,
              ...(student.email ? { email: student.email } : {}),
            };
            setStudent(merged);
            if (firebaseUser) {
              if (DIRECT_ZPRN_LOGIN_ENABLED) {
                saveDirectSessionStudent(firebaseUser.uid, merged);
              }
              void saveUserProfile(firebaseUser.uid, merged).catch(() => undefined);
            }
          }
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [
    student?.zprn,
    student?.fullName,
    student?.firstName,
    student?.middleName,
    student?.surname,
    student?.department,
    student?.year,
    student?.email,
    firebaseUser,
  ]);

  // Listen for browser navigation into or out of /qu-admin
  useEffect(() => {
    const onPopState = () => {
      if (isQuAdminUrl()) {
        setActiveRoom(null);
        setPageView('admin');
      } else {
        setPageView((curr) => (curr === 'admin' ? 'home' : curr));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Automatically open ZPRN popup when visiting an invite link (?room=XXXXXX) unverified
  useEffect(() => {
    if (
      authReady &&
      profileLoaded &&
      pendingInviteCode &&
      !student &&
      !activeRoom &&
      pageView !== 'admin' &&
      !autoPromptedInviteRef.current
    ) {
      autoPromptedInviteRef.current = true;
      autoInviteActiveRef.current = true;
      setVerifyIntent('join');
      setVerifyTargetCode(pendingInviteCode);
      setVerifyOpen(true);
    }
  }, [authReady, profileLoaded, pendingInviteCode, student, activeRoom, pageView]);

  useEffect(() => {
    if (activeRoom) {
      const nextUrl = `/?room=${activeRoom.code}`;
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
      return;
    }
    if (pageView === 'admin') {
      if (window.location.pathname !== '/qu-admin') {
        window.history.replaceState(null, '', '/qu-admin');
      }
      return;
    }
    if (window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    } else if (!pendingInviteCode && window.location.search) {
      window.history.replaceState(null, '', '/');
    }
  }, [activeRoom, pendingInviteCode, pageView]);

  function openVerifyModal(intent: VerifyIntent = 'verify', roomCode?: string) {
    autoInviteActiveRef.current = false;
    setVerifyIntent(intent);
    setVerifyTargetCode(roomCode ?? null);
    setVerifyOpen(true);
  }

  function handleVerified(verifiedStudent: StudentRecord) {
    setStudent(verifiedStudent);
    setVerifyOpen(false);
    setLobbyNotice(null);
    if (autoInviteActiveRef.current && pendingInviteCode) {
      autoInviteActiveRef.current = false;
      setAutoJoinInviteSeq((seq) => seq + 1);
    }
  }

  function handleOpenSavedTexts(withComposer = false) {
    setActiveRoom(null);
    setUploadTargetRoom(null);
    setUploadedBoardPayload(null);
    setOpenSavedComposer(withComposer);
    setPageView('saved');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleOpenSettings() {
    setActiveRoom(null);
    setUploadTargetRoom(null);
    setUploadedBoardPayload(null);
    setOpenSavedComposer(false);
    setPageView('settings');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleRequestUploadFromSaved(currentRoom: RoomState) {
    setUploadTargetRoom(currentRoom);
    setActiveRoom(null);
    setOpenSavedComposer(false);
    setPageView('saved');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleCancelUploadFromSaved() {
    if (uploadTargetRoom) {
      setActiveRoom(uploadTargetRoom);
      setUploadTargetRoom(null);
    }
    setPageView('home');
    setOpenSavedComposer(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSelectSavedForBoard(item: UserSavedText) {
    if (!uploadTargetRoom || !firebaseUser || !student) return;
    const targetRoom = uploadTargetRoom;
    await saveRoomBoardFirestore(targetRoom, firebaseUser.uid, student, item.content);
    setUploadedBoardPayload({ seq: Date.now(), content: item.content });
    setActiveRoom(targetRoom);
    setUploadTargetRoom(null);
    setPageView('home');
    setOpenSavedComposer(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleNavigateHome() {
    setPageView('home');
    setOpenSavedComposer(false);
    setUploadTargetRoom(null);
    setUploadedBoardPayload(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleEnterRoom(room: RoomState) {
    setActiveRoom(room);
    setUploadTargetRoom(null);
    setUploadedBoardPayload(null);
    setPageView('home');
    setOpenSavedComposer(false);
    setPendingInviteCode(null);
    setLobbyNotice(null);
  }

  function handleExitRoom(reason?: string) {
    setActiveRoom(null);
    setUploadTargetRoom(null);
    setUploadedBoardPayload(null);
    setPendingInviteCode(null);
    if (reason) {
      setLobbyNotice(reason);
    }
  }

  async function handleLogout() {
    const roomToLeave = activeRoom;
    const userToLeave = firebaseUser;
    const studentToLeave = student;
    const currentStudentZprn = student?.zprn ?? null;
    autoInviteActiveRef.current = false;
    setActiveRoom(null);
    setUploadTargetRoom(null);
    setUploadedBoardPayload(null);
    setPageView('home');
    setOpenSavedComposer(false);
    setPendingInviteCode(null);
    setVerifyOpen(false);
    setLobbyNotice(null);
    setStudent(null);
    if (roomToLeave && userToLeave) {
      await markParticipantOffline(
        roomToLeave.code,
        userToLeave.uid,
        studentToLeave ?? undefined
      ).catch(() => undefined);
    }
    if (userToLeave) {
      clearDirectSessionStudent(userToLeave.uid);
    }
    if (!DIRECT_ZPRN_LOGIN_ENABLED && userToLeave && currentStudentZprn) {
      await deleteStudentPinSession(userToLeave.uid, currentStudentZprn).catch(() => undefined);
    }
    await signOutSession().catch(() => undefined);
  }

  async function handleSaveSettings(updatedStudent: StudentRecord, newPin?: string) {
    if (!firebaseUser || !student) return;
    const lockedStudent: StudentRecord = {
      ...student,
      email: updatedStudent.email?.trim().toLowerCase() || undefined,
    };
    await updateStudentSettingsFirestore(firebaseUser.uid, lockedStudent, { newPin });
    setStudent(lockedStudent);
    if (DIRECT_ZPRN_LOGIN_ENABLED) {
      saveDirectSessionStudent(firebaseUser.uid, lockedStudent);
    }
  }

  async function handleDeleteAccount() {
    if (!firebaseUser || !student) return;
    const uidToDelete = firebaseUser.uid;
    const zprnToDelete = student.zprn;
    const nameToDelete = student.fullName;
    await deleteStudentAccount(uidToDelete, zprnToDelete);
    void recordSelfAccountDeleted({ zprn: zprnToDelete, studentName: nameToDelete });
    clearDirectSessionStudent(uidToDelete);
    autoInviteActiveRef.current = false;
    setActiveRoom(null);
    setUploadTargetRoom(null);
    setUploadedBoardPayload(null);
    setPageView('home');
    setOpenSavedComposer(false);
    setPendingInviteCode(null);
    setStudent(null);
    await signOutSession().catch(() => undefined);
    setLobbyNotice(`Account ${zprnToDelete} deleted.`);
    setVerifyOpen(true);
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--qc-bg)] text-[var(--qc-fg)] transition-colors duration-150">
      <TopBar
        student={student}
        theme={theme}
        activeView={pageView}
        savedCount={student ? savedTexts.length : undefined}
        activeRoomCode={activeRoom?.code ?? null}
        activeRoomName={activeRoom?.name ?? null}
        onToggleTheme={handleToggleTheme}
        onNavigateHome={handleNavigateHome}
        onOpenSavedTexts={() => handleOpenSavedTexts(false)}
        onOpenSettings={handleOpenSettings}
        onOpenVerify={() => openVerifyModal('verify')}
        onLeaveRoom={() => handleExitRoom()}
        onLogout={() => void handleLogout()}
      />

      <div className="flex-1">
        {activeRoom && firebaseUser && student ? (
          <ClipRoom
            uid={firebaseUser.uid}
            student={student}
            initialRoom={activeRoom}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onUploadFromSaved={handleRequestUploadFromSaved}
            initialUploadedContent={uploadedBoardPayload}
            onExitRoom={handleExitRoom}
          />
        ) : pageView === 'admin' ? (
          <AdminPage onBackHome={handleNavigateHome} />
        ) : pageView === 'settings' && firebaseUser && student ? (
          <SettingsPage
            student={student}
            onSave={handleSaveSettings}
            onDeleteAccount={handleDeleteAccount}
            onBackHome={handleNavigateHome}
          />
        ) : pageView === 'saved' && firebaseUser && student ? (
          <SavedTextsPage
            key={
              uploadTargetRoom
                ? `saved-upload-${uploadTargetRoom.code}`
                : openSavedComposer
                ? 'saved-new'
                : 'saved-browse'
            }
            uid={firebaseUser.uid}
            items={savedTexts}
            loading={savedLoading}
            loadError={savedError}
            startWithComposerOpen={openSavedComposer}
            uploadTarget={
              uploadTargetRoom
                ? { code: uploadTargetRoom.code, name: uploadTargetRoom.name }
                : null
            }
            onCancelUpload={handleCancelUploadFromSaved}
            onSelectForBoard={handleSelectSavedForBoard}
            onBackHome={handleNavigateHome}
          />
        ) : (
          <HomeWorkspace
            uid={authReady && firebaseUser ? firebaseUser.uid : null}
            student={student}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            initialJoinCode={pendingInviteCode}
            verifyOpen={verifyOpen}
            autoJoinInviteSeq={autoJoinInviteSeq}
            notice={lobbyNotice}
            onDismissNotice={() => setLobbyNotice(null)}
            onRequestVerify={openVerifyModal}
            onEnterRoom={handleEnterRoom}
            onLogout={() => void handleLogout()}
            onDeleteAccount={handleDeleteAccount}
            savedTexts={savedTexts}
            savedLoading={savedLoading}
            onOpenSavedTexts={handleOpenSavedTexts}
          />
        )}
      </div>

      <ZprnModal
        open={verifyOpen}
        intent={verifyIntent}
        targetRoomCode={verifyTargetCode}
        currentStudent={student}
        onClose={() => {
          autoInviteActiveRef.current = false;
          setVerifyOpen(false);
        }}
        onVerified={handleVerified}
      />

      <FeedbackModal
        open={feedbackOpen}
        student={student}
        currentPath={pageView === 'admin' ? '/qu-admin' : window.location.pathname || '/'}
        onClose={() => setFeedbackOpen(false)}
      />

      <footer className="border-t border-[var(--qc-border)] bg-[var(--qc-surface)] py-3.5 transition-colors duration-150">
        <div className="mx-auto flex max-w-[1160px] flex-col items-center justify-between gap-2.5 px-4 text-xs text-[var(--qc-fg-muted)] sm:flex-row sm:px-6">
          <div className="flex items-center gap-3">
            <span className="font-medium text-[var(--qc-fg-secondary)]">QuickClip</span>
            <span aria-hidden="true">·</span>
            <span>All rights reserved to QuickClip.</span>
          </div>

          <button
            type="button"
            onClick={() => setFeedbackOpen(true)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-[11px] font-medium text-[var(--qc-fg-secondary)] hover:border-[var(--qc-accent)]/50 hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
          >
            <MessageSquare className="h-3 w-3 text-[var(--qc-accent)]" strokeWidth={1.75} aria-hidden="true" />
            Feedback
          </button>
        </div>
      </footer>
    </div>
  );
}
