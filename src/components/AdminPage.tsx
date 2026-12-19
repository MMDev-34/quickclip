import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowLeft,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileEdit,
  Lock,
  LogOut,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Star,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  adminAddStudentApi,
  adminBanStudentApi,
  adminClearVisitLogsApi,
  adminDeleteFeedbackApi,
  adminDeleteProfileRequestApi,
  adminDeleteStudentApi,
  adminResolveProfileRequestApi,
  adminUnbanStudentApi,
  adminUpdateFeedbackApi,
  adminUpdateStudentApi,
  bootstrapAdminPasscodeApi,
  fetchAdminAuthState,
  fetchAdminOverview,
  fetchAdminStudents,
  formatRoomCode,
  loginAdminApi,
} from '../api';
import {
  ADMIN_GOOGLE_EMAIL,
  adminDeleteRoomInFirestore,
  adminExpireRoomInFirestore,
  fetchAllRoomsForAdmin,
  isFirebaseGoogleAdmin,
  mirrorBanToFirestore,
  mirrorUnbanFromFirestore,
  signInFirebaseAdminWithGoogle,
} from '../services/firestoreAdmin';
import type {
  AccountEventType,
  AdminOverviewData,
  AdminStudentRow,
  FeedbackCategory,
  FeedbackItem,
  FeedbackStatus,
  ProfileChangeRequestItem,
  ProfileChangeStatus,
  RoomPublicSummary,
} from '../types';

type AdminTab = 'overview' | 'accounts' | 'requests' | 'feedback' | 'activity' | 'rooms';
type AccountFilter = 'all' | 'active' | 'banned' | 'added';

interface AdminPageProps {
  onBackHome: () => void;
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatShortDay(isoDate: string): string {
  try {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).toLocaleDateString(undefined, {
      weekday: 'short',
      timeZone: 'UTC',
    });
  } catch {
    return isoDate.slice(5);
  }
}

function formatEventLabel(type: AccountEventType): string {
  switch (type) {
    case 'student_login':
      return 'Login';
    case 'account_added':
      return 'Added';
    case 'account_updated':
      return 'Updated';
    case 'account_deleted':
      return 'Deleted';
    case 'account_banned':
      return 'Banned';
    case 'account_unbanned':
      return 'Unbanned';
    case 'account_self_deleted':
      return 'Self-deleted';
  }
}

function formatCategoryLabel(category: FeedbackCategory): string {
  switch (category) {
    case 'bug':
      return 'Bug';
    case 'feature':
      return 'Feature';
    case 'ux':
      return 'UI / UX';
    default:
      return 'General';
  }
}

