import type { AccountEventType, FeedbackCategory } from '../../types';

export type AdminTab =
  | 'overview'
  | 'accounts'
  | 'registry'
  | 'requests'
  | 'feedback'
  | 'errors'
  | 'activity'
  | 'rooms'
  | 'settings';
export type AccountFilter = 'all' | 'active' | 'verified' | 'banned';

export function formatDateTime(ts: number): string {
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

export function formatShortDay(isoDate: string): string {
  try {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).toLocaleDateString(undefined, {
      weekday: 'short',
      timeZone: 'UTC',
    });
  } catch {
    return isoDate.slice(5);
  }
}

export function formatEventLabel(type: AccountEventType): string {
  switch (type) {
    case 'student_login':
      return 'Login';
    case 'account_added':
      return 'Added';
    case 'account_updated':
      return 'Updated';
    case 'account_deleted':
      return 'Deleted';
    case 'account_banned':
      return 'Banned';
    case 'account_unbanned':
      return 'Unbanned';
    case 'account_self_deleted':
      return 'Self-deleted';
  }
}

export function getEventBadgeVariant(
  type: AccountEventType
): 'destructive' | 'positive' | 'info' | 'secondary' {
  switch (type) {
    case 'account_deleted':
    case 'account_banned':
    case 'account_self_deleted':
      return 'destructive';
    case 'account_added':
    case 'account_unbanned':
      return 'positive';
    case 'account_updated':
      return 'info';
    default:
      return 'secondary';
  }
}

export function formatCategoryLabel(category: FeedbackCategory): string {
  switch (category) {
    case 'bug':
      return 'Bug';
    case 'feature':
      return 'Feature';
    case 'ux':
      return 'UI / UX';
    default:
      return 'General';
  }
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

