import type { StudentRecord } from '../types';
import { formatRoomCode } from '../api';
import { DIRECT_ZPRN_LOGIN_ENABLED } from '../authMode';
import type { ThemeTransitionOrigin } from '../lib/themeTransition';
import type { ThemeMode } from './HomeWorkspace';
import { ProfileMenu } from './ProfileMenu';

interface TopBarProps {
  student: StudentRecord | null;
  theme: ThemeMode;
  activeView: 'home' | 'saved' | 'settings' | 'admin';
  savedCount?: number;
  activeRoomCode: string | null;
  activeRoomName: string | null;
  onToggleTheme: (next: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  onNavigateHome: () => void;
  onOpenSavedTexts: () => void;
  onOpenSettings: () => void;
  onOpenVerify: () => void;
  onLeaveRoom: () => void;
  onLogout: () => void;
}

export function TopBar({
  student,
  theme,
  activeView,
  savedCount,
  activeRoomCode,
  activeRoomName,
  onToggleTheme,
  onNavigateHome,
  onOpenSavedTexts,
  onOpenSettings,
  onOpenVerify,
  onLeaveRoom,
  onLogout,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-14 border-b border-[var(--qc-border)] bg-[var(--qc-surface)]/95 backdrop-blur-sm transition-colors duration-150">
      <div className="mx-auto flex h-full max-w-[1160px] items-center justify-between gap-8 px-4 sm:px-6">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            if (activeRoomCode) {
              onLeaveRoom();
            } else {
              onNavigateHome();
            }
          }}
          className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[var(--qc-fg)] whitespace-nowrap shrink-0"
        >
          QuickClip
        </a>

        {activeRoomCode ? (
          <nav
            aria-label="Workspace breadcrumb"
            className="hidden md:flex items-center gap-2.5 text-sm text-[var(--qc-fg-muted)] min-w-0"
          >
            <button
              type="button"
              onClick={onLeaveRoom}
              className="hover:text-[var(--qc-fg)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Rooms
            </button>
            <span aria-hidden="true">/</span>
            <span className="truncate max-w-[260px] font-medium text-[var(--qc-fg)]">
              {activeRoomName || 'Room'}
            </span>
            <span aria-hidden="true">/</span>
            <span className="font-mono text-xs font-medium text-[var(--qc-accent)] whitespace-nowrap shrink-0 tabular-nums">
              {formatRoomCode(activeRoomCode)}
            </span>
          </nav>
        ) : (
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-normal text-[var(--qc-fg-secondary)]"
          >
            {student && (
              <button
                type="button"
                onClick={onNavigateHome}
                className={`transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'home'
                    ? 'font-medium text-[var(--qc-fg)] underline underline-offset-4 decoration-[var(--qc-accent)] decoration-[1.5px]'
                    : 'hover:text-[var(--qc-fg)] hover:underline underline-offset-4 decoration-[var(--qc-border-strong)]'
                }`}
              >
                Home
              </button>
            )}
            {activeView === 'home' && (
              <>
                <a
                  href="#create-room"
                  className="hover:text-[var(--qc-fg)] hover:underline underline-offset-4 decoration-[var(--qc-border-strong)] transition-colors duration-150 whitespace-nowrap shrink-0"
                >
                  Create room
                </a>
                <a
                  href="#join-room"
                  className="hover:text-[var(--qc-fg)] hover:underline underline-offset-4 decoration-[var(--qc-border-strong)] transition-colors duration-150 whitespace-nowrap shrink-0"
                >
                  Join room
                </a>
              </>
            )}
            {student && (
              <button
                type="button"
                onClick={onOpenSavedTexts}
                className={`transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'saved'
                    ? 'font-medium text-[var(--qc-fg)] underline underline-offset-4 decoration-[var(--qc-accent)] decoration-[1.5px]'
                    : 'hover:text-[var(--qc-fg)] hover:underline underline-offset-4 decoration-[var(--qc-border-strong)]'
                }`}
              >
                Saved texts
              </button>
            )}
          </nav>
        )}

        <div className="flex items-center gap-2.5 shrink-0">
          {activeRoomCode && (
            <button
              type="button"
              onClick={onLeaveRoom}
              className="h-9 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] active:scale-[0.98] transition-[color,background-color,border-color,opacity,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Leave room
            </button>
          )}

          {student ? (
            <ProfileMenu
              student={student}
              theme={theme}
              savedCount={savedCount}
              onToggleTheme={onToggleTheme}
              onOpenSavedTexts={onOpenSavedTexts}
              onOpenSettings={onOpenSettings}
              onLogout={onLogout}
            />
          ) : (
            <button
              type="button"
              onClick={onOpenVerify}
              className="h-9 rounded-[8px] bg-[var(--qc-fg)] px-4 text-[13px] font-medium text-[var(--qc-bg)] hover:opacity-90 active:scale-[0.98] transition-[color,background-color,border-color,opacity,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
            >
              {DIRECT_ZPRN_LOGIN_ENABLED ? 'Login with ZPRN' : 'Login or register'}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
