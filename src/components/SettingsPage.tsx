import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Eye,
  EyeOff,
  FileEdit,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import {
  sendSettingsEmailOtp,
  sendSettingsPinOtp,
  verifySettingsEmailOtp,
  verifySettingsPinOtp,
} from '../api';
import { getStudentFullName } from '../lib/nameFormat';
import { captureUserError, handleUserActionError } from '../services/errorReporter';
import {
  checkFirestoreBanned,
  fetchMyProfileChangeRequestsFromFirestore,
  lookupStudentInFirestoreRegistry,
  submitProfileChangeRequestToFirestore,
} from '../services/firestoreAdmin';
import { getStudentAccountMeta } from '../services/firestoreRooms';
import { StudentIdCard } from './StudentIdCard';
import type { ProfileChangeRequestItem, StudentRecord } from '../types';

interface SettingsPageProps {
  student: StudentRecord;
  onEnsureSessionToken: () => Promise<string>;
  onEmailUpdated: (verifiedEmail: string) => Promise<void>;
  onPinReset: (
    newPin: string,
    recovery: { recoverySalt: string; recoveryHash: string; recoveryProof?: string }
  ) => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  onBackHome: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const BRANCH_OPTIONS = [
  'AIDS',
  'AIML',
  'CIVIL',
  'COMPUTER',
  'E&C',
  'E&TC',
  'ELECTRICAL',
  'IT',
  'MECHANICAL',
  'R&A',
] as const;

const YEAR_OPTIONS = [
  '1st Year (F.Y. B.Tech)',
  '2nd Year (S.Y. B.Tech)',
  '3rd Year (T.Y. B.Tech)',
  '4th Year (B.Tech)',
] as const;

type EmailEditStep = 'idle' | 'input' | 'otp';
type PinResetStep = 'idle' | 'pin' | 'otp';

function formatRequestTime(ts: number): string {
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

function maskEmailClient(email: string): string {
  const [local, domain] = email.trim().split('@');
  if (!local || !domain) return email;
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}***@${domain}`;
}

const INPUT_CLASS =
  'h-10 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-[13px] text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:bg-[var(--qc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20 transition-colors duration-150';

const OTP_INPUT_CLASS =
  'h-11 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-center font-mono text-base font-semibold tracking-[0.35em] text-[var(--qc-fg)] placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:bg-[var(--qc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20 transition-colors duration-150 tabular-nums';

const BTN_SECONDARY_CLASS =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer';

const BTN_PRIMARY_CLASS =
  'qc-btn-accent inline-flex h-9 items-center justify-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40';

export function SettingsPage({
  student,
  onEnsureSessionToken,
  onEmailUpdated,
  onPinReset,
  onDeleteAccount,
  onBackHome,
}: SettingsPageProps) {
  // Email OTP edit state
  const [emailStep, setEmailStep] = useState<EmailEditStep>('idle');
  const [newEmail, setNewEmail] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [emailMaskedTarget, setEmailMaskedTarget] = useState('');
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSuccess, setEmailSuccess] = useState<string | null>(null);

  // PIN Reset via Email OTP state
  const [pinStep, setPinStep] = useState<PinResetStep>('idle');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [pinOtp, setPinOtp] = useState('');
  const [pinMaskedTarget, setPinMaskedTarget] = useState('');
  const [pinCooldown, setPinCooldown] = useState(0);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  // Delete account state
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Profile change request state (Name, Branch, Year)
  const [requestOpen, setRequestOpen] = useState(false);
  const [reqFirstName, setReqFirstName] = useState('');
  const [reqMiddleName, setReqMiddleName] = useState('');
  const [reqSurname, setReqSurname] = useState('');
  const [reqBranch, setReqBranch] = useState('');
  const [reqYear, setReqYear] = useState('');
  const [reqReason, setReqReason] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);
  const [reqError, setReqError] = useState<string | null>(null);
  const [reqSuccess, setReqSuccess] = useState<string | null>(null);
  const [myRequests, setMyRequests] = useState<ProfileChangeRequestItem[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [dismissedRequestIds, setDismissedRequestIds] = useState<string[]>([]);

  const dismissedStorageKey = `qc-dismissed-requests:${student.zprn.toUpperCase()}`;

  const currentParts = student.fullName.trim().split(/\s+/).filter(Boolean);
  const currentFirst = student.firstName?.trim() || currentParts[0] || '';
  const currentMiddle =
    typeof student.middleName === 'string'
      ? student.middleName.trim()
      : currentParts.length >= 3
      ? currentParts.slice(1, -1).join(' ')
      : '';
  const currentSurname =
    typeof student.surname === 'string'
      ? student.surname.trim()
      : currentParts.length >= 2
      ? currentParts[currentParts.length - 1]
      : '';
  const currentFullName = getStudentFullName(student);
  const currentEmail = student.email?.trim().toLowerCase() || '';
  const hasLinkedEmail = Boolean(currentEmail);
  const anyActionBusy = emailBusy || pinBusy || deleting;

  useEffect(() => {
    setReqFirstName(currentFirst);
    setReqMiddleName(currentMiddle);
    setReqSurname(currentSurname);
    setReqBranch(student.department || '');
    setReqYear(student.year || '');
    setReqReason('');
    setReqError(null);
  }, [student, currentFirst, currentMiddle, currentSurname]);

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setEmailCooldown((sec) => (sec > 1 ? sec - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [emailCooldown]);

  useEffect(() => {
    if (pinCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setPinCooldown((sec) => (sec > 1 ? sec - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pinCooldown]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(dismissedStorageKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      setDismissedRequestIds(
        Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
      );
    } catch {
      setDismissedRequestIds([]);
    }
  }, [dismissedStorageKey]);

  function handleDismissRequest(id: string) {
    setDismissedRequestIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      try {
        localStorage.setItem(dismissedStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota failures
      }
      return next;
    });
  }

  useEffect(() => {
    let cancelled = false;
    setLoadingRequests(true);
    fetchMyProfileChangeRequestsFromFirestore()
      .then((items) => {
        if (!cancelled) setMyRequests(items);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingRequests(false);
      });
    return () => {
      cancelled = true;
    };
  }, [student.zprn]);

  const visibleRequests = myRequests.filter((r) => !dismissedRequestIds.includes(r.id));

  function scrollToSection(id: string) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // --- Email OTP Change Handlers ---

  function openEmailEditor() {
    setEmailStep('input');
    setNewEmail(currentEmail);
    setEmailOtp('');
    setEmailMaskedTarget('');
    setEmailError(null);
    setEmailSuccess(null);
  }

  function closeEmailEditor() {
    setEmailStep('idle');
    setEmailOtp('');
    setEmailError(null);
  }

  async function requestEmailOtpCode(targetEmail: string) {
    setEmailBusy(true);
    setEmailError(null);
    setEmailSuccess(null);
    try {
      const token = await onEnsureSessionToken();
      const res = await sendSettingsEmailOtp(token, targetEmail, currentFirst);
      setEmailMaskedTarget(res.maskedEmail);
      setEmailCooldown(res.cooldownSec || 30);
      setEmailOtp('');
      setEmailStep('otp');
    } catch (err) {
      setEmailError(
        handleUserActionError(err, 'Settings send email OTP', { allowHttp4xx: true })
      );
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleEmailSendSubmit(e: FormEvent) {
    e.preventDefault();
    if (emailBusy) return;
    const cleaned = newEmail.trim().toLowerCase();
    if (!cleaned || cleaned.length > 120 || !EMAIL_PATTERN.test(cleaned)) {
      setEmailError('Enter a valid email address.');
      return;
    }
    if (currentEmail && cleaned === currentEmail) {
      setEmailError('Enter a different email address than the one currently linked.');
      return;
    }
    await requestEmailOtpCode(cleaned);
  }

  async function handleEmailVerifySubmit(e: FormEvent) {
    e.preventDefault();
    if (emailBusy) return;
    const cleanedEmail = newEmail.trim().toLowerCase();
    const cleanedOtp = emailOtp.replace(/\D/g, '').slice(0, 6);
    if (!/^\d{6}$/.test(cleanedOtp)) {
      setEmailError('Enter the 6-digit code sent to your email.');
      return;
    }
    setEmailBusy(true);
    setEmailError(null);
    setEmailSuccess(null);
    try {
      const token = await onEnsureSessionToken();
      const verified = await verifySettingsEmailOtp(token, {
        email: cleanedEmail,
        otp: cleanedOtp,
      });
      await onEmailUpdated(verified.email);
      setEmailStep('idle');
      setEmailOtp('');
      setEmailCooldown(0);
      setEmailSuccess(`Email updated to ${verified.email}.`);
    } catch (err) {
      setEmailError(
        handleUserActionError(err, 'Settings verify email OTP', { allowHttp4xx: true })
      );
    } finally {
      setEmailBusy(false);
    }
  }

  // --- PIN Reset via Email OTP Handlers ---

  function openPinReset() {
    setPinStep('pin');
    setNewPin('');
    setConfirmPin('');
    setShowPin(false);
    setPinOtp('');
    setPinMaskedTarget('');
    setPinError(null);
    setPinSuccess(null);
  }

  function closePinReset() {
    setPinStep('idle');
    setNewPin('');
    setConfirmPin('');
    setPinOtp('');
    setPinError(null);
  }

  async function requestPinResetOtp() {
    if (!hasLinkedEmail) {
      setPinError('Link and verify an email address above first.');
      return;
    }
    setPinBusy(true);
    setPinError(null);
    setPinSuccess(null);
    try {
      const token = await onEnsureSessionToken();
      const res = await sendSettingsPinOtp(token, currentEmail, currentFirst);
      setPinMaskedTarget(res.maskedEmail);
      setPinCooldown(res.cooldownSec || 30);
      setPinOtp('');
      setPinStep('otp');
    } catch (err) {
      setPinError(
        handleUserActionError(err, 'Settings send PIN reset OTP', { allowHttp4xx: true })
      );
    } finally {
      setPinBusy(false);
    }
  }

  async function handlePinSendOtpSubmit(e: FormEvent) {
    e.preventDefault();
    if (pinBusy) return;
    if (!/^\d{6}$/.test(newPin)) {
      setPinError('New PIN must be exactly 6 numeric digits.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('New PIN and confirmation do not match.');
      return;
    }
    await requestPinResetOtp();
  }

  async function handlePinVerifySubmit(e: FormEvent) {
    e.preventDefault();
    if (pinBusy) return;
    const cleanedOtp = pinOtp.replace(/\D/g, '').slice(0, 6);
    if (!/^\d{6}$/.test(cleanedOtp)) {
      setPinError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    if (!/^\d{6}$/.test(newPin) || newPin !== confirmPin) {
      setPinError('Your new PIN entries no longer match. Go back and re-enter them.');
      return;
    }
    setPinBusy(true);
    setPinError(null);
    setPinSuccess(null);
    try {
      const token = await onEnsureSessionToken();
      const meta = await getStudentAccountMeta(student.zprn).catch(() => null);
      const verified = await verifySettingsPinOtp(token, {
        email: currentEmail,
        otp: cleanedOtp,
        ...(meta?.recoverySalt ? { recoverySalt: meta.recoverySalt } : {}),
        middleName: currentMiddle,
        department: student.department,
      });
      await onPinReset(newPin, {
        recoverySalt: verified.recoverySalt,
        recoveryHash: verified.recoveryHash,
        recoveryProof: verified.recoveryProof,
      });
      setPinStep('idle');
      setNewPin('');
      setConfirmPin('');
      setPinOtp('');
      setPinCooldown(0);
      setPinSuccess('Your 6-digit PIN has been reset.');
    } catch (err) {
      setPinError(
        handleUserActionError(err, 'Settings reset PIN', { allowHttp4xx: true })
      );
    } finally {
      setPinBusy(false);
    }
  }

  // --- Locked Identity Change Request ---

  async function handleRequestSubmit(e: FormEvent) {
    e.preventDefault();
    if (submittingReq) return;
    setReqError(null);
    setReqSuccess(null);

    const firstName = reqFirstName.trim();
    const middleName = reqMiddleName.trim();
    const surname = reqSurname.trim();
    const department = reqBranch.trim();
    const year = reqYear.trim();

    if (!firstName || !surname) {
      setReqError('First name and surname cannot be empty.');
      return;
    }
    if (department.length < 2 || year.length < 2) {
      setReqError('Branch and year are required.');
      return;
    }

    setSubmittingReq(true);
    try {
      const [fsEntry, fsBanReason] = await Promise.all([
        lookupStudentInFirestoreRegistry(student.zprn),
        checkFirestoreBanned(student.zprn),
      ]);

      if (fsBanReason) {
        setReqError(`Account ${student.zprn} is suspended (${fsBanReason}).`);
        return;
      }

      const authFirst = fsEntry?.firstName?.trim() || currentFirst;
      const authMiddle = fsEntry ? fsEntry.middleName.trim() : currentMiddle;
      const authSurname = fsEntry?.surname?.trim() || currentSurname;
      const authDept = fsEntry?.department?.trim() || student.department;
      const authYear = fsEntry?.year?.trim() || student.year;
      const authFullName =
        fsEntry?.fullName?.trim() ||
        [authFirst, authMiddle, authSurname].filter(Boolean).join(' ') ||
        currentFullName;

      if (
        firstName === authFirst &&
        middleName === authMiddle &&
        surname === authSurname &&
        department === authDept &&
        year === authYear
      ) {
        setReqError('Change at least your name, branch, or year before submitting a request.');
        return;
      }

      const created = await submitProfileChangeRequestToFirestore({
        zprn: student.zprn,
        currentName: authFullName,
        currentDepartment: authDept,
        currentYear: authYear,
        requestedFirstName: firstName,
        requestedMiddleName: middleName,
        requestedSurname: surname,
        requestedDepartment: department,
        requestedYear: year,
        reason: reqReason.trim(),
      });

      setMyRequests((prev) => [created, ...prev]);
      setReqReason('');
      setRequestOpen(false);
      setReqSuccess('Change request sent to the admin panel.');
    } catch (err) {
      setReqError(captureUserError(err, 'Submit profile change request', 'action'));
    } finally {
      setSubmittingReq(false);
    }
  }

  async function handleDeleteConfirm() {
    if (deleting || emailBusy || pinBusy) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteAccount();
    } catch (err) {
      setDeleteError(captureUserError(err, 'Delete student account', 'action'));
      setDeleting(false);
    }
  }

  const branchChoices = Array.from(
    new Set([student.department, ...BRANCH_OPTIONS].filter(Boolean))
  );
  const yearChoices = Array.from(
    new Set([student.year, ...YEAR_OPTIONS].filter(Boolean))
  );

  return (
    <main className="mx-auto max-w-[1080px] px-4 py-7 sm:px-6 lg:py-9">
      {/* Page Header */}
      <header className="qc-enter border-b border-[var(--qc-border)] pb-5">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          <span>Back to home</span>
        </button>

        <h1 className="mt-2.5 font-display text-[clamp(1.6rem,2.5vw,2.05rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-[var(--qc-fg)]">
          Account settings
        </h1>

        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--qc-fg-muted)]">
          <span className="font-mono font-medium text-[var(--qc-accent)] tabular-nums">
            {student.zprn}
          </span>
          <span aria-hidden="true">·</span>
          <span>{student.department || 'Student'}</span>
          <span aria-hidden="true">·</span>
          <span>{student.year || 'Student'}</span>
        </p>
      </header>

      {/* Main Layout */}
      <div className="qc-enter qc-enter-delay-1 mt-7 grid grid-cols-1 items-start gap-6 lg:grid-cols-[268px_minmax(0,1fr)] lg:gap-8">
        {/* Left Sticky Sidebar */}
        <aside className="space-y-4 lg:sticky lg:top-20">
          <StudentIdCard student={student} emailLinked={hasLinkedEmail} />

          <nav aria-label="Settings sections" className="hidden lg:block">
            <ul className="space-y-0.5 text-xs">
              {[
                { id: 'settings-identity', label: 'College identity', icon: Lock },
                { id: 'settings-email-card', label: 'Email address', icon: Mail },
                { id: 'settings-pin-card', label: 'Security PIN', icon: KeyRound },
                { id: 'settings-danger', label: 'Delete account', icon: Trash2 },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => scrollToSection(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-left font-medium transition-colors cursor-pointer ${
                        item.id === 'settings-danger'
                          ? 'text-[var(--qc-fg-muted)] hover:bg-[var(--qc-danger)]/8 hover:text-[var(--qc-danger)]'
                          : 'text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>

        {/* Right Column: Uniform Cards */}
        <div className="space-y-5">
          {/* Card 1: Locked College Identity */}
          <section
            id="settings-identity"
            className="qc-card scroll-mt-20 rounded-xl p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-col gap-3 border-b border-[var(--qc-border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 shrink-0 text-[var(--qc-fg-muted)]" strokeWidth={1.7} aria-hidden="true" />
                  <h2 className="font-display text-sm font-semibold text-[var(--qc-fg)]">
                    College identity
                  </h2>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--qc-fg-muted)]">
                  Synced from the college registry. Submit a request if any detail needs correcting.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setRequestOpen((v) => !v);
                  setReqError(null);
                  setReqSuccess(null);
                }}
                className={`${BTN_SECONDARY_CLASS} self-start sm:self-center`}
              >
                {requestOpen ? (
                  <>
                    <X className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                    <span>Close</span>
                  </>
                ) : (
                  <>
                    <FileEdit className="h-3.5 w-3.5 text-[var(--qc-accent)]" strokeWidth={1.7} aria-hidden="true" />
                    <span>Request change</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col justify-center rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/55 px-3.5 py-3">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  Full name
                </p>
                <p className="mt-1 text-[13px] font-medium text-[var(--qc-fg)] break-words">
                  {currentFullName}
                </p>
              </div>

              <div className="flex flex-col justify-center rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/55 px-3.5 py-3">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  ZPRN
                </p>
                <p className="mt-1 font-mono text-[13px] font-medium text-[var(--qc-fg)] tabular-nums">
                  {student.zprn}
                </p>
              </div>

              <div className="flex flex-col justify-center rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/55 px-3.5 py-3">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  Branch
                </p>
                <p className="mt-1 text-[13px] font-medium text-[var(--qc-fg)]">
                  {student.department || '—'}
                </p>
              </div>

              <div className="flex flex-col justify-center rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/55 px-3.5 py-3">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  Academic year
                </p>
                <p className="mt-1 text-[13px] font-medium text-[var(--qc-fg)]">
                  {student.year || '—'}
                </p>
              </div>
            </div>

            {reqSuccess && (
              <div className="flex items-center gap-2 rounded-[8px] border border-[var(--qc-positive)]/30 bg-[var(--qc-positive)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-positive)]">
                <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{reqSuccess}</span>
              </div>
            )}

            {requestOpen && (
              <form
                onSubmit={handleRequestSubmit}
                className="qc-enter space-y-4 rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-raised)]/35 p-4 sm:p-5"
              >
                <div>
                  <h3 className="font-display text-sm font-medium text-[var(--qc-fg)]">
                    Request identity update
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--qc-fg-muted)]">
                    An admin will review and apply your requested changes.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="req-first-name"
                      className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                    >
                      First name
                    </label>
                    <input
                      id="req-first-name"
                      type="text"
                      required
                      maxLength={40}
                      value={reqFirstName}
                      onChange={(e) => setReqFirstName(e.target.value)}
                      className={`mt-1.5 ${INPUT_CLASS}`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="req-middle-name"
                      className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                    >
                      Middle name
                    </label>
                    <input
                      id="req-middle-name"
                      type="text"
                      maxLength={40}
                      value={reqMiddleName}
                      onChange={(e) => setReqMiddleName(e.target.value)}
                      placeholder="Optional"
                      className={`mt-1.5 ${INPUT_CLASS}`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="req-surname"
                      className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                    >
                      Surname
                    </label>
                    <input
                      id="req-surname"
                      type="text"
                      required
                      maxLength={40}
                      value={reqSurname}
                      onChange={(e) => setReqSurname(e.target.value)}
                      className={`mt-1.5 ${INPUT_CLASS}`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="req-branch"
                      className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                    >
                      Branch / Department
                    </label>
                    <select
                      id="req-branch"
                      value={branchChoices.includes(reqBranch) ? reqBranch : '__custom__'}
                      onChange={(e) => {
                        setReqBranch(e.target.value === '__custom__' ? '' : e.target.value);
                      }}
                      className={`mt-1.5 ${INPUT_CLASS}`}
                    >
                      {branchChoices.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                      <option value="__custom__">Other branch...</option>
                    </select>
                    {!branchChoices.includes(reqBranch) && (
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={reqBranch}
                        onChange={(e) => setReqBranch(e.target.value)}
                        placeholder="Enter branch name"
                        className={`mt-2 ${INPUT_CLASS}`}
                      />
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="req-year"
                      className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                    >
                      Academic year
                    </label>
                    <select
                      id="req-year"
                      value={yearChoices.includes(reqYear) ? reqYear : '__custom__'}
                      onChange={(e) => {
                        setReqYear(e.target.value === '__custom__' ? '' : e.target.value);
                      }}
                      className={`mt-1.5 ${INPUT_CLASS}`}
                    >
                      {yearChoices.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                      <option value="__custom__">Other year...</option>
                    </select>
                    {!yearChoices.includes(reqYear) && (
                      <input
                        type="text"
                        required
                        maxLength={40}
                        value={reqYear}
                        onChange={(e) => setReqYear(e.target.value)}
                        placeholder="Enter year (e.g. 3rd Year)"
                        className={`mt-2 ${INPUT_CLASS}`}
                      />
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="req-reason"
                    className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                  >
                    Note for admin
                  </label>
                  <textarea
                    id="req-reason"
                    rows={2}
                    maxLength={400}
                    value={reqReason}
                    onChange={(e) => setReqReason(e.target.value)}
                    placeholder="Optional (e.g. spelling correction or branch transfer)"
                    className="mt-1.5 w-full resize-none rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 py-2 text-[13px] text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:bg-[var(--qc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20 transition-colors duration-150"
                  />
                </div>

                {reqError && (
                  <p
                    role="alert"
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {reqError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submittingReq}
                    onClick={() => {
                      setRequestOpen(false);
                      setReqError(null);
                    }}
                    className={BTN_SECONDARY_CLASS}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={submittingReq} className={BTN_PRIMARY_CLASS}>
                    {submittingReq ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      <span>Submit request</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {(loadingRequests || visibleRequests.length > 0) && (
              <div className="border-t border-[var(--qc-border)] pt-4">
                <h3 className="text-xs font-medium text-[var(--qc-fg-secondary)]">
                  Recent requests
                </h3>
                {loadingRequests && visibleRequests.length === 0 ? (
                  <p className="mt-2 text-xs text-[var(--qc-fg-muted)]">Loading requests...</p>
                ) : (
                  <div className="mt-2.5 divide-y divide-[var(--qc-border)] rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-bg)]">
                    {visibleRequests.slice(0, 5).map((r) => {
                      const reqFullName = [
                        r.requestedFirstName,
                        r.requestedMiddleName,
                        r.requestedSurname,
                      ]
                        .filter(Boolean)
                        .join(' ');
                      const canDismiss = r.status === 'approved' || r.status === 'rejected';
                      return (
                        <div
                          key={r.id}
                          className="flex flex-col gap-1.5 px-3.5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--qc-fg)]">
                              {reqFullName} · {r.requestedDepartment} · {r.requestedYear}
                            </p>
                            {r.reason && (
                              <p className="mt-0.5 text-[11px] text-[var(--qc-fg-muted)]">
                                Note: {r.reason}
                              </p>
                            )}
                            {r.adminNote && (
                              <p className="mt-0.5 text-[11px] text-[var(--qc-fg-secondary)]">
                                Admin response: {r.adminNote}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                              {formatRequestTime(r.createdAt)}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 font-mono text-[11px] font-medium capitalize ${
                                r.status === 'approved'
                                  ? 'text-[var(--qc-positive)]'
                                  : r.status === 'rejected'
                                  ? 'text-[var(--qc-danger)]'
                                  : 'text-[var(--qc-accent)]'
                              }`}
                            >
                              {r.status === 'pending' && (
                                <Clock className="h-3 w-3" aria-hidden="true" />
                              )}
                              {r.status}
                            </span>
                            {canDismiss && (
                              <button
                                type="button"
                                onClick={() => handleDismissRequest(r.id)}
                                aria-label="Dismiss request"
                                className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2 text-[11px] font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                                <span>Dismiss</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Card 2: Email Address (OTP-Verified Edit) */}
          <section
            id="settings-email-card"
            className="qc-card scroll-mt-20 rounded-xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-col gap-3 border-b border-[var(--qc-border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4 shrink-0 text-[var(--qc-fg-muted)]" strokeWidth={1.7} aria-hidden="true" />
                  <h2 className="font-display text-sm font-semibold text-[var(--qc-fg)]">
                    Email address
                  </h2>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--qc-fg-muted)]">
                  Used for OTP verification and resetting your 6-digit PIN. Changes require email OTP confirmation.
                </p>
              </div>

              {emailStep === 'idle' ? (
                <button
                  type="button"
                  disabled={anyActionBusy}
                  onClick={openEmailEditor}
                  className={`${BTN_SECONDARY_CLASS} self-start sm:self-center`}
                >
                  <Pencil className="h-3.5 w-3.5 text-[var(--qc-accent)]" strokeWidth={1.7} aria-hidden="true" />
                  <span>{hasLinkedEmail ? 'Edit email' : 'Add email'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={emailBusy}
                  onClick={closeEmailEditor}
                  className={`${BTN_SECONDARY_CLASS} self-start sm:self-center`}
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              )}
            </div>

            {emailStep === 'idle' && (
              <div className="flex h-10 items-center justify-between gap-3 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/55 px-3.5 text-[13px]">
                <span
                  className={`truncate font-medium ${
                    hasLinkedEmail ? 'text-[var(--qc-fg)]' : 'text-[var(--qc-fg-muted)]'
                  }`}
                >
                  {currentEmail || 'No email linked yet'}
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${
                    hasLinkedEmail ? 'text-[var(--qc-positive)]' : 'text-[var(--qc-fg-muted)]'
                  }`}
                >
                  {hasLinkedEmail && (
                    <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  )}
                  <span>{hasLinkedEmail ? 'Verified' : 'Unlinked'}</span>
                </span>
              </div>
            )}

            {emailStep === 'input' && (
              <form
                onSubmit={handleEmailSendSubmit}
                className="qc-enter space-y-4 rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-raised)]/35 p-4 sm:p-5"
              >
                <div>
                  <label
                    htmlFor="settings-new-email"
                    className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                  >
                    {hasLinkedEmail ? 'New email address' : 'Email address'}
                  </label>
                  <input
                    id="settings-new-email"
                    type="email"
                    required
                    maxLength={120}
                    autoFocus
                    value={newEmail}
                    onChange={(e) => {
                      setNewEmail(e.target.value);
                      if (emailError) setEmailError(null);
                    }}
                    placeholder="name@college.edu"
                    className={`mt-1.5 ${INPUT_CLASS}`}
                  />
                  <p className="mt-1.5 text-xs text-[var(--qc-fg-muted)]">
                    We will send a 6-digit verification code via Resend to confirm this address.
                  </p>
                </div>

                {emailError && (
                  <p
                    role="alert"
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {emailError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={emailBusy}
                    onClick={closeEmailEditor}
                    className={BTN_SECONDARY_CLASS}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={emailBusy} className={BTN_PRIMARY_CLASS}>
                    {emailBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Sending OTP...</span>
                      </>
                    ) : (
                      <span>Send OTP</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {emailStep === 'otp' && (
              <form
                onSubmit={handleEmailVerifySubmit}
                className="qc-enter space-y-4 rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-raised)]/35 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <p className="text-[var(--qc-fg-secondary)]">
                    Enter the 6-digit code sent to{' '}
                    <span className="font-mono font-medium text-[var(--qc-fg)]">
                      {emailMaskedTarget || maskEmailClient(newEmail)}
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={emailBusy}
                    onClick={() => {
                      setEmailStep('input');
                      setEmailOtp('');
                      setEmailError(null);
                    }}
                    className="font-medium text-[var(--qc-accent)] hover:underline cursor-pointer"
                  >
                    Change email
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="settings-email-otp"
                    className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                  >
                    6-digit verification code
                  </label>
                  <input
                    id="settings-email-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    value={emailOtp}
                    onChange={(e) => {
                      setEmailOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (emailError) setEmailError(null);
                    }}
                    placeholder="Enter 6-digit OTP"
                    className={`mt-1.5 ${OTP_INPUT_CLASS}`}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-[var(--qc-fg-muted)]">
                  <span>Code expires in 10 minutes.</span>
                  <button
                    type="button"
                    disabled={emailBusy || emailCooldown > 0}
                    onClick={() => void requestEmailOtpCode(newEmail.trim().toLowerCase())}
                    className="font-medium text-[var(--qc-accent)] hover:underline disabled:text-[var(--qc-fg-muted)] disabled:no-underline disabled:cursor-not-allowed cursor-pointer tabular-nums"
                  >
                    {emailCooldown > 0 ? `Resend in ${emailCooldown}s` : 'Resend code'}
                  </button>
                </div>

                {emailError && (
                  <p
                    role="alert"
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {emailError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={emailBusy}
                    onClick={closeEmailEditor}
                    className={BTN_SECONDARY_CLASS}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={emailBusy} className={BTN_PRIMARY_CLASS}>
                    {emailBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <span>Verify & save email</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {emailSuccess && (
              <div className="flex items-center gap-2 rounded-[8px] border border-[var(--qc-positive)]/30 bg-[var(--qc-positive)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-positive)]">
                <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{emailSuccess}</span>
              </div>
            )}
          </section>

          {/* Card 3: Security PIN (6-digit, Reset via Resend Email OTP) */}
          <section
            id="settings-pin-card"
            className="qc-card scroll-mt-20 rounded-xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-col gap-3 border-b border-[var(--qc-border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 shrink-0 text-[var(--qc-fg-muted)]" strokeWidth={1.7} aria-hidden="true" />
                  <h2 className="font-display text-sm font-semibold text-[var(--qc-fg)]">
                    Security PIN
                  </h2>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[var(--qc-fg-muted)]">
                  Reset your 6-digit login PIN securely with a one-time code sent to your linked email via Resend.
                </p>
              </div>

              {pinStep === 'idle' ? (
                <button
                  type="button"
                  disabled={anyActionBusy || !hasLinkedEmail}
                  onClick={openPinReset}
                  className={`${BTN_SECONDARY_CLASS} self-start sm:self-center`}
                >
                  <KeyRound className="h-3.5 w-3.5 text-[var(--qc-accent)]" strokeWidth={1.7} aria-hidden="true" />
                  <span>Reset PIN</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pinBusy}
                  onClick={closePinReset}
                  className={`${BTN_SECONDARY_CLASS} self-start sm:self-center`}
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              )}
            </div>

            {pinStep === 'idle' && (
              <div className="flex h-10 items-center justify-between gap-3 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/55 px-3.5 text-[13px]">
                <span className="font-mono tracking-[0.22em] text-[var(--qc-fg)]">
                  ••••••
                </span>
                {hasLinkedEmail ? (
                  <span className="truncate text-xs text-[var(--qc-fg-muted)]">
                    OTP via <span className="font-mono text-[var(--qc-fg-secondary)]">{maskEmailClient(currentEmail)}</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      scrollToSection('settings-email-card');
                      openEmailEditor();
                    }}
                    className="text-xs font-medium text-[var(--qc-accent)] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Add email first
                  </button>
                )}
              </div>
            )}

            {pinStep === 'pin' && (
              <form
                onSubmit={handlePinSendOtpSubmit}
                className="qc-enter space-y-4 rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-raised)]/35 p-4 sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-[var(--qc-fg-secondary)]">
                    Choose a new 6-digit PIN, then verify via{' '}
                    <span className="font-mono font-medium text-[var(--qc-fg)]">
                      {maskEmailClient(currentEmail)}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowPin((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-xs font-medium text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {showPin ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                        <span>Hide</span>
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                        <span>Show</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="settings-new-pin"
                      className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                    >
                      New 6-digit PIN
                    </label>
                    <input
                      id="settings-new-pin"
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="new-password"
                      maxLength={6}
                      required
                      autoFocus
                      value={newPin}
                      onChange={(e) => {
                        setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                        if (pinError) setPinError(null);
                      }}
                      placeholder="6 numeric digits"
                      className={`mt-1.5 ${INPUT_CLASS} font-mono tracking-[0.2em] placeholder:font-sans placeholder:tracking-normal tabular-nums`}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-confirm-pin"
                      className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                    >
                      Confirm new PIN
                    </label>
                    <input
                      id="settings-confirm-pin"
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="new-password"
                      maxLength={6}
                      required
                      value={confirmPin}
                      onChange={(e) => {
                        setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                        if (pinError) setPinError(null);
                      }}
                      placeholder="Re-enter 6 digits"
                      className={`mt-1.5 ${INPUT_CLASS} font-mono tracking-[0.2em] placeholder:font-sans placeholder:tracking-normal tabular-nums`}
                    />
                  </div>
                </div>

                {pinError && (
                  <p
                    role="alert"
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {pinError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={pinBusy}
                    onClick={closePinReset}
                    className={BTN_SECONDARY_CLASS}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={pinBusy} className={BTN_PRIMARY_CLASS}>
                    {pinBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Sending OTP...</span>
                      </>
                    ) : (
                      <span>Send verification OTP</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {pinStep === 'otp' && (
              <form
                onSubmit={handlePinVerifySubmit}
                className="qc-enter space-y-4 rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-raised)]/35 p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <p className="text-[var(--qc-fg-secondary)]">
                    Enter the 6-digit code sent to{' '}
                    <span className="font-mono font-medium text-[var(--qc-fg)]">
                      {pinMaskedTarget || maskEmailClient(currentEmail)}
                    </span>
                  </p>
                  <button
                    type="button"
                    disabled={pinBusy}
                    onClick={() => {
                      setPinStep('pin');
                      setPinOtp('');
                      setPinError(null);
                    }}
                    className="font-medium text-[var(--qc-accent)] hover:underline cursor-pointer"
                  >
                    Edit PIN
                  </button>
                </div>

                <div>
                  <label
                    htmlFor="settings-pin-otp"
                    className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                  >
                    6-digit verification code
                  </label>
                  <input
                    id="settings-pin-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    value={pinOtp}
                    onChange={(e) => {
                      setPinOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (pinError) setPinError(null);
                    }}
                    placeholder="Enter 6-digit OTP"
                    className={`mt-1.5 ${OTP_INPUT_CLASS}`}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-[var(--qc-fg-muted)]">
                  <span>Code expires in 10 minutes.</span>
                  <button
                    type="button"
                    disabled={pinBusy || pinCooldown > 0}
                    onClick={() => void requestPinResetOtp()}
                    className="font-medium text-[var(--qc-accent)] hover:underline disabled:text-[var(--qc-fg-muted)] disabled:no-underline disabled:cursor-not-allowed cursor-pointer tabular-nums"
                  >
                    {pinCooldown > 0 ? `Resend in ${pinCooldown}s` : 'Resend code'}
                  </button>
                </div>

                {pinError && (
                  <p
                    role="alert"
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {pinError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={pinBusy}
                    onClick={closePinReset}
                    className={BTN_SECONDARY_CLASS}
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={pinBusy} className={BTN_PRIMARY_CLASS}>
                    {pinBusy ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Resetting PIN...</span>
                      </>
                    ) : (
                      <span>Verify & reset PIN</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {pinSuccess && (
              <div className="flex items-center gap-2 rounded-[8px] border border-[var(--qc-positive)]/30 bg-[var(--qc-positive)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-positive)]">
                <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{pinSuccess}</span>
              </div>
            )}
          </section>

          {/* Card 4: Delete Account */}
          <section
            id="settings-danger"
            className="qc-card scroll-mt-20 rounded-xl border-[var(--qc-danger)]/25 p-5 sm:p-6"
          >
            {!confirmDelete ? (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Trash2 className="h-4 w-4 shrink-0 text-[var(--qc-danger)]" strokeWidth={1.7} aria-hidden="true" />
                    <h2 className="font-display text-sm font-semibold text-[var(--qc-danger)]">
                      Delete account
                    </h2>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--qc-fg-muted)]">
                    Permanently erase your profile, saved texts library, and PIN records for{' '}
                    <span className="font-mono font-medium text-[var(--qc-fg)] tabular-nums">
                      {student.zprn}
                    </span>
                    .
                  </p>
                </div>
                <button
                  type="button"
                  disabled={anyActionBusy}
                  onClick={() => {
                    setConfirmDelete(true);
                    setDeleteError(null);
                  }}
                  className="inline-flex h-9 items-center justify-center self-start rounded-[8px] border border-[var(--qc-danger)]/35 bg-[var(--qc-danger)]/8 px-4 text-xs font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/15 active:scale-[0.98] disabled:opacity-50 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer sm:self-center"
                >
                  Delete account
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--qc-danger)]">
                    Confirm permanent deletion
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--qc-fg-secondary)]">
                    This immediately deletes all account data and saved texts for{' '}
                    <span className="font-mono font-medium text-[var(--qc-fg)] tabular-nums">
                      {student.zprn}
                    </span>{' '}
                    and signs you out. This action cannot be undone.
                  </p>
                </div>

                {deleteError && (
                  <p
                    role="alert"
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {deleteError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => {
                      setConfirmDelete(false);
                      setDeleteError(null);
                    }}
                    className={BTN_SECONDARY_CLASS}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDeleteConfirm()}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[8px] bg-[var(--qc-danger)] px-4 text-xs font-medium text-white hover:opacity-90 active:scale-[0.98] disabled:opacity-50 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {deleting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Deleting...</span>
                      </>
                    ) : (
                      <span>Confirm delete</span>
                    )}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
