import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Database,
  Download,
  FileEdit,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Radio,
  RefreshCw,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/src/components/ui/alert';
import { Button } from '@/src/components/ui/button';
import { Separator } from '@/src/components/ui/separator';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { cn } from '@/src/lib/utils';
import {
  adminBanStudentApi,
  adminClearVisitLogsApi,
  adminDeleteFeedbackApi,
  adminDeleteProfileRequestApi,
  adminFetchSettings,
  adminResolveProfileRequestApi,
  adminUnbanStudentApi,
  adminUpdateFeedbackApi,
  adminUpdateStudentApi,
  bootstrapAdminPasscodeApi,
  fetchAdminAuthState,
  fetchAdminOverview,
  loginAdminApi,
} from '../api';
import {
  adminDeleteRegisteredAccountInFirestore,
  adminDeleteRoomInFirestore,
  adminExpireRoomInFirestore,
  adminUpdateRegisteredAccountInFirestore,
  fetchAllRoomsForAdmin,
  fetchRegisteredAccountsForAdmin,
  fetchRegistryCountFromFirestore,
  isFirebaseGoogleAdmin,
  mirrorBanToFirestore,
  mirrorUnbanFromFirestore,
  setActiveAdminGoogleEmail,
  signInFirebaseAdminWithGoogle,
  upsertRegistryStudent,
} from '../services/firestoreAdmin';
import type {
  AdminOverviewData,
  AdminRegisteredAccount,
  AdminSettingsData,
  FeedbackItem,
  FeedbackStatus,
  ProfileChangeRequestItem,
  RoomPublicSummary,
} from '../types';
import { AdminAccountsTab } from './admin/AdminAccountsTab';
import { AdminActivityTab } from './admin/AdminActivityTab';
import { AdminAuthGate } from './admin/AdminAuthGate';
import { AdminFeedbackTab } from './admin/AdminFeedbackTab';
import { AdminOverviewTab } from './admin/AdminOverviewTab';
import { AdminRegistryTab } from './admin/AdminRegistryTab';
import { AdminRequestsTab, type RequestEditDraft } from './admin/AdminRequestsTab';
import { AdminRoomsTab } from './admin/AdminRoomsTab';
import { AdminSettingsTab } from './admin/AdminSettingsTab';
import type { AccountFilter, AdminTab } from './admin/adminFormatters';

interface AdminPageProps {
  onBackHome: () => void;
}

const SECTION_META: Record<AdminTab, { label: string; title: string; description: string }> = {
  overview: {
    label: 'Overview',
    title: 'Admin overview',
    description: 'Traffic summary, department distribution, and recent activity across QuickClip.',
  },
  accounts: {
    label: 'Accounts',
    title: 'Student accounts',
    description: 'Real users who registered on the QuickClip portal using an email address.',
  },
  registry: {
    label: 'Registry',
    title: 'Student registry (Firestore)',
    description: 'Bulk upload Excel spreadsheets and manage student ZPRN records stored in Firestore.',
  },
  requests: {
    label: 'Requests',
    title: 'Profile change requests',
    description: 'Review and approve student requests to update their name, branch, or year.',
  },
  feedback: {
    label: 'Feedback',
    title: 'User feedback inbox',
    description: 'Triage bug reports, feature requests, and ratings submitted by QuickClip users.',
  },
  activity: {
    label: 'Visits & Audit',
    title: 'Visits & audit log',
    description: 'Inspect recent website route visits and account lifecycle events.',
  },
  rooms: {
    label: 'Live Rooms',
    title: 'Live Firestore rooms',
    description: 'Moderate active rooms stored in Firestore using your designated Google admin account.',
  },
  settings: {
    label: 'Settings',
    title: 'Admin settings',
    description: 'Update the verified admin Google email via OTP and change your admin console password.',
  },
};

