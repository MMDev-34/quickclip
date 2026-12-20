import { useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  LogOut,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/src/components/ui/avatar';
import { Button } from '@/src/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/src/components/ui/dropdown-menu';
import { ToggleGroup, ToggleGroupItem } from '@/src/components/ui/toggle-group';
import { getStudentShortName } from '../lib/nameFormat';
import { getOriginFromEvent, type ThemeTransitionOrigin } from '../lib/themeTransition';
import type { StudentRecord } from '../types';
import type { ThemeMode } from './HomeWorkspace';
import { useStudentAvatar } from './IllustratedAvatars';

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

function getDisplayFirstLastName(student: StudentRecord): string {
  const first = student.firstName?.trim() || '';
  const surname = student.surname?.trim() || '';
  if (first && surname) {
    return `${first} ${surname}`;
  }
  return getStudentShortName(student);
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
  const [copiedZprn, setCopiedZprn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const initials = getUserInitials(student);
  const displayName = getDisplayFirstLastName(student);
  const avatar = useStudentAvatar(student.zprn);

  async function handleCopyZprn(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(student.zprn);
      setCopiedZprn(true);
      setErrorMsg(null);
      window.setTimeout(() => setCopiedZprn(false), 1600);
    } catch {
      setErrorMsg('Could not copy ZPRN.');
    }
  }

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) setErrorMsg(null);
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Open profile for ${displayName}`}
          title={displayName}
          className="group relative inline-flex size-9 shrink-0 items-center justify-center rounded-full outline-none ring-1 ring-border transition-[box-shadow,transform] duration-150 hover:ring-2 hover:ring-primary/40 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:ring-2 data-[state=open]:ring-primary active:scale-[0.96] cursor-pointer"
        >
          <Avatar className="size-9 border-0">
            <AvatarImage src={avatar.src} alt={displayName} />
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" sideOffset={10} className="w-72 p-0">
        {/* Identity Header */}
        <DropdownMenuLabel className="flex items-center gap-3 p-3.5 font-normal">
          <Avatar className="size-11">
            <AvatarImage src={avatar.src} alt={displayName} />
            <AvatarFallback className="text-xs">{initials}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate font-display text-sm font-semibold text-foreground">
              {displayName}
            </span>
            <div className="flex items-center gap-1">
              <span className="font-mono text-xs font-medium text-primary tabular-nums">
                {student.zprn}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={handleCopyZprn}
                title="Copy ZPRN"
                aria-label="Copy ZPRN"
                className="size-5 text-muted-foreground hover:text-foreground"
              >
                {copiedZprn ? (
                  <Check className="text-positive" aria-hidden="true" />
                ) : (
                  <Copy aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>
        </DropdownMenuLabel>

        {/* Compact Student Details */}
        <dl className="flex flex-col gap-1.5 border-t border-border bg-muted/30 px-3.5 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground shrink-0">Branch</dt>
            <dd className="truncate text-right font-medium text-foreground">
              {student.department || 'Not specified'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground shrink-0">Year</dt>
            <dd className="truncate text-right font-medium text-foreground">
              {student.year || 'Not specified'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground shrink-0">Email</dt>
            <dd
              title={student.email || undefined}
              className={`truncate text-right font-medium ${
                student.email ? 'text-foreground' : 'text-muted-foreground'
              }`}
            >
              {student.email || 'Not linked'}
            </dd>
          </div>
        </dl>

        <DropdownMenuSeparator className="m-0" />

        {/* Theme Switcher */}
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
          <span className="text-muted-foreground">Theme</span>
          <ToggleGroup
            type="single"
            value={theme}
            aria-label="Color theme"
            className="p-0.5"
          >
            <ToggleGroupItem
              value="light"
              onClick={(e) => onToggleTheme('light', getOriginFromEvent(e))}
              className="h-6 px-2 text-[11px]"
            >
              <Sun className="size-3" aria-hidden="true" />
              Light
            </ToggleGroupItem>
            <ToggleGroupItem
              value="dark"
              onClick={(e) => onToggleTheme('dark', getOriginFromEvent(e))}
              className="h-6 px-2 text-[11px]"
            >
              <Moon className="size-3" aria-hidden="true" />
              Dark
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <DropdownMenuSeparator className="m-0" />

        {/* Primary Actions */}
        <div className="p-1.5">
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={onOpenSavedTexts}>
              <Bookmark aria-hidden="true" />
              <span>Saved texts</span>
              {typeof savedCount === 'number' && (
                <DropdownMenuShortcut>{savedCount}</DropdownMenuShortcut>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onOpenSettings}>
              <Settings aria-hidden="true" />
              <span>Account settings</span>
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />

          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onSelect={onLogout}>
              <LogOut aria-hidden="true" />
              <span>Logout</span>
            </DropdownMenuItem>
          </DropdownMenuGroup>

          {errorMsg && (
            <p role="alert" className="px-2.5 py-1.5 text-[11px] font-medium text-destructive">
              {errorMsg}
            </p>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
