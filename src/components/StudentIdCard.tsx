import { useEffect, useMemo, useState } from 'react';
import { Check, Pencil, ShieldCheck, X } from 'lucide-react';
import { auth } from '../firebase';
import { getStudentFullName } from '../lib/nameFormat';
import { reportClientError } from '../services/errorReporter';
import { saveUserPreferences } from '../services/firestoreRooms';
import {
  AVATAR_CHANGE_EVENT,
  ILLUSTRATED_AVATARS,
  IllustratedAvatar,
  loadSavedAvatarId,
  saveAvatarId,
  type AvatarCategory,
} from './IllustratedAvatars';
import type { StudentRecord } from '../types';

interface StudentIdCardProps {
  student: StudentRecord;
  emailLinked: boolean;
}

const DEPARTMENT_LABELS: Record<string, string> = {
  AIDS: 'B.Tech AIDS',
  AIML: 'B.Tech AIML',
  CIVIL: 'B.Tech Civil',
  COMPUTER: 'B.Tech Computer',
  'E&C': 'B.Tech E&C',
  'E&TC': 'B.Tech E&TC',
  ELECTRICAL: 'B.Tech Electrical',
  IT: 'B.Tech IT',
  MECHANICAL: 'B.Tech Mechanical',
  'R&A': 'B.Tech R&A',
};

const AVATAR_TABS: ReadonlyArray<{ id: 'all' | AvatarCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'boys', label: 'Persons' },
  { id: 'girls', label: 'Girls' },
  { id: 'animals', label: 'Animals' },
  { id: 'other', label: 'Other' },
];

// Standard Code 39 bar/space width patterns (9 elements: bar, space, bar, space, ...)
const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  '*': 'nwnnwnwnn',
};

function buildCode39Bars(rawValue: string): { bars: Array<{ x: number; w: number }>; width: number } {
  const sanitized = rawValue.toUpperCase().replace(/[^0-9A-Z\-. ]/g, '');
  const payload = `*${sanitized || 'QUICKCLIP'}*`;
  const narrow = 1;
  const wide = 2.4;
  const gap = 1.2;

  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 0;

  for (let i = 0; i < payload.length; i += 1) {
    const ch = payload[i];
    const pattern = CODE39_PATTERNS[ch] ?? CODE39_PATTERNS['-'];
    for (let j = 0; j < pattern.length; j += 1) {
      const unitWidth = pattern[j] === 'w' ? wide : narrow;
      if (j % 2 === 0) {
        bars.push({ x: Number(cursor.toFixed(2)), w: unitWidth });
      }
      cursor += unitWidth;
    }
    if (i < payload.length - 1) {
      cursor += gap;
    }
  }

  return { bars, width: Number(cursor.toFixed(2)) };
}

function getShortDepartmentLabel(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return 'B.Tech';
  return DEPARTMENT_LABELS[trimmed.toUpperCase()] ?? trimmed;
}