export function AdminPage({ onBackHome }: AdminPageProps) {
  // Admin token stored strictly in React memory (never persisted to browser storage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<'loading' | 'unclaimed' | 'claimed' | 'env'>('loading');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Dashboard navigation & shared state
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Registered portal accounts state (Firestore)
  const [studentSearch, setStudentSearch] = useState('');
  const [studentFilter, setStudentFilter] = useState<AccountFilter>('all');
  const [registeredAccounts, setRegisteredAccounts] = useState<AdminRegisteredAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [rowBusyZprn, setRowBusyZprn] = useState<string | null>(null);

  // Profile change requests state
  const [requestNoteDrafts, setRequestNoteDrafts] = useState<Record<string, string>>({});
  const [requestEditDrafts, setRequestEditDrafts] = useState<Record<string, RequestEditDraft>>({});
  const [requestBusyId, setRequestBusyId] = useState<string | null>(null);

  // Feedback management state
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [feedbackBusyId, setFeedbackBusyId] = useState<string | null>(null);

  // Firestore Google Admin rooms moderation state
  const [googleAdminConnected, setGoogleAdminConnected] = useState(() => isFirebaseGoogleAdmin());
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [firestoreRooms, setFirestoreRooms] = useState<RoomPublicSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [roomBusyCode, setRoomBusyCode] = useState<string | null>(null);
  const [adminSettings, setAdminSettings] = useState<AdminSettingsData | null>(null);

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
      if (data.registry.totalStudents === 0 && isFirebaseGoogleAdmin()) {
        const fsCount = await fetchRegistryCountFromFirestore().catch(() => 0);
        if (fsCount > 0) {
          data.registry = { ...data.registry, totalStudents: fsCount };
        }
      }
      setOverview(data);

      const nextDrafts: Record<string, string> = {};
      for (const item of data.feedback) {
        nextDrafts[item.id] = item.adminNote || '';
      }
      setNoteDrafts(nextDrafts);

      const nextReqNotes: Record<string, string> = {};
      const nextReqEdits: Record<string, RequestEditDraft> = {};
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

  async function refreshRegisteredAccounts() {
    if (!isFirebaseGoogleAdmin()) {
      setGoogleAdminConnected(false);
      return;
    }
    setGoogleAdminConnected(true);
    setLoadingAccounts(true);
    try {
      const items = await fetchRegisteredAccountsForAdmin();
      setRegisteredAccounts(items);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to load registered accounts.',
      });
    } finally {
      setLoadingAccounts(false);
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
    adminFetchSettings(adminToken)
      .then((data) => {
        setAdminSettings(data);
        setActiveAdminGoogleEmail(data.adminEmail);
        const connected = isFirebaseGoogleAdmin(data.adminEmail);
        setGoogleAdminConnected(connected);
        if (connected) {
          void refreshRegisteredAccounts();
        }
      })
      .catch(() => {
        if (isFirebaseGoogleAdmin()) {
          setGoogleAdminConnected(true);
          void refreshRegisteredAccounts();
        }
      });
  }, [adminToken]);

  useEffect(() => {
    if (adminToken && activeTab === 'rooms' && isFirebaseGoogleAdmin()) {
      void refreshFirestoreRooms();
    }
    if (adminToken && activeTab === 'accounts' && isFirebaseGoogleAdmin()) {
      void refreshRegisteredAccounts();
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

  async function handleUpdateAccount(
    account: AdminRegisteredAccount,
    payload: {
      fullName: string;
      firstName: string;
      middleName: string;
      surname: string;
      department: string;
      year: string;
    }
  ): Promise<boolean> {
    if (!adminToken) return false;
    if (!isFirebaseGoogleAdmin()) {
      setBannerMessage({
        kind: 'err',
        text: 'Connect Google admin access first so profile updates are saved to Firestore.',
      });
      return false;
    }
    setRowBusyZprn(account.zprn);
    setBannerMessage(null);
    try {
      await Promise.all([
        adminUpdateRegisteredAccountInFirestore(account.zprn, {
          fullName: payload.fullName,
          department: payload.department,
          year: payload.year,
        }),
        upsertRegistryStudent({
          zprn: account.zprn,
          firstName: payload.firstName,
          middleName: payload.middleName,
          surname: payload.surname,
          fullName: payload.fullName,
          department: payload.department,
          year: payload.year,
        }),
        adminUpdateStudentApi(adminToken, account.zprn, {
          firstName: payload.firstName,
          middleName: payload.middleName,
          surname: payload.surname,
          department: payload.department,
          year: payload.year,
        }).catch(() => undefined),
      ]);
      setBannerMessage({
        kind: 'ok',
        text: `Updated ${account.zprn} (${payload.fullName} · ${payload.department} · ${payload.year}).`,
      });
      await Promise.all([refreshOverview(adminToken), refreshRegisteredAccounts()]);
      return true;
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update student profile.',
      });
      return false;
    } finally {
      setRowBusyZprn(null);
    }
  }

  async function handleBanAccount(zprn: string, reasonInput: string): Promise<boolean> {
    if (!adminToken) return false;
    const reason = reasonInput.trim() || 'Suspended by administrator';
    setRowBusyZprn(zprn);
    setBannerMessage(null);
    try {
      await adminBanStudentApi(adminToken, { zprn, reason }).catch(() => undefined);
      await mirrorBanToFirestore(zprn, reason);
      setBannerMessage({ kind: 'ok', text: `Suspended ${zprn}. Login is now blocked.` });
      await Promise.all([refreshOverview(adminToken), refreshRegisteredAccounts()]);
      return true;
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to ban student.',
      });
      return false;
    } finally {
      setRowBusyZprn(null);
    }
  }

  async function handleUnbanAccount(zprn: string) {
    if (!adminToken) return;
    setRowBusyZprn(zprn);
    setBannerMessage(null);
    try {
      await adminUnbanStudentApi(adminToken, zprn).catch(() => undefined);
      await mirrorUnbanFromFirestore(zprn);
      setBannerMessage({ kind: 'ok', text: `Lifted suspension for ${zprn}.` });
      await Promise.all([refreshOverview(adminToken), refreshRegisteredAccounts()]);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to unban student.',
      });
    } finally {
      setRowBusyZprn(null);
    }
  }

  async function handleDeleteAccount(account: AdminRegisteredAccount): Promise<boolean> {
    if (!adminToken) return false;
    setRowBusyZprn(account.zprn);
    setBannerMessage(null);
    try {
      await adminDeleteRegisteredAccountInFirestore(account);
      setBannerMessage({
        kind: 'ok',
        text: `Removed portal registration for ${account.zprn} (${account.email}).`,
      });
      await Promise.all([refreshOverview(adminToken), refreshRegisteredAccounts()]);
      return true;
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove registered account.',
      });
      return false;
    } finally {
      setRowBusyZprn(null);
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
      const targetFirst = editDraft.firstName.trim();
      const targetMiddle = editDraft.middleName.trim();
      const targetSurname = editDraft.surname.trim();
      const targetDept = editDraft.department.trim();
      const targetYear = editDraft.year.trim();
      const targetFullName = [targetFirst, targetMiddle, targetSurname].filter(Boolean).join(' ');

      if (nextStatus === 'approved' && !isFirebaseGoogleAdmin()) {
        setBannerMessage({
          kind: 'err',
          text: 'Connect Google admin access first so approved changes are saved to the Firestore student registry.',
        });
        return;
      }

      if (nextStatus === 'approved') {
        await Promise.all([
          upsertRegistryStudent({
            zprn: req.zprn,
            firstName: targetFirst,
            middleName: targetMiddle,
            surname: targetSurname,
            fullName: targetFullName || targetFirst,
            department: targetDept,
            year: targetYear,
          }),
          adminUpdateRegisteredAccountInFirestore(req.zprn, {
            fullName: targetFullName || targetFirst,
            department: targetDept,
            year: targetYear,
          }),
        ]);
      }

      const res = await adminResolveProfileRequestApi(adminToken, req.id, {
        status: nextStatus,
        adminNote: requestNoteDrafts[req.id] ?? '',
        ...(nextStatus === 'approved'
          ? {
              firstName: targetFirst,
              middleName: targetMiddle,
              surname: targetSurname,
              department: targetDept,
              year: targetYear,
            }
          : {}),
      });

      setBannerMessage({
        kind: 'ok',
        text:
          nextStatus === 'approved'
            ? `Approved and applied profile changes for ${req.zprn}${
                res.student ? ` (${res.student.fullName})` : ''
              }.`
            : `Rejected profile change request for ${req.zprn}.`,
      });
      await Promise.all([
        refreshOverview(adminToken),
        isFirebaseGoogleAdmin() ? refreshRegisteredAccounts() : Promise.resolve(),
      ]);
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
      setBannerMessage({ kind: 'ok', text: 'Cleared visit log entries.' });
      await refreshOverview(adminToken);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear visit logs.',
      });
    }
  }

  async function handleConnectGoogleAdmin() {
    setGoogleAuthBusy(true);
    setBannerMessage(null);
    try {
      await signInFirebaseAdminWithGoogle(adminSettings?.adminEmail);
      setGoogleAdminConnected(true);
      await Promise.all([
        refreshRegisteredAccounts(),
        refreshFirestoreRooms(),
        fetchRegistryCountFromFirestore()
          .then((fsCount) => {
            if (fsCount > 0) {
              setOverview((prev) =>
                prev && prev.registry.totalStudents === 0
                  ? { ...prev, registry: { ...prev.registry, totalStudents: fsCount } }
                  : prev
              );
            }
          })
          .catch(() => undefined),
      ]);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Google sign-in failed.',
      });
    } finally {
      setGoogleAuthBusy(false);
    }
  }

  async function handleExpireRoom(code: string) {
    setRoomBusyCode(code);
    try {
      await adminExpireRoomInFirestore(code);
      await refreshFirestoreRooms();
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to close room.',
      });
    } finally {
      setRoomBusyCode(null);
    }
  }

  async function handleDeleteRoom(code: string) {
    setRoomBusyCode(code);
    try {
      await adminDeleteRoomInFirestore(code);
      await refreshFirestoreRooms();
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete room.',
      });
    } finally {
      setRoomBusyCode(null);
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

  if (!adminToken) {
    return (
      <AdminAuthGate
        authMode={authMode}
        passwordInput={passwordInput}
        confirmPasswordInput={confirmPasswordInput}
        showPassword={showPassword}
        authBusy={authBusy}
        authError={authError}
        onPasswordChange={setPasswordInput}
        onConfirmPasswordChange={setConfirmPasswordInput}
        onToggleShowPassword={() => setShowPassword((v) => !v)}
        onSubmit={handleAuthSubmit}
        onBackHome={onBackHome}
      />
    );
  }

  const navItems: Array<{
    id: AdminTab;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
    highlight?: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    {
      id: 'accounts',
      label: 'Accounts',
      icon: Users,
      count: googleAdminConnected ? registeredAccounts.length : undefined,
    },
    { id: 'registry', label: 'Registry', icon: Database },
    {
      id: 'requests',
      label: 'Requests',
      icon: FileEdit,
      count: overview?.summary.pendingProfileRequests,
      highlight: (overview?.summary.pendingProfileRequests ?? 0) > 0,
    },
    {
      id: 'feedback',
      label: 'Feedback',
      icon: MessageSquare,
      count: overview?.summary.feedbackOpen,
      highlight: (overview?.summary.feedbackOpen ?? 0) > 0,
    },
    { id: 'activity', label: 'Visits & Audit', icon: Activity },
    { id: 'rooms', label: 'Live Rooms', icon: Radio },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const currentMeta = SECTION_META[activeTab];

  return (
    <main className="mx-auto flex w-full max-w-[1320px] flex-col gap-6 px-4 py-6 sm:px-6 lg:flex-row lg:items-start lg:gap-8 lg:py-8">
      {/* Desktop Sticky Sidebar */}
      <aside
        aria-label="Admin navigation"
        className="hidden w-60 shrink-0 flex-col gap-5 lg:sticky lg:top-20 lg:flex"
      >
        <div className="flex flex-col gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBackHome}
            className="w-fit text-muted-foreground"
          >
            <ArrowLeft data-icon="inline-start" aria-hidden="true" />
            Back to QuickClip
          </Button>
          <div className="px-3 pt-2">
            <p className="font-display text-sm font-semibold text-foreground">Admin console</p>
            <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {googleAdminConnected
                ? `${registeredAccounts.length.toLocaleString()} registered users`
                : 'QuickClip portal'}
            </p>
          </div>
        </div>

        <Separator />

        <nav className="flex flex-col gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={cn(
                  'flex h-9 w-full items-center justify-between gap-2 rounded-md px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40 cursor-pointer',
                  active
                    ? 'bg-secondary text-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                )}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={cn('size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={cn(
                      'font-mono text-[11px] tabular-nums shrink-0',
                      item.highlight ? 'font-semibold text-primary' : 'text-muted-foreground'
                    )}
                  >
                    {item.count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <Separator />

        <div className="flex flex-col gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleExportCsv}
            disabled={!overview}
            className="justify-start text-muted-foreground hover:text-foreground"
          >
            <Download data-icon="inline-start" aria-hidden="true" />
            Export CSV
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setAdminToken(null);
              setOverview(null);
            }}
            className="justify-start text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <LogOut data-icon="inline-start" aria-hidden="true" />
            Lock console
          </Button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        {/* Mobile Back & Section Tabs */}
        <div className="flex flex-col gap-3 lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={onBackHome}
              className="text-muted-foreground"
            >
              <ArrowLeft data-icon="inline-start" aria-hidden="true" />
              Back
            </Button>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCsv}
                disabled={!overview}
              >
                <Download data-icon="inline-start" aria-hidden="true" />
                Export
              </Button>
              <Button
                variant="outline-destructive"
                size="sm"
                onClick={() => {
                  setAdminToken(null);
                  setOverview(null);
                }}
              >
                <LogOut data-icon="inline-start" aria-hidden="true" />
                Lock
              </Button>
            </div>
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as AdminTab)}
            className="w-full"
          >
            <div className="overflow-x-auto pb-1">
              <TabsList>
                {navItems.map((item) => (
                  <TabsTrigger key={item.id} value={item.id}>
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>
        </div>

        {/* Workspace Header with Breadcrumb & Primary Actions */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>Admin</span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-foreground">{currentMeta.label}</span>
            </div>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-foreground">
              {currentMeta.title}
            </h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {currentMeta.description}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              disabled={loadingOverview || loadingAccounts}
              onClick={() => {
                void refreshOverview(adminToken);
                if (isFirebaseGoogleAdmin()) {
                  void refreshRegisteredAccounts();
                  if (activeTab === 'rooms') void refreshFirestoreRooms();
                }
              }}
            >
              <RefreshCw
                data-icon="inline-start"
                className={loadingOverview || loadingAccounts ? 'animate-spin' : undefined}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
        </header>

        <Separator />

        {/* Notification Alert */}
        {bannerMessage && (
          <Alert variant={bannerMessage.kind === 'err' ? 'destructive' : 'positive'}>
            {bannerMessage.kind === 'err' ? (
              <AlertCircle aria-hidden="true" />
            ) : (
              <CheckCircle2 aria-hidden="true" />
            )}
            <div className="col-start-2 flex items-center justify-between gap-4">
              <AlertDescription className="opacity-100">{bannerMessage.text}</AlertDescription>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => setBannerMessage(null)}
                aria-label="Dismiss notification"
                className="shrink-0"
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          </Alert>
        )}

        {/* Active Tab Content */}
        {activeTab === 'overview' && (
          overview ? (
            <AdminOverviewTab overview={overview} onSelectTab={setActiveTab} />
          ) : (
            <div className="flex flex-col gap-5">
              <Skeleton className="h-28 w-full rounded-xl" />
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <Skeleton className="h-72 rounded-xl lg:col-span-7" />
                <Skeleton className="h-72 rounded-xl lg:col-span-5" />
              </div>
            </div>
          )
        )}

        {activeTab === 'accounts' && (
          <AdminAccountsTab
            googleAdminConnected={googleAdminConnected}
            googleAuthBusy={googleAuthBusy}
            loadingAccounts={loadingAccounts}
            accounts={registeredAccounts}
            studentFilter={studentFilter}
            studentSearch={studentSearch}
            rowBusyZprn={rowBusyZprn}
            onConnectGoogleAdmin={handleConnectGoogleAdmin}
            onReloadAccounts={refreshRegisteredAccounts}
            onFilterChange={setStudentFilter}
            onSearchChange={setStudentSearch}
            onUpdateAccount={handleUpdateAccount}
            onBanAccount={handleBanAccount}
            onUnbanAccount={handleUnbanAccount}
            onDeleteAccount={handleDeleteAccount}
          />
        )}

        {activeTab === 'requests' && overview && (
          <AdminRequestsTab
            requests={overview.profileRequests}
            noteDrafts={requestNoteDrafts}
            editDrafts={requestEditDrafts}
            busyId={requestBusyId}
            onNoteDraftChange={(id, value) =>
              setRequestNoteDrafts((prev) => ({ ...prev, [id]: value }))
            }
            onEditDraftChange={(id, next) =>
              setRequestEditDrafts((prev) => ({ ...prev, [id]: next }))
            }
            onResolve={handleResolveProfileRequest}
            onDelete={handleDeleteProfileRequest}
          />
        )}

        {activeTab === 'feedback' && overview && (
          <AdminFeedbackTab
            items={overview.feedback}
            noteDrafts={noteDrafts}
            busyId={feedbackBusyId}
            onNoteDraftChange={(id, value) =>
              setNoteDrafts((prev) => ({ ...prev, [id]: value }))
            }
            onSaveNote={handleSaveFeedbackNote}
            onUpdateStatus={handleUpdateFeedback}
            onDelete={handleDeleteFeedback}
          />
        )}

        {activeTab === 'activity' && overview && (
          <AdminActivityTab
            recentVisits={overview.recentVisits}
            accountEvents={overview.accountEvents}
            onClearVisits={handleClearVisits}
          />
        )}

        {activeTab === 'registry' && adminToken && (
          <AdminRegistryTab
            adminToken={adminToken}
            googleAdminConnected={googleAdminConnected}
            googleAuthBusy={googleAuthBusy}
            onConnectGoogleAdmin={handleConnectGoogleAdmin}
            onBanner={(kind, text) => setBannerMessage({ kind, text })}
          />
        )}

        {activeTab === 'rooms' && (
          <AdminRoomsTab
            googleAdminConnected={googleAdminConnected}
            googleAuthBusy={googleAuthBusy}
            loadingRooms={loadingRooms}
            rooms={firestoreRooms}
            roomBusyCode={roomBusyCode}
            onConnectGoogleAdmin={handleConnectGoogleAdmin}
            onReloadRooms={refreshFirestoreRooms}
            onExpireRoom={handleExpireRoom}
            onDeleteRoom={handleDeleteRoom}
          />
        )}

        {activeTab === 'settings' && adminToken && (
          <AdminSettingsTab
            adminToken={adminToken}
            settings={adminSettings}
            googleAdminConnected={googleAdminConnected}
            onSettingsUpdated={(next) => setAdminSettings(next)}
            onGoogleAdminStatusChanged={(connected) => setGoogleAdminConnected(connected)}
            onBanner={(kind, text) => setBannerMessage({ kind, text })}
          />
        )}
      </div>
    </main>
  );
}
