import type {
  AdminBanRecord,
  AdminOverviewData,
  AdminSettingsData,
  AdminStudentRow,
  FeedbackCategory,
  FeedbackItem,
  FeedbackStatus,
  ProfileChangeRequestItem,
  StudentRecord,
} from './types';

export interface VerifyZprnResponse {
  zprn: string;
  hasMiddleName: boolean;
}

export interface VerifyIdentityResponse {
  identityToken: string;
  token: string;
  student: StudentRecord;
  hasMiddleName: boolean;
}

export interface SendEmailOtpResponse {
  ok: boolean;
  maskedEmail: string;
  expiresInSec: number;
  cooldownSec: number;
}

export interface VerifyEmailOtpResponse {
  emailVerifiedToken: string;
  email: string;
  recoverySalt: string;
  recoveryHash: string;
}

export interface VerifyRecoveryResponse {
  recoveryProof: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
    };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export interface DirectLoginResponse {
  token: string;
  student: StudentRecord;
}

export async function directLoginWithZprn(zprn: string): Promise<DirectLoginResponse> {
  const res = await fetch('/api/auth/direct-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ zprn }),
  });
  return parseJsonOrThrow<DirectLoginResponse>(res);
}

export async function verifyZprn(zprn: string): Promise<VerifyZprnResponse> {
  const res = await fetch('/api/auth/verify-zprn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ zprn }),
  });
  return parseJsonOrThrow<VerifyZprnResponse>(res);
}

