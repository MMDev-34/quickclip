import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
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
  Shield,
  Users,
  X,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/src/components/ui/alert';
import { Button } from '@/src/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/src/components/ui/card';
import { Separator } from '@/src/components/ui/separator';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Spinner } from '@/src/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { cn } from '@/src/lib/utils';
import {
  adminFetchSettings,
  fetchAdminAuthState,
  loginAdminApi,
} from '../api';
import {
  ADMIN_GOOGLE_EMAIL,
  adminClearClientErrorsInFirestore,
  adminClearSiteVisitsInFirestore,
  adminDeleteClientErrorInFirestore,
  adminDeleteFeedbackInFirestore,
  adminDeleteProfileRequestInFirestore,
  adminDeleteRegisteredAccountInFirestore,
  adminExpireRoomInFirestore,
  adminResolveProfileRequestInFirestore,
  adminUpdateClientErrorStatusInFirestore,
  adminUpdateFeedbackInFirestore,
  adminUpdateRegisteredAccountInFirestore,
  fetchAdminOverviewFromFirestore,
  fetchRegisteredAccountsForAdmin,
  fetchRoomLogsForAdmin,
  isFirebaseGoogleAdmin,
  mirrorBanToFirestore,
  mirrorUnbanFromFirestore,
  recordAccountEventInFirestore,
  setActiveAdminGoogleEmail,
  signInFirebaseAdminWithGoogle,
  upsertRegistryStudent,
} from '../services/firestoreAdmin';
import type {
  AdminOverviewData,
  AdminRegisteredAccount,
  AdminSettingsData,
  ClientErrorStatus,
  FeedbackItem,
  FeedbackStatus,
  ProfileChangeRequestItem,
  RoomLogEntry,
} from '../types';
import { AdminAccountsTab } from './admin/AdminAccountsTab';
import { AdminActivityTab } from './admin/AdminActivityTab';
import { AdminAuthGate } from './admin/AdminAuthGate';
import { AdminErrorsTab } from './admin/AdminErrorsTab';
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
  errors: {
    label: 'Errors',
    title: 'Captured client errors',
    description: 'Inspect technical errors captured from the user-facing site while users see a safe generic message.',
  },
  activity: {
    label: 'Visits & Audit',
    title: 'Visits & audit log',
    description: 'Inspect recent website route visits and account lifecycle events.',
  },
  rooms: {
    label: 'Live Rooms',
    title: 'Live rooms & logs',
    description: 'View logs of live and expired rooms and force-expire active rooms. Expired rooms are deleted automatically.',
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
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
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

  // Client errors state
  const [errorBusyId, setErrorBusyId] = useState<string | null>(null);
  const [clearingErrors, setClearingErrors] = useState(false);

  // Firestore Google Admin rooms moderation state
  const [googleAdminConnected, setGoogleAdminConnected] = useState(() => isFirebaseGoogleAdmin());
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [firestoreRooms, setFirestoreRooms] = useState<RoomLogEntry[]>([]);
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

  async function refreshOverview() {
    if (!isFirebaseGoogleAdmin()) {
      setGoogleAdminConnected(false);
      return;
    }
    setGoogleAdminConnected(true);
    setLoadingOverview(true);
    try {
      const data = await fetchAdminOverviewFromFirestore();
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
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to load Firestore admin overview.',
      });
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
      const rooms = await fetchRoomLogsForAdmin();
      setFirestoreRooms(rooms);
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not load room logs.',
      });
    } finally {
      setLoadingRooms(false);
    }
  }

  useEffect(() => {
    if (!adminToken) return;
    adminFetchSettings(adminToken)
      .then((data) => {
        setAdminSettings(data);
        setActiveAdminGoogleEmail(data.adminEmail);
        const connected = isFirebaseGoogleAdmin(data.adminEmail);
        setGoogleAdminConnected(connected);
        if (connected) {
          void Promise.all([refreshOverview(), refreshRegisteredAccounts()]);
        }
      })
      .catch(() => {
        if (isFirebaseGoogleAdmin()) {
          setGoogleAdminConnected(true);
          void Promise.all([refreshOverview(), refreshRegisteredAccounts()]);
        }
      });
  }, [adminToken]);

  useEffect(() => {
    if (!adminToken || !isFirebaseGoogleAdmin()) return;
    if (activeTab === 'rooms') {
      void refreshFirestoreRooms();
    } else if (activeTab === 'accounts') {
      void refreshRegisteredAccounts();
    } else if (
      activeTab === 'overview' ||
      activeTab === 'requests' ||
      activeTab === 'feedback' ||
      activeTab === 'errors' ||
      activeTab === 'activity'
    ) {
      void refreshOverview();
    }
  }, [adminToken, activeTab]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);

    if (authMode === 'unclaimed') {
      setAuthError('Admin passcode is not configured on the server.');
      return;
    }

    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setAuthError('Enter a valid admin email address.');
      return;
    }
    if (!passwordInput) {
      setAuthError('Enter the admin passcode.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await loginAdminApi(cleanEmail, passwordInput);
      setPasswordInput('');
      setAdminToken(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid admin email or passcode.');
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
        recordAccountEventInFirestore({
          eventType: 'account_updated',
          zprn: account.zprn,
          studentName: payload.fullName,
          detail: `Updated profile (${payload.department} · ${payload.year})`,
          actor: 'admin',
        }),
      ]);
      setBannerMessage({
        kind: 'ok',
        text: `Updated ${account.zprn} (${payload.fullName} · ${payload.department} · ${payload.year}).`,
      });
      await Promise.all([refreshOverview(), refreshRegisteredAccounts()]);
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
    if (!isFirebaseGoogleAdmin()) {
      setBannerMessage({ kind: 'err', text: 'Connect Google admin access first to ban accounts.' });
      return false;
    }
    const reason = reasonInput.trim() || 'Suspended by administrator';
    setRowBusyZprn(zprn);
    setBannerMessage(null);
    try {
      await mirrorBanToFirestore(zprn, reason);
      await recordAccountEventInFirestore({
        eventType: 'account_banned',
        zprn,
        detail: `Suspended account: ${reason}`,
        actor: 'admin',
      });
      setBannerMessage({ kind: 'ok', text: `Suspended ${zprn}. Login is now blocked.` });
      await Promise.all([refreshOverview(), refreshRegisteredAccounts()]);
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
    if (!isFirebaseGoogleAdmin()) {
      setBannerMessage({ kind: 'err', text: 'Connect Google admin access first to unban accounts.' });
      return;
    }
    setRowBusyZprn(zprn);
    setBannerMessage(null);
    try {
      await mirrorUnbanFromFirestore(zprn);
      await recordAccountEventInFirestore({
        eventType: 'account_unbanned',
        zprn,
        detail: 'Lifted account suspension',
        actor: 'admin',
      });
      setBannerMessage({ kind: 'ok', text: `Lifted suspension for ${zprn}.` });
      await Promise.all([refreshOverview(), refreshRegisteredAccounts()]);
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
      await recordAccountEventInFirestore({
        eventType: 'account_deleted',
        zprn: account.zprn,
        studentName: account.fullName,
        detail: `Removed portal registration (${account.email})`,
        actor: 'admin',
      });
      setBannerMessage({
        kind: 'ok',
        text: `Removed portal registration for ${account.zprn} (${account.email}).`,
      });
      await Promise.all([refreshOverview(), refreshRegisteredAccounts()]);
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
    if (!isFirebaseGoogleAdmin()) {
      setBannerMessage({
        kind: 'err',
        text: 'Connect Google admin access first to resolve profile change requests.',
      });
      return;
    }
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
          recordAccountEventInFirestore({
            eventType: 'account_updated',
            zprn: req.zprn,
            studentName: targetFullName || targetFirst,
            detail: `Approved profile change (${targetDept} · ${targetYear})`,
            actor: 'admin',
          }),
        ]);
      }

      await adminResolveProfileRequestInFirestore(req.id, {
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
            ? `Approved and applied profile changes for ${req.zprn} (${targetFullName || targetFirst}).`
            : `Rejected profile change request for ${req.zprn}.`,
      });
      await Promise.all([refreshOverview(), refreshRegisteredAccounts()]);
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
      await adminDeleteProfileRequestInFirestore(id);
      await refreshOverview();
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
      await adminUpdateFeedbackInFirestore(item.id, {
        status: nextStatus,
        adminNote: noteDrafts[item.id] ?? item.adminNote,
      });
      await refreshOverview();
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
      await adminUpdateFeedbackInFirestore(item.id, {
        adminNote: noteDrafts[item.id] ?? '',
      });
      setBannerMessage({ kind: 'ok', text: 'Saved admin note.' });
      await refreshOverview();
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
      await adminDeleteFeedbackInFirestore(id);
      await refreshOverview();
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
      await adminClearSiteVisitsInFirestore();
      setBannerMessage({ kind: 'ok', text: 'Cleared visit log entries.' });
      await refreshOverview();
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear visit logs.',
      });
    }
  }

  async function handleUpdateClientErrorStatus(id: string, nextStatus: ClientErrorStatus) {
    if (!adminToken) return;
    setErrorBusyId(id);
    try {
      await adminUpdateClientErrorStatusInFirestore(id, nextStatus);
      await refreshOverview();
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update error status.',
      });
    } finally {
      setErrorBusyId(null);
    }
  }

  async function handleDeleteClientError(id: string) {
    if (!adminToken) return;
    setErrorBusyId(id);
    try {
      await adminDeleteClientErrorInFirestore(id);
      await refreshOverview();
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete error log.',
      });
    } finally {
      setErrorBusyId(null);
    }
  }

  async function handleClearClientErrors() {
    if (!adminToken) return;
    setClearingErrors(true);
    try {
      await adminClearClientErrorsInFirestore();
      setBannerMessage({ kind: 'ok', text: 'Cleared all captured error logs.' });
      await refreshOverview();
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear error logs.',
      });
    } finally {
      setClearingErrors(false);
    }
  }

  async function handleConnectGoogleAdmin() {
    setGoogleAuthBusy(true);
    setBannerMessage(null);
    try {
      await signInFirebaseAdminWithGoogle(adminSettings?.adminEmail);
      setGoogleAdminConnected(true);
      await Promise.all([
        refreshOverview(),
        refreshRegisteredAccounts(),
        refreshFirestoreRooms(),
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

  async function handleExpireRoom(room: RoomLogEntry) {
    setRoomBusyCode(room.code);
    try {
      await adminExpireRoomInFirestore(room.code, room);
      await refreshFirestoreRooms();
    } catch (err) {
      setBannerMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to force-expire room.',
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
        emailInput={emailInput}
        passwordInput={passwordInput}
        showPassword={showPassword}
        authBusy={authBusy}
        authError={authError}
        onEmailChange={setEmailInput}
        onPasswordChange={setPasswordInput}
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
    {
      id: 'errors',
      label: 'Errors',
      icon: AlertTriangle,
      count: overview?.summary.unresolvedErrors,
      highlight: (overview?.summary.unresolvedErrors ?? 0) > 0,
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
                if (isFirebaseGoogleAdmin()) {
                  void refreshOverview();
                  void refreshRegisteredAccounts();
                  if (activeTab === 'rooms') void refreshFirestoreRooms();
                } else {
                  void handleConnectGoogleAdmin();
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
        {!googleAdminConnected &&
          (activeTab === 'overview' ||
            activeTab === 'requests' ||
            activeTab === 'feedback' ||
            activeTab === 'errors' ||
            activeTab === 'activity') && (
            <Card>
              <CardHeader>
                <CardTitle>Connect Google Admin to view Firestore data</CardTitle>
                <CardDescription>
                  All admin logs, visits, feedback, and profile change requests are stored in
                  Firebase Firestore.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <Alert variant="info">
                  <Shield aria-hidden="true" />
                  <AlertTitle>Firebase Google sign-in required</AlertTitle>
                  <AlertDescription>
                    Sign in with your designated admin Google account (
                    {adminSettings?.adminEmail || ADMIN_GOOGLE_EMAIL}) to load and manage Firestore
                    records.
                  </AlertDescription>
                </Alert>
                <div>
                  <Button
                    size="sm"
                    disabled={googleAuthBusy}
                    onClick={() => void handleConnectGoogleAdmin()}
                  >
                    {googleAuthBusy ? (
                      <>
                        <Spinner data-icon="inline-start" />
                        Connecting...
                      </>
                    ) : (
                      <>
                        <Shield data-icon="inline-start" aria-hidden="true" />
                        Connect Google Admin
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

        {activeTab === 'overview' && googleAdminConnected && (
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

        {activeTab === 'requests' && googleAdminConnected && overview && (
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

        {activeTab === 'feedback' && googleAdminConnected && overview && (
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

        {activeTab === 'errors' && googleAdminConnected && (
          overview ? (
            <AdminErrorsTab
              items={overview.clientErrors}
              busyId={errorBusyId}
              clearing={clearingErrors}
              onUpdateStatus={handleUpdateClientErrorStatus}
              onDelete={handleDeleteClientError}
              onClearAll={handleClearClientErrors}
            />
          ) : (
            <Skeleton className="h-72 w-full rounded-xl" />
          )
        )}

        {activeTab === 'activity' && googleAdminConnected && overview && (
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
