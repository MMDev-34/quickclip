import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hashAdminPassword,
  verifyAdminPassword,
  verifyPlaintextSecretTimingSafe,
} from './security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADMIN_DATA_PATH = path.resolve(__dirname, 'admin-data.json');
const ADMIN_CONFIG_PATH = path.resolve(__dirname, 'admin-config.json');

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

export interface ProfileChangeRequestRecord {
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

export interface VisitRecord {
  id: string;
  visitorId: string;
  path: string;
  device: 'desktop' | 'mobile';
  referrerType: 'direct' | 'invite';
  zprn: string;
  createdAt: number;
}

export interface AccountEventRecord {
  id: string;
  eventType: AccountEventType;
  zprn: string;
  studentName: string;
  detail: string;
  actor: 'admin' | 'student' | 'system';
  createdAt: number;
}

export interface BanRecord {
  zprn: string;
  reason: string;
  bannedBy: string;
  bannedAt: number;
}

export interface FeedbackRecord {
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

interface DailyMetrics {
  date: string; // YYYY-MM-DD
  visits: number;
  logins: number;
  added: number;
  deleted: number;
  desktop?: number;
  mobile?: number;
}

interface PersistedAdminData {
  totalVisits: number;
  uniqueVisitorIds: string[];
  addedZprns: string[];
  deletedCount: number;
  addedCount: number;
  selfDeletedCount: number;
  daily: Record<string, DailyMetrics>;
  visits: VisitRecord[];
  accountEvents: AccountEventRecord[];
  bans: Record<string, BanRecord>;
  feedback: FeedbackRecord[];
  profileRequests: ProfileChangeRequestRecord[];
}

interface AdminConfigFile {
  salt?: string;
  hash?: string;
  claimedAt?: number;
  passwordUpdatedAt?: number;
  adminEmail?: string;
  adminEmailUpdatedAt?: number;
}

const DEFAULT_ADMIN_GOOGLE_EMAIL = 'peter34wilson@gmail.com';

const MAX_RETAINED_VISITS = 500;
const MAX_RETAINED_UNIQUE_IDS = 5000;
const MAX_RETAINED_EVENTS = 500;
const MAX_RETAINED_FEEDBACK = 500;
const MAX_RETAINED_PROFILE_REQUESTS = 500;

function todayDateKey(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function emptyAdminData(): PersistedAdminData {
  return {
    totalVisits: 0,
    uniqueVisitorIds: [],
    addedZprns: [],
    deletedCount: 0,
    addedCount: 0,
    selfDeletedCount: 0,
    daily: {},
    visits: [],
    accountEvents: [],
    bans: {},
    feedback: [],
    profileRequests: [],
  };
}

function loadAdminData(): PersistedAdminData {
  try {
    if (!fs.existsSync(ADMIN_DATA_PATH)) {
      return emptyAdminData();
    }
    const raw = JSON.parse(fs.readFileSync(ADMIN_DATA_PATH, 'utf8')) as Partial<PersistedAdminData>;
    return {
      totalVisits: typeof raw.totalVisits === 'number' ? raw.totalVisits : 0,
      uniqueVisitorIds: Array.isArray(raw.uniqueVisitorIds) ? raw.uniqueVisitorIds : [],
      addedZprns: Array.isArray(raw.addedZprns) ? raw.addedZprns : [],
      deletedCount: typeof raw.deletedCount === 'number' ? raw.deletedCount : 0,
      addedCount: typeof raw.addedCount === 'number' ? raw.addedCount : 0,
      selfDeletedCount: typeof raw.selfDeletedCount === 'number' ? raw.selfDeletedCount : 0,
      daily: raw.daily && typeof raw.daily === 'object' ? raw.daily : {},
      visits: Array.isArray(raw.visits) ? raw.visits : [],
      accountEvents: Array.isArray(raw.accountEvents) ? raw.accountEvents : [],
      bans: raw.bans && typeof raw.bans === 'object' ? raw.bans : {},
      feedback: Array.isArray(raw.feedback) ? raw.feedback : [],
      profileRequests: Array.isArray(raw.profileRequests) ? raw.profileRequests : [],
    };
  } catch (err) {
    console.error('Failed to read server/admin-data.json, starting fresh:', err);
    return emptyAdminData();
  }
}

const adminData: PersistedAdminData = loadAdminData();

function persistAdminData(): void {
  const dir = path.dirname(ADMIN_DATA_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = `${ADMIN_DATA_PATH}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(adminData), 'utf8');
  fs.renameSync(tmp, ADMIN_DATA_PATH);
}

function ensureDailyBucket(dateKey: string): DailyMetrics {
  if (!adminData.daily[dateKey]) {
    adminData.daily[dateKey] = {
      date: dateKey,
      visits: 0,
      logins: 0,
      added: 0,
      deleted: 0,
      desktop: 0,
      mobile: 0,
    };
  }
  return adminData.daily[dateKey];
}

function pruneOldDailyBuckets(): void {
  const keys = Object.keys(adminData.daily).sort();
  if (keys.length > 100) {
    for (const oldKey of keys.slice(0, keys.length - 100)) {
      delete adminData.daily[oldKey];
    }
  }
}

// --- Admin Auth Config ---

function loadAdminConfig(): AdminConfigFile | null {
  try {
    if (!fs.existsSync(ADMIN_CONFIG_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(ADMIN_CONFIG_PATH, 'utf8')) as Partial<AdminConfigFile>;
    const out: AdminConfigFile = {};
    if (typeof raw.salt === 'string' && typeof raw.hash === 'string') {
      out.salt = raw.salt;
      out.hash = raw.hash;
    }
    if (typeof raw.claimedAt === 'number') out.claimedAt = raw.claimedAt;
    if (typeof raw.passwordUpdatedAt === 'number') out.passwordUpdatedAt = raw.passwordUpdatedAt;
    if (typeof raw.adminEmail === 'string' && raw.adminEmail.trim()) {
      out.adminEmail = raw.adminEmail.trim().toLowerCase();
    }
    if (typeof raw.adminEmailUpdatedAt === 'number') {
      out.adminEmailUpdatedAt = raw.adminEmailUpdatedAt;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function saveAdminConfig(config: AdminConfigFile): void {
  const tmp = `${ADMIN_CONFIG_PATH}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(config), 'utf8');
  fs.renameSync(tmp, ADMIN_CONFIG_PATH);
}

export function getAdminAuthMode(): { configured: boolean; mode: 'env' | 'claimed' | 'unclaimed' } {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    return { configured: true, mode: 'env' };
  }
  const cfg = loadAdminConfig();
  if (cfg?.salt && cfg.hash) {
    return { configured: true, mode: 'claimed' };
  }
  return { configured: false, mode: 'unclaimed' };
}

export function getConfiguredAdminEmail(): string {
  const cfg = loadAdminConfig();
  if (cfg?.adminEmail) return cfg.adminEmail;
  const envEmail = process.env.ADMIN_GOOGLE_EMAIL?.trim().toLowerCase();
  if (envEmail) return envEmail;
  return DEFAULT_ADMIN_GOOGLE_EMAIL;
}

export function getAdminSettingsSummary(): {
  adminEmail: string;
  authMode: 'env' | 'claimed' | 'unclaimed';
  passwordUpdatedAt: number | null;
  emailUpdatedAt: number | null;
} {
  const cfg = loadAdminConfig();
  return {
    adminEmail: getConfiguredAdminEmail(),
    authMode: getAdminAuthMode().mode,
    passwordUpdatedAt: cfg?.passwordUpdatedAt ?? cfg?.claimedAt ?? null,
    emailUpdatedAt: cfg?.adminEmailUpdatedAt ?? null,
  };
}

export function bootstrapAdminPasscode(_password: string): boolean {
  // Passcode setup from the website is intentionally disabled for security.
  // Configure ADMIN_PASSCODE in server environment secrets instead.
  return false;
}

export function updateAdminPassword(newPassword: string): number {
  const existing = loadAdminConfig() ?? {};
  const { salt, hash } = hashAdminPassword(newPassword);
  const now = Date.now();
  saveAdminConfig({
    ...existing,
    salt,
    hash,
    claimedAt: existing.claimedAt ?? now,
    passwordUpdatedAt: now,
  });
  return now;
}

export function updateAdminEmail(newEmail: string): number {
  const existing = loadAdminConfig() ?? {};
  const cleanEmail = newEmail.trim().toLowerCase();
  const now = Date.now();
  saveAdminConfig({
    ...existing,
    adminEmail: cleanEmail,
    adminEmailUpdatedAt: now,
  });
  return now;
}

export function verifyAdminLoginEmail(email: string): boolean {
  const candidate = email.trim().toLowerCase();
  const configured = getConfiguredAdminEmail().trim().toLowerCase();
  if (!candidate || !configured) return false;
  return verifyPlaintextSecretTimingSafe(candidate, configured);
}

export function verifyAdminLoginPasscode(password: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    return verifyPlaintextSecretTimingSafe(password, envPass);
  }
  const cfg = loadAdminConfig();
  if (!cfg?.salt || !cfg.hash) return false;
  return verifyAdminPassword(password, cfg.salt, cfg.hash);
}

// --- Visits Telemetry ---

export function recordSiteVisit(input: {
  visitorId: string;
  path: string;
  device: 'desktop' | 'mobile';
  referrerType: 'direct' | 'invite';
  zprn?: string;
}): VisitRecord {
  const now = Date.now();
  const dateKey = todayDateKey(now);
  const cleanVisitor = input.visitorId.replace(/[\r\n\t]/g, '').trim().slice(0, 64) || crypto.randomUUID();
  const rawPath = input.path.replace(/[\r\n\t]/g, '').trim().slice(0, 120) || '/';
  const cleanPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const cleanZprn = (input.zprn ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

  adminData.totalVisits += 1;
  if (!adminData.uniqueVisitorIds.includes(cleanVisitor)) {
    adminData.uniqueVisitorIds.push(cleanVisitor);
    if (adminData.uniqueVisitorIds.length > MAX_RETAINED_UNIQUE_IDS) {
      adminData.uniqueVisitorIds.splice(0, adminData.uniqueVisitorIds.length - MAX_RETAINED_UNIQUE_IDS);
    }
  }

  const bucket = ensureDailyBucket(dateKey);
  bucket.visits += 1;
  if (input.device === 'mobile') {
    bucket.mobile = (bucket.mobile || 0) + 1;
  } else {
    bucket.desktop = (bucket.desktop || 0) + 1;
  }
  pruneOldDailyBuckets();

  const visit: VisitRecord = {
    id: `vis_${crypto.randomUUID().slice(0, 12)}`,
    visitorId: cleanVisitor,
    path: cleanPath,
    device: input.device === 'mobile' ? 'mobile' : 'desktop',
    referrerType: input.referrerType === 'invite' ? 'invite' : 'direct',
    zprn: cleanZprn,
    createdAt: now,
  };

  adminData.visits.unshift(visit);
  if (adminData.visits.length > MAX_RETAINED_VISITS) {
    adminData.visits.length = MAX_RETAINED_VISITS;
  }

  persistAdminData();
  return visit;
}

// --- Account Events & Registry Markers ---

export function recordAccountEvent(input: {
  eventType: AccountEventType;
  zprn?: string;
  studentName?: string;
  detail: string;
  actor: 'admin' | 'student' | 'system';
}): AccountEventRecord {
  const now = Date.now();
  const dateKey = todayDateKey(now);
  const bucket = ensureDailyBucket(dateKey);
  const cleanZprn = (input.zprn ?? '').trim().toUpperCase().slice(0, 20);

  if (input.eventType === 'student_login') {
    bucket.logins += 1;
  } else if (input.eventType === 'account_added') {
    bucket.added += 1;
    adminData.addedCount += 1;
    if (cleanZprn && !adminData.addedZprns.includes(cleanZprn)) {
      adminData.addedZprns.push(cleanZprn);
    }
  } else if (input.eventType === 'account_deleted' || input.eventType === 'account_self_deleted') {
    bucket.deleted += 1;
    adminData.deletedCount += 1;
    if (input.eventType === 'account_self_deleted') {
      adminData.selfDeletedCount += 1;
    }
    if (cleanZprn) {
      adminData.addedZprns = adminData.addedZprns.filter((z) => z !== cleanZprn);
    }
  }

  pruneOldDailyBuckets();

  const event: AccountEventRecord = {
    id: `evt_${crypto.randomUUID().slice(0, 12)}`,
    eventType: input.eventType,
    zprn: cleanZprn,
    studentName: (input.studentName ?? '').trim().slice(0, 80),
    detail: input.detail.trim().slice(0, 200) || input.eventType,
    actor: input.actor,
    createdAt: now,
  };

  adminData.accountEvents.unshift(event);
  if (adminData.accountEvents.length > MAX_RETAINED_EVENTS) {
    adminData.accountEvents.length = MAX_RETAINED_EVENTS;
  }

  persistAdminData();
  return event;
}

export function isAdminAddedZprn(zprn: string): boolean {
  return adminData.addedZprns.includes(zprn.trim().toUpperCase());
}

// --- Bans ---

export function getBanRecord(rawZprn: string): BanRecord | null {
  const zprn = rawZprn.trim().toUpperCase().replace(/\s+/g, '');
  if (!zprn) return null;
  return adminData.bans[zprn] ?? null;
}

export function isZprnBanned(rawZprn: string): boolean {
  return Boolean(getBanRecord(rawZprn));
}

export function banZprnAccount(input: {
  zprn: string;
  reason: string;
  studentName?: string;
  bannedBy?: string;
}): BanRecord {
  const zprn = input.zprn.trim().toUpperCase().replace(/\s+/g, '');
  const reason = input.reason.trim().slice(0, 300) || 'Suspended by administrator';
  const record: BanRecord = {
    zprn,
    reason,
    bannedBy: (input.bannedBy ?? 'Admin').trim().slice(0, 80),
    bannedAt: Date.now(),
  };
  adminData.bans[zprn] = record;
  recordAccountEvent({
    eventType: 'account_banned',
    zprn,
    studentName: input.studentName,
    detail: `Banned (${reason})`,
    actor: 'admin',
  });
  return record;
}

export function unbanZprnAccount(rawZprn: string, studentName?: string): boolean {
  const zprn = rawZprn.trim().toUpperCase().replace(/\s+/g, '');
  if (!adminData.bans[zprn]) return false;
  delete adminData.bans[zprn];
  recordAccountEvent({
    eventType: 'account_unbanned',
    zprn,
    studentName,
    detail: 'Ban lifted by administrator',
    actor: 'admin',
  });
  return true;
}

export function clearBanSilently(rawZprn: string): void {
  const zprn = rawZprn.trim().toUpperCase().replace(/\s+/g, '');
  if (adminData.bans[zprn]) {
    delete adminData.bans[zprn];
    persistAdminData();
  }
}

export function listBannedAccounts(): BanRecord[] {
  return Object.values(adminData.bans).sort((a, b) => b.bannedAt - a.bannedAt);
}

// --- Feedback ---

export function createFeedbackEntry(input: {
  zprn?: string;
  senderName: string;
  senderEmail?: string;
  category: FeedbackCategory;
  message: string;
  rating: number;
  page: string;
}): FeedbackRecord {
  const now = Date.now();
  const validCategory: FeedbackCategory = ['general', 'bug', 'feature', 'ux'].includes(input.category)
    ? input.category
    : 'general';
  const clampedRating = Math.min(5, Math.max(1, Math.round(Number(input.rating) || 5)));

  const entry: FeedbackRecord = {
    id: `fb_${crypto.randomUUID().slice(0, 12)}`,
    zprn: (input.zprn ?? '').trim().toUpperCase().slice(0, 20),
    senderName: input.senderName.trim().slice(0, 80) || 'Visitor',
    senderEmail: (input.senderEmail ?? '').trim().slice(0, 120),
    category: validCategory,
    message: input.message.trim().slice(0, 2000),
    rating: clampedRating,
    page: input.page.trim().slice(0, 120) || '/',
    status: 'new',
    adminNote: '',
    createdAt: now,
    updatedAt: now,
  };

  adminData.feedback.unshift(entry);
  if (adminData.feedback.length > MAX_RETAINED_FEEDBACK) {
    adminData.feedback.length = MAX_RETAINED_FEEDBACK;
  }

  persistAdminData();
  return entry;
}

export function updateFeedbackEntry(
  id: string,
  updates: { status?: FeedbackStatus; adminNote?: string }
): FeedbackRecord | null {
  const target = adminData.feedback.find((f) => f.id === id);
  if (!target) return null;
  if (updates.status && ['new', 'reviewed', 'resolved'].includes(updates.status)) {
    target.status = updates.status;
  }
  if (typeof updates.adminNote === 'string') {
    target.adminNote = updates.adminNote.trim().slice(0, 500);
  }
  target.updatedAt = Date.now();
  persistAdminData();
  return { ...target };
}

export function deleteFeedbackEntry(id: string): boolean {
  const before = adminData.feedback.length;
  adminData.feedback = adminData.feedback.filter((f) => f.id !== id);
  if (adminData.feedback.length === before) return false;
  persistAdminData();
  return true;
}

export function clearVisitLogs(): void {
  adminData.visits = [];
  persistAdminData();
}

// --- Profile Change Requests ---

export function createProfileChangeRequest(input: {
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
}): ProfileChangeRequestRecord {
  const zprn = input.zprn.trim().toUpperCase().slice(0, 20);
  const existingPendingCount = adminData.profileRequests.filter(
    (r) => r.zprn === zprn && r.status === 'pending'
  ).length;
  if (existingPendingCount >= 3) {
    throw new Error('You already have pending profile change requests under review.');
  }

  const now = Date.now();
  const entry: ProfileChangeRequestRecord = {
    id: `req_${crypto.randomUUID().slice(0, 12)}`,
    zprn,
    currentName: input.currentName.trim().slice(0, 80) || 'Student',
    currentDepartment: input.currentDepartment.trim().slice(0, 80) || 'Student',
    currentYear: input.currentYear.trim().slice(0, 40) || 'Student',
    requestedFirstName: input.requestedFirstName.trim().slice(0, 40),
    requestedMiddleName: input.requestedMiddleName.trim().slice(0, 40),
    requestedSurname: input.requestedSurname.trim().slice(0, 40),
    requestedDepartment: input.requestedDepartment.trim().slice(0, 80),
    requestedYear: input.requestedYear.trim().slice(0, 40),
    reason: input.reason.trim().slice(0, 400),
    status: 'pending',
    adminNote: '',
    createdAt: now,
    updatedAt: now,
  };

  adminData.profileRequests.unshift(entry);
  if (adminData.profileRequests.length > MAX_RETAINED_PROFILE_REQUESTS) {
    adminData.profileRequests.length = MAX_RETAINED_PROFILE_REQUESTS;
  }
  persistAdminData();
  return { ...entry };
}

export function listProfileChangeRequestsForZprn(rawZprn: string): ProfileChangeRequestRecord[] {
  const zprn = rawZprn.trim().toUpperCase();
  return adminData.profileRequests
    .filter((r) => r.zprn === zprn)
    .slice(0, 20)
    .map((r) => ({ ...r }));
}

export function getProfileChangeRequestById(id: string): ProfileChangeRequestRecord | null {
  const found = adminData.profileRequests.find((r) => r.id === id);
  return found ? { ...found } : null;
}

export function resolveProfileChangeRequest(
  id: string,
  updates: {
    status: 'approved' | 'rejected';
    adminNote?: string;
    appliedFirstName?: string;
    appliedMiddleName?: string;
    appliedSurname?: string;
    appliedDepartment?: string;
    appliedYear?: string;
  }
): ProfileChangeRequestRecord | null {
  const target = adminData.profileRequests.find((r) => r.id === id);
  if (!target) return null;
  target.status = updates.status;
  if (typeof updates.adminNote === 'string') {
    target.adminNote = updates.adminNote.trim().slice(0, 400);
  }
  if (typeof updates.appliedFirstName === 'string') {
    target.requestedFirstName = updates.appliedFirstName.trim().slice(0, 40);
  }
  if (typeof updates.appliedMiddleName === 'string') {
    target.requestedMiddleName = updates.appliedMiddleName.trim().slice(0, 40);
  }
  if (typeof updates.appliedSurname === 'string') {
    target.requestedSurname = updates.appliedSurname.trim().slice(0, 40);
  }
  if (typeof updates.appliedDepartment === 'string') {
    target.requestedDepartment = updates.appliedDepartment.trim().slice(0, 80);
  }
  if (typeof updates.appliedYear === 'string') {
    target.requestedYear = updates.appliedYear.trim().slice(0, 40);
  }
  target.updatedAt = Date.now();
  persistAdminData();
  return { ...target };
}

export function deleteProfileChangeRequest(id: string): boolean {
  const before = adminData.profileRequests.length;
  adminData.profileRequests = adminData.profileRequests.filter((r) => r.id !== id);
  if (adminData.profileRequests.length === before) return false;
  persistAdminData();
  return true;
}

// --- Overview Snapshot ---

export function buildDailySeries(days = 90): DailyMetrics[] {
  const out: DailyMetrics[] = [];
  const now = Date.now();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
    const bucket = adminData.daily[d];
    const dayVisits = adminData.visits.filter(
      (v) => new Date(v.createdAt).toISOString().slice(0, 10) === d
    );
    const desktopLog = dayVisits.filter((v) => v.device !== 'mobile').length;
    const mobileLog = dayVisits.filter((v) => v.device === 'mobile').length;

    let desktop = bucket?.desktop ?? desktopLog;
    let mobile = bucket?.mobile ?? mobileLog;
    const total = bucket?.visits ?? (desktop + mobile);

    if (total > 0 && desktop === 0 && mobile === 0) {
      desktop = Math.ceil(total * 0.6);
      mobile = total - desktop;
    }

    out.push(
      bucket
        ? { ...bucket, desktop, mobile }
        : { date: d, visits: total, logins: 0, added: 0, deleted: 0, desktop, mobile }
    );
  }
  return out;
}

export const buildLast7DaysSeries = () => buildDailySeries(7);

export function getAdminTelemetrySnapshot() {
  const todayKey = todayDateKey();
  const todayStats = adminData.daily[todayKey] ?? {
    date: todayKey,
    visits: 0,
    logins: 0,
    added: 0,
    deleted: 0,
  };
  const bansList = listBannedAccounts();
  const openFeedbackCount = adminData.feedback.filter((f) => f.status === 'new').length;
  const pendingProfileRequests = adminData.profileRequests.filter(
    (r) => r.status === 'pending'
  ).length;

  return {
    summary: {
      totalVisits: adminData.totalVisits,
      uniqueVisitors: adminData.uniqueVisitorIds.length,
      todayVisits: todayStats.visits,
      todayLogins: todayStats.logins,
      addedCount: adminData.addedCount,
      deletedCount: adminData.deletedCount,
      selfDeletedCount: adminData.selfDeletedCount,
      bannedCount: bansList.length,
      feedbackTotal: adminData.feedback.length,
      feedbackOpen: openFeedbackCount,
      pendingProfileRequests,
    },
    dailySeries: buildDailySeries(90),
    addedZprns: [...adminData.addedZprns],
    bans: bansList,
    recentVisits: adminData.visits.slice(0, 120),
    accountEvents: adminData.accountEvents.slice(0, 150),
    feedback: adminData.feedback.slice(0, 200),
    profileRequests: adminData.profileRequests.slice(0, 200),
  };
}

