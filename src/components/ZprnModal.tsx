import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  checkZprnAccountStatus,
  directLoginWithZprn,
  formatRoomCode,
  sendEmailOtp,
  verifyEmailOtp,
  verifyIdentity,
  verifyRecovery,
  verifyZprn,
  type VerifyEmailOtpResponse,
  type VerifyIdentityResponse,
  type VerifyZprnResponse,
} from '../api';
import { DIRECT_ZPRN_LOGIN_ENABLED, saveDirectSessionStudent } from '../authMode';
import { ensureAnonymousSession } from '../firebase';
import { captureUserError, handleUserActionError } from '../services/errorReporter';
import {
  checkFirestoreBanned,
  lookupStudentInFirestoreRegistry,
} from '../services/firestoreAdmin';
import {
  getStudentAccountMeta,
  loginStudentWithPin,
  registerStudentWithPin,
  resetStudentPinAndLogin,
  type RegisteredAccountMeta,
} from '../services/firestoreRooms';
import type { StudentRecord, StudentRegistryEntry } from '../types';

export type VerifyIntent = 'verify' | 'create' | 'join';
type AuthTab = 'login' | 'register';
type LoginStage = 'zprn' | 'pin' | 'forgot';

const BRANCH_OPTIONS = [
  'AIDS',
  'AIML',
  'CIVIL',
  'COMPUTER',
  'E&C',
  'E&TC',
  'Electrical',
  'IT',
  'Mechanical',
  'R&A',
] as const;

interface ZprnModalProps {
  open: boolean;
  intent?: VerifyIntent;
  targetRoomCode?: string | null;
  currentStudent: StudentRecord | null;
  onClose: () => void;
  onVerified: (student: StudentRecord, sessionToken?: string) => void;
}

function splitNameParts(fullName: string, first?: string, sur?: string): {
  firstName: string;
  surname: string;
} {
  if (first) {
    return {
      firstName: first,
      surname: sur ?? '',
    };
  }
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] ?? '',
    surname: parts.slice(1).join(' '),
  };
}

function studentFromAccountMeta(meta: RegisteredAccountMeta): StudentRecord {
  const { firstName, surname } = splitNameParts(meta.fullName);
  return {
    zprn: meta.zprn,
    firstName,
    surname,
    fullName: meta.fullName,
    department: meta.department,
    year: meta.year,
  };
}

