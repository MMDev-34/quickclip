export type ClipLanguage = 'plain' | 'code' | 'link';

export interface StudentRecord {
  zprn: string;
  firstName?: string;
  middleName?: string;
  surname?: string;
  fullName: string;
  department: string;
  year: string;
  email?: string;
}

export interface ClipItem {
  id: string;
  roomCode: string;
  authorUid: string;
  authorZprn: string;
  authorName: string;
  authorDepartment: string;
  title: string;
  content: string;
  language: ClipLanguage;
  createdAt: number;
  sizeBytes: number;
  pinned: boolean;
}

export interface RoomParticipant {
  uid: string;
  zprn: string;
  fullName: string;
  department: string;
  year: string;
  isCreator: boolean;
  joinedAt: number;
  online: boolean;
}

export interface RoomState {
  code: string;
  name: string;
  creatorUid: string;
  creatorZprn: string;
  creatorName: string;
  status: 'active' | 'expired';
  hasPassword: boolean;
  isLocked: boolean;
  allowParticipantPosts: boolean;
  maxTextBytes: number;
  inactivityTtlMs: number;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  clips: ClipItem[];
  participants: RoomParticipant[];
}

export interface RoomBoard {
  roomCode: string;
  content: string;
  sizeBytes: number;
  updatedByUid: string;
  updatedByZprn: string;
  updatedByName: string;
  updatedAt: number;
}

export interface UserSavedText {
  id: string;
  uid: string;
  roomCode: string;
  roomName: string;
  content: string;
  sizeBytes: number;
  createdAt: number;
}

export interface RoomPublicSummary {
  code: string;
  name: string;
  creatorUid?: string;
  creatorZprn?: string;
  creatorName: string;
  status: 'active' | 'expired';
  hasPassword: boolean;
  isLocked: boolean;
  expiresAt: number;
}

export interface RoomLogEntry {
  code: string;
  name: string;
  creatorUid: string;
  creatorZprn: string;
  creatorName: string;
  status: 'active' | 'expired';
  createdAt: number;
  expiresAt: number;
  expiredAt: number | null;
}

export type RoomActivityAction =
  | 'created'
  | 'connected'
  | 'left'
  | 'board_saved'
  | 'board_cleared'
  | 'settings_updated'
  | 'timer_extended'
  | 'kicked'
  | 'expired';

export interface RoomActivityItem {
  id: string;
  roomCode: string;
  actorUid: string;
  actorZprn: string;
  actorName: string;
  action: RoomActivityAction;
  detail: string;
  createdAt: number;
}

export type FeedbackCategory = 'general' | 'bug' | 'feature' | 'ux';
export type FeedbackStatus = 'new' | 'reviewed' | 'resolved';
export type AccountEventType =
  | 'student_login'
  | 'account_added'
  | 'account_updated'
  | 'account_deleted'
  | 'account_banned'
  | 'account_unbanned'
  | 'account_self_deleted';

export type ProfileChangeStatus = 'pending' | 'approved' | 'rejected';

export interface ProfileChangeRequestItem {
  id: string;
  zprn: string;
  currentName: string;
  currentDepartment: string;
  currentYear: string;
  requestedFirstName: string;
  requestedMiddleName: string;
  requestedSurname: string;
  requestedDepartment: string;
  requestedYear: string;
  reason: string;
  status: ProfileChangeStatus;
  adminNote: string;
  createdAt: number;
  updatedAt: number;
}

export interface FeedbackItem {
  id: string;
  zprn: string;
  senderName: string;
  senderEmail: string;
  category: FeedbackCategory;
  message: string;
  rating: number;
  page: string;
  status: FeedbackStatus;
  adminNote: string;
  createdAt: number;
  updatedAt: number;
}

export interface SiteVisitItem {
  id: string;
  visitorId: string;
  path: string;
  device: 'desktop' | 'mobile';
  referrerType: 'direct' | 'invite';
  zprn: string;
  createdAt: number;
}

export interface AccountEventItem {
  id: string;
  eventType: AccountEventType;
  zprn: string;
  studentName: string;
  detail: string;
  actor: 'admin' | 'student' | 'system';
  createdAt: number;
}

export type ClientErrorSource = 'boundary' | 'runtime' | 'promise' | 'action' | 'firestore';
export type ClientErrorStatus = 'new' | 'resolved';

export interface ClientErrorItem {
  id: string;
  uid: string;
  zprn: string;
  studentName: string;
  source: ClientErrorSource;
  message: string;
  stack: string;
  context: string;
  path: string;
  device: 'desktop' | 'mobile';
  userAgent: string;
  status: ClientErrorStatus;
  createdAt: number;
  resolvedAt: number | null;
}

export interface AdminBanRecord {
  zprn: string;
  reason: string;
  bannedBy: string;
  bannedAt: number;
}

export interface AdminDailyMetric {
  date: string;
  visits: number;
  logins: number;
  added: number;
  deleted: number;
  desktop?: number;
  mobile?: number;
}

export interface AdminStudentRow {
  zprn: string;
  firstName: string;
  middleName: string;
  surname: string;
  fullName: string;
  department: string;
  year: string;
  banned: boolean;
  banReason: string | null;
  bannedAt: number | null;
  adminAdded: boolean;
}

export interface AdminRegisteredAccount {
  zprn: string;
  ownerUid: string;
  fullName: string;
  firstName: string;
  middleName: string;
  surname: string;
  department: string;
  year: string;
  email: string;
  emailVerified: boolean;
  hasPinAccount: boolean;
  registeredAt: number;
  updatedAt: number;
  banned: boolean;
  banReason: string | null;
  bannedAt: number | null;
}

export interface AdminOverviewData {
  summary: {
    totalVisits: number;
    uniqueVisitors: number;
    todayVisits: number;
    todayLogins: number;
    addedCount: number;
    deletedCount: number;
    selfDeletedCount: number;
    bannedCount: number;
    feedbackTotal: number;
    feedbackOpen: number;
    pendingProfileRequests: number;
    unresolvedErrors: number;
  };
  dailySeries: AdminDailyMetric[];
  addedZprns: string[];
  bans: AdminBanRecord[];
  recentVisits: SiteVisitItem[];
  accountEvents: AccountEventItem[];
  feedback: FeedbackItem[];
  profileRequests: ProfileChangeRequestItem[];
  clientErrors: ClientErrorItem[];
  registry: {
    totalStudents: number;
    departments: Array<{ department: string; count: number }>;
  };
}

export interface StudentRegistryEntry {
  zprn: string;
  firstName: string;
  middleName: string;
  surname: string;
  fullName: string;
  department: string;
  year: string;
  updatedByEmail?: string;
  updatedAt?: number;
}

export interface AdminSettingsData {
  adminEmail: string;
  authMode: 'env' | 'claimed' | 'unclaimed';
  passwordUpdatedAt: number | null;
  emailUpdatedAt: number | null;
  resendConfigured: boolean;
}
