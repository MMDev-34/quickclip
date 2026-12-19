import { useState } from 'react';
import { Trash2, XCircle } from 'lucide-react';
import { toFirstLastName } from '../lib/nameFormat';
import type { RoomState } from '../types';

const EXTEND_TIMELINES = [
  { minutes: 60, label: '1 hr' },
  { minutes: 720, label: '12 hr' },
  { minutes: 2880, label: '2 days' },
  { minutes: 10080, label: '7 days' },
] as const;

interface CreatorControlsPanelProps {
  room: RoomState;
  isCreator: boolean;
  hasBoardContent: boolean;
  onUpdateSettings: (settings: {
    isLocked?: boolean;
    allowParticipantPosts?: boolean;
  }) => void;
  onExtendTimer: (minutes: number) => void;
  onClearBoard: () => void;
  onExpireRoom: () => void;
}

function ToggleSwitch({
  checked,
  label,
  description,
  onToggle,
}: {
  checked: boolean;
  label: string;
  description: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="group flex w-full items-center justify-between gap-4 py-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40 focus-visible:rounded-[8px]"
    >
      <div className="min-w-0">
        <span className="block text-[13px] font-medium text-[var(--qc-fg)]">
          {label}
        </span>
        <span className="mt-0.5 block text-xs text-[var(--qc-fg-muted)]">
          {description}
        </span>
      </div>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 ${
          checked
            ? 'border-[var(--qc-accent)] bg-[var(--qc-accent)]'
            : 'border-[var(--qc-border-strong)] bg-[var(--qc-raised)]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition-transform duration-150 ${
            checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
    </button>
  );
}

export function CreatorControlsPanel({
  room,
  isCreator,
  hasBoardContent,
  onUpdateSettings,
  onExtendTimer,
  onClearBoard,
  onExpireRoom,
}: CreatorControlsPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmExpire, setConfirmExpire] = useState(false);
  const [extendedMinutes, setExtendedMinutes] = useState<number | null>(null);

  if (!isCreator) {
    return (
      <section className="px-5 py-4">
        <h2 className="font-display text-[13px] font-semibold text-[var(--qc-fg)]">
          Room details
        </h2>
        <dl className="mt-3 divide-y divide-[var(--qc-border)] text-xs">
          <div className="flex items-center justify-between gap-3 py-2 first:pt-0">
            <dt className="text-[var(--qc-fg-muted)]">Host</dt>
            <dd className="truncate text-right font-medium text-[var(--qc-fg)]">
              {toFirstLastName(room.creatorName)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-[var(--qc-fg-muted)]">Board editing</dt>
            <dd className="text-right font-medium text-[var(--qc-fg)]">
              {room.allowParticipantPosts ? 'All members' : 'Host only'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-[var(--qc-fg-muted)]">Entry</dt>
            <dd className="text-right font-medium text-[var(--qc-fg)]">
              {room.isLocked ? 'Locked' : room.hasPassword ? 'Password' : 'Open'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-2 last:pb-0">
            <dt className="text-[var(--qc-fg-muted)]">Board limit</dt>
            <dd className="font-mono text-right font-medium text-[var(--qc-fg)] tabular-nums">
              {Math.floor(room.maxTextBytes / 1024)} KB
            </dd>
          </div>
        </dl>
      </section>
    );
  }

  function handleExtendClick(minutes: number) {
    onExtendTimer(minutes);
    setExtendedMinutes(minutes);
    window.setTimeout(() => {
      setExtendedMinutes((curr) => (curr === minutes ? null : curr));
    }, 1800);
  }

  return (
    <section className="px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-[13px] font-semibold text-[var(--qc-fg)]">
          Host controls
        </h2>
        <span className="text-[11px] text-[var(--qc-fg-muted)]">Live</span>
      </div>

      {/* Tactile Room Switches */}
      <div className="mt-2 divide-y divide-[var(--qc-border)]">
        <ToggleSwitch
          checked={room.isLocked}
          label="Lock room"
          description={room.isLocked ? 'New joins blocked' : 'Accepting new joins'}
          onToggle={() => onUpdateSettings({ isLocked: !room.isLocked })}
        />
        <ToggleSwitch
          checked={room.allowParticipantPosts}
          label="Member editing"
          description={
            room.allowParticipantPosts
              ? 'Everyone can edit board'
              : 'Host-only editing active'
          }
          onToggle={() =>
            onUpdateSettings({ allowParticipantPosts: !room.allowParticipantPosts })
          }
        />
      </div>

      {/* Expiry Timeline Segmented Control */}
      <div className="mt-3 border-t border-[var(--qc-border)] pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--qc-fg-secondary)]">
            Reset expiry
          </span>
          {extendedMinutes !== null && (
            <span className="text-xs font-medium text-[var(--qc-positive)]">
              Updated
            </span>
          )}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-0.5 rounded-[9px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-0.5">
          {EXTEND_TIMELINES.map((opt) => {
            const isCurrent = room.inactivityTtlMs === opt.minutes * 60 * 1000;
            return (
              <button
                key={opt.minutes}
                type="button"
                onClick={() => handleExtendClick(opt.minutes)}
                className={`h-8 rounded-[6px] text-xs font-medium tabular-nums transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40 ${
                  isCurrent
                    ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                    : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Destructive Actions */}
      <div className="mt-3.5 border-t border-[var(--qc-border)] pt-3.5">
        {confirmClear ? (
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--qc-danger)]/25 bg-[var(--qc-danger)]/8 px-3 py-2 text-xs">
            <span className="font-medium text-[var(--qc-danger)]">Clear board?</span>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onClearBoard();
                  setConfirmClear(false);
                }}
                className="font-semibold text-[var(--qc-danger)] underline underline-offset-2 cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="font-medium text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : confirmExpire ? (
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--qc-danger)]/25 bg-[var(--qc-danger)]/8 px-3 py-2 text-xs">
            <span className="font-medium text-[var(--qc-danger)]">End room now?</span>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onExpireRoom();
                  setConfirmExpire(false);
                }}
                className="font-semibold text-[var(--qc-danger)] underline underline-offset-2 cursor-pointer"
              >
                End
              </button>
              <button
                type="button"
                onClick={() => setConfirmExpire(false)}
                className="font-medium text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-[1.4fr_1fr] gap-2">
            <button
              type="button"
              disabled={!hasBoardContent}
              onClick={() => {
                setConfirmExpire(false);
                setConfirmClear(true);
              }}
              className="flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] disabled:opacity-40 transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0 text-[var(--qc-fg-muted)]" strokeWidth={1.6} aria-hidden="true" />
              <span className="truncate">Clear shared board</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setConfirmClear(false);
                setConfirmExpire(true);
              }}
              className="flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--qc-danger)]/25 px-2.5 text-xs font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-danger)]/40"
            >
              <XCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} aria-hidden="true" />
              <span>End room</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
