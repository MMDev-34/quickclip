import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Eye,
  EyeOff,
  FileEdit,
  Loader2,
  Lock,
  X,
} from 'lucide-react';
import {
  fetchMyProfileChangeRequests,
  submitProfileChangeRequest,
} from '../api';
import { getStudentFullName } from '../lib/nameFormat';
import { mirrorProfileChangeRequestToFirestore } from '../services/firestoreAdmin';
import type { ProfileChangeRequestItem, StudentRecord } from '../types';

interface SettingsPageProps {
  student: StudentRecord;
  onSave: (updatedStudent: StudentRecord, newPin?: string) => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  onBackHome: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const BRANCH_OPTIONS = [
  'AIDS',
  'AIML',
  'CIVIL',
  'COMP',
  'CSE',
  'ENTC',
  'IT',
  'MECH',
  'ROBOTICS',
] as const;

const YEAR_OPTIONS = [
  '1st Year (F.Y. B.Tech)',
  '2nd Year (S.Y. B.Tech)',
  '3rd Year (T.Y. B.Tech)',
  '4th Year (B.Tech)',
] as const;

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

export function SettingsPage({
  student,
  onSave,
  onDeleteAccount,
  onBackHome,
}: SettingsPageProps) {
  const [email, setEmail] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  useEffect(() => {
    setEmail(student.email?.trim() || '');
    setNewPin('');
    setConfirmPin('');
    setShowPin(false);
    setErrorMsg(null);
    setDeleteError(null);

    setReqFirstName(currentFirst);
    setReqMiddleName(currentMiddle);
    setReqSurname(currentSurname);
    setReqBranch(student.department || '');
    setReqYear(student.year || '');
    setReqReason('');
    setReqError(null);
  }, [student, currentFirst, currentMiddle, currentSurname]);

  useEffect(() => {
    let cancelled = false;
    setLoadingRequests(true);
    fetchMyProfileChangeRequests(student.zprn)
      .then((res) => {
        if (!cancelled) setMyRequests(res.items);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingRequests(false);
      });
    return () => {
      cancelled = true;
    };
  }, [student.zprn]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || deleting) return;
    setErrorMsg(null);
    setSaveSuccess(false);

    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail && (cleanEmail.length > 120 || !EMAIL_PATTERN.test(cleanEmail))) {
      setErrorMsg('Enter a valid email address.');
      return;
    }

    if (newPin || confirmPin) {
      if (!/^\d{6}$/.test(newPin)) {
        setErrorMsg('New PIN must be exactly 6 numeric digits.');
        return;
      }
      if (newPin !== confirmPin) {
        setErrorMsg('New PIN and confirmation do not match.');
        return;
      }
    }

    const updatedStudent: StudentRecord = {
      ...student,
      email: cleanEmail || undefined,
    };

    setSaving(true);
    try {
      await onSave(updatedStudent, newPin || undefined);
      setNewPin('');
      setConfirmPin('');
      setSaveSuccess(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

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
      const res = await submitProfileChangeRequest({
        zprn: student.zprn,
        firstName,
        middleName,
        surname,
        department,
        year,
        reason: reqReason.trim(),
      });

      await mirrorProfileChangeRequestToFirestore({
        id: res.request.id,
        zprn: student.zprn,
        currentName: currentFullName,
        currentDepartment: student.department,
        currentYear: student.year,
        requestedFirstName: firstName,
        requestedMiddleName: middleName,
        requestedSurname: surname,
        requestedDepartment: department,
        requestedYear: year,
        reason: reqReason.trim(),
      });

      setMyRequests((prev) => [res.request, ...prev]);
      setReqReason('');
      setRequestOpen(false);
      setReqSuccess('Change request sent to the admin panel.');
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Could not submit change request.');
    } finally {
      setSubmittingReq(false);
    }
  }