export function StudentIdCard({ student, emailLinked }: StudentIdCardProps) {
  const fullName = getStudentFullName(student);
  const shortDepartment = getShortDepartmentLabel(student.department || '');
  const barcode = useMemo(() => buildCode39Bars(student.zprn), [student.zprn]);

  const [avatarId, setAvatarId] = useState<string>(() => loadSavedAvatarId(student.zprn));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | AvatarCategory>('all');

  useEffect(() => {
    const normalized = student.zprn.trim().toUpperCase();
    setAvatarId(loadSavedAvatarId(normalized));

    function handleAvatarChange(event: Event) {
      const detail = (event as CustomEvent<{ zprn?: string; avatarId?: string }>).detail;
      if (!detail || detail.zprn === normalized) {
        setAvatarId(detail?.avatarId ?? loadSavedAvatarId(normalized));
      }
    }

    window.addEventListener(AVATAR_CHANGE_EVENT, handleAvatarChange);
    return () => window.removeEventListener(AVATAR_CHANGE_EVENT, handleAvatarChange);
  }, [student.zprn]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickerOpen]);

  function handleSelectAvatar(nextId: string) {
    setAvatarId(nextId);
    saveAvatarId(student.zprn, nextId);
    setPickerOpen(false);

    const activeUid = auth.currentUser?.uid;
    if (activeUid) {
      void saveUserPreferences(activeUid, student.zprn, { avatarId: nextId }).catch((err) => {
        void reportClientError({
          error: err,
          context: 'Save avatar preference',
          source: 'firestore',
        });
      });
    }
  }

  const visibleAvatars =
    activeTab === 'all'
      ? ILLUSTRATED_AVATARS
      : ILLUSTRATED_AVATARS.filter((item) => item.category === activeTab);

  return (
    <>
      <article
        aria-label={`Digital student ID card for ${fullName}`}
        className="group relative mx-auto w-full max-w-[300px] overflow-hidden rounded-[16px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] shadow-[0_1px_2px_rgba(15,23,42,0.06),0_12px_28px_-14px_rgba(15,23,42,0.18)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_2px_6px_rgba(15,23,42,0.08),0_18px_36px_-14px_rgba(15,23,42,0.22)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),0_14px_30px_-14px_rgba(0,0,0,0.65)] lg:mx-0 lg:max-w-none"
      >
        {/* Top College Accent Strip */}
        <div className="relative h-2 bg-gradient-to-r from-[#1e3a8a] via-[#1d4ed8] to-[#2563eb]" />

        {/* Card Body */}
        <div className="px-5 pb-4 pt-3">
          {/* Lanyard Slot Cutout */}
          <div className="flex justify-center" aria-hidden="true">
            <div className="h-[7px] w-12 rounded-full border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] shadow-[inset_0_1px_2px_rgba(15,23,42,0.14)] dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.6)]" />
          </div>

          {/* College Header */}
          <header className="mt-3 border-b border-[var(--qc-border)] pb-3 text-center">
            <div className="flex items-center justify-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#1d4ed8]/30 bg-[#1d4ed8]/10 font-display text-[10px] font-bold text-[#1d4ed8] dark:border-[#60a5fa]/35 dark:bg-[#1d4ed8]/20 dark:text-[#93c5fd]"
              >
                Z
              </span>
              <p className="font-display text-[15px] font-extrabold tracking-[0.08em] text-[#1e3a8a] dark:text-[#dbeafe]">
                ZEAL
              </p>
              <span className="font-display text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--qc-fg-secondary)]">
                Institutes
              </span>
            </div>

            <h2 className="mt-1.5 font-display text-[11px] font-semibold leading-[1.3] tracking-[0.015em] text-[var(--qc-fg)]">
              Zeal College of Engineering &amp; Research, Pune
            </h2>
          </header>

          {/* Compact Square Illustrated Portrait (Click to Change) */}
          <div className="mt-3.5 flex flex-col items-center">
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              title="Change ID card illustration"
              aria-label="Change ID card illustration"
              className="group/photo relative h-[76px] w-[76px] overflow-hidden rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-raised)] shadow-[0_1px_2px_rgba(15,23,42,0.08)] transition-all duration-150 hover:border-[var(--qc-accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40 cursor-pointer"
            >
              <IllustratedAvatar avatarId={avatarId} className="h-full w-full transition-transform duration-200 group-hover/photo:scale-105" />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/0 transition-colors duration-150 group-hover/photo:bg-slate-950/35">
                <Pencil
                  className="h-4 w-4 text-white opacity-0 transition-opacity duration-150 group-hover/photo:opacity-100"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="mt-1.5 text-[10.5px] font-medium text-[var(--qc-fg-muted)] hover:text-[var(--qc-accent)] transition-colors cursor-pointer"
            >
              Change avatar
            </button>
          </div>

          {/* Student Identity Details */}
          <div className="mt-2.5 text-center">
            <p className="font-display text-[14.5px] font-semibold leading-snug tracking-[-0.015em] text-[var(--qc-fg)] break-words">
              {fullName}
            </p>
          </div>

          <dl className="mt-3 space-y-1.5 border-t border-[var(--qc-border)] pt-2.5 text-[11.5px]">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="shrink-0 font-medium text-[var(--qc-fg-muted)]">ZPRN</dt>
              <dd className="font-mono font-semibold text-[var(--qc-fg)] tabular-nums">
                {student.zprn}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="shrink-0 font-medium text-[var(--qc-fg-muted)]">Dept</dt>
              <dd className="text-right font-medium text-[var(--qc-fg)]">
                {shortDepartment}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="shrink-0 font-medium text-[var(--qc-fg-muted)]">Year</dt>
              <dd className="text-right font-medium leading-snug text-[var(--qc-fg)]">
                {student.year || '—'}
              </dd>
            </div>
          </dl>

          {/* Dynamic Code 39 Barcode */}
          <div className="mt-3.5 rounded-[8px] border border-[var(--qc-border)] bg-white px-3 py-2 dark:bg-[#f4f6fa]">
            <svg
              viewBox={`0 0 ${barcode.width} 32`}
              preserveAspectRatio="none"
              className="h-7 w-full"
              shapeRendering="crispEdges"
              role="img"
              aria-label={`Barcode for ZPRN ${student.zprn}`}
            >
              {barcode.bars.map((bar, idx) => (
                <rect key={`${bar.x}-${idx}`} x={bar.x} y={0} width={bar.w} height={32} fill="#0f172a" />
              ))}
            </svg>
            <p className="mt-1 text-center font-mono text-[10px] font-medium tracking-[0.22em] text-[#334155] tabular-nums">
              {student.zprn}
            </p>
          </div>

          {/* Footer Verification Strip */}
          <footer className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--qc-border)] pt-2.5 text-[10.5px]">
            <span className="inline-flex items-center gap-1 font-medium text-[var(--qc-fg-secondary)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#1d4ed8] dark:text-[#60a5fa]" strokeWidth={1.8} aria-hidden="true" />
              <span>Verified student</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--qc-fg-muted)]">
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${
                  emailLinked ? 'bg-[var(--qc-positive)]' : 'bg-[var(--qc-fg-muted)]/45'
                }`}
              />
              <span>{emailLinked ? 'Email linked' : 'No email'}</span>
            </span>
          </footer>
        </div>
      </article>

      {/* Avatar Picker Modal */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          onClick={() => setPickerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="avatar-picker-title"
        >
          <div
            className="qc-enter w-full max-w-[500px] rounded-2xl border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] p-5 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="avatar-picker-title"
                  className="font-display text-base font-semibold text-[var(--qc-fg)]"
                >
                  Choose ID illustration
                </h3>
                <p className="mt-0.5 text-xs text-[var(--qc-fg-muted)]">
                  Pick from 14 illustrated avatars for your student ID card.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="Close illustration picker"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>

            {/* Category Tabs (clean underline style) */}
            <div className="mt-4 flex items-center gap-4 overflow-x-auto border-b border-[var(--qc-border)]">
              {AVATAR_TABS.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative pb-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[var(--qc-fg)]'
                        : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg-secondary)]'
                    }`}
                  >
                    {tab.label}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--qc-accent)]"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Avatar Grid */}
            <div className="mt-4 grid max-h-[340px] grid-cols-3 gap-3 overflow-y-auto pr-0.5 sm:grid-cols-4">
              {visibleAvatars.map((item) => {
                const selected = item.id === avatarId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectAvatar(item.id)}
                    aria-pressed={selected}
                    className={`group/item flex flex-col items-center rounded-[12px] border p-2 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40 ${
                      selected
                        ? 'border-[var(--qc-accent)] bg-[var(--qc-accent)]/6'
                        : 'border-[var(--qc-border)] bg-[var(--qc-bg)] hover:border-[var(--qc-border-strong)] hover:bg-[var(--qc-raised)]'
                    }`}
                  >
                    <div className="relative h-16 w-16 overflow-hidden rounded-[10px] border border-[var(--qc-border)] transition-transform duration-150 group-hover/item:scale-[1.04]">
                      <IllustratedAvatar avatarId={item.id} className="h-full w-full" />
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--qc-accent)] text-white shadow-sm"
                        >
                          <Check className="h-2.5 w-2.5" strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <span className="mt-1.5 text-[11px] font-medium text-[var(--qc-fg-secondary)]">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