export function AdminPage({ onBackHome }: AdminPageProps) {
  // Admin token stored strictly in React memory (never persisted to browser storage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'loading' | 'unclaimed' | 'claimed' | 'env'>('loading');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Students management state
  const [studentSearch, setStudentSearch] = useState('');
  const [studentFilter, setStudentFilter] = useState<AccountFilter>('all');
  const [studentPage, setStudentPage] = useState(1);
  const [studentsResult, setStudentsResult] = useState<{
    items: AdminStudentRow[];
    total: number;
    page: number;
    totalPages: number;
  }>({ items: [], total: 0, page: 1, totalPages: 1 });
  const [loadingStudents, setLoadingStudents] = useState(false);

  // Add student modal/drawer state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newZprn, setNewZprn] = useState('');
  const [newFirst, setNewFirst] = useState('');
  const [newMiddle, setNewMiddle] = useState('');
  const [newSurname, setNewSurname] = useState('');
  const [newDept, setNewDept] = useState('AIDS');
  const [newYear, setNewYear] = useState('2nd Year (S.Y. B.Tech)');
  const [addingStudent, setAddingStudent] = useState(false);

  // Inline student edit state
  const [editTargetZprn, setEditTargetZprn] = useState<string | null>(null);
  const [editFirst, setEditFirst] = useState('');
  const [editMiddle, setEditMiddle] = useState('');
  const [editSurname, setEditSurname] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editYear, setEditYear] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Per-row confirm & ban reason prompt
  const [banTargetZprn, setBanTargetZprn] = useState<string | null>(null);
  const [banReasonInput, setBanReasonInput] = useState('');
  const [deleteTargetZprn, setDeleteTargetZprn] = useState<string | null>(null);
  const [rowBusyZprn, setRowBusyZprn] = useState<string | null>(null);

  // Profile change requests management state
  const [requestStatusFilter, setRequestStatusFilter] = useState<'all' | ProfileChangeStatus>('all');
  const [requestNoteDrafts, setRequestNoteDrafts] = useState<Record<string, string>>({});
  const [requestEditDrafts, setRequestEditDrafts] = useState<
    Record<
      string,
      { firstName: string; middleName: string; surname: string; department: string; year: string }
    >
  >({});
  const [requestBusyId, setRequestBusyId] = useState<string | null>(null);

  // Feedback management state
  const [feedbackStatusFilter, setFeedbackStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [feedbackCategoryFilter, setFeedbackCategoryFilter] = useState<'all' | FeedbackCategory>('all');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [feedbackBusyId, setFeedbackBusyId] = useState<string | null>(null);

  // Clear visits confirmation
  const [confirmClearVisits, setConfirmClearVisits] = useState(false);

  // Firestore Google Admin rooms moderation state
  const [googleAdminConnected, setGoogleAdminConnected] = useState(() => isFirebaseGoogleAdmin());
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [firestoreRooms, setFirestoreRooms] = useState<RoomPublicSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [roomBusyCode, setRoomBusyCode] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAdminAuthState()
      .then((res) => {
        if (!cancelled) setAuthMode(res.mode);
      })
      .catch(() => {
        if (!cancelled) setAuthMode('claimed');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshOverview(token: string) {
    setLoadingOverview(true);
    try {
      const data = await fetchAdminOverview(token);
      setOverview(data);
      const nextDrafts: Record<string, string> = {};
      for (const item of data.feedback) {
        nextDrafts[item.id] = item.adminNote || '';
      }
      setNoteDrafts(nextDrafts);

      const nextReqNotes: Record<string, string> = {};
      const nextReqEdits: Record<
        string,
        { firstName: string; middleName: string; surname: string; department: string; year: string }
      > = {};
      for (const req of data.profileRequests) {
        nextReqNotes[req.id] = req.adminNote || '';
        nextReqEdits[req.id] = {
          firstName: req.requestedFirstName,
          middleName: req.requestedMiddleName,
          surname: req.requestedSurname,
          department: req.requestedDepartment,
          year: req.requestedYear,
        };
      }
      setRequestNoteDrafts(nextReqNotes);
      setRequestEditDrafts(nextReqEdits);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        setAdminToken(null);
        setAuthError('Session expired. Please sign in again.');
      } else {
        setBannerMessage({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Failed to load admin overview.',
        });
      }
    } finally {
      setLoadingOverview(false);
    }
  }

  async function refreshStudents(token: string, pageOverride?: number) {
    setLoadingStudents(true);
    try {
      const res = await fetchAdminStudents(token, {
        search: studentSearch.trim(),
        filter: studentFilter,
        page: pageOverride ?? studentPage,
        pageSize: 25,
      });
      setStudentsResult({
        items: res.items,
        total: res.total,
        page: res.page,
        totalPages: res.totalPages,
      });
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to load students.',
      });
    } finally {
      setLoadingStudents(false);
    }
  }

  async function refreshFirestoreRooms() {
    if (!isFirebaseGoogleAdmin()) {
      setGoogleAdminConnected(false);
      return;
    }
    setGoogleAdminConnected(true);
    setLoadingRooms(true);
    try {
      const rooms = await fetchAllRoomsForAdmin();
      setFirestoreRooms(rooms);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not load Firestore rooms.',
      });
    } finally {
      setLoadingRooms(false);
    }
  }

  useEffect(() => {
    if (!adminToken) return;
    void refreshOverview(adminToken);
  }, [adminToken]);

  useEffect(() => {
    if (!adminToken) return;
    const handle = window.setTimeout(() => {
      void refreshStudents(adminToken, studentPage);
    }, 150);
    return () => window.clearTimeout(handle);
  }, [adminToken, studentSearch, studentFilter, studentPage]);

  useEffect(() => {
    if (adminToken && activeTab === 'rooms' && isFirebaseGoogleAdmin()) {
      void refreshFirestoreRooms();
    }
  }, [adminToken, activeTab]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);

    if (authMode === 'unclaimed') {
      if (passwordInput.trim().length < 8) {
        setAuthError('Choose a passcode of at least 8 characters.');
        return;
      }
      if (passwordInput !== confirmPasswordInput) {
        setAuthError('Passcodes do not match.');
        return;
      }
      setAuthBusy(true);
      try {
        const res = await bootstrapAdminPasscodeApi(passwordInput.trim());
        setAuthMode('claimed');
        setPasswordInput('');
        setConfirmPasswordInput('');
        setAdminToken(res.token);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Setup failed.');
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    setAuthBusy(true);
    try {
      const res = await loginAdminApi(passwordInput);
      setPasswordInput('');
      setAdminToken(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid passcode.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAddStudent(e: FormEvent) {
    e.preventDefault();
    if (!adminToken) return;
    setAddingStudent(true);
    setBannerMessage(null);
    try {
      const res = await adminAddStudentApi(adminToken, {
        zprn: newZprn,
        firstName: newFirst,
        middleName: newMiddle,
        surname: newSurname,
        department: newDept,
        year: newYear,
      });
      setBannerMessage({
        kind: 'ok',
        text: `Added student account ${res.student.zprn} (${res.student.fullName}).`,
      });
      setNewZprn('');
      setNewFirst('');
      setNewMiddle('');
      setNewSurname('');
      setShowAddForm(false);
      await Promise.all([refreshOverview(adminToken), refreshStudents(adminToken, 1)]);
      setStudentPage(1);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not add account.',
      });
    } finally {
      setAddingStudent(false);
    }
  }

  async function handleBanSubmit(zprn: string) {
    if (!adminToken) return;
    const reason = banReasonInput.trim() || 'Suspended by administrator';
    setRowBusyZprn(zprn);
    setBannerMessage(null);
    try {
      await adminBanStudentApi(adminToken, { zprn, reason });
      await mirrorBanToFirestore(zprn, reason).catch(() => undefined);
      setBanTargetZprn(null);
      setBanReasonInput('');
      setBannerMessage({ kind: 'ok', text: `Suspended ${zprn}. Login is now blocked.` });
      await Promise.all([refreshOverview(adminToken), refreshStudents(adminToken)]);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to ban student.',
      });
    } finally {
      setRowBusyZprn(null);
    }
  }

  async function handleUnban(zprn: string) {
    if (!adminToken) return;
    setRowBusyZprn(zprn);
    setBannerMessage(null);
    try {
      await adminUnbanStudentApi(adminToken, zprn);
      await mirrorUnbanFromFirestore(zprn).catch(() => undefined);
      setBannerMessage({ kind: 'ok', text: `Lifted suspension for ${zprn}.` });
      await Promise.all([refreshOverview(adminToken), refreshStudents(adminToken)]);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to unban student.',
      });
    } finally {
      setRowBusyZprn(null);
    }
  }

  async function handleDeleteStudent(zprn: string) {
    if (!adminToken) return;
    setRowBusyZprn(zprn);
    setBannerMessage(null);
    try {
      await adminDeleteStudentApi(adminToken, zprn);
      setDeleteTargetZprn(null);
      setBannerMessage({ kind: 'ok', text: `Deleted student account ${zprn} from registry.` });
      await Promise.all([refreshOverview(adminToken), refreshStudents(adminToken)]);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete student.',
      });
    } finally {
      setRowBusyZprn(null);
    }
  }

  async function handleUpdateFeedback(item: FeedbackItem, nextStatus: FeedbackStatus) {
    if (!adminToken) return;
    setFeedbackBusyId(item.id);
    try {
      await adminUpdateFeedbackApi(adminToken, item.id, {
        status: nextStatus,
        adminNote: noteDrafts[item.id] ?? item.adminNote,
      });
      await refreshOverview(adminToken);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update feedback.',
      });
    } finally {
      setFeedbackBusyId(null);
    }
  }

  async function handleSaveFeedbackNote(item: FeedbackItem) {
    if (!adminToken) return;
    setFeedbackBusyId(item.id);
    try {
      await adminUpdateFeedbackApi(adminToken, item.id, {
        adminNote: noteDrafts[item.id] ?? '',
      });
      setBannerMessage({ kind: 'ok', text: 'Saved admin note.' });
      await refreshOverview(adminToken);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save admin note.',
      });
    } finally {
      setFeedbackBusyId(null);
    }
  }

  async function handleDeleteFeedback(id: string) {
    if (!adminToken) return;
    setFeedbackBusyId(id);
    try {
      await adminDeleteFeedbackApi(adminToken, id);
      await refreshOverview(adminToken);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete feedback.',
      });
    } finally {
      setFeedbackBusyId(null);
    }
  }

  async function handleClearVisits() {
    if (!adminToken) return;
    try {
      await adminClearVisitLogsApi(adminToken);
      setConfirmClearVisits(false);
      setBannerMessage({ kind: 'ok', text: 'Cleared visit log entries.' });
      await refreshOverview(adminToken);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear visit logs.',
      });
    }
  }

  function handleStartEditStudent(row: AdminStudentRow) {
    setBanTargetZprn(null);
    setDeleteTargetZprn(null);
    if (editTargetZprn === row.zprn) {
      setEditTargetZprn(null);
      return;
    }
    setEditTargetZprn(row.zprn);
    setEditFirst(row.firstName);
    setEditMiddle(row.middleName || '');
    setEditSurname(row.surname);
    setEditDept(row.department);
    setEditYear(row.year);
  }

  async function handleSaveStudentEdit(e: FormEvent, zprn: string) {
    e.preventDefault();
    if (!adminToken) return;
    setSavingEdit(true);
    setBannerMessage(null);
    try {
      const res = await adminUpdateStudentApi(adminToken, zprn, {
        firstName: editFirst.trim(),
        middleName: editMiddle.trim(),
        surname: editSurname.trim(),
        department: editDept.trim(),
        year: editYear.trim(),
      });
      setEditTargetZprn(null);
      setBannerMessage({
        kind: 'ok',
        text: `Updated ${res.student.zprn} (${res.student.fullName} · ${res.student.department} · ${res.student.year}).`,
      });
      await Promise.all([refreshOverview(adminToken), refreshStudents(adminToken)]);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update student profile.',
      });
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleResolveProfileRequest(
    req: ProfileChangeRequestItem,
    nextStatus: 'approved' | 'rejected'
  ) {
    if (!adminToken) return;
    setRequestBusyId(req.id);
    setBannerMessage(null);
    const editDraft = requestEditDrafts[req.id] || {
      firstName: req.requestedFirstName,
      middleName: req.requestedMiddleName,
      surname: req.requestedSurname,
      department: req.requestedDepartment,
      year: req.requestedYear,
    };
    try {
      const res = await adminResolveProfileRequestApi(adminToken, req.id, {
        status: nextStatus,
        adminNote: requestNoteDrafts[req.id] ?? '',
        ...(nextStatus === 'approved'
          ? {
              firstName: editDraft.firstName.trim(),
              middleName: editDraft.middleName.trim(),
              surname: editDraft.surname.trim(),
              department: editDraft.department.trim(),
              year: editDraft.year.trim(),
            }
          : {}),
      });
      setBannerMessage({
        kind: 'ok',
        text:
          nextStatus === 'approved'
            ? `Approved and applied profile changes for ${req.zprn}${res.student ? ` (${res.student.fullName})` : ''}.`
            : `Rejected profile change request for ${req.zprn}.`,
      });
      await Promise.all([refreshOverview(adminToken), refreshStudents(adminToken)]);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not resolve request.',
      });
    } finally {
      setRequestBusyId(null);
    }
  }

  async function handleDeleteProfileRequest(id: string) {
    if (!adminToken) return;
    setRequestBusyId(id);
    try {
      await adminDeleteProfileRequestApi(adminToken, id);
      await refreshOverview(adminToken);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not delete request.',
      });
    } finally {
      setRequestBusyId(null);
    }
  }

  function handleExportCsv() {
    if (!overview) return;
    const rows = [
      ['Type', 'Timestamp', 'ZPRN', 'Name/Sender', 'Detail/Message', 'Status/Actor'],
      ...overview.accountEvents.map((ev) => [
        `EVENT:${ev.eventType}`,
        new Date(ev.createdAt).toISOString(),
        ev.zprn,
        ev.studentName,
        ev.detail,
        ev.actor,
      ]),
      ...overview.feedback.map((fb) => [
        `FEEDBACK:${fb.category}`,
        new Date(fb.createdAt).toISOString(),
        fb.zprn,
        fb.senderName,
        fb.message,
        `${fb.status} (${fb.rating}/5)`,
      ]),
    ];
    const csv = rows
      .map((cols) => cols.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quickclip-admin-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filteredRequests = useMemo(() => {
    if (!overview) return [];
    return overview.profileRequests.filter((r) => {
      if (requestStatusFilter !== 'all' && r.status !== requestStatusFilter) return false;
      return true;
    });
  }, [overview, requestStatusFilter]);

  const filteredFeedback = useMemo(() => {
    if (!overview) return [];
    return overview.feedback.filter((f) => {
      if (feedbackStatusFilter !== 'all' && f.status !== feedbackStatusFilter) return false;
      if (feedbackCategoryFilter !== 'all' && f.category !== feedbackCategoryFilter) return false;
      return true;
    });
  }, [overview, feedbackStatusFilter, feedbackCategoryFilter]);

  const maxDailyVisits = useMemo(() => {
    if (!overview) return 1;
    return Math.max(1, ...overview.dailySeries.map((d) => Math.max(d.visits, d.logins)));
  }, [overview]);

  // --- Locked / Setup View ---
  if (!adminToken) {
    return (
      <main className="mx-auto max-w-[460px] px-4 py-12 sm:px-6 lg:py-16">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to QuickClip</span>
        </button>

        <section className="qc-card qc-enter mt-5 rounded-2xl p-6 sm:p-8">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-[var(--qc-accent)]" strokeWidth={1.75} aria-hidden="true" />
            <h1 className="font-display text-xl font-medium tracking-[-0.02em] text-[var(--qc-fg)]">
              {authMode === 'unclaimed' ? 'Claim admin access' : 'Admin sign in'}
            </h1>
          </div>

          <p className="mt-2 text-sm leading-[1.55] text-[var(--qc-fg-secondary)]">
            {authMode === 'unclaimed'
              ? 'No ADMIN_PASSCODE is configured yet. Set an initial admin passcode (stored hashed on the server) to unlock analytics, account controls, and user feedback.'
              : 'Enter the QuickClip admin passcode to manage student accounts, bans, website visits, and feedback.'}
          </p>

          {authMode === 'loading' ? (
            <div className="mt-6 h-24 rounded-xl bg-[var(--qc-raised)]" />
          ) : (
            <form onSubmit={handleAuthSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="admin-passcode-input"
                  className="block text-[13px] font-medium text-[var(--qc-fg)]"
                >
                  {authMode === 'unclaimed' ? 'New admin passcode' : 'Admin passcode'}
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="admin-passcode-input"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={authMode === 'unclaimed' ? 8 : 1}
                    maxLength={128}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder={authMode === 'unclaimed' ? 'At least 8 characters' : 'Enter admin passcode'}
                    autoFocus
                    className="h-10 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] py-2 pr-10 pl-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide passcode' : 'Show passcode'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {authMode === 'unclaimed' && (
                <div>
                  <label
                    htmlFor="admin-passcode-confirm"
                    className="block text-[13px] font-medium text-[var(--qc-fg)]"
                  >
                    Confirm passcode
                  </label>
                  <input
                    id="admin-passcode-confirm"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    placeholder="Re-enter passcode"
                    className="mt-1.5 h-10 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                  />
                </div>
              )}

              {authError && (
                <div
                  role="alert"
                  className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/10 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                >
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="qc-btn-accent inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--qc-accent)] px-5 text-sm font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Lock className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                <span>
                  {authBusy
                    ? 'Verifying...'
                    : authMode === 'unclaimed'
                    ? 'Set passcode & open admin'
                    : 'Unlock admin panel'}
                </span>
              </button>
            </form>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-[1160px] px-4 py-7 sm:px-6 lg:py-9">
      {/* Header */}
      <div className="qc-enter flex flex-col gap-4 border-b border-[var(--qc-border)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to QuickClip</span>
          </button>
          <h1 className="mt-2 font-display text-2xl font-medium tracking-[-0.02em] text-[var(--qc-fg)]">
            Admin console
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--qc-fg-muted)]">
            <span className="font-mono tabular-nums">
              {overview ? `${overview.registry.totalStudents.toLocaleString()} student records` : 'Loading registry...'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Visits, account lifecycle, bans &amp; user feedback</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              void refreshOverview(adminToken);
              void refreshStudents(adminToken);
            }}
            disabled={loadingOverview}
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingOverview ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!overview}
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAdminToken(null);
              setOverview(null);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Lock</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <section
        aria-label="Admin key metrics"
        className="qc-enter mt-5 grid grid-cols-2 divide-y divide-[var(--qc-border)] border border-[var(--qc-border)] rounded-2xl bg-[var(--qc-surface)] lg:grid-cols-4 lg:divide-x lg:divide-y-0"
      >
        <div className="p-4 sm:p-5">
          <p className="text-xs text-[var(--qc-fg-muted)]">Website visits</p>
          <p className="mt-1 font-mono text-2xl font-medium text-[var(--qc-fg)] tabular-nums">
            {overview ? overview.summary.totalVisits.toLocaleString() : '–'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-[var(--qc-fg-secondary)] tabular-nums">
            {overview
              ? `${overview.summary.uniqueVisitors} unique · ${overview.summary.todayVisits} today`
              : 'Loading'}
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-[var(--qc-fg-muted)]">Student accounts</p>
          <p className="mt-1 font-mono text-2xl font-medium text-[var(--qc-fg)] tabular-nums">
            {overview ? overview.registry.totalStudents.toLocaleString() : '–'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-[var(--qc-fg-secondary)] tabular-nums">
            {overview
              ? `+${overview.summary.addedCount} added · -${overview.summary.deletedCount} deleted`
              : 'Loading'}
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-[var(--qc-fg-muted)]">Banned accounts</p>
          <p className="mt-1 font-mono text-2xl font-medium text-[var(--qc-danger)] tabular-nums">
            {overview ? overview.summary.bannedCount : '–'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-[var(--qc-fg-secondary)] tabular-nums">
            {overview ? `${overview.summary.todayLogins} logins today` : 'Loading'}
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs text-[var(--qc-fg-muted)]">Feedback &amp; requests</p>
          <p className="mt-1 font-mono text-2xl font-medium text-[var(--qc-accent)] tabular-nums">
            {overview ? overview.summary.feedbackTotal : '–'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-[var(--qc-fg-secondary)] tabular-nums">
            {overview
              ? `${overview.summary.feedbackOpen} new feedback · ${overview.summary.pendingProfileRequests} profile req`
              : 'Loading'}
          </p>
        </div>
      </section>

      {bannerMessage && (
        <div
          role={bannerMessage.kind === 'err' ? 'alert' : 'status'}
          className={`mt-5 flex items-center justify-between gap-4 rounded-[10px] border px-4 py-3 text-xs font-medium ${
            bannerMessage.kind === 'err'
              ? 'border-[var(--qc-danger)]/35 bg-[var(--qc-danger)]/10 text-[var(--qc-danger)]'
              : 'border-[var(--qc-positive)]/35 bg-[var(--qc-positive)]/10 text-[var(--qc-positive)]'
          }`}
        >
          <span>{bannerMessage.text}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="underline underline-offset-2 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-b border-[var(--qc-border)] pb-3">
        <div
          role="tablist"
          aria-label="Admin sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1"
        >
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'accounts', label: `Accounts (${overview?.registry.totalStudents ?? 0})` },
              {
                id: 'requests',
                label: `Requests (${overview?.summary.pendingProfileRequests ?? 0})`,
              },
              {
                id: 'feedback',
                label: `Feedback (${overview?.summary.feedbackOpen ?? 0} new)`,
              },
              { id: 'activity', label: 'Visits & Audit' },
              { id: 'rooms', label: 'Live Rooms' },
            ] as const
          ).map((t) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(t.id)}
                className={`h-8 rounded-[6px] px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selected
                    ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('accounts');
            setShowAddForm(true);
          }}
          className="qc-btn-accent inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add account</span>
        </button>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && overview && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* 7-day Visits & Logins Chart */}
            <section className="qc-card rounded-2xl p-6 lg:col-span-7">
              <div className="flex items-baseline justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                    7-day visits &amp; logins
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--qc-fg-muted)]">
                    Daily session visits alongside verified student logins.
                  </p>
                </div>
                <div className="flex items-center gap-4 text-[11px] text-[var(--qc-fg-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--qc-accent)]" />
                    Visits
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--qc-fg)]/35" />
                    Logins
                  </span>
                </div>
              </div>

              <div className="mt-6 grid h-48 grid-cols-7 items-end gap-3 border-b border-[var(--qc-border)] pb-3">
                {overview.dailySeries.map((day) => {
                  const visitPct = Math.round((day.visits / maxDailyVisits) * 100);
                  const loginPct = Math.round((day.logins / maxDailyVisits) * 100);
                  return (
                    <div key={day.date} className="flex h-full flex-col items-center justify-end gap-2">
                      <div className="flex w-full flex-1 items-end justify-center gap-1.5">
                        <div
                          title={`${day.visits} visits`}
                          style={{ height: `${Math.max(day.visits > 0 ? 8 : 2, visitPct)}%` }}
                          className="w-3 rounded-t-[3px] bg-[var(--qc-accent)] transition-all sm:w-4"
                        />
                        <div
                          title={`${day.logins} logins`}
                          style={{ height: `${Math.max(day.logins > 0 ? 8 : 2, loginPct)}%` }}
                          className="w-3 rounded-t-[3px] bg-[var(--qc-fg)]/30 transition-all sm:w-4"
                        />
                      </div>
                      <div className="text-center">
                        <p className="font-mono text-[10px] text-[var(--qc-fg-muted)] tabular-nums">
                          {day.visits}/{day.logins}
                        </p>
                        <p className="text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                          {formatShortDay(day.date)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Department Breakdown */}
            <section className="qc-card rounded-2xl p-6 lg:col-span-5">
              <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                Registry by department
              </h2>
              <p className="mt-0.5 text-xs text-[var(--qc-fg-muted)]">
                Distribution across {overview.registry.departments.length} departments.
              </p>

              <div className="mt-4 space-y-3">
                {overview.registry.departments.slice(0, 7).map((dept) => {
                  const pct = Math.round(
                    (dept.count / Math.max(1, overview.registry.totalStudents)) * 100
                  );
                  return (
                    <div key={dept.department} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-medium text-[var(--qc-fg)]">
                          {dept.department}
                        </span>
                        <span className="font-mono text-[var(--qc-fg-muted)] tabular-nums">
                          {dept.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--qc-raised)]">
                        <div
                          style={{ width: `${Math.max(3, pct)}%` }}
                          className="h-full rounded-full bg-[var(--qc-accent)]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Recent Account Changes & Feedback Snapshot */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="qc-card rounded-2xl p-6">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                  Recent account events
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('activity')}
                  className="text-xs font-medium text-[var(--qc-accent)] hover:underline cursor-pointer"
                >
                  View log
                </button>
              </div>
              {overview.accountEvents.length === 0 ? (
                <p className="mt-4 text-xs text-[var(--qc-fg-muted)]">
                  No account additions, deletions, logins, or bans recorded yet.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-[var(--qc-border)]">
                  {overview.accountEvents.slice(0, 6).map((ev) => (
                    <div key={ev.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-[var(--qc-fg)]">
                            {formatEventLabel(ev.eventType)}
                          </span>
                          {ev.zprn && (
                            <span className="font-mono text-[var(--qc-accent)] tabular-nums">
                              {ev.zprn}
                            </span>
                          )}
                          {ev.studentName && (
                            <span className="text-[var(--qc-fg-secondary)] truncate">
                              {ev.studentName}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[var(--qc-fg-muted)]">{ev.detail}</p>
                      </div>
                      <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums shrink-0">
                        {formatDateTime(ev.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="qc-card rounded-2xl p-6">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                  Latest user feedback
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('feedback')}
                  className="text-xs font-medium text-[var(--qc-accent)] hover:underline cursor-pointer"
                >
                  Open inbox
                </button>
              </div>
              {overview.feedback.length === 0 ? (
                <p className="mt-4 text-xs text-[var(--qc-fg-muted)]">
                  No feedback received yet. Users can submit feedback from the footer button.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-[var(--qc-border)]">
                  {overview.feedback.slice(0, 5).map((fb) => (
                    <div key={fb.id} className="py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--qc-fg)]">
                          {fb.senderName}
                          {fb.zprn ? ` · ${fb.zprn}` : ''}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                          {fb.rating}/5 · {fb.status}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[var(--qc-fg-secondary)]">
                        {fb.message}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 2: ACCOUNTS & BANS */}
      {activeTab === 'accounts' && (
        <div className="mt-6 space-y-5">
          {showAddForm && (
            <section className="qc-card qc-enter rounded-2xl p-6">
              <div className="flex items-center justify-between gap-4 border-b border-[var(--qc-border)] pb-3.5">
                <div className="flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-[var(--qc-accent)]" aria-hidden="true" />
                  <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                    Add student account
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="text-xs text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
                >
                  Close
                </button>
              </div>

              <form onSubmit={handleAddStudent} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="add-zprn" className="block text-xs font-medium text-[var(--qc-fg)]">
                    ZPRN
                  </label>
                  <input
                    id="add-zprn"
                    type="text"
                    required
                    value={newZprn}
                    onChange={(e) => setNewZprn(e.target.value.toUpperCase())}
                    placeholder="e.g. 125E10999"
                    className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 font-mono text-xs uppercase text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="add-first" className="block text-xs font-medium text-[var(--qc-fg)]">
                    First name
                  </label>
                  <input
                    id="add-first"
                    type="text"
                    required
                    value={newFirst}
                    onChange={(e) => setNewFirst(e.target.value)}
                    placeholder="First name"
                    className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="add-middle" className="block text-xs font-medium text-[var(--qc-fg)]">
                    Middle name
                  </label>
                  <input
                    id="add-middle"
                    type="text"
                    value={newMiddle}
                    onChange={(e) => setNewMiddle(e.target.value)}
                    placeholder="Optional"
                    className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="add-surname" className="block text-xs font-medium text-[var(--qc-fg)]">
                    Surname
                  </label>
                  <input
                    id="add-surname"
                    type="text"
                    required
                    value={newSurname}
                    onChange={(e) => setNewSurname(e.target.value)}
                    placeholder="Surname"
                    className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="add-dept" className="block text-xs font-medium text-[var(--qc-fg)]">
                    Department
                  </label>
                  <input
                    id="add-dept"
                    type="text"
                    required
                    value={newDept}
                    onChange={(e) => setNewDept(e.target.value)}
                    placeholder="AIDS / CSE / IT"
                    className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="add-year" className="block text-xs font-medium text-[var(--qc-fg)]">
                    Year
                  </label>
                  <input
                    id="add-year"
                    type="text"
                    required
                    value={newYear}
                    onChange={(e) => setNewYear(e.target.value)}
                    placeholder="3rd Year (T.Y. B.Tech)"
                    className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2.5 sm:col-span-3">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="h-9 rounded-[8px] border border-[var(--qc-border-strong)] px-4 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addingStudent}
                    className="qc-btn-accent inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-5 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{addingStudent ? 'Adding...' : 'Create account'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              role="tablist"
              aria-label="Filter accounts"
              className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'banned', label: `Banned (${overview?.summary.bannedCount ?? 0})` },
                  { id: 'added', label: `Added (${overview?.addedZprns.length ?? 0})` },
                ] as const
              ).map((f) => {
                const active = studentFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setStudentFilter(f.id);
                      setStudentPage(1);
                    }}
                    className={`h-8 rounded-[6px] px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                        : 'text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-72">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--qc-fg-muted)]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => {
                  setStudentSearch(e.target.value);
                  setStudentPage(1);
                }}
                placeholder="Search ZPRN, name, department..."
                aria-label="Search student accounts"
                className="h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] py-1.5 pr-8 pl-8 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none"
              />
              {studentSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setStudentSearch('');
                    setStudentPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Student Registry Table */}
          <section className="qc-card overflow-hidden rounded-2xl">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--qc-border)] bg-[var(--qc-raised)]/60 text-[var(--qc-fg-muted)]">
                    <th className="px-4 py-3 font-medium">ZPRN</th>
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Department</th>
                    <th className="px-4 py-3 font-medium">Year</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--qc-border)]">
                  {loadingStudents && studentsResult.items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[var(--qc-fg-muted)]">
                        Loading student accounts...
                      </td>
                    </tr>
                  ) : studentsResult.items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[var(--qc-fg-muted)]">
                        No accounts match your filter.
                      </td>
                    </tr>
                  ) : (
                    studentsResult.items.map((row) => {
                      const busy = rowBusyZprn === row.zprn;
                      const promptingBan = banTargetZprn === row.zprn;
                      const confirmingDel = deleteTargetZprn === row.zprn;
                      const editingThis = editTargetZprn === row.zprn;

                      return (
                        <FragmentLikeRow
                          key={row.zprn}
                          row={row}
                          busy={busy}
                          promptingBan={promptingBan}
                          confirmingDel={confirmingDel}
                          editingThis={editingThis}
                          banReasonInput={banReasonInput}
                          setBanReasonInput={setBanReasonInput}
                          setBanTargetZprn={setBanTargetZprn}
                          setDeleteTargetZprn={setDeleteTargetZprn}
                          handleStartEditStudent={handleStartEditStudent}
                          handleBanSubmit={handleBanSubmit}
                          handleUnban={handleUnban}
                          handleDeleteStudent={handleDeleteStudent}
                          editFirst={editFirst}
                          setEditFirst={setEditFirst}
                          editMiddle={editMiddle}
                          setEditMiddle={setEditMiddle}
                          editSurname={editSurname}
                          setEditSurname={setEditSurname}
                          editDept={editDept}
                          setEditDept={setEditDept}
                          editYear={editYear}
                          setEditYear={setEditYear}
                          savingEdit={savingEdit}
                          setEditTargetZprn={setEditTargetZprn}
                          handleSaveStudentEdit={handleSaveStudentEdit}
                        />
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex items-center justify-between gap-4 border-t border-[var(--qc-border)] px-4 py-3 text-xs text-[var(--qc-fg-muted)]">
              <span className="font-mono tabular-nums">
                {studentsResult.total.toLocaleString()} matching · Page {studentsResult.page} of{' '}
                {studentsResult.totalPages}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={studentsResult.page <= 1}
                  onClick={() => setStudentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--qc-border-strong)] px-2.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={studentsResult.page >= studentsResult.totalPages}
                  onClick={() => setStudentPage((p) => Math.min(studentsResult.totalPages, p + 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--qc-border-strong)] px-2.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] disabled:opacity-40 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB: PROFILE CHANGE REQUESTS */}
      {activeTab === 'requests' && overview && (
        <div className="mt-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1">
              {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setRequestStatusFilter(st)}
                  className={`h-8 rounded-[6px] px-3 text-xs font-medium capitalize transition-colors cursor-pointer ${
                    requestStatusFilter === st
                      ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <p className="text-xs text-[var(--qc-fg-muted)]">
              Approve requests to update a student&apos;s Name, Branch, or Year immediately.
            </p>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="qc-card rounded-2xl p-8 text-center">
              <FileEdit className="mx-auto h-6 w-6 text-[var(--qc-fg-muted)]" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-[var(--qc-fg)]">
                No profile change requests here
              </p>
              <p className="mt-1 text-xs text-[var(--qc-fg-muted)]">
                When students click &ldquo;Request apply&rdquo; in Settings to update their name, branch, or year, their requests appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredRequests.map((req) => {
                const busy = requestBusyId === req.id;
                const draft = requestEditDrafts[req.id] || {
                  firstName: req.requestedFirstName,
                  middleName: req.requestedMiddleName,
                  surname: req.requestedSurname,
                  department: req.requestedDepartment,
                  year: req.requestedYear,
                };
                const requestedDisplay = [
                  req.requestedFirstName,
                  req.requestedMiddleName,
                  req.requestedSurname,
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <article key={req.id} className="qc-card rounded-2xl p-5">
                    <div className="flex flex-col gap-2 border-b border-[var(--qc-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                        <span className="font-mono font-medium text-[var(--qc-accent)] tabular-nums">
                          {req.zprn}
                        </span>
                        <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                        <span className="font-medium text-[var(--qc-fg)]">{req.currentName}</span>
                        <span className="text-[var(--qc-fg-muted)]">
                          ({req.currentDepartment} · {req.currentYear})
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                          {formatDateTime(req.createdAt)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-medium capitalize ${
                            req.status === 'approved'
                              ? 'text-[var(--qc-positive)]'
                              : req.status === 'rejected'
                              ? 'text-[var(--qc-danger)]'
                              : 'text-[var(--qc-warning)]'
                          }`}
                        >
                          {req.status === 'pending' && <Clock className="h-3 w-3" aria-hidden="true" />}
                          {req.status === 'approved' && <Check className="h-3 w-3" aria-hidden="true" />}
                          {req.status === 'rejected' && <X className="h-3 w-3" aria-hidden="true" />}
                          {req.status}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div className="rounded-lg border border-[var(--qc-border)] bg-[var(--qc-bg)] px-3 py-2.5">
                        <p className="text-[11px] font-medium text-[var(--qc-fg-muted)]">Current record</p>
                        <p className="mt-1 font-medium text-[var(--qc-fg)]">{req.currentName}</p>
                        <p className="mt-0.5 text-[var(--qc-fg-secondary)]">
                          {req.currentDepartment} · {req.currentYear}
                        </p>
                      </div>
                      <div className="rounded-lg border border-[var(--qc-accent)]/30 bg-[var(--qc-accent-subtle)]/40 px-3 py-2.5">
                        <p className="text-[11px] font-medium text-[var(--qc-accent)]">Requested update</p>
                        <p className="mt-1 font-medium text-[var(--qc-fg)]">{requestedDisplay}</p>
                        <p className="mt-0.5 text-[var(--qc-fg-secondary)]">
                          {req.requestedDepartment} · {req.requestedYear}
                        </p>
                      </div>
                    </div>

                    {req.reason && (
                      <p className="mt-3 rounded-lg bg-[var(--qc-raised)]/50 px-3 py-2 text-xs text-[var(--qc-fg-secondary)]">
                        <span className="font-medium text-[var(--qc-fg)]">Reason: </span>
                        {req.reason}
                      </p>
                    )}

                    {req.status === 'pending' && (
                      <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-[var(--qc-border)] bg-[var(--qc-raised)]/30 p-3.5 sm:grid-cols-5">
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                            First name
                          </label>
                          <input
                            type="text"
                            value={draft.firstName}
                            onChange={(e) =>
                              setRequestEditDrafts((prev) => ({
                                ...prev,
                                [req.id]: { ...draft, firstName: e.target.value },
                              }))
                            }
                            className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                            Middle name
                          </label>
                          <input
                            type="text"
                            value={draft.middleName}
                            onChange={(e) =>
                              setRequestEditDrafts((prev) => ({
                                ...prev,
                                [req.id]: { ...draft, middleName: e.target.value },
                              }))
                            }
                            className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                            Surname
                          </label>
                          <input
                            type="text"
                            value={draft.surname}
                            onChange={(e) =>
                              setRequestEditDrafts((prev) => ({
                                ...prev,
                                [req.id]: { ...draft, surname: e.target.value },
                              }))
                            }
                            className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                            Branch
                          </label>
                          <input
                            type="text"
                            value={draft.department}
                            onChange={(e) =>
                              setRequestEditDrafts((prev) => ({
                                ...prev,
                                [req.id]: { ...draft, department: e.target.value },
                              }))
                            }
                            className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                            Year
                          </label>
                          <input
                            type="text"
                            value={draft.year}
                            onChange={(e) =>
                              setRequestEditDrafts((prev) => ({
                                ...prev,
                                [req.id]: { ...draft, year: e.target.value },
                              }))
                            }
                            className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    <div className="mt-4 flex flex-col gap-3 border-t border-[var(--qc-border)] pt-3 sm:flex-row sm:items-center sm:justify-between">
                      <input
                        type="text"
                        value={requestNoteDrafts[req.id] ?? ''}
                        onChange={(e) =>
                          setRequestNoteDrafts((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        disabled={req.status !== 'pending'}
                        placeholder="Optional admin note for student..."
                        className="h-8 flex-1 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none disabled:opacity-60"
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        {req.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleResolveProfileRequest(req, 'approved')}
                              className="qc-btn-accent inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--qc-accent)] px-3 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Approve &amp; apply</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleResolveProfileRequest(req, 'rejected')}
                              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--qc-danger)]/35 px-3 text-xs font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 disabled:opacity-50 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Reject</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteProfileRequest(req.id)}
                          aria-label="Delete request"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--qc-border-strong)] text-[var(--qc-fg-muted)] hover:text-[var(--qc-danger)] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: FEEDBACK INBOX */}
      {activeTab === 'feedback' && overview && (
        <div className="mt-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1">
              {(['all', 'new', 'reviewed', 'resolved'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFeedbackStatusFilter(st)}
                  className={`h-8 rounded-[6px] px-3 text-xs font-medium capitalize transition-colors cursor-pointer ${
                    feedbackStatusFilter === st
                      ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1">
              {(['all', 'general', 'bug', 'feature', 'ux'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFeedbackCategoryFilter(cat)}
                  className={`h-8 rounded-[6px] px-3 text-xs font-medium transition-colors cursor-pointer ${
                    feedbackCategoryFilter === cat
                      ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                  }`}
                >
                  {cat === 'all' ? 'All topics' : formatCategoryLabel(cat)}
                </button>
              ))}
            </div>
          </div>

          {filteredFeedback.length === 0 ? (
            <div className="qc-card rounded-2xl p-8 text-center">
              <MessageSquare className="mx-auto h-6 w-6 text-[var(--qc-fg-muted)]" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-[var(--qc-fg)]">No feedback entries here</p>
              <p className="mt-1 text-xs text-[var(--qc-fg-muted)]">
                Messages submitted from the Feedback button at the bottom of the website appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredFeedback.map((item) => {
                const busy = feedbackBusyId === item.id;
                return (
                  <article key={item.id} className="qc-card rounded-2xl p-5">
                    <div className="flex flex-col gap-3 border-b border-[var(--qc-border)] pb-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                        <span className="font-medium text-[var(--qc-fg)]">{item.senderName}</span>
                        {item.zprn && (
                          <>
                            <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                            <span className="font-mono text-[var(--qc-accent)] tabular-nums">
                              {item.zprn}
                            </span>
                          </>
                        )}
                        {item.senderEmail && (
                          <>
                            <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                            <span className="text-[var(--qc-fg-secondary)]">{item.senderEmail}</span>
                          </>
                        )}
                        <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                        <span className="text-[var(--qc-fg-muted)]">{formatCategoryLabel(item.category)}</span>
                        <span aria-hidden="true" className="text-[var(--qc-fg-muted)]">·</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[var(--qc-fg-secondary)] tabular-nums">
                          <Star className="h-3 w-3 text-[var(--qc-accent)]" fill="currentColor" aria-hidden="true" />
                          {item.rating}/5
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                          {formatDateTime(item.createdAt)}
                        </span>
                        <span
                          className={`font-medium capitalize ${
                            item.status === 'resolved'
                              ? 'text-[var(--qc-positive)]'
                              : item.status === 'reviewed'
                              ? 'text-[var(--qc-accent)]'
                              : 'text-[var(--qc-warning)]'
                          }`}
                        >
                          · {item.status}
                        </span>
                      </div>
                    </div>

                    <p className="mt-3 whitespace-pre-wrap text-sm leading-[1.6] text-[var(--qc-fg)]">
                      {item.message}
                    </p>

                    <div className="mt-4 flex flex-col gap-3 border-t border-[var(--qc-border)] pt-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-1 items-center gap-2">
                        <input
                          type="text"
                          value={noteDrafts[item.id] ?? ''}
                          onChange={(e) =>
                            setNoteDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          placeholder="Internal admin note..."
                          className="h-8 flex-1 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSaveFeedbackNote(item)}
                          className="h-8 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-[11px] font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] cursor-pointer"
                        >
                          Save note
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(['new', 'reviewed', 'resolved'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={busy || item.status === st}
                            onClick={() => void handleUpdateFeedback(item, st)}
                            className={`h-8 rounded-[6px] border px-2.5 text-[11px] font-medium capitalize transition-colors cursor-pointer ${
                              item.status === st
                                ? 'border-[var(--qc-accent)] bg-[var(--qc-accent-subtle)] text-[var(--qc-accent)]'
                                : 'border-[var(--qc-border)] bg-[var(--qc-bg)] text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                            }`}
                          >
                            {st === 'resolved' && <Check className="mr-1 inline h-3 w-3" aria-hidden="true" />}
                            {st}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteFeedback(item.id)}
                          aria-label="Delete feedback"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--qc-danger)]/30 text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: VISITS & AUDIT */}
      {activeTab === 'activity' && overview && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="qc-card rounded-2xl p-6">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--qc-border)] pb-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[var(--qc-accent)]" aria-hidden="true" />
                <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                  Website visits ({overview.recentVisits.length})
                </h2>
              </div>
              {overview.recentVisits.length > 0 &&
                (!confirmClearVisits ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearVisits(true)}
                    className="text-xs text-[var(--qc-fg-muted)] hover:text-[var(--qc-danger)] cursor-pointer"
                  >
                    Clear logs
                  </button>
                ) : (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => void handleClearVisits()}
                      className="font-medium text-[var(--qc-danger)] underline cursor-pointer"
                    >
                      Confirm clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearVisits(false)}
                      className="text-[var(--qc-fg-muted)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ))}
            </div>

            {overview.recentVisits.length === 0 ? (
              <p className="mt-4 text-xs text-[var(--qc-fg-muted)]">No visit records yet.</p>
            ) : (
              <div className="mt-3 max-h-[460px] divide-y divide-[var(--qc-border)] overflow-y-auto">
                {overview.recentVisits.map((v) => (
                  <div key={v.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-medium text-[var(--qc-fg)]">
                          {v.path}
                        </span>
                        <span className="text-[var(--qc-fg-muted)]">
                          · {v.device} · {v.referrerType}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-[var(--qc-fg-secondary)] tabular-nums">
                        {v.zprn ? `ZPRN ${v.zprn}` : `Guest (${v.visitorId.slice(0, 8)})`}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums shrink-0">
                      {formatDateTime(v.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="qc-card rounded-2xl p-6">
            <div className="flex items-center gap-2 border-b border-[var(--qc-border)] pb-3">
              <Users className="h-4 w-4 text-[var(--qc-accent)]" aria-hidden="true" />
              <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                Account lifecycle audit ({overview.accountEvents.length})
              </h2>
            </div>

            {overview.accountEvents.length === 0 ? (
              <p className="mt-4 text-xs text-[var(--qc-fg-muted)]">No account audit events yet.</p>
            ) : (
              <div className="mt-3 max-h-[460px] divide-y divide-[var(--qc-border)] overflow-y-auto">
                {overview.accountEvents.map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-medium ${
                            ev.eventType === 'account_deleted' ||
                            ev.eventType === 'account_banned' ||
                            ev.eventType === 'account_self_deleted'
                              ? 'text-[var(--qc-danger)]'
                              : ev.eventType === 'account_added' || ev.eventType === 'account_unbanned'
                              ? 'text-[var(--qc-positive)]'
                              : 'text-[var(--qc-fg)]'
                          }`}
                        >
                          {formatEventLabel(ev.eventType)}
                        </span>
                        {ev.zprn && (
                          <span className="font-mono text-[var(--qc-accent)] tabular-nums">
                            {ev.zprn}
                          </span>
                        )}
                        {ev.studentName && (
                          <span className="text-[var(--qc-fg-secondary)]">{ev.studentName}</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[var(--qc-fg-muted)]">{ev.detail}</p>
                    </div>
                    <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums shrink-0">
                      {formatDateTime(ev.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 5: LIVE FIRESTORE ROOMS */}
      {activeTab === 'rooms' && (
        <section className="qc-card mt-6 rounded-2xl p-6">
          <div className="flex flex-col gap-3 border-b border-[var(--qc-border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                Firestore live rooms moderation
              </h2>
              <p className="mt-0.5 text-xs text-[var(--qc-fg-muted)]">
                Requires Firebase Google sign-in ({ADMIN_GOOGLE_EMAIL}) to inspect or expire live rooms.
              </p>
            </div>
            {!googleAdminConnected ? (
              <button
                type="button"
                disabled={googleAuthBusy}
                onClick={async () => {
                  setGoogleAuthBusy(true);
                  setBannerMessage(null);
                  try {
                    await signInFirebaseAdminWithGoogle();
                    setGoogleAdminConnected(true);
                    await refreshFirestoreRooms();
                  } catch (err) {
                    setBannerMessage({
                      kind: 'err',
                      text: err instanceof Error ? err.message : 'Google sign-in failed.',
                    });
                  } finally {
                    setGoogleAuthBusy(false);
                  }
                }}
                className="qc-btn-accent inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{googleAuthBusy ? 'Connecting...' : 'Connect Google Admin'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={loadingRooms}
                onClick={() => void refreshFirestoreRooms()}
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingRooms ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Reload rooms</span>
              </button>
            )}
          </div>

          {googleAdminConnected && (
            <div className="mt-4 divide-y divide-[var(--qc-border)]">
              {loadingRooms ? (
                <p className="py-6 text-xs text-[var(--qc-fg-muted)]">Loading Firestore rooms...</p>
              ) : firestoreRooms.length === 0 ? (
                <p className="py-6 text-xs text-[var(--qc-fg-muted)]">No rooms found in Firestore.</p>
              ) : (
                firestoreRooms.map((r) => {
                  const busy = roomBusyCode === r.code;
                  return (
                    <div
                      key={r.code}
                      className="flex flex-col gap-3 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-mono font-medium text-[var(--qc-accent)] tabular-nums">
                          {formatRoomCode(r.code)}
                        </span>
                        <span className="font-medium text-[var(--qc-fg)]">{r.name}</span>
                        <span className="text-[var(--qc-fg-muted)]">
                          · {r.creatorName} ({r.creatorZprn || '–'}) ·{' '}
                          <span
                            className={
                              r.status === 'active'
                                ? 'text-[var(--qc-positive)]'
                                : 'text-[var(--qc-fg-muted)]'
                            }
                          >
                            {r.status}
                          </span>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {r.status === 'active' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setRoomBusyCode(r.code);
                              try {
                                await adminExpireRoomInFirestore(r.code);
                                await refreshFirestoreRooms();
                              } catch (err) {
                                setBannerMessage({
                                  kind: 'err',
                                  text: err instanceof Error ? err.message : 'Failed to close room.',
                                });
                              } finally {
                                setRoomBusyCode(null);
                              }
                            }}
                            className="h-7 rounded-[6px] border border-[var(--qc-border-strong)] px-2.5 text-[11px] font-medium text-[var(--qc-warning)] hover:bg-[var(--qc-raised)] cursor-pointer"
                          >
                            Force expire
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setRoomBusyCode(r.code);
                            try {
                              await adminDeleteRoomInFirestore(r.code);
                              await refreshFirestoreRooms();
                            } catch (err) {
                              setBannerMessage({
                                kind: 'err',
                                text: err instanceof Error ? err.message : 'Failed to delete room.',
                              });
                            } finally {
                              setRoomBusyCode(null);
                            }
                          }}
                          className="h-7 rounded-[6px] border border-[var(--qc-danger)]/35 px-2.5 text-[11px] font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

interface FragmentLikeRowProps {
  row: AdminStudentRow;
  busy: boolean;
  promptingBan: boolean;
  confirmingDel: boolean;
  editingThis: boolean;
  banReasonInput: string;
  setBanReasonInput: (v: string) => void;
  setBanTargetZprn: (v: string | null) => void;
  setDeleteTargetZprn: (v: string | null) => void;
  handleStartEditStudent: (row: AdminStudentRow) => void;
  handleBanSubmit: (zprn: string) => Promise<void>;
  handleUnban: (zprn: string) => Promise<void>;
  handleDeleteStudent: (zprn: string) => Promise<void>;
  editFirst: string;
  setEditFirst: (v: string) => void;
  editMiddle: string;
  setEditMiddle: (v: string) => void;
  editSurname: string;
  setEditSurname: (v: string) => void;
  editDept: string;
  setEditDept: (v: string) => void;
  editYear: string;
  setEditYear: (v: string) => void;
  savingEdit: boolean;
  setEditTargetZprn: (v: string | null) => void;
  handleSaveStudentEdit: (e: FormEvent, zprn: string) => Promise<void>;
}

function FragmentLikeRow({
  row,
  busy,
  promptingBan,
  confirmingDel,
  editingThis,
  banReasonInput,
  setBanReasonInput,
  setBanTargetZprn,
  setDeleteTargetZprn,
  handleStartEditStudent,
  handleBanSubmit,
  handleUnban,
  handleDeleteStudent,
  editFirst,
  setEditFirst,
  editMiddle,
  setEditMiddle,
  editSurname,
  setEditSurname,
  editDept,
  setEditDept,
  editYear,
  setEditYear,
  savingEdit,
  setEditTargetZprn,
  handleSaveStudentEdit,
}: FragmentLikeRowProps) {
  return (
    <>
      <tr className="hover:bg-[var(--qc-raised)]/30">
        <td className="px-4 py-3 font-mono font-medium text-[var(--qc-accent)] tabular-nums whitespace-nowrap">
          {row.zprn}
        </td>
        <td className="px-4 py-3">
          <span className="font-medium text-[var(--qc-fg)]">{row.fullName}</span>
          {row.adminAdded && (
            <span className="ml-2 text-[11px] text-[var(--qc-accent)]">· Added</span>
          )}
        </td>
        <td className="px-4 py-3 text-[var(--qc-fg-secondary)]">{row.department}</td>
        <td className="px-4 py-3 text-[var(--qc-fg-secondary)]">{row.year}</td>
        <td className="px-4 py-3">
          {row.banned ? (
            <span
              title={row.banReason || undefined}
              className="font-medium text-[var(--qc-danger)]"
            >
              Banned{row.banReason ? ` · ${row.banReason}` : ''}
            </span>
          ) : (
            <span className="text-[var(--qc-positive)]">Active</span>
          )}
        </td>
        <td className="px-4 py-3 text-right">
          {promptingBan ? (
            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
              <input
                type="text"
                value={banReasonInput}
                onChange={(e) => setBanReasonInput(e.target.value)}
                placeholder="Ban reason..."
                autoFocus
                className="h-7 w-40 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBanSubmit(row.zprn)}
                className="h-7 rounded-[6px] bg-[var(--qc-danger)] px-2.5 text-[11px] font-medium text-white hover:opacity-90 cursor-pointer"
              >
                Confirm ban
              </button>
              <button
                type="button"
                onClick={() => {
                  setBanTargetZprn(null);
                  setBanReasonInput('');
                }}
                className="h-7 rounded-[6px] border border-[var(--qc-border)] px-2 text-[11px] text-[var(--qc-fg-muted)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : confirmingDel ? (
            <div className="inline-flex items-center justify-end gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteStudent(row.zprn)}
                className="h-7 rounded-[6px] bg-[var(--qc-danger)] px-2.5 text-[11px] font-medium text-white hover:opacity-90 cursor-pointer"
              >
                Confirm delete
              </button>
              <button
                type="button"
                onClick={() => setDeleteTargetZprn(null)}
                className="h-7 rounded-[6px] border border-[var(--qc-border)] px-2 text-[11px] text-[var(--qc-fg-muted)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleStartEditStudent(row)}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2.5 text-[11px] font-medium cursor-pointer ${
                  editingThis
                    ? 'border-[var(--qc-accent)] bg-[var(--qc-accent-subtle)] text-[var(--qc-accent)]'
                    : 'border-[var(--qc-border-strong)] bg-[var(--qc-bg)] text-[var(--qc-fg)] hover:bg-[var(--qc-raised)]'
                }`}
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>{editingThis ? 'Editing' : 'Edit'}</span>
              </button>

              {row.banned ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUnban(row.zprn)}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-[11px] font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] cursor-pointer"
                >
                  <ShieldOff className="h-3 w-3" aria-hidden="true" />
                  <span>Unban</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditTargetZprn(null);
                    setDeleteTargetZprn(null);
                    setBanTargetZprn(row.zprn);
                    setBanReasonInput('');
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-[11px] font-medium text-[var(--qc-warning)] hover:bg-[var(--qc-raised)] cursor-pointer"
                >
                  <Ban className="h-3 w-3" aria-hidden="true" />
                  <span>Ban</span>
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditTargetZprn(null);
                  setBanTargetZprn(null);
                  setDeleteTargetZprn(row.zprn);
                }}
                aria-label={`Delete ${row.zprn}`}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--qc-danger)]/35 px-2.5 text-[11px] font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>
          )}
        </td>
      </tr>

      {editingThis && (
        <tr className="bg-[var(--qc-raised)]/40">
          <td colSpan={6} className="px-4 py-3.5">
            <form
              onSubmit={(e) => void handleSaveStudentEdit(e, row.zprn)}
              className="grid grid-cols-1 gap-3 sm:grid-cols-6 sm:items-end"
            >
              <div>
                <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                  First name
                </label>
                <input
                  type="text"
                  required
                  value={editFirst}
                  onChange={(e) => setEditFirst(e.target.value)}
                  className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                  Middle name
                </label>
                <input
                  type="text"
                  value={editMiddle}
                  onChange={(e) => setEditMiddle(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                  Surname
                </label>
                <input
                  type="text"
                  required
                  value={editSurname}
                  onChange={(e) => setEditSurname(e.target.value)}
                  className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                  Branch
                </label>
                <input
                  type="text"
                  required
                  value={editDept}
                  onChange={(e) => setEditDept(e.target.value)}
                  className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                  Year
                </label>
                <input
                  type="text"
                  required
                  value={editYear}
                  onChange={(e) => setEditYear(e.target.value)}
                  className="mt-1 h-8 w-full rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditTargetZprn(null)}
                  className="h-8 rounded-[6px] border border-[var(--qc-border-strong)] px-3 text-[11px] font-medium text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="qc-btn-accent h-8 rounded-[6px] bg-[var(--qc-accent)] px-3.5 text-[11px] font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 cursor-pointer"
                >
                  {savingEdit ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