function normalizeInputZprn(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function studentFromRegistryEntry(entry: StudentRegistryEntry): StudentRecord {
  const fullName =
    entry.fullName?.trim() ||
    [entry.firstName, entry.middleName, entry.surname]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  return {
    zprn: entry.zprn,
    firstName: entry.firstName,
    middleName: entry.middleName,
    surname: entry.surname,
    fullName: fullName || entry.firstName || entry.zprn,
    department: entry.department,
    year: entry.year,
  };
}

function digitsOnlyPin(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function ZprnModal({
  open,
  intent = 'verify',
  targetRoomCode = null,
  onClose,
  onVerified,
}: ZprnModalProps) {
  const [activeTab, setActiveTab] = useState<AuthTab>('login');

  // Login tab state
  const [loginZprn, setLoginZprn] = useState('');
  const [loginStage, setLoginStage] = useState<LoginStage>('zprn');
  const [zprnCheck, setZprnCheck] = useState<VerifyZprnResponse | null>(null);
  const [accountMeta, setAccountMeta] = useState<RegisteredAccountMeta | null>(null);
  const [loginPin, setLoginPin] = useState('');
  const [confirmResetPin, setConfirmResetPin] = useState('');
  const [showLoginPin, setShowLoginPin] = useState(false);
  const [middleNameInput, setMiddleNameInput] = useState('');
  const [branchInput, setBranchInput] = useState<string>('');
  const [lookupLoading, setLookupLoading] = useState(false);

  // Register tab state:
  // 1) First 2 columns: First Name & Surname
  // 2) ZPRN field + Verify button
  // 3) Below it: Email field + Send OTP button
  const [regFirstName, setRegFirstName] = useState('');
  const [regSurname, setRegSurname] = useState('');
  const [regZprn, setRegZprn] = useState('');
  const [verifyIdentityLoading, setVerifyIdentityLoading] = useState(false);
  const [verifiedIdentity, setVerifiedIdentity] = useState<VerifyIdentityResponse | null>(null);

  const [regEmail, setRegEmail] = useState('');
  const [sendOtpLoading, setSendOtpLoading] = useState(false);

  // New popup for OTP filling + 6-digit PIN setup after OTP verifies
  const [otpPopupOpen, setOtpPopupOpen] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [resendCooldownUntil, setResendCooldownUntil] = useState(0);
  const [verifiedEmail, setVerifiedEmail] = useState<VerifyEmailOtpResponse | null>(null);
  const [regPin, setRegPin] = useState('');
  const [regConfirmPin, setRegConfirmPin] = useState('');
  const [showRegPin, setShowRegPin] = useState(false);
  const [popupLoading, setPopupLoading] = useState(false);
  const [popupError, setPopupError] = useState<string | null>(null);

  const [submitLoading, setSubmitLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockUntilMs, setLockUntilMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const lookupSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    lookupSeqRef.current += 1;
    setActiveTab('login');
    setLoginZprn('');
    setLoginStage('zprn');
    setZprnCheck(null);
    setAccountMeta(null);
    setLoginPin('');
    setConfirmResetPin('');
    setShowLoginPin(false);
    setMiddleNameInput('');
    setBranchInput('');
    setLookupLoading(false);

    setRegFirstName('');
    setRegSurname('');
    setRegZprn('');
    setVerifyIdentityLoading(false);
    setVerifiedIdentity(null);
    setRegEmail('');
    setSendOtpLoading(false);

    setOtpPopupOpen(false);
    setMaskedEmail('');
    setOtpInput('');
    setResendCooldownUntil(0);
    setVerifiedEmail(null);
    setRegPin('');
    setRegConfirmPin('');
    setShowRegPin(false);
    setPopupLoading(false);
    setPopupError(null);

    setSubmitLoading(false);
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (lockUntilMs <= Date.now() && resendCooldownUntil <= Date.now()) return;
    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [open, lockUntilMs, resendCooldownUntil]);

  // Automatic silent ZPRN check on Login tab
  useEffect(() => {
    if (!open || DIRECT_ZPRN_LOGIN_ENABLED || activeTab !== 'login' || loginStage !== 'zprn') return;
    const cleaned = normalizeInputZprn(loginZprn);
    if (cleaned.length < 8 || !/^[A-Z0-9]{8,20}$/.test(cleaned)) {
      return;
    }
    const timer = setTimeout(() => {
      void lookupLoginZprn(cleaned, false);
    }, 260);
    return () => clearTimeout(timer);
  }, [open, activeTab, loginStage, loginZprn]);

  if (!open) return null;

  const lockRemainingSec = Math.max(0, Math.ceil((lockUntilMs - nowMs) / 1000));
  const isLockedOut = lockRemainingSec > 0;
  const resendRemainingSec = Math.max(0, Math.ceil((resendCooldownUntil - nowMs) / 1000));

  const loginStudent: StudentRecord | null = accountMeta ? studentFromAccountMeta(accountMeta) : null;
  const loginNameParts = loginStudent
    ? splitNameParts(loginStudent.fullName, loginStudent.firstName, loginStudent.surname)
    : null;

  const modalTitle = DIRECT_ZPRN_LOGIN_ENABLED
    ? intent === 'create'
      ? 'Login to Create Room'
      : intent === 'join'
        ? targetRoomCode
          ? `Login to Enter ${formatRoomCode(targetRoomCode)}`
          : 'Login to Join Room'
        : 'Login with ZPRN'
    : activeTab === 'register'
      ? 'Register Student Account'
      : loginStage === 'forgot'
        ? 'Reset 6-Digit PIN'
        : intent === 'create'
          ? 'Login to Create Room'
          : intent === 'join'
            ? targetRoomCode
              ? `Login to Enter ${formatRoomCode(targetRoomCode)}`
              : 'Login to Join Room'
            : 'Student Login';

  function switchTab(nextTab: AuthTab) {
    lookupSeqRef.current += 1;
    setActiveTab(nextTab);
    setError(null);
    setPopupError(null);
    if (nextTab === 'register' && !regZprn && loginZprn) {
      setRegZprn(normalizeInputZprn(loginZprn));
    }
    if (nextTab === 'login' && !loginZprn && regZprn) {
      setLoginZprn(normalizeInputZprn(regZprn));
    }
  }

  async function lookupLoginZprn(targetZprn: string, showErrors: boolean) {
    if (!targetZprn) {
      if (showErrors) setError('Enter your ZPRN.');
      return;
    }
    const seq = ++lookupSeqRef.current;
    setLookupLoading(true);
    if (showErrors) setError(null);
    try {
      await ensureAnonymousSession();
      const firestoreRecord = await lookupStudentInFirestoreRegistry(targetZprn);
      const res: VerifyZprnResponse = firestoreRecord
        ? {
            zprn: firestoreRecord.zprn,
            hasMiddleName: Boolean(firestoreRecord.middleName.trim()),
          }
        : await verifyZprn(targetZprn);
      const meta = await getStudentAccountMeta(res.zprn);
      if (lookupSeqRef.current !== seq) return;
      const fsBan = await checkFirestoreBanned(res.zprn);
      if (fsBan) {
        setError(`Account ${res.zprn} is suspended (${fsBan}).`);
        return;
      }
      setZprnCheck(res);
      setAccountMeta(meta);
      setLoginPin('');
      setConfirmResetPin('');
      setError(null);
      if (meta) {
        setLoginStage('pin');
      } else {
        // First-time user: seamlessly move to the Register form with ZPRN prefilled
        setRegZprn(res.zprn);
        setVerifiedIdentity(null);
        setVerifiedEmail(null);
        setActiveTab('register');
      }
    } catch (err) {
      if (lookupSeqRef.current !== seq) return;
      if (showErrors) {
        setError(handleUserActionError(err, 'ZPRN lookup', { allowHttp4xx: true }));
      }
    } finally {
      if (lookupSeqRef.current === seq) {
        setLookupLoading(false);
      }
    }
  }

  function handleResetLoginZprn() {
    lookupSeqRef.current += 1;
    setLoginStage('zprn');
    setZprnCheck(null);
    setAccountMeta(null);
    setLoginPin('');
    setConfirmResetPin('');
    setMiddleNameInput('');
    setBranchInput('');
    setError(null);
  }

  async function handleLoginZprnSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = normalizeInputZprn(loginZprn);
    await lookupLoginZprn(cleaned, true);
  }

  async function handleDirectZprnLoginSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitLoading) return;
    const cleaned = normalizeInputZprn(loginZprn);
    if (!cleaned) {
      setError('Enter your college ZPRN.');
      return;
    }
    if (!/^[A-Z0-9]{6,20}$/.test(cleaned)) {
      setError('ZPRN must be 6–20 letters or numbers.');
      return;
    }
    setSubmitLoading(true);
    setError(null);
    try {
      const user = await ensureAnonymousSession();
      const [firestoreEntry, firestoreBanReason, serverStatus] = await Promise.all([
        lookupStudentInFirestoreRegistry(cleaned),
        checkFirestoreBanned(cleaned),
        checkZprnAccountStatus(cleaned).catch(() => null),
      ]);

      const banReason = firestoreBanReason || (serverStatus?.banned ? serverStatus.banReason : null);
      if (banReason) {
        setError(`Account ${cleaned} is suspended: ${banReason}`);
        return;
      }

      if (firestoreEntry) {
        const student = studentFromRegistryEntry(firestoreEntry);
        const serverRes = await directLoginWithZprn(cleaned).catch(() => null);
        saveDirectSessionStudent(user.uid, student);
        onVerified(student, serverRes?.token);
        return;
      }

      // Fallback to server-side students.json registry if present
      const res = await directLoginWithZprn(cleaned);
      saveDirectSessionStudent(user.uid, res.student);
      onVerified(res.student, res.token);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 503) {
        setError(
          'ZPRN not found in the student registry. Please check your ZPRN or ask your admin to upload it in the Student Registry.'
        );
      } else {
        setError(handleUserActionError(err, 'Direct ZPRN login', { allowHttp4xx: true }));
      }
    } finally {
      setSubmitLoading(false);
    }
  }

  async function handleLoginPinSubmit(e: FormEvent) {
    e.preventDefault();
    if (!accountMeta || !loginStudent || submitLoading) return;
    if (isLockedOut) {
      setError(`Too many attempts. Wait ${lockRemainingSec}s.`);
      return;
    }
    if (!/^\d{6}$/.test(loginPin)) {
      setError('Enter your 6-digit PIN.');
      return;
    }

    setSubmitLoading(true);
    setError(null);
    try {
      const user = await ensureAnonymousSession();
      const loggedInStudent = await loginStudentWithPin(
        user.uid,
        loginStudent,
        accountMeta,
        loginPin
      );
      setFailedAttempts(0);
      setLockUntilMs(0);
      onVerified(loggedInStudent);
    } catch (err) {
      const nextAttempts = failedAttempts + 1;
      setFailedAttempts(nextAttempts);
      if (nextAttempts >= 5) {
        setLockUntilMs(Date.now() + 30_000);
        setFailedAttempts(0);
        setError('Too many incorrect attempts. Please wait 30 seconds.');
      } else {
        setError(
          handleUserActionError(err, 'PIN login', {
            safeExactMessages: ['Incorrect 6-digit PIN.'],
          })
        );
      }
    } finally {
      setSubmitLoading(false);
    }
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    if (!zprnCheck || !accountMeta || !loginStudent || submitLoading) return;
    if (!branchInput) {
      setError('Select your branch.');
      return;
    }
    if (zprnCheck.hasMiddleName && !middleNameInput.trim()) {
      setError('Enter your father / middle name.');
      return;
    }
    if (!/^\d{6}$/.test(loginPin)) {
      setError('Enter a new 6-digit numeric PIN.');
      return;
    }
    if (loginPin !== confirmResetPin) {
      setError('New PINs do not match.');
      return;
    }

    setSubmitLoading(true);
    setError(null);
    try {
      const { recoveryProof } = await verifyRecovery({
        zprn: loginStudent.zprn,
        middleName: middleNameInput.trim(),
        department: branchInput,
        recoverySalt: accountMeta.recoverySalt,
      });
      const user = await ensureAnonymousSession();
      const resetStudent = await resetStudentPinAndLogin(
        user.uid,
        loginStudent,
        loginPin,
        recoveryProof
      );
      onVerified(resetStudent);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      setError(
        status === 503
          ? 'Recovery verification is temporarily unavailable. Please contact the admin.'
          : handleUserActionError(err, 'PIN recovery reset', { allowHttp4xx: true })
      );
    } finally {
      setSubmitLoading(false);
    }
  }

  // Register Step 1: Verify First Name + Surname + ZPRN
  async function handleVerifyRegisterZprn() {
    if (verifyIdentityLoading) return;
    const cleanedZprn = normalizeInputZprn(regZprn);
    if (!regFirstName.trim() || !regSurname.trim()) {
      setError('Enter your first name and surname first.');
      return;
    }
    if (!cleanedZprn) {
      setError('Enter your college ZPRN.');
      return;
    }

    setVerifyIdentityLoading(true);
    setError(null);
    try {
      await ensureAnonymousSession();
      const existingMeta = await getStudentAccountMeta(cleanedZprn);
      if (existingMeta) {
        setError('This ZPRN is already registered. Switch to Login to sign in with your 6-digit PIN.');
        return;
      }

      const identityRes = await verifyIdentity({
        zprn: cleanedZprn,
        firstName: regFirstName.trim(),
        surname: regSurname.trim(),
      });
      setRegZprn(identityRes.student.zprn);
      setVerifiedIdentity(identityRes);
      setVerifiedEmail(null);
      setOtpInput('');
      setRegPin('');
      setRegConfirmPin('');
    } catch (err) {
      setVerifiedIdentity(null);
      const status = (err as { status?: number })?.status;
      setError(
        status === 503
          ? 'Identity verification is temporarily unavailable. Please contact the admin.'
          : handleUserActionError(err, 'Verify student identity', { allowHttp4xx: true })
      );
    } finally {
      setVerifyIdentityLoading(false);
    }
  }

  function handleEditIdentity() {
    setVerifiedIdentity(null);
    setVerifiedEmail(null);
    setOtpPopupOpen(false);
    setOtpInput('');
    setRegPin('');
    setRegConfirmPin('');
    setError(null);
    setPopupError(null);
  }

  // Register Step 2: Send OTP via Resend & open OTP popup
  async function handleSendOtpFromForm(e: FormEvent) {
    e.preventDefault();
    if (!verifiedIdentity) {
      setError('Verify your First Name, Surname, and ZPRN first.');
      return;
    }
    const cleanEmail = regEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (sendOtpLoading) return;

    setSendOtpLoading(true);
    setError(null);
    setPopupError(null);
    try {
      const res = await sendEmailOtp({
        identityToken: verifiedIdentity.identityToken,
        email: cleanEmail,
      });
      setMaskedEmail(res.maskedEmail);
      setOtpInput('');
      setVerifiedEmail(null);
      setRegPin('');
      setRegConfirmPin('');
      setNowMs(Date.now());
      setResendCooldownUntil(Date.now() + res.cooldownSec * 1000);
      setOtpPopupOpen(true);
    } catch (err) {
      setError(handleUserActionError(err, 'Register send OTP', { allowHttp4xx: true }));
    } finally {
      setSendOtpLoading(false);
    }
  }

  async function handleResendOtpInPopup() {
    if (!verifiedIdentity || popupLoading || resendRemainingSec > 0) return;
    const cleanEmail = regEmail.trim().toLowerCase();
    setPopupLoading(true);
    setPopupError(null);
    try {
      const res = await sendEmailOtp({
        identityToken: verifiedIdentity.identityToken,
        email: cleanEmail,
      });
      setMaskedEmail(res.maskedEmail);
      setOtpInput('');
      setNowMs(Date.now());
      setResendCooldownUntil(Date.now() + res.cooldownSec * 1000);
    } catch (err) {
      setPopupError(handleUserActionError(err, 'Register resend OTP', { allowHttp4xx: true }));
    } finally {
      setPopupLoading(false);
    }
  }

  // Register Step 3 (inside OTP popup): Verify OTP -> reveal 6-digit PIN fields below it
  async function handleVerifyOtpInPopup(e: FormEvent) {
    e.preventDefault();
    if (!verifiedIdentity || popupLoading) return;
    const cleanEmail = regEmail.trim().toLowerCase();
    if (!/^\d{6}$/.test(otpInput)) {
      setPopupError('Enter the 6-digit OTP sent to your email.');
      return;
    }

    setPopupLoading(true);
    setPopupError(null);
    try {
      const res = await verifyEmailOtp({
        identityToken: verifiedIdentity.identityToken,
        email: cleanEmail,
        otp: otpInput,
      });
      setVerifiedEmail(res);
      setRegPin('');
      setRegConfirmPin('');
    } catch (err) {
      setPopupError(handleUserActionError(err, 'Register verify OTP', { allowHttp4xx: true }));
    } finally {
      setPopupLoading(false);
    }
  }

  // Register Step 4 (inside same popup below verified OTP): Set 6-digit PIN & save email to DB
  async function handleCompleteRegisterInPopup(e: FormEvent) {
    e.preventDefault();
    if (!verifiedIdentity || !verifiedEmail || popupLoading) return;
    if (!/^\d{6}$/.test(regPin)) {
      setPopupError('Enter a 6-digit numeric PIN.');
      return;
    }
    if (regPin !== regConfirmPin) {
      setPopupError('PINs do not match.');
      return;
    }

    setPopupLoading(true);
    setPopupError(null);
    try {
      const user = await ensureAnonymousSession();
      const registeredStudent = await registerStudentWithPin(
        user.uid,
        verifiedIdentity.student,
        regPin,
        verifiedEmail.email,
        verifiedEmail.recoverySalt,
        verifiedEmail.recoveryHash
      );
      setOtpPopupOpen(false);
      onVerified(registeredStudent);
    } catch (err) {
      setPopupError(captureUserError(err, 'Complete student registration', 'action'));
    } finally {
      setPopupLoading(false);
    }
  }

  const loginActionLabel =
    intent === 'create'
      ? 'Login & Create Room'
      : intent === 'join'
        ? targetRoomCode
          ? `Login & Enter ${formatRoomCode(targetRoomCode)}`
          : 'Login & Join Room'
        : 'Login & Enter';

  const registerActionLabel =
    intent === 'create'
      ? 'Register & Create Room'
      : intent === 'join'
        ? targetRoomCode
          ? `Register & Enter ${formatRoomCode(targetRoomCode)}`
          : 'Register & Join Room'
        : 'Complete Registration';

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="zprn-modal-title"
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      >
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
          <div className="flex items-center justify-between gap-4">
            <h2
              id="zprn-modal-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              {modalTitle}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Login / Register Mode Switcher */}
          {!DIRECT_ZPRN_LOGIN_ENABLED && !(activeTab === 'login' && loginStage === 'forgot') && (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 dark:bg-slate-950 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'login'}
                onClick={() => switchTab('login')}
                className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === 'login'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Login
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'register'}
                onClick={() => switchTab('register')}
                className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === 'register'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Register
              </button>
            </div>
          )}

          {/* DIRECT ZPRN LOGIN (Testing Mode) */}
          {DIRECT_ZPRN_LOGIN_ENABLED && (
            <form onSubmit={handleDirectZprnLoginSubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="direct-zprn-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  College ZPRN
                </label>
                <input
                  id="direct-zprn-input"
                  type="text"
                  value={loginZprn}
                  onChange={(e) => {
                    setLoginZprn(e.target.value.toUpperCase());
                    if (error) setError(null);
                  }}
                  placeholder="123E10031"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  className="mt-1.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                />
              </div>

              <button
                type="submit"
                disabled={submitLoading || !loginZprn.trim()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{submitLoading ? 'Logging in...' : loginActionLabel}</span>
              </button>
            </form>
          )}

          {/* REGISTER TAB */}
          {!DIRECT_ZPRN_LOGIN_ENABLED && activeTab === 'register' && (
            <form onSubmit={handleSendOtpFromForm} className="mt-4 space-y-4">
              {/* Row 1: First 2 columns -> First Name & Surname */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="reg-first-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    First Name
                  </label>
                  <input
                    id="reg-first-name"
                    type="text"
                    value={regFirstName}
                    disabled={Boolean(verifiedIdentity)}
                    onChange={(e) => {
                      setRegFirstName(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="First name"
                    autoComplete="given-name"
                    autoFocus
                    className="mt-1.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 disabled:opacity-65 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reg-surname"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Surname
                  </label>
                  <input
                    id="reg-surname"
                    type="text"
                    value={regSurname}
                    disabled={Boolean(verifiedIdentity)}
                    onChange={(e) => {
                      setRegSurname(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Surname"
                    autoComplete="family-name"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 disabled:opacity-65 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                  />
                </div>
              </div>

              {/* Row 2: ZPRN field + Verify button */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="reg-zprn"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    College ZPRN
                  </label>
                  {verifiedIdentity && (
                    <button
                      type="button"
                      onClick={handleEditIdentity}
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                  )}
                </div>

                <div className="mt-1.5 flex gap-2">
                  <input
                    id="reg-zprn"
                    type="text"
                    value={regZprn}
                    disabled={Boolean(verifiedIdentity)}
                    onChange={(e) => {
                      setRegZprn(e.target.value.toUpperCase());
                      if (error) setError(null);
                    }}
                    placeholder="123E10031"
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 disabled:opacity-65 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                  />
                  {verifiedIdentity ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Verified</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={
                        verifyIdentityLoading ||
                        !regFirstName.trim() ||
                        !regSurname.trim() ||
                        !regZprn.trim()
                      }
                      onClick={() => void handleVerifyRegisterZprn()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {verifyIdentityLoading && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      )}
                      <span>{verifyIdentityLoading ? 'Verifying...' : 'Verify'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Row 3: Email field below ZPRN + Send OTP */}
              <div>
                <label
                  htmlFor="reg-email"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Email Address
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="reg-email"
                    type="email"
                    value={regEmail}
                    disabled={!verifiedIdentity}
                    onChange={(e) => {
                      setRegEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={verifiedIdentity ? 'you@example.com' : 'Verify ZPRN first'}
                    autoComplete="email"
                    className="w-full flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 disabled:opacity-50 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                  />
                  <button
                    type="submit"
                    disabled={!verifiedIdentity || sendOtpLoading || !regEmail.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {sendOtpLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{sendOtpLoading ? 'Sending...' : 'Send OTP'}</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* LOGIN TAB */}
          {!DIRECT_ZPRN_LOGIN_ENABLED && activeTab === 'login' && (
            <>
              {loginStage === 'zprn' && (
                <form onSubmit={handleLoginZprnSubmit} className="mt-4 space-y-4">
                  <div>
                    <label
                      htmlFor="login-zprn-input"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      College ZPRN
                    </label>
                    <div className="mt-1.5 flex gap-2">
                      <input
                        id="login-zprn-input"
                        type="text"
                        value={loginZprn}
                        onChange={(e) => {
                          setLoginZprn(e.target.value.toUpperCase());
                          if (error) setError(null);
                        }}
                        placeholder="123E10031"
                        autoComplete="off"
                        spellCheck={false}
                        autoFocus
                        className="w-full flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 font-mono text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                      />
                      <button
                        type="submit"
                        disabled={lookupLoading}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {lookupLoading && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>{lookupLoading ? 'Checking...' : 'Continue'}</span>
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {loginStage !== 'zprn' && loginStudent && loginNameParts && (
                <div className="mt-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="font-mono">{loginStudent.zprn}</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleResetLoginZprn}
                      className="text-xs font-semibold text-slate-600 dark:text-slate-400 underline hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Change ZPRN
                    </button>
                  </div>

                  <div className="mt-2.5 grid grid-cols-2 gap-3">
                    <div>
                      <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        First Name
                      </span>
                      <span className="mt-0.5 block text-sm font-bold text-slate-900 dark:text-slate-100">
                        {loginNameParts.firstName}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Surname
                      </span>
                      <span className="mt-0.5 block text-sm font-bold text-slate-900 dark:text-slate-100">
                        {loginNameParts.surname || '—'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {loginStage === 'pin' && loginStudent && (
                <form onSubmit={handleLoginPinSubmit} className="mt-4 space-y-3.5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="login-pin"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        <Lock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        <span>6-Digit PIN</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setLoginStage('forgot');
                          setLoginPin('');
                          setConfirmResetPin('');
                          setError(null);
                        }}
                        className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        Forgot PIN?
                      </button>
                    </div>
                    <div className="relative mt-1.5">
                      <input
                        id="login-pin"
                        type={showLoginPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={6}
                        value={loginPin}
                        onChange={(e) => {
                          setLoginPin(digitsOnlyPin(e.target.value));
                          if (error) setError(null);
                        }}
                        placeholder="Enter 6-digit PIN"
                        autoComplete="current-password"
                        autoFocus
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 py-2 pr-10 pl-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-slate-100 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPin((v) => !v)}
                        aria-label={showLoginPin ? 'Hide PIN' : 'Show PIN'}
                        className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showLoginPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitLoading || loginPin.length !== 6 || isLockedOut}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {submitLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>
                      {isLockedOut
                        ? `Wait ${lockRemainingSec}s`
                        : submitLoading
                          ? 'Verifying PIN...'
                          : loginActionLabel}
                    </span>
                  </button>
                </form>
              )}

              {loginStage === 'forgot' && loginStudent && zprnCheck && (
                <form onSubmit={handleForgotSubmit} className="mt-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                      <KeyRound className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      <span>Verify details to reset PIN</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setLoginStage('pin');
                        setLoginPin('');
                        setConfirmResetPin('');
                        setError(null);
                      }}
                      className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                    >
                      Back to Login
                    </button>
                  </div>

                  {zprnCheck.hasMiddleName && (
                    <div>
                      <label
                        htmlFor="forgot-middle-name"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Father / Middle Name
                      </label>
                      <input
                        id="forgot-middle-name"
                        type="text"
                        value={middleNameInput}
                        onChange={(e) => {
                          setMiddleNameInput(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Enter father / middle name"
                        autoComplete="off"
                        autoFocus
                        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="forgot-branch"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Branch
                    </label>
                    <select
                      id="forgot-branch"
                      value={branchInput}
                      onChange={(e) => {
                        setBranchInput(e.target.value);
                        if (error) setError(null);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                    >
                      <option value="">Select branch</option>
                      {BRANCH_OPTIONS.map((branch) => (
                        <option key={branch} value={branch}>
                          {branch}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="forgot-new-pin"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        New 6-Digit PIN
                      </label>
                      <input
                        id="forgot-new-pin"
                        type={showLoginPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={6}
                        value={loginPin}
                        onChange={(e) => {
                          setLoginPin(digitsOnlyPin(e.target.value));
                          if (error) setError(null);
                        }}
                        placeholder="6 digits"
                        autoComplete="new-password"
                        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm tracking-widest text-slate-900 dark:text-slate-100 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="forgot-confirm-pin"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Confirm PIN
                      </label>
                      <input
                        id="forgot-confirm-pin"
                        type={showLoginPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={6}
                        value={confirmResetPin}
                        onChange={(e) => {
                          setConfirmResetPin(digitsOnlyPin(e.target.value));
                          if (error) setError(null);
                        }}
                        placeholder="Re-enter"
                        autoComplete="new-password"
                        className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm tracking-widest text-slate-900 dark:text-slate-100 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={
                      submitLoading ||
                      loginPin.length !== 6 ||
                      confirmResetPin.length !== 6 ||
                      !branchInput
                    }
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {submitLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{submitLoading ? 'Resetting PIN...' : 'Reset PIN & Login'}</span>
                  </button>
                </form>
              )}
            </>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-300"
            >
              {error}
            </div>
          )}
        </div>
      </div>

      {/* NEW POPUP: Email OTP Verification + 6-Digit PIN Setup below once verified */}
      {!DIRECT_ZPRN_LOGIN_ENABLED && otpPopupOpen && verifiedIdentity && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="otp-popup-title"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <h3
                id="otp-popup-title"
                className="font-display text-base font-bold text-slate-900 dark:text-slate-100"
              >
                {verifiedEmail ? 'Set Your 6-Digit PIN' : 'Verify Email OTP'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setOtpPopupOpen(false);
                  setPopupError(null);
                }}
                aria-label="Close OTP popup"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {!verifiedEmail ? (
              <form onSubmit={handleVerifyOtpInPopup} className="mt-4 space-y-3.5">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Enter the 6-digit OTP sent to{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-200">
                    {maskedEmail}
                  </span>
                </p>

                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="popup-email-otp"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      6-Digit OTP
                    </label>
                    <button
                      type="button"
                      disabled={popupLoading || resendRemainingSec > 0}
                      onClick={() => void handleResendOtpInPopup()}
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {resendRemainingSec > 0 ? `Resend in ${resendRemainingSec}s` : 'Resend OTP'}
                    </button>
                  </div>
                  <input
                    id="popup-email-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => {
                      setOtpInput(digitsOnlyPin(e.target.value));
                      if (popupError) setPopupError(null);
                    }}
                    placeholder="6-digit code"
                    autoComplete="one-time-code"
                    autoFocus
                    className="mt-1.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 font-mono text-sm tracking-widest text-slate-900 dark:text-slate-100 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={popupLoading || otpInput.length !== 6}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {popupLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{popupLoading ? 'Verifying...' : 'Verify OTP'}</span>
                </button>
              </form>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Verified: {verifiedEmail.email}</span>
                </div>

                <form onSubmit={handleCompleteRegisterInPopup} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="popup-reg-pin"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Set 6-Digit PIN
                    </label>
                    <div className="relative mt-1.5">
                      <input
                        id="popup-reg-pin"
                        type={showRegPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={6}
                        value={regPin}
                        onChange={(e) => {
                          setRegPin(digitsOnlyPin(e.target.value));
                          if (popupError) setPopupError(null);
                        }}
                        placeholder="6 digits"
                        autoComplete="new-password"
                        autoFocus
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 py-2 pr-10 pl-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-slate-100 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPin((v) => !v)}
                        aria-label={showRegPin ? 'Hide PIN' : 'Show PIN'}
                        className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showRegPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="popup-reg-confirm-pin"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Confirm 6-Digit PIN
                    </label>
                    <input
                      id="popup-reg-confirm-pin"
                      type={showRegPin ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={6}
                      value={regConfirmPin}
                      onChange={(e) => {
                        setRegConfirmPin(digitsOnlyPin(e.target.value));
                        if (popupError) setPopupError(null);
                      }}
                      placeholder="Re-enter 6 digits"
                      autoComplete="new-password"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 font-mono text-sm tracking-widest text-slate-900 dark:text-slate-100 placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={popupLoading || regPin.length !== 6 || regConfirmPin.length !== 6}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {popupLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{popupLoading ? 'Saving Account...' : registerActionLabel}</span>
                  </button>
                </form>
              </div>
            )}

            {popupError && (
              <div
                role="alert"
                className="mt-3.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-300"
              >
                {popupError}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
