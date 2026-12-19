import { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  LogOut,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import { getOriginFromEvent, type ThemeTransitionOrigin } from '../lib/themeTransition';
import type { StudentRecord } from '../types';
import { HairlineProfileAvatar } from './HairlineProfileAvatar';
import type { ThemeMode } from './HomeWorkspace';

interface ProfileMenuProps {
  student: StudentRecord;
  theme: ThemeMode;
  savedCount?: number;
  onToggleTheme: (next: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  onOpenSavedTexts: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
}

function getUserInitials(student: StudentRecord): string {
  const first = student.firstName?.trim();
  const surname = student.surname?.trim();
  if (first && surname) {
    return `${first[0]}${surname[0]}`.toUpperCase();
  }
  const parts = student.fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  if (parts.length === 1 && parts[0].length >= 2) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (parts.length === 1 && parts[0].length === 1) {
    return parts[0].toUpperCase();
  }
  return student.zprn.slice(0, 2).toUpperCase() || 'QC';
}


function getDisplayFullName(student: StudentRecord): string {
  const first = student.firstName?.trim() || '';
  const middle = student.middleName?.trim() || '';
  const surname = student.surname?.trim() || '';
  const composed = [first, middle, surname].filter(Boolean).join(' ');
  if (first && middle && surname) {
    return composed;
  }
  return student.fullName.trim() || composed;
}

export function ProfileMenu({
  student,
  theme,
  savedCount,
  onToggleTheme,
  onOpenSavedTexts,
  onOpenSettings,
  onLogout,
}: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const [copiedZprn, setCopiedZprn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const initials = getUserInitials(student);
  const displayFullName = getDisplayFullName(student);

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setErrorMsg(null);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        setErrorMsg(null);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  async function handleCopyZprn() {
    try {
      await navigator.clipboard.writeText(student.zprn);
      setCopiedZprn(true);
      window.setTimeout(() => setCopiedZprn(false), 1600);
    } catch {
      setErrorMsg('Could not copy ZPRN.');
    }
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setErrorMsg(null);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Open profile for ${displayFullName}`}
        title={displayFullName}
        className="group relative inline-flex h-10 w-10 items-center justify-center rounded-[12px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--qc-surface)]"
      >
        <HairlineProfileAvatar initials={initials} size="sm" active={open} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Student profile"
          className="qc-enter absolute right-0 mt-2.5 w-[320px] overflow-hidden rounded-2xl border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] shadow-[0_18px_40px_rgba(0,0,0,0.16)] dark:shadow-[0_20px_48px_rgba(0,0,0,0.55)] z-50"
        >
          {/* Identity Header */}
          <div className="flex items-center gap-3.5 border-b border-[var(--qc-border)] bg-[var(--qc-raised)]/55 px-4 py-4">
            <HairlineProfileAvatar initials={initials} size="lg" active />
            <div className="min-w-0 flex-1">
              <p className="font-display text-[15px] font-semibold leading-snug text-[var(--qc-fg)] break-words">
                {displayFullName}
              </p>
              <div className="mt-1 flex items-center gap-1.5">
                <span className="font-mono text-xs font-medium text-[var(--qc-accent)] tabular-nums">
                  {student.zprn}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyZprn()}
                  title="Copy ZPRN"
                  aria-label="Copy ZPRN"
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--qc-fg-muted)] hover:bg-[var(--qc-surface)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
                >
                  {copiedZprn ? (
                    <Check className="h-3 w-3 text-[var(--qc-positive)]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Complete Student Details Ledger */}
          <dl className="divide-y divide-[var(--qc-border)] px-4 text-xs">
            <div className="flex items-start justify-between gap-4 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">Full name</dt>
              <dd className="text-right font-medium leading-snug text-[var(--qc-fg)] break-words">
                {displayFullName}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">ZPRN</dt>
              <dd className="font-mono font-medium text-[var(--qc-fg)] tabular-nums">
                {student.zprn}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">Branch</dt>
              <dd className="truncate text-right font-medium text-[var(--qc-fg)]">
                {student.department || 'Not specified'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
              <dt className="text-[var(--qc-fg-muted)] shrink-0">Year</dt>
              <dd className="truncate text-right font-medium text-[var(--qc-fg)]">
                {student.year || 'Not specified'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2.5">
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

          {/* Appearance + Quick Links */}
          <div className="border-t border-[var(--qc-border)] p-2 space-y-1">
            <div className="flex items-center justify-between rounded-[8px] px-2.5 py-2 text-xs">
              <span className="text-[var(--qc-fg-muted)]">Theme</span>
              <div className="inline-flex items-center gap-0.5 rounded-[7px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-0.5">
                <button
                  type="button"
                  onClick={(e) => onToggleTheme('light', getOriginFromEvent(e))}
                  className={`inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                    theme === 'light'
                      ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                  }`}
                >
                  <Sun className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                  <span>Light</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => onToggleTheme('dark', getOriginFromEvent(e))}
                  className={`inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium transition-colors cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                  }`}
                >
                  <Moon className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                  <span>Dark</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSavedTexts();
              }}
              className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-2 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Bookmark className="h-3.5 w-3.5 text-[var(--qc-fg-muted)]" strokeWidth={1.6} aria-hidden="true" />
                <span>Saved texts</span>
              </span>
              {typeof savedCount === 'number' && (
                <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                  {savedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5 text-[var(--qc-fg-muted)]" strokeWidth={1.6} aria-hidden="true" />
              <span>Settings</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-xs font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              <span>Logout</span>
            </button>

            {errorMsg && (
              <p role="alert" className="px-2.5 py-1.5 text-[11px] font-medium text-[var(--qc-danger)]">
                {errorMsg}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