  async function handleDeleteConfirm() {
    if (deleting || saving) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteAccount();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete account.');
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
    <main className="mx-auto max-w-[1160px] px-4 py-7 sm:px-6 lg:py-9">
      {/* Page Header */}
      <section className="qc-enter border-b border-[var(--qc-border)] pb-6">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          <span>Back to home</span>
        </button>

        <h1 className="mt-2 font-display text-[clamp(1.6rem,2.6vw,2.15rem)] font-medium leading-[1.15] tracking-[-0.025em] text-[var(--qc-fg)]">
          Account settings
        </h1>

        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--qc-fg-muted)]">
          <span className="font-mono font-medium text-[var(--qc-accent)] tabular-nums">
            {student.zprn}
          </span>
          <span aria-hidden="true">·</span>
          <span>{student.department || 'Student'}</span>
          <span aria-hidden="true">·</span>
          <span>{student.year || 'Student'}</span>
        </div>
      </section>

      {/* Main Content Split */}
      <div className="qc-enter qc-enter-delay-1 mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-10">
        {/* Left: Profile Identity Summary */}
        <aside className="space-y-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-[var(--qc-fg)]">
              Student record
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--qc-fg-muted)]">
              Your name, ZPRN, branch, and year are locked to the college registry. Submit a change request if anything needs updating.
            </p>
          </div>

          <dl className="divide-y divide-[var(--qc-border)] border-y border-[var(--qc-border)] text-xs">
            <div className="flex items-start justify-between gap-3 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">Full name</dt>
              <dd className="text-right font-medium text-[var(--qc-fg)] break-words">
                {currentFullName}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">ZPRN</dt>
              <dd className="font-mono font-medium text-[var(--qc-fg)] tabular-nums">
                {student.zprn}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">Branch</dt>
              <dd className="text-right font-medium text-[var(--qc-fg)]">
                {student.department || '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">Year</dt>
              <dd className="text-right font-medium text-[var(--qc-fg)]">
                {student.year || '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">Email</dt>
              <dd
                className={`truncate text-right font-medium ${
                  student.email ? 'text-[var(--qc-fg)]' : 'text-[var(--qc-fg-muted)]'
                }`}
                title={student.email || undefined}
              >
                {student.email || 'Not linked'}
              </dd>
            </div>
          </dl>
        </aside>

        {/* Right: Locked Identity + Request Apply + Email/PIN + Danger Zone */}
        <div className="space-y-6">
          {/* Locked Identity & Request Apply Card */}
          <section className="qc-card rounded-xl p-5 sm:p-7 space-y-5">
            <div className="flex flex-col gap-3 border-b border-[var(--qc-border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-[var(--qc-fg-muted)]" strokeWidth={1.75} aria-hidden="true" />
                  <h2 className="font-display text-sm font-semibold text-[var(--qc-fg)]">
                    Locked college identity
                  </h2>
                </div>
                <p className="mt-1 text-xs text-[var(--qc-fg-muted)]">
                  Name, ZPRN, branch, and year cannot be edited directly. Request an admin update if needed.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setRequestOpen((v) => !v);
                  setReqError(null);
                  setReqSuccess(null);
                }}
                className="inline-flex h-9 items-center gap-1.5 self-start rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:border-[var(--qc-accent)]/60 hover:bg-[var(--qc-raised)] transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:self-center"
              >
                {requestOpen ? (
                  <>
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Close request</span>
                  </>
                ) : (
                  <>
                    <FileEdit className="h-3.5 w-3.5 text-[var(--qc-accent)]" aria-hidden="true" />
                    <span>Request apply</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/60 px-3 py-2.5">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  Name
                </p>
                <p className="mt-1 text-xs font-medium text-[var(--qc-fg)] break-words">
                  {currentFullName}
                </p>
              </div>

              <div className="rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/60 px-3 py-2.5">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  ZPRN
                </p>
                <p className="mt-1 font-mono text-xs font-medium text-[var(--qc-fg)] tabular-nums">
                  {student.zprn}
                </p>
              </div>

              <div className="rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/60 px-3 py-2.5">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  Branch
                </p>
                <p className="mt-1 text-xs font-medium text-[var(--qc-fg)]">
                  {student.department || '—'}
                </p>
              </div>

              <div className="rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/60 px-3 py-2.5">
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--qc-fg-muted)]">
                  Year
                </p>
                <p className="mt-1 text-xs font-medium text-[var(--qc-fg)]">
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
                className="qc-enter space-y-4 rounded-xl border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] p-4 sm:p-5"
              >
                <div>
                  <h3 className="font-display text-sm font-medium text-[var(--qc-fg)]">
                    Request name, branch, or year change
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--qc-fg-muted)]">
                    Edit the details you want updated. An admin will review and apply your request.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                      className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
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
                      className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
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
                      className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                        if (e.target.value !== '__custom__') {
                          setReqBranch(e.target.value);
                        } else {
                          setReqBranch('');
                        }
                      }}
                      className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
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
                        className="mt-2 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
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
                        if (e.target.value !== '__custom__') {
                          setReqYear(e.target.value);
                        } else {
                          setReqYear('');
                        }
                      }}
                      className="mt-1 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2.5 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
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
                        className="mt-2 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 text-xs text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none"
                      />
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="req-reason"
                    className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                  >
                    Reason / note for admin
                  </label>
                  <textarea
                    id="req-reason"
                    rows={2}
                    maxLength={400}
                    value={reqReason}
                    onChange={(e) => setReqReason(e.target.value)}
                    placeholder="Optional (e.g. Spelling correction or branch transfer)"
                    className="mt-1 w-full resize-none rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3 py-2 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none"
                  />
                </div>

                {reqError && (
                  <p
                    role="alert"
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {reqError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={submittingReq}
                    onClick={() => {
                      setRequestOpen(false);
                      setReqError(null);
                    }}
                    className="h-9 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] px-4 text-xs font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReq}
                    className="qc-btn-accent inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 cursor-pointer"
                  >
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

            {/* Submitted Requests History */}
            {(loadingRequests || myRequests.length > 0) && (
              <div className="border-t border-[var(--qc-border)] pt-4">
                <h3 className="text-xs font-medium text-[var(--qc-fg-secondary)]">
                  Your change requests
                </h3>
                {loadingRequests && myRequests.length === 0 ? (
                  <p className="mt-2 text-xs text-[var(--qc-fg-muted)]">Loading requests...</p>
                ) : (
                  <div className="mt-2.5 divide-y divide-[var(--qc-border)] rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-bg)]">
                    {myRequests.slice(0, 5).map((r) => {
                      const reqFullName = [
                        r.requestedFirstName,
                        r.requestedMiddleName,
                        r.requestedSurname,
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <div key={r.id} className="flex flex-col gap-1.5 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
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
                          <div className="flex items-center gap-2.5 shrink-0">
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
                              {r.status === 'pending' && <Clock className="h-3 w-3" aria-hidden="true" />}
                              {r.status}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Editable Settings: Email & 6-digit PIN */}
          <form
            onSubmit={handleSubmit}
            className="qc-card rounded-xl p-5 sm:p-7 space-y-6"
          >
            {/* Email Section */}
            <section className="space-y-2">
              <label
                htmlFor="settings-email"
                className="block font-display text-sm font-semibold text-[var(--qc-fg)]"
              >
                Email address
              </label>
              <input
                id="settings-email"
                type="email"
                maxLength={120}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                  if (saveSuccess) setSaveSuccess(false);
                }}
                placeholder="name@college.edu"
                className="h-10 w-full rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)] px-3 text-[13px] text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:bg-[var(--qc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20 transition-colors duration-150"
              />
              <p className="text-xs text-[var(--qc-fg-muted)]">
                Displayed on your profile and used for account recovery notices.
              </p>
            </section>

            {/* Reset 6-digit PIN Section */}
            <section className="space-y-3 border-t border-[var(--qc-border)] pt-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-[var(--qc-fg)]">
                  Reset 6-digit PIN
                </h2>
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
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
                    value={newPin}
                    onChange={(e) => {
                      setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (errorMsg) setErrorMsg(null);
                      if (saveSuccess) setSaveSuccess(false);
                    }}
                    placeholder="6 digits"
                    className="mt-1.5 h-10 w-full rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)] px-3 font-mono text-[13px] tracking-[0.2em] text-[var(--qc-fg)] placeholder:font-sans placeholder:tracking-normal placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:bg-[var(--qc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20 transition-colors duration-150 tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-confirm-pin"
                    className="block text-xs font-medium text-[var(--qc-fg-secondary)]"
                  >
                    Confirm PIN
                  </label>
                  <input
                    id="settings-confirm-pin"
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    value={confirmPin}
                    onChange={(e) => {
                      setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                      if (errorMsg) setErrorMsg(null);
                      if (saveSuccess) setSaveSuccess(false);
                    }}
                    placeholder="Re-enter 6 digits"
                    className="mt-1.5 h-10 w-full rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)] px-3 font-mono text-[13px] tracking-[0.2em] text-[var(--qc-fg)] placeholder:font-sans placeholder:tracking-normal placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:bg-[var(--qc-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20 transition-colors duration-150 tabular-nums"
                  />
                </div>
              </div>

              <p className="text-xs text-[var(--qc-fg-muted)]">
                Leave both fields empty to keep your current PIN unchanged.
              </p>
            </section>

            {/* Feedback Messages */}
            {errorMsg && (
              <p
                role="alert"
                className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
              >
                {errorMsg}
              </p>
            )}

            {saveSuccess && (
              <div className="flex items-center gap-2 rounded-[8px] border border-[var(--qc-positive)]/30 bg-[var(--qc-positive)]/8 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-positive)]">
                <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>Settings saved.</span>
              </div>
            )}

            {/* Form Footer */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--qc-border)] pt-5">
              <button
                type="button"
                disabled={saving || deleting}
                onClick={onBackHome}
                className="h-9 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] px-4 text-xs font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] active:scale-[0.98] disabled:opacity-50 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || deleting}
                className="qc-btn-accent inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] active:scale-[0.98] disabled:opacity-50 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>Save changes</span>
                )}
              </button>
            </div>
          </form>

          {/* Delete Account Section */}
          <section className="qc-card rounded-xl border-[var(--qc-danger)]/25 p-5 sm:p-7">
            {!confirmDelete ? (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-semibold text-[var(--qc-danger)]">
                    Delete account
                  </h2>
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
                  disabled={saving || deleting}
                  onClick={() => {
                    setConfirmDelete(true);
                    setDeleteError(null);
                  }}
                  className="h-9 self-start rounded-[8px] border border-[var(--qc-danger)]/35 bg-[var(--qc-danger)]/8 px-4 text-xs font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/15 active:scale-[0.98] disabled:opacity-50 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer sm:self-center"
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
                    className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/8 px-3.5 py-2 text-xs font-medium text-[var(--qc-danger)]"
                  >
                    {deleteError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => {
                      setConfirmDelete(false);
                      setDeleteError(null);
                    }}
                    className="h-9 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] px-4 text-xs font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDeleteConfirm()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-danger)] px-4 text-xs font-medium text-white hover:opacity-90 active:scale-[0.98] disabled:opacity-50 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer"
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