export async function verifyIdentity(payload: {
  zprn: string;
  firstName: string;
  surname: string;
}): Promise<VerifyIdentityResponse> {
  const res = await fetch('/api/auth/verify-identity', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<VerifyIdentityResponse>(res);
}

export async function sendEmailOtp(payload: {
  identityToken: string;
  email: string;
}): Promise<SendEmailOtpResponse> {
  const res = await fetch('/api/auth/send-email-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<SendEmailOtpResponse>(res);
}

export async function verifyEmailOtp(payload: {
  identityToken: string;
  email: string;
  otp: string;
}): Promise<VerifyEmailOtpResponse> {
  const res = await fetch('/api/auth/verify-email-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<VerifyEmailOtpResponse>(res);
}

export async function verifyRecovery(payload: {
  zprn: string;
  middleName: string;
  department: string;
  recoverySalt: string;
}): Promise<VerifyRecoveryResponse> {
  const res = await fetch('/api/auth/verify-recovery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<VerifyRecoveryResponse>(res);
}

export interface VerifySettingsEmailOtpResponse {
  ok: boolean;
  email: string;
  emailVerifiedToken: string;
}

export interface VerifySettingsPinOtpResponse {
  ok: boolean;
  email: string;
  recoverySalt: string;
  recoveryHash: string;
  recoveryProof?: string;
}

function studentAuthHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function sendSettingsEmailOtp(
  sessionToken: string,
  email: string,
  firstName?: string
): Promise<SendEmailOtpResponse> {
  const res = await fetch('/api/settings/email-otp/send', {
    method: 'POST',
    headers: studentAuthHeaders(sessionToken),
    body: JSON.stringify(firstName ? { email, firstName } : { email }),
  });
  return parseJsonOrThrow<SendEmailOtpResponse>(res);
}

export async function verifySettingsEmailOtp(
  sessionToken: string,
  payload: { email: string; otp: string }
): Promise<VerifySettingsEmailOtpResponse> {
  const res = await fetch('/api/settings/email-otp/verify', {
    method: 'POST',
    headers: studentAuthHeaders(sessionToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<VerifySettingsEmailOtpResponse>(res);
}

export async function sendSettingsPinOtp(
  sessionToken: string,
  email: string,
  firstName?: string
): Promise<SendEmailOtpResponse> {
  const res = await fetch('/api/settings/pin-otp/send', {
    method: 'POST',
    headers: studentAuthHeaders(sessionToken),
    body: JSON.stringify(firstName ? { email, firstName } : { email }),
  });
  return parseJsonOrThrow<SendEmailOtpResponse>(res);
}

export async function verifySettingsPinOtp(
  sessionToken: string,
  payload: {
    email: string;
    otp: string;
    recoverySalt?: string;
    middleName?: string;
    department?: string;
  }
): Promise<VerifySettingsPinOtpResponse> {
  const res = await fetch('/api/settings/pin-otp/verify', {
    method: 'POST',
    headers: studentAuthHeaders(sessionToken),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<VerifySettingsPinOtpResponse>(res);
}

export function formatRoomCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export async function recordVisitTelemetry(payload: {
  visitorId: string;
  path: string;
  device: 'desktop' | 'mobile';
  referrerType: 'direct' | 'invite';
  zprn?: string;
}): Promise<void> {
  await fetch('/api/telemetry/visit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
}

export async function recordSelfAccountDeleted(payload: {
  zprn: string;
  studentName: string;
}): Promise<void> {
  await fetch('/api/account/self-deleted', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => undefined);
}

export async function checkZprnAccountStatus(zprn: string): Promise<{
  active: boolean;
  banned: boolean;
  banReason: string | null;
  exists: boolean;
  registryLoaded?: boolean;
  student: StudentRecord | null;
}> {
  const res = await fetch(`/api/auth/check-status?zprn=${encodeURIComponent(zprn)}`);
  return parseJsonOrThrow(res);
}

export async function fetchMyProfileChangeRequests(
  zprn: string
): Promise<{ items: ProfileChangeRequestItem[] }> {
  const res = await fetch(`/api/profile-requests/mine?zprn=${encodeURIComponent(zprn)}`);
  return parseJsonOrThrow(res);
}

export async function submitProfileChangeRequest(payload: {
  zprn: string;
  firstName: string;
  middleName?: string;
  surname: string;
  department: string;
  year: string;
  reason?: string;
  currentName?: string;
  currentFirstName?: string;
  currentMiddleName?: string;
  currentSurname?: string;
  currentDepartment?: string;
  currentYear?: string;
}): Promise<{ ok: boolean; request: ProfileChangeRequestItem }> {
  const res = await fetch('/api/profile-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function submitUserFeedback(payload: {
  zprn?: string;
  senderName: string;
  senderEmail?: string;
  category: FeedbackCategory;
  message: string;
  rating: number;
  page: string;
}): Promise<{ ok: boolean; feedback: FeedbackItem }> {
  const res = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

// --- Admin API Helpers (token held strictly in React state memory) ---

export async function fetchAdminAuthState(): Promise<{
  configured: boolean;
  mode: 'env' | 'claimed' | 'unclaimed';
}> {
  const res = await fetch('/api/admin/auth-state');
  return parseJsonOrThrow(res);
}

export async function bootstrapAdminPasscodeApi(password: string): Promise<{ token: string }> {
  const res = await fetch('/api/admin/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return parseJsonOrThrow(res);
}

export async function loginAdminApi(password: string): Promise<{ token: string }> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return parseJsonOrThrow(res);
}

function adminHeaders(token: string, hasBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

export async function fetchAdminOverview(token: string): Promise<AdminOverviewData> {
  const res = await fetch('/api/admin/overview', {
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function fetchAdminStudents(
  token: string,
  params: { search?: string; filter?: 'all' | 'active' | 'banned' | 'added'; page?: number; pageSize?: number }
): Promise<{
  items: AdminStudentRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const sp = new URLSearchParams();
  if (params.search) sp.set('search', params.search);
  if (params.filter) sp.set('filter', params.filter);
  if (params.page) sp.set('page', String(params.page));
  if (params.pageSize) sp.set('pageSize', String(params.pageSize));
  const res = await fetch(`/api/admin/students?${sp.toString()}`, {
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function adminAddStudentApi(
  token: string,
  payload: {
    zprn: string;
    firstName: string;
    middleName?: string;
    surname: string;
    department: string;
    year: string;
  }
): Promise<{ student: AdminStudentRow }> {
  const res = await fetch('/api/admin/students', {
    method: 'POST',
    headers: adminHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function adminUpdateStudentApi(
  token: string,
  zprn: string,
  payload: {
    firstName: string;
    middleName?: string;
    surname: string;
    department: string;
    year: string;
  }
): Promise<{ student: AdminStudentRow }> {
  const res = await fetch(`/api/admin/students/${encodeURIComponent(zprn)}`, {
    method: 'PATCH',
    headers: adminHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function adminDeleteStudentApi(
  token: string,
  zprn: string
): Promise<{ ok: boolean; zprn: string }> {
  const res = await fetch(`/api/admin/students/${encodeURIComponent(zprn)}`, {
    method: 'DELETE',
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function adminBanStudentApi(
  token: string,
  payload: { zprn: string; reason: string }
): Promise<{ ok: boolean; ban: AdminBanRecord }> {
  const res = await fetch('/api/admin/bans', {
    method: 'POST',
    headers: adminHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function adminUnbanStudentApi(
  token: string,
  zprn: string
): Promise<{ ok: boolean; zprn: string }> {
  const res = await fetch(`/api/admin/bans/${encodeURIComponent(zprn)}`, {
    method: 'DELETE',
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function adminUpdateFeedbackApi(
  token: string,
  id: string,
  payload: { status?: FeedbackStatus; adminNote?: string }
): Promise<{ feedback: FeedbackItem }> {
  const res = await fetch(`/api/admin/feedback/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: adminHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function adminDeleteFeedbackApi(
  token: string,
  id: string
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/admin/feedback/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function adminClearVisitLogsApi(token: string): Promise<{ ok: boolean }> {
  const res = await fetch('/api/admin/visits/clear', {
    method: 'POST',
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function adminResolveProfileRequestApi(
  token: string,
  id: string,
  payload: {
    status: 'approved' | 'rejected';
    adminNote?: string;
    firstName?: string;
    middleName?: string;
    surname?: string;
    department?: string;
    year?: string;
  }
): Promise<{ request: ProfileChangeRequestItem; student: AdminStudentRow | null }> {
  const res = await fetch(`/api/admin/profile-requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: adminHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function adminDeleteProfileRequestApi(
  token: string,
  id: string
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/admin/profile-requests/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}

export async function adminFetchSettings(token: string): Promise<AdminSettingsData> {
  const res = await fetch('/api/admin/settings', {
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow<AdminSettingsData>(res);
}

export async function adminChangePassword(
  token: string,
  payload: { currentPassword: string; newPassword: string }
): Promise<{ ok: boolean; passwordUpdatedAt: number }> {
  const res = await fetch('/api/admin/settings/password', {
    method: 'POST',
    headers: adminHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function adminSendEmailOtp(
  token: string,
  newEmail: string
): Promise<{ ok: boolean; maskedEmail: string; expiresInSec: number }> {
  const res = await fetch('/api/admin/settings/email/send-otp', {
    method: 'POST',
    headers: adminHeaders(token, true),
    body: JSON.stringify({ newEmail }),
  });
  return parseJsonOrThrow(res);
}

export async function adminVerifyEmailOtp(
  token: string,
  payload: { newEmail: string; otp: string }
): Promise<{ ok: boolean; adminEmail: string; emailUpdatedAt: number }> {
  const res = await fetch('/api/admin/settings/email/verify-otp', {
    method: 'POST',
    headers: adminHeaders(token, true),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function adminLoadBundledStudentsExcel(token: string): Promise<{
  fileName: string;
  rowCount: number;
  rows: Array<Record<string, unknown>>;
}> {
  const res = await fetch('/api/admin/registry/bundled-excel', {
    headers: adminHeaders(token),
  });
  return parseJsonOrThrow(res);
}
