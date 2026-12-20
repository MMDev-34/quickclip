import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Resend } from 'resend';
import readXlsxFile from 'read-excel-file/node';
import type { StudentRecord } from './src/types.ts';
import {
  SlidingRateLimiter,
  computeRecoveryHash,
  generateSaltHex,
  hashEmailOtp,
  signAdminToken,
  signEmailVerifiedToken,
  signIdentityToken,
  signSessionToken,
  verifyAdminToken,
  verifyEmailOtpHash,
  verifyIdentityToken,
  verifySessionToken,
} from './server/security.ts';
import {
  addStudentToRegistry,
  findInternalStudentByZprn,
  findStudentByZprn,
  formatFullNameWithMiddle,
  getRegistryDepartmentCounts,
  getStudentRegistryCount,
  isStudentRegistryLoaded,
  listAllStudents,
  normalizeZprn,
  removeStudentFromRegistry,
  toPublicStudent,
  updateStudentInRegistry,
} from './server/studentDatabase.ts';
import {
  banZprnAccount,
  clearBanSilently,
  clearVisitLogs,
  createFeedbackEntry,
  createProfileChangeRequest,
  deleteFeedbackEntry,
  deleteProfileChangeRequest,
  getAdminAuthMode,
  getAdminSettingsSummary,
  getAdminTelemetrySnapshot,
  getBanRecord,
  getConfiguredAdminEmail,
  getProfileChangeRequestById,
  isAdminAddedZprn,
  isZprnBanned,
  listProfileChangeRequestsForZprn,
  recordAccountEvent,
  recordSiteVisit,
  resolveProfileChangeRequest,
  unbanZprnAccount,
  updateAdminEmail,
  updateAdminPassword,
  updateFeedbackEntry,
  verifyAdminLoginEmail,
  verifyAdminLoginPasscode,
  type FeedbackCategory,
  type FeedbackStatus,
} from './server/adminStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '32kb' }));

const zPrnLookupLimiter = new SlidingRateLimiter(60, 60 * 1000);
const identityVerifyLimiter = new SlidingRateLimiter(15, 15 * 60 * 1000);
const otpSendLimiter = new SlidingRateLimiter(5, 15 * 60 * 1000);
const otpVerifyLimiter = new SlidingRateLimiter(12, 15 * 60 * 1000);
const recoveryLimiter = new SlidingRateLimiter(8, 15 * 60 * 1000);
const visitLimiter = new SlidingRateLimiter(45, 60 * 1000);
const feedbackLimiter = new SlidingRateLimiter(10, 15 * 60 * 1000);
const profileRequestLimiter = new SlidingRateLimiter(12, 15 * 60 * 1000);
const profileRequestReadLimiter = new SlidingRateLimiter(20, 60 * 1000);
const selfDeleteLimiter = new SlidingRateLimiter(6, 15 * 60 * 1000);
const adminLoginLimiter = new SlidingRateLimiter(6, 15 * 60 * 1000);

interface PendingEmailOtp {
  email: string;
  salt: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

const pendingEmailOtps = new Map<string, PendingEmailOtp>();
let pendingAdminEmailOtp: PendingEmailOtp | null = null;
const ADMIN_OTP_SCOPE = '__QUICKCLIP_ADMIN_EMAIL__';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;

function normalizeNamePart(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return email;
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}***@${domain}`;
}

function getClientIp(req: express.Request): string {
  // Express resolves req.ip safely using app.set('trust proxy', 1) so clients cannot spoof X-Forwarded-For.
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function getAuthenticatedStudent(req: express.Request): StudentRecord | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    return null;
  }
  if (isZprnBanned(payload.zprn)) {
    return null;
  }
  const existing = findStudentByZprn(payload.zprn);
  if (existing) return existing;
  if (!isStudentRegistryLoaded()) {
    return {
      zprn: payload.zprn,
      fullName: payload.zprn,
      department: 'Student',
      year: 'Student',
    };
  }
  return null;
}

function requireAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const verified = verifyAdminToken(token);
  if (!verified || verified.email !== getConfiguredAdminEmail().trim().toLowerCase()) {
    res.status(401).json({ error: 'Admin session expired. Please sign in again.' });
    return;
  }
  next();
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/auth/verify-zprn', (req, res) => {
  const ip = getClientIp(req);
  const limit = zPrnLookupLimiter.check(ip);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many verification attempts. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const rawZprn = typeof req.body?.zprn === 'string' ? req.body.zprn : '';
  if (!rawZprn.trim()) {
    res.status(400).json({ error: 'Please enter your college ZPRN number.' });
    return;
  }

  if (!isStudentRegistryLoaded()) {
    res.status(503).json({
      error: 'Student registry is not loaded. Provide server/students.json or set STUDENTS_JSON_BASE64.',
    });
    return;
  }

  const internal = findInternalStudentByZprn(rawZprn);
  if (!internal) {
    res.status(404).json({
      error: 'ZPRN not found in the college student registry. Only verified students can access QuickClip.',
    });
    return;
  }

  const ban = getBanRecord(internal.zprn);
  if (ban) {
    res.status(403).json({
      error: `Account ${internal.zprn} is suspended (${ban.reason}).`,
      code: 'ACCOUNT_BANNED',
    });
    return;
  }

  res.json({
    zprn: internal.zprn,
    hasMiddleName: internal.middleName.length > 0,
  });
});

app.post('/api/auth/direct-login', (req, res) => {
  const ip = getClientIp(req);
  const limit = zPrnLookupLimiter.check(ip);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many login attempts. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const rawZprn = typeof req.body?.zprn === 'string' ? req.body.zprn : '';
  if (!rawZprn.trim()) {
    res.status(400).json({ error: 'Please enter your college ZPRN number.' });
    return;
  }

  if (!isStudentRegistryLoaded()) {
    res.status(503).json({
      error: 'Student registry is not loaded. Provide server/students.json or set STUDENTS_JSON_BASE64.',
    });
    return;
  }

  const internal = findInternalStudentByZprn(rawZprn);
  if (!internal) {
    res.status(404).json({
      error: 'ZPRN not found in the college student registry. Only verified students can access QuickClip.',
    });
    return;
  }

  const ban = getBanRecord(internal.zprn);
  if (ban) {
    res.status(403).json({
      error: `Account ${internal.zprn} is suspended: ${ban.reason}`,
      code: 'ACCOUNT_BANNED',
    });
    return;
  }

  const fullName = formatFullNameWithMiddle(internal);
  recordAccountEvent({
    eventType: 'student_login',
    zprn: internal.zprn,
    studentName: fullName,
    detail: `Signed in via ZPRN (${internal.department})`,
    actor: 'student',
  });

  res.json({
    token: signSessionToken(internal.zprn),
    student: {
      ...toPublicStudent(internal),
      middleName: internal.middleName,
      fullName,
    },
  });
});

app.post('/api/auth/verify-identity', (req, res) => {
  const ip = getClientIp(req);
  const rawZprn = typeof req.body?.zprn === 'string' ? req.body.zprn : '';
  const normZprn = rawZprn.trim().toUpperCase().replace(/\s+/g, '');
  const limit = identityVerifyLimiter.check(`${ip}:${normZprn || 'anon'}`);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many name checks. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const firstName = typeof req.body?.firstName === 'string' ? req.body.firstName : '';
  const surname = typeof req.body?.surname === 'string' ? req.body.surname : '';
  if (!normZprn || !firstName.trim() || !surname.trim()) {
    res.status(400).json({ error: 'Enter your ZPRN, first name, and surname.' });
    return;
  }

  const internal = findInternalStudentByZprn(normZprn);
  if (!internal) {
    res.status(404).json({
      error: 'ZPRN not found in the college student registry.',
    });
    return;
  }

  const ban = getBanRecord(internal.zprn);
  if (ban) {
    res.status(403).json({
      error: `Account ${internal.zprn} is suspended: ${ban.reason}`,
      code: 'ACCOUNT_BANNED',
    });
    return;
  }

  const expectedFirst = normalizeNamePart(internal.firstName ?? '');
  const expectedSurname = normalizeNamePart(internal.surname ?? '');
  const providedFirst = normalizeNamePart(firstName);
  const providedSurname = normalizeNamePart(surname);

  if (providedFirst !== expectedFirst || providedSurname !== expectedSurname) {
    res.status(403).json({
      error: 'First name or surname does not match college records for this ZPRN.',
    });
    return;
  }

  res.json({
    identityToken: signIdentityToken(internal.zprn),
    token: signSessionToken(internal.zprn),
    student: toPublicStudent(internal),
    hasMiddleName: internal.middleName.length > 0,
  });
});

app.post('/api/auth/send-email-otp', async (req, res) => {
  const ip = getClientIp(req);
  const identityToken =
    typeof req.body?.identityToken === 'string' ? req.body.identityToken.trim() : '';
  const identity = verifyIdentityToken(identityToken);
  if (!identity) {
    res.status(401).json({ error: 'Name verification expired. Please verify your ZPRN and name again.' });
    return;
  }

  const rawEmail = typeof req.body?.email === 'string' ? req.body.email : '';
  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length > 120 || !EMAIL_REGEX.test(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const now = Date.now();
  const existingOtp = pendingEmailOtps.get(identity.zprn);
  if (
    existingOtp &&
    existingOtp.email === email &&
    now - existingOtp.lastSentAt < OTP_RESEND_COOLDOWN_MS
  ) {
    const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existingOtp.lastSentAt)) / 1000);
    res.status(429).json({ error: `Please wait ${waitSec}s before requesting another code.` });
    return;
  }

  const limit = otpSendLimiter.check(`${ip}:${identity.zprn}`);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many OTP requests. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    res.status(503).json({
      error: 'Email OTP service is not configured yet. Add RESEND_API_KEY in Settings -> Secrets.',
    });
    return;
  }

  const internal = findInternalStudentByZprn(identity.zprn);
  if (!internal) {
    res.status(404).json({ error: 'Student ZPRN not found.' });
    return;
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = generateSaltHex();
  const otpHash = hashEmailOtp(identity.zprn, email, otp, salt);

  pendingEmailOtps.set(identity.zprn, {
    email,
    salt,
    otpHash,
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    lastSentAt: now,
  });

  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim() || 'onboarding@resend.dev';
  const safeName = escapeHtml(internal.firstName || internal.fullName);
  const safeZprn = escapeHtml(internal.zprn);

  try {
    const resend = new Resend(resendApiKey);
    const { error } = await resend.emails.send({
      from: fromEmail,
      to: email,
      subject: 'Your QuickClip Email Verification OTP',
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #0f172a;">
          <h2 style="margin: 0 0 12px; font-size: 20px;">Verify your QuickClip email</h2>
          <p style="margin: 0 0 16px; font-size: 14px; color: #475569;">
            Hi ${safeName} (${safeZprn}), use the 6-digit verification code below to finish registering your QuickClip account:
          </p>
          <div style="background: #f1f5f9; border-radius: 10px; padding: 16px; text-align: center; font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #4f46e5;">
            ${otp}
          </div>
          <p style="margin: 16px 0 0; font-size: 12px; color: #64748b;">
            This code expires in 10 minutes. If you did not request this, you can safely ignore this email.
          </p>
        </div>
      `,
    });

    if (error) {
      pendingEmailOtps.delete(identity.zprn);
      res.status(502).json({
        error: error.message || 'Resend could not deliver the verification email.',
      });
      return;
    }

    res.json({
      ok: true,
      maskedEmail: maskEmail(email),
      expiresInSec: Math.floor(OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
    });
  } catch (err) {
    pendingEmailOtps.delete(identity.zprn);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to send verification email.',
    });
  }
});

app.post('/api/auth/verify-email-otp', (req, res) => {
  const ip = getClientIp(req);
  const identityToken =
    typeof req.body?.identityToken === 'string' ? req.body.identityToken.trim() : '';
  const identity = verifyIdentityToken(identityToken);
  if (!identity) {
    res.status(401).json({ error: 'Name verification expired. Please verify your ZPRN and name again.' });
    return;
  }

  const limit = otpVerifyLimiter.check(`${ip}:${identity.zprn}`);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many OTP verification attempts. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const rawEmail = typeof req.body?.email === 'string' ? req.body.email : '';
  const email = rawEmail.trim().toLowerCase();
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

  if (!/^\d{6}$/.test(otp)) {
    res.status(400).json({ error: 'Enter the 6-digit OTP sent to your email.' });
    return;
  }

  const record = pendingEmailOtps.get(identity.zprn);
  if (!record || record.email !== email) {
    res.status(400).json({ error: 'No active OTP found for this email. Request a new code.' });
    return;
  }

  if (Date.now() > record.expiresAt) {
    pendingEmailOtps.delete(identity.zprn);
    res.status(400).json({ error: 'Verification code expired. Please request a new OTP.' });
    return;
  }

  const matched = verifyEmailOtpHash(identity.zprn, email, otp, record.salt, record.otpHash);
  if (!matched) {
    record.attempts += 1;
    if (record.attempts >= 5) {
      pendingEmailOtps.delete(identity.zprn);
      res.status(400).json({ error: 'Too many wrong codes. Please request a new OTP.' });
      return;
    }
    res.status(403).json({ error: 'Incorrect verification code. Please try again.' });
    return;
  }

  pendingEmailOtps.delete(identity.zprn);

  const internal = findInternalStudentByZprn(identity.zprn);
  if (!internal) {
    res.status(404).json({ error: 'Student ZPRN not found.' });
    return;
  }

  const recoverySalt = generateSaltHex();
  const recoveryHash = computeRecoveryHash(
    internal.zprn,
    internal.middleName,
    internal.department,
    recoverySalt
  );

  res.json({
    emailVerifiedToken: signEmailVerifiedToken(internal.zprn, email),
    email,
    recoverySalt,
    recoveryHash,
  });
});

app.post('/api/auth/verify-recovery', (req, res) => {
  const ip = getClientIp(req);
  const rawZprn = typeof req.body?.zprn === 'string' ? req.body.zprn : '';
  const normZprn = rawZprn.trim().toUpperCase().replace(/\s+/g, '');
  const limit = recoveryLimiter.check(`${ip}:${normZprn || 'anon'}`);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many PIN reset attempts. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const middleName = typeof req.body?.middleName === 'string' ? req.body.middleName : '';
  const department = typeof req.body?.department === 'string' ? req.body.department : '';
  const recoverySalt = typeof req.body?.recoverySalt === 'string' ? req.body.recoverySalt.trim() : '';

  if (!normZprn || !/^[a-f0-9]{32}$/.test(recoverySalt)) {
    res.status(400).json({ error: 'Invalid recovery request.' });
    return;
  }

  const internal = findInternalStudentByZprn(normZprn);
  if (!internal) {
    res.status(404).json({ error: 'Student ZPRN not found.' });
    return;
  }

  const expectedDept = internal.department.trim().toUpperCase().replace(/\s+/g, ' ');
  const providedDept = department.trim().toUpperCase().replace(/\s+/g, ' ');
  const expectedMiddle = internal.middleName.trim().toUpperCase().replace(/\s+/g, ' ');
  const providedMiddle = middleName.trim().toUpperCase().replace(/\s+/g, ' ');

  if (!providedDept || providedDept !== expectedDept) {
    res.status(403).json({ error: 'Branch or father / middle name does not match student records.' });
    return;
  }

  if (expectedMiddle && providedMiddle !== expectedMiddle) {
    res.status(403).json({ error: 'Branch or father / middle name does not match student records.' });
    return;
  }

  const recoveryProof = computeRecoveryHash(
    internal.zprn,
    internal.middleName,
    internal.department,
    recoverySalt
  );
  res.json({ recoveryProof });
});

app.get('/api/auth/me', (req, res) => {
  const student = getAuthenticatedStudent(req);
  if (!student) {
    res.status(401).json({ error: 'Invalid, expired, or suspended ZPRN session.' });
    return;
  }
  res.json({ student });
});

app.get('/api/auth/check-status', (req, res) => {
  const rawZprn = typeof req.query?.zprn === 'string' ? req.query.zprn : '';
  const zprn = normalizeZprn(rawZprn);
  if (!zprn) {
    res.json({ active: true, banned: false, exists: true, student: null });
    return;
  }
  const ban = getBanRecord(zprn);
  const existing = findInternalStudentByZprn(zprn);
  const exists = Boolean(existing);
  res.json({
    active: exists && !ban,
    banned: Boolean(ban),
    banReason: ban?.reason ?? null,
    exists,
    registryLoaded: isStudentRegistryLoaded(),
    student:
      existing && !ban
        ? {
            ...toPublicStudent(existing),
            middleName: existing.middleName,
            fullName: formatFullNameWithMiddle(existing),
          }
        : null,
  });
});

// --- Account Settings Email OTP & PIN Reset OTP Endpoints (Resend) ---

type SettingsOtpPurpose = 'change_email' | 'reset_pin';

interface PendingSettingsOtp {
  zprn: string;
  purpose: SettingsOtpPurpose;
  email: string;
  salt: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

const pendingSettingsOtps = new Map<string, PendingSettingsOtp>();

function settingsOtpKey(zprn: string, purpose: SettingsOtpPurpose): string {
  return `${zprn}:${purpose}`;
}

async function sendSettingsOtpEmail(params: {
  resendApiKey: string;
  fromEmail: string;
  toEmail: string;
  firstName: string;
  zprn: string;
  otp: string;
  purpose: SettingsOtpPurpose;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const safeName = escapeHtml(params.firstName);
  const safeZprn = escapeHtml(params.zprn);
  const isPinReset = params.purpose === 'reset_pin';
  const subject = isPinReset
    ? 'Your QuickClip PIN Reset OTP'
    : 'Verify Your New QuickClip Email';
  const heading = isPinReset
    ? 'Reset your 6-digit PIN'
    : 'Confirm your new email address';
  const lead = isPinReset
    ? `Hi ${safeName} (${safeZprn}), use the 6-digit verification code below to reset your QuickClip account PIN:`
    : `Hi ${safeName} (${safeZprn}), use the 6-digit verification code below to confirm this email address for your QuickClip account:`;
  const footer = isPinReset
    ? 'This code expires in 10 minutes. If you did not request a PIN reset, you can safely ignore this email and keep your current PIN.'
    : 'This code expires in 10 minutes. If you did not request an email change, you can safely ignore this email.';

  try {
    const resend = new Resend(params.resendApiKey);
    const { error } = await resend.emails.send({
      from: params.fromEmail,
      to: params.toEmail,
      subject,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #0f172a;">
          <h2 style="margin: 0 0 12px; font-size: 20px;">${heading}</h2>
          <p style="margin: 0 0 16px; font-size: 14px; color: #475569;">${lead}</p>
          <div style="background: #f1f5f9; border-radius: 10px; padding: 16px; text-align: center; font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #1d4ed8;">
            ${params.otp}
          </div>
          <p style="margin: 16px 0 0; font-size: 12px; color: #64748b;">${footer}</p>
        </div>
      `,
    });

    if (error) {
      return { ok: false, error: error.message || 'Resend could not deliver the verification email.' };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to send verification email.',
    };
  }
}

async function handleSendSettingsOtp(
  req: express.Request,
  res: express.Response,
  purpose: SettingsOtpPurpose
): Promise<void> {
  const student = getAuthenticatedStudent(req);
  if (!student) {
    res.status(401).json({ error: 'Session expired. Please sign in again to continue.' });
    return;
  }

  const rawEmail = typeof req.body?.email === 'string' ? req.body.email : '';
  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length > 120 || !EMAIL_REGEX.test(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const key = settingsOtpKey(student.zprn, purpose);
  const now = Date.now();
  const existingOtp = pendingSettingsOtps.get(key);
  if (
    existingOtp &&
    existingOtp.email === email &&
    now - existingOtp.lastSentAt < OTP_RESEND_COOLDOWN_MS
  ) {
    const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existingOtp.lastSentAt)) / 1000);
    res.status(429).json({ error: `Please wait ${waitSec}s before requesting another code.` });
    return;
  }

  const ip = getClientIp(req);
  const limit = otpSendLimiter.check(`${ip}:${student.zprn}:${purpose}`);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many OTP requests. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    res.status(503).json({
      error: 'Email OTP service is not configured yet. Add RESEND_API_KEY in Settings -> Secrets.',
    });
    return;
  }

  const internal = findInternalStudentByZprn(student.zprn);
  if (!internal && isStudentRegistryLoaded()) {
    res.status(404).json({ error: 'Student ZPRN not found.' });
    return;
  }
  const studentDisplayFirst =
    internal?.firstName ||
    internal?.fullName ||
    (typeof req.body?.firstName === 'string' && req.body.firstName.trim()) ||
    student.zprn;

  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = generateSaltHex();
  const otpHash = hashEmailOtp(student.zprn, `${purpose}:${email}`, otp, salt);

  pendingSettingsOtps.set(key, {
    zprn: student.zprn,
    purpose,
    email,
    salt,
    otpHash,
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    lastSentAt: now,
  });

  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim() || 'onboarding@resend.dev';
  const sendResult = await sendSettingsOtpEmail({
    resendApiKey,
    fromEmail,
    toEmail: email,
    firstName: studentDisplayFirst,
    zprn: student.zprn,
    otp,
    purpose,
  });

  if (!sendResult.ok) {
    pendingSettingsOtps.delete(key);
    res.status(502).json({ error: sendResult.error });
    return;
  }

  res.json({
    ok: true,
    maskedEmail: maskEmail(email),
    expiresInSec: Math.floor(OTP_TTL_MS / 1000),
    cooldownSec: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
  });
}

function verifyPendingSettingsOtpOrRespond(
  req: express.Request,
  res: express.Response,
  purpose: SettingsOtpPurpose
): { zprn: string; email: string } | null {
  const student = getAuthenticatedStudent(req);
  if (!student) {
    res.status(401).json({ error: 'Session expired. Please sign in again to continue.' });
    return null;
  }

  const ip = getClientIp(req);
  const limit = otpVerifyLimiter.check(`${ip}:${student.zprn}:${purpose}`);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many OTP verification attempts. Please wait ${limit.retryAfterSec}s.`,
    });
    return null;
  }

  const rawEmail = typeof req.body?.email === 'string' ? req.body.email : '';
  const email = rawEmail.trim().toLowerCase();
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

  if (!email || !EMAIL_REGEX.test(email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return null;
  }
  if (!/^\d{6}$/.test(otp)) {
    res.status(400).json({ error: 'Enter the 6-digit OTP sent to your email.' });
    return null;
  }

  const key = settingsOtpKey(student.zprn, purpose);
  const record = pendingSettingsOtps.get(key);
  if (!record || record.email !== email) {
    res.status(400).json({ error: 'No active OTP found for this email. Request a new code.' });
    return null;
  }

  if (Date.now() > record.expiresAt) {
    pendingSettingsOtps.delete(key);
    res.status(400).json({ error: 'Verification code expired. Please request a new OTP.' });
    return null;
  }

  const matched = verifyEmailOtpHash(
    student.zprn,
    `${purpose}:${email}`,
    otp,
    record.salt,
    record.otpHash
  );
  if (!matched) {
    record.attempts += 1;
    if (record.attempts >= 5) {
      pendingSettingsOtps.delete(key);
      res.status(400).json({ error: 'Too many wrong codes. Please request a new OTP.' });
      return null;
    }
    res.status(403).json({ error: 'Incorrect verification code. Please try again.' });
    return null;
  }

  pendingSettingsOtps.delete(key);
  return { zprn: student.zprn, email };
}

app.post('/api/settings/email-otp/send', async (req, res) => {
  await handleSendSettingsOtp(req, res, 'change_email');
});

app.post('/api/settings/email-otp/verify', (req, res) => {
  const verified = verifyPendingSettingsOtpOrRespond(req, res, 'change_email');
  if (!verified) return;

  recordAccountEvent({
    eventType: 'account_updated',
    zprn: verified.zprn,
    detail: `Verified updated email (${maskEmail(verified.email)})`,
    actor: 'student',
  });

  res.json({
    ok: true,
    email: verified.email,
    emailVerifiedToken: signEmailVerifiedToken(verified.zprn, verified.email),
  });
});

app.post('/api/settings/pin-otp/send', async (req, res) => {
  await handleSendSettingsOtp(req, res, 'reset_pin');
});

app.post('/api/settings/pin-otp/verify', (req, res) => {
  const verified = verifyPendingSettingsOtpOrRespond(req, res, 'reset_pin');
  if (!verified) return;

  const internal = findInternalStudentByZprn(verified.zprn);
  if (!internal && isStudentRegistryLoaded()) {
    res.status(404).json({ error: 'Student ZPRN not found.' });
    return;
  }

  const resolvedMiddle =
    internal?.middleName ??
    (typeof req.body?.middleName === 'string' ? req.body.middleName.trim() : '');
  const resolvedDept =
    internal?.department ??
    (typeof req.body?.department === 'string' ? req.body.department.trim() : '');
  const resolvedName = internal ? formatFullNameWithMiddle(internal) : verified.zprn;

  const providedSalt =
    typeof req.body?.recoverySalt === 'string' ? req.body.recoverySalt.trim() : '';
  const hasExistingSalt = /^[a-f0-9]{32}$/.test(providedSalt);
  const recoverySalt = hasExistingSalt ? providedSalt : generateSaltHex();
  const recoveryHash = computeRecoveryHash(
    verified.zprn,
    resolvedMiddle,
    resolvedDept,
    recoverySalt
  );

  recordAccountEvent({
    eventType: 'account_updated',
    zprn: verified.zprn,
    studentName: resolvedName,
    detail: 'Verified email OTP for 6-digit PIN reset',
    actor: 'student',
  });

  res.json({
    ok: true,
    email: verified.email,
    recoverySalt,
    recoveryHash,
    recoveryProof: hasExistingSalt ? recoveryHash : undefined,
  });
});

// --- Profile Change Request Endpoints ---

app.get('/api/profile-requests/mine', (req, res) => {
  const ip = getClientIp(req);
  const limit = profileRequestReadLimiter.check(ip);
  if (!limit.allowed) {
    res.status(429).json({ error: `Too many requests. Wait ${limit.retryAfterSec}s.` });
    return;
  }
  const zprn = typeof req.query?.zprn === 'string' ? normalizeZprn(req.query.zprn) : '';
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) {
    res.status(400).json({ error: 'Valid ZPRN required.' });
    return;
  }
  res.json({ items: listProfileChangeRequestsForZprn(zprn) });
});

app.post('/api/profile-requests', (req, res) => {
  const ip = getClientIp(req);
  const limit = profileRequestLimiter.check(ip);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many profile change requests. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const zprn = typeof req.body?.zprn === 'string' ? normalizeZprn(req.body.zprn) : '';
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) {
    res.status(400).json({ error: 'Valid ZPRN required.' });
    return;
  }

  if (isZprnBanned(zprn)) {
    res.status(403).json({ error: 'Banned accounts cannot submit profile change requests.' });
    return;
  }

  const requestedFirstName =
    typeof req.body?.firstName === 'string' ? req.body.firstName.trim().slice(0, 40) : '';
  const requestedMiddleName =
    typeof req.body?.middleName === 'string' ? req.body.middleName.trim().slice(0, 40) : '';
  const requestedSurname =
    typeof req.body?.surname === 'string' ? req.body.surname.trim().slice(0, 40) : '';
  const requestedDepartment =
    typeof req.body?.department === 'string' ? req.body.department.trim().slice(0, 80) : '';
  const requestedYear =
    typeof req.body?.year === 'string' ? req.body.year.trim().slice(0, 40) : '';
  const reason =
    typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 400) : '';

  if (requestedFirstName.length < 1 || requestedSurname.length < 1) {
    res.status(400).json({ error: 'First name and surname are required.' });
    return;
  }
  if (requestedDepartment.length < 2 || requestedYear.length < 2) {
    res.status(400).json({ error: 'Branch and year are required.' });
    return;
  }

  const serverExisting = findInternalStudentByZprn(zprn);
  const currentFirstName =
    serverExisting?.firstName?.trim() ??
    (typeof req.body?.currentFirstName === 'string' ? req.body.currentFirstName.trim().slice(0, 40) : '');
  const currentMiddleName =
    serverExisting?.middleName?.trim() ??
    (typeof req.body?.currentMiddleName === 'string' ? req.body.currentMiddleName.trim().slice(0, 40) : '');
  const currentSurname =
    serverExisting?.surname?.trim() ??
    (typeof req.body?.currentSurname === 'string' ? req.body.currentSurname.trim().slice(0, 40) : '');
  const currentDepartment =
    serverExisting?.department?.trim() ??
    (typeof req.body?.currentDepartment === 'string' ? req.body.currentDepartment.trim().slice(0, 80) : '');
  const currentYear =
    serverExisting?.year?.trim() ??
    (typeof req.body?.currentYear === 'string' ? req.body.currentYear.trim().slice(0, 40) : '');

  if (!serverExisting && (!currentFirstName || !currentDepartment || !currentYear)) {
    res.status(404).json({
      error: 'Student account not found in the registry. Please check your ZPRN or contact the admin.',
    });
    return;
  }

  const sameFirst = requestedFirstName === currentFirstName;
  const sameMiddle = requestedMiddleName === currentMiddleName;
  const sameSurname = requestedSurname === currentSurname;
  const sameDept = requestedDepartment === currentDepartment;
  const sameYear = requestedYear === currentYear;

  if (sameFirst && sameMiddle && sameSurname && sameDept && sameYear) {
    res.status(400).json({
      error: 'Change at least your name, branch, or year before submitting a request.',
    });
    return;
  }

  const currentName = serverExisting
    ? formatFullNameWithMiddle(serverExisting)
    : [currentFirstName, currentMiddleName, currentSurname].filter(Boolean).join(' ').slice(0, 100) ||
      (typeof req.body?.currentName === 'string' ? req.body.currentName.trim().slice(0, 100) : zprn);

  try {
    const request = createProfileChangeRequest({
      zprn: serverExisting ? serverExisting.zprn : zprn,
      currentName,
      currentDepartment,
      currentYear,
      requestedFirstName,
      requestedMiddleName,
      requestedSurname,
      requestedDepartment,
      requestedYear,
      reason,
    });
    res.status(201).json({ ok: true, request });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not submit request.',
    });
  }
});

// --- Public Telemetry & Feedback Endpoints ---

app.post('/api/telemetry/visit', (req, res) => {
  const ip = getClientIp(req);
  const limit = visitLimiter.check(ip);
  if (!limit.allowed) {
    res.status(429).json({ error: 'Too many requests.' });
    return;
  }

  const visitorId = typeof req.body?.visitorId === 'string' ? req.body.visitorId : '';
  const reqPath = typeof req.body?.path === 'string' ? req.body.path : '/';
  const device = req.body?.device === 'mobile' ? 'mobile' : 'desktop';
  const referrerType = req.body?.referrerType === 'invite' ? 'invite' : 'direct';
  const zprn = typeof req.body?.zprn === 'string' ? req.body.zprn : '';

  const visit = recordSiteVisit({
    visitorId,
    path: reqPath,
    device,
    referrerType,
    zprn,
  });

  res.json({ ok: true, id: visit.id });
});

app.post('/api/account/self-deleted', (req, res) => {
  const ip = getClientIp(req);
  const ipLimit = selfDeleteLimiter.check(`ip:${ip}`);
  if (!ipLimit.allowed) {
    res.status(429).json({ error: `Too many requests. Wait ${ipLimit.retryAfterSec}s.` });
    return;
  }

  const rawZprn = typeof req.body?.zprn === 'string' ? normalizeZprn(req.body.zprn) : '';
  const studentName = typeof req.body?.studentName === 'string' ? req.body.studentName.trim().slice(0, 80) : '';
  if (!rawZprn || !/^[A-Z0-9]{6,20}$/.test(rawZprn)) {
    res.status(400).json({ error: 'Valid ZPRN required.' });
    return;
  }

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const tokenPayload = verifySessionToken(authHeader.slice('Bearer '.length).trim());
    if (!tokenPayload || tokenPayload.zprn !== rawZprn) {
      res.status(403).json({ error: 'Session does not match the specified account.' });
      return;
    }
  }

  const zprnLimit = selfDeleteLimiter.check(`zprn:${rawZprn}`);
  if (!zprnLimit.allowed) {
    res.status(429).json({ error: `Too many requests. Wait ${zprnLimit.retryAfterSec}s.` });
    return;
  }

  recordAccountEvent({
    eventType: 'account_self_deleted',
    zprn: rawZprn,
    studentName,
    detail: 'Student deleted their own account settings/session',
    actor: 'student',
  });
  res.json({ ok: true });
});

app.post('/api/feedback', (req, res) => {
  const ip = getClientIp(req);
  const limit = feedbackLimiter.check(ip);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many feedback submissions. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (message.length < 3 || message.length > 2000) {
    res.status(400).json({ error: 'Feedback message must be between 3 and 2000 characters.' });
    return;
  }

  const senderName = typeof req.body?.senderName === 'string' ? req.body.senderName.trim() : 'Visitor';
  const senderEmail = typeof req.body?.senderEmail === 'string' ? req.body.senderEmail.trim() : '';
  if (senderEmail && !EMAIL_REGEX.test(senderEmail)) {
    res.status(400).json({ error: 'Enter a valid email address or leave email blank.' });
    return;
  }

  const zprn = typeof req.body?.zprn === 'string' ? normalizeZprn(req.body.zprn) : '';
  const category = (typeof req.body?.category === 'string' ? req.body.category : 'general') as FeedbackCategory;
  const rating = typeof req.body?.rating === 'number' ? req.body.rating : 5;
  const page = typeof req.body?.page === 'string' ? req.body.page : '/';

  const entry = createFeedbackEntry({
    zprn,
    senderName,
    senderEmail,
    category,
    message,
    rating,
    page,
  });

  res.status(201).json({ ok: true, feedback: entry });
});

// --- Admin Authentication & Management Endpoints ---

app.get('/api/admin/auth-state', (_req, res) => {
  res.json(getAdminAuthMode());
});

app.post('/api/admin/bootstrap', (_req, res) => {
  res.status(403).json({
    error: 'Setting the admin passcode from the website is disabled. Configure ADMIN_PASSCODE in server environment secrets.',
  });
});

app.post('/api/admin/login', (req, res) => {
  const ip = getClientIp(req);
  const ipLimit = adminLoginLimiter.check(`login:${ip}`);
  if (!ipLimit.allowed) {
    res.status(429).json({ error: `Too many login attempts. Wait ${ipLimit.retryAfterSec}s.` });
    return;
  }

  const mode = getAdminAuthMode();
  if (mode.mode === 'unclaimed') {
    res.status(403).json({
      error: 'Admin passcode is not configured on the server. Set ADMIN_PASSCODE in environment secrets to enable admin login.',
    });
    return;
  }

  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (email) {
    const emailLimit = adminLoginLimiter.check(`login-email:${email}`);
    if (!emailLimit.allowed) {
      res.status(429).json({ error: `Too many login attempts. Wait ${emailLimit.retryAfterSec}s.` });
      return;
    }
  }

  // Evaluate both checks before returning so timing does not leak whether the email matched.
  const emailValid = Boolean(email) && verifyAdminLoginEmail(email);
  const passcodeValid = Boolean(password) && verifyAdminLoginPasscode(password);

  if (!emailValid || !passcodeValid) {
    res.status(401).json({ error: 'Invalid admin email or passcode.' });
    return;
  }

  res.json({ token: signAdminToken(email), email });
});

app.get('/api/admin/overview', requireAdminAuth, (_req, res) => {
  const telemetry = getAdminTelemetrySnapshot();
  res.json({
    ...telemetry,
    registry: {
      totalStudents: getStudentRegistryCount(),
      departments: getRegistryDepartmentCounts(),
    },
  });
});

app.get('/api/admin/students', requireAdminAuth, (req, res) => {
  const search = typeof req.query?.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const filter = typeof req.query?.filter === 'string' ? req.query.filter : 'all';
  const page = Math.max(1, Number(req.query?.page) || 1);
  const pageSize = Math.min(50, Math.max(10, Number(req.query?.pageSize) || 25));

  const all = listAllStudents().map((s) => {
    const ban = getBanRecord(s.zprn);
    return {
      zprn: s.zprn,
      firstName: s.firstName || '',
      middleName: s.middleName || '',
      surname: s.surname || '',
      fullName: formatFullNameWithMiddle(s),
      department: s.department,
      year: s.year,
      banned: Boolean(ban),
      banReason: ban?.reason ?? null,
      bannedAt: ban?.bannedAt ?? null,
      adminAdded: isAdminAddedZprn(s.zprn),
    };
  });

  const filtered = all.filter((s) => {
    if (filter === 'banned' && !s.banned) return false;
    if (filter === 'active' && s.banned) return false;
    if (filter === 'added' && !s.adminAdded) return false;
    if (!search) return true;
    return (
      s.zprn.toLowerCase().includes(search) ||
      s.fullName.toLowerCase().includes(search) ||
      s.department.toLowerCase().includes(search) ||
      s.year.toLowerCase().includes(search)
    );
  });

  // Sort admin-added and banned entries up front when viewing all without search, otherwise alphabetical/ZPRN
  filtered.sort((a, b) => {
    if (a.banned !== b.banned) return a.banned ? -1 : 1;
    if (a.adminAdded !== b.adminAdded) return a.adminAdded ? -1 : 1;
    return a.zprn.localeCompare(b.zprn);
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;

  res.json({
    items: filtered.slice(start, start + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  });
});

app.post('/api/admin/students', requireAdminAuth, (req, res) => {
  try {
    const created = addStudentToRegistry({
      zprn: String(req.body?.zprn ?? ''),
      firstName: String(req.body?.firstName ?? ''),
      middleName: String(req.body?.middleName ?? ''),
      surname: String(req.body?.surname ?? ''),
      department: String(req.body?.department ?? ''),
      year: String(req.body?.year ?? ''),
    });
    const displayName = formatFullNameWithMiddle(created);
    recordAccountEvent({
      eventType: 'account_added',
      zprn: created.zprn,
      studentName: displayName,
      detail: `Added student account (${created.department}, ${created.year})`,
      actor: 'admin',
    });
    res.status(201).json({
      student: {
        ...created,
        fullName: displayName,
        banned: false,
        banReason: null,
        bannedAt: null,
        adminAdded: true,
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to add student account.',
    });
  }
});

app.patch('/api/admin/students/:zprn', requireAdminAuth, (req, res) => {
  const zprn = normalizeZprn(req.params.zprn || '');
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) {
    res.status(400).json({ error: 'Valid ZPRN required.' });
    return;
  }
  const hasLocalRecord = Boolean(findInternalStudentByZprn(zprn));
  try {
    if (hasLocalRecord) {
      const { previous, updated } = updateStudentInRegistry(zprn, {
        firstName: typeof req.body?.firstName === 'string' ? req.body.firstName : undefined,
        middleName: typeof req.body?.middleName === 'string' ? req.body.middleName : undefined,
        surname: typeof req.body?.surname === 'string' ? req.body.surname : undefined,
        department: typeof req.body?.department === 'string' ? req.body.department : undefined,
        year: typeof req.body?.year === 'string' ? req.body.year : undefined,
      });
      const displayName = formatFullNameWithMiddle(updated);
      const changes: string[] = [];
      if (formatFullNameWithMiddle(previous) !== displayName) {
        changes.push(`name -> ${displayName}`);
      }
      if (previous.department !== updated.department) {
        changes.push(`branch -> ${updated.department}`);
      }
      if (previous.year !== updated.year) {
        changes.push(`year -> ${updated.year}`);
      }
      recordAccountEvent({
        eventType: 'account_updated',
        zprn: updated.zprn,
        studentName: displayName,
        detail: changes.length > 0 ? `Updated ${changes.join(', ')}` : 'Updated student profile',
        actor: 'admin',
      });
      const ban = getBanRecord(updated.zprn);
      res.json({
        student: {
          ...updated,
          fullName: displayName,
          banned: Boolean(ban),
          banReason: ban?.reason ?? null,
          bannedAt: ban?.bannedAt ?? null,
          adminAdded: isAdminAddedZprn(updated.zprn),
        },
      });
      return;
    }

    // Student lives in Firestore studentRegistry (no local server/students.json entry)
    const firstName =
      typeof req.body?.firstName === 'string' ? req.body.firstName.trim().slice(0, 40) : '';
    const middleName =
      typeof req.body?.middleName === 'string' ? req.body.middleName.trim().slice(0, 40) : '';
    const surname =
      typeof req.body?.surname === 'string' ? req.body.surname.trim().slice(0, 40) : '';
    const department =
      typeof req.body?.department === 'string' ? req.body.department.trim().slice(0, 80) : '';
    const year = typeof req.body?.year === 'string' ? req.body.year.trim().slice(0, 40) : '';

    if (!firstName || !department || !year) {
      res.status(400).json({ error: 'First name, branch, and year are required.' });
      return;
    }
    const displayName = [firstName, middleName, surname].filter(Boolean).join(' ').slice(0, 100);
    recordAccountEvent({
      eventType: 'account_updated',
      zprn,
      studentName: displayName,
      detail: `Updated profile (${displayName}, ${department}, ${year})`,
      actor: 'admin',
    });
    const ban = getBanRecord(zprn);
    res.json({
      student: {
        zprn,
        firstName,
        middleName,
        surname,
        fullName: displayName,
        department,
        year,
        banned: Boolean(ban),
        banReason: ban?.reason ?? null,
        bannedAt: ban?.bannedAt ?? null,
        adminAdded: isAdminAddedZprn(zprn),
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to update student account.',
    });
  }
});

app.delete('/api/admin/students/:zprn', requireAdminAuth, (req, res) => {
  const zprn = normalizeZprn(req.params.zprn || '');
  const removed = removeStudentFromRegistry(zprn);
  if (!removed) {
    res.status(404).json({ error: `Student ${zprn} not found in registry.` });
    return;
  }
  clearBanSilently(zprn);
  const displayName = formatFullNameWithMiddle(removed);
  recordAccountEvent({
    eventType: 'account_deleted',
    zprn: removed.zprn,
    studentName: displayName,
    detail: `Deleted student account (${removed.department})`,
    actor: 'admin',
  });
  res.json({ ok: true, zprn: removed.zprn });
});

app.post('/api/admin/bans', requireAdminAuth, (req, res) => {
  const zprn = normalizeZprn(String(req.body?.zprn ?? ''));
  const reason = String(req.body?.reason ?? 'Suspended by administrator').trim().slice(0, 300);
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) {
    res.status(400).json({ error: 'Valid ZPRN (6–20 characters) required.' });
    return;
  }
  const existing = findInternalStudentByZprn(zprn);
  const ban = banZprnAccount({
    zprn,
    reason,
    studentName: existing ? formatFullNameWithMiddle(existing) : '',
    bannedBy: 'Admin',
  });
  res.json({ ok: true, ban });
});

app.delete('/api/admin/bans/:zprn', requireAdminAuth, (req, res) => {
  const zprn = normalizeZprn(req.params.zprn || '');
  const existing = findInternalStudentByZprn(zprn);
  const lifted = unbanZprnAccount(zprn, existing ? formatFullNameWithMiddle(existing) : '');
  if (!lifted) {
    res.status(404).json({ error: `ZPRN ${zprn} is not currently banned.` });
    return;
  }
  res.json({ ok: true, zprn });
});

app.patch('/api/admin/feedback/:id', requireAdminAuth, (req, res) => {
  const status = req.body?.status as FeedbackStatus | undefined;
  const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : undefined;
  const updated = updateFeedbackEntry(req.params.id, { status, adminNote });
  if (!updated) {
    res.status(404).json({ error: 'Feedback entry not found.' });
    return;
  }
  res.json({ feedback: updated });
});

app.delete('/api/admin/feedback/:id', requireAdminAuth, (req, res) => {
  const deleted = deleteFeedbackEntry(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'Feedback entry not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/admin/visits/clear', requireAdminAuth, (_req, res) => {
  clearVisitLogs();
  res.json({ ok: true });
});

app.patch('/api/admin/profile-requests/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '');
  const existingReq = getProfileChangeRequestById(id);
  if (!existingReq) {
    res.status(404).json({ error: 'Profile change request not found.' });
    return;
  }

  const nextStatus = req.body?.status;
  if (nextStatus !== 'approved' && nextStatus !== 'rejected') {
    res.status(400).json({ error: 'Status must be approved or rejected.' });
    return;
  }
  const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : undefined;

  if (nextStatus === 'rejected') {
    const updatedReq = resolveProfileChangeRequest(id, { status: 'rejected', adminNote });
    res.json({ request: updatedReq, student: null });
    return;
  }

  const targetFirstName =
    typeof req.body?.firstName === 'string'
      ? req.body.firstName
      : existingReq.requestedFirstName;
  const targetMiddleName =
    typeof req.body?.middleName === 'string'
      ? req.body.middleName
      : existingReq.requestedMiddleName;
  const targetSurname =
    typeof req.body?.surname === 'string'
      ? req.body.surname
      : existingReq.requestedSurname;
  const targetDepartment =
    typeof req.body?.department === 'string'
      ? req.body.department
      : existingReq.requestedDepartment;
  const targetYear =
    typeof req.body?.year === 'string' ? req.body.year : existingReq.requestedYear;

  const cleanFirst = targetFirstName.trim().slice(0, 40);
  const cleanMiddle = targetMiddleName.trim().slice(0, 40);
  const cleanSurname = targetSurname.trim().slice(0, 40);
  const cleanDept = targetDepartment.trim().slice(0, 80);
  const cleanYear = targetYear.trim().slice(0, 40);

  if (!cleanFirst || cleanDept.length < 2 || cleanYear.length < 2) {
    res.status(400).json({ error: 'First name, branch, and year are required.' });
    return;
  }

  try {
    const existsLocally = Boolean(findInternalStudentByZprn(existingReq.zprn));
    let updated: {
      zprn: string;
      firstName: string;
      middleName: string;
      surname: string;
      department: string;
      year: string;
    };

    if (existsLocally) {
      const result = updateStudentInRegistry(existingReq.zprn, {
        firstName: cleanFirst,
        middleName: cleanMiddle,
        surname: cleanSurname,
        department: cleanDept,
        year: cleanYear,
      });
      updated = {
        zprn: result.updated.zprn,
        firstName: result.updated.firstName || cleanFirst,
        middleName: result.updated.middleName || '',
        surname: result.updated.surname || '',
        department: result.updated.department,
        year: result.updated.year,
      };
    } else {
      updated = {
        zprn: existingReq.zprn,
        firstName: cleanFirst,
        middleName: cleanMiddle,
        surname: cleanSurname,
        department: cleanDept,
        year: cleanYear,
      };
    }

    const displayName = [updated.firstName, updated.middleName, updated.surname]
      .filter(Boolean)
      .join(' ')
      .slice(0, 100);
    const updatedReq = resolveProfileChangeRequest(id, {
      status: 'approved',
      adminNote,
      appliedFirstName: updated.firstName,
      appliedMiddleName: updated.middleName,
      appliedSurname: updated.surname,
      appliedDepartment: updated.department,
      appliedYear: updated.year,
    });
    recordAccountEvent({
      eventType: 'account_updated',
      zprn: updated.zprn,
      studentName: displayName,
      detail: `Approved change request (${displayName}, ${updated.department}, ${updated.year})`,
      actor: 'admin',
    });
    const ban = getBanRecord(updated.zprn);
    res.json({
      request: updatedReq,
      student: {
        ...updated,
        fullName: displayName,
        banned: Boolean(ban),
        banReason: ban?.reason ?? null,
        bannedAt: ban?.bannedAt ?? null,
        adminAdded: isAdminAddedZprn(updated.zprn),
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to apply profile change request.',
    });
  }
});

app.delete('/api/admin/profile-requests/:id', requireAdminAuth, (req, res) => {
  const deleted = deleteProfileChangeRequest(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'Profile change request not found.' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/admin/settings', requireAdminAuth, (_req, res) => {
  const summary = getAdminSettingsSummary();
  res.json({
    ...summary,
    resendConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
  });
});

app.post('/api/admin/settings/password', requireAdminAuth, (req, res) => {
  const authMode = getAdminAuthMode().mode;
  if (authMode === 'env' || authMode === 'unclaimed') {
    res.status(403).json({
      error: 'Admin passcode must be configured via the ADMIN_PASSCODE environment secret.',
    });
    return;
  }
  const ip = getClientIp(req);
  const limit = adminLoginLimiter.check(`pwd:${ip}`);
  if (!limit.allowed) {
    res.status(429).json({ error: `Too many password attempts. Wait ${limit.retryAfterSec}s.` });
    return;
  }

  const currentPassword =
    typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

  if (!currentPassword || !verifyAdminLoginPasscode(currentPassword)) {
    res.status(401).json({ error: 'Current admin password is incorrect.' });
    return;
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
    return;
  }
  if (newPassword === currentPassword) {
    res.status(400).json({ error: 'New password must be different from the current password.' });
    return;
  }

  const passwordUpdatedAt = updateAdminPassword(newPassword);
  recordAccountEvent({
    eventType: 'account_updated',
    zprn: '',
    studentName: 'Administrator',
    detail: 'Updated admin console password',
    actor: 'admin',
  });
  res.json({ ok: true, passwordUpdatedAt });
});

app.post('/api/admin/settings/email/send-otp', requireAdminAuth, async (req, res) => {
  const ip = getClientIp(req);
  const limit = otpSendLimiter.check(`admin-email:${ip}`);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many OTP requests. Please wait ${limit.retryAfterSec}s.`,
    });
    return;
  }

  const newEmail = typeof req.body?.newEmail === 'string' ? req.body.newEmail.trim().toLowerCase() : '';
  if (!newEmail || newEmail.length > 120 || !EMAIL_REGEX.test(newEmail)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }

  const now = Date.now();
  if (pendingAdminEmailOtp && now - pendingAdminEmailOtp.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil(
      (OTP_RESEND_COOLDOWN_MS - (now - pendingAdminEmailOtp.lastSentAt)) / 1000
    );
    res.status(429).json({ error: `Please wait ${waitSec}s before requesting another code.` });
    return;
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    res.status(503).json({
      error: 'Email OTP service is not configured yet. Add RESEND_API_KEY in environment secrets.',
    });
    return;
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = generateSaltHex();
  const otpHash = hashEmailOtp(ADMIN_OTP_SCOPE, newEmail, otp, salt);

  pendingAdminEmailOtp = {
    email: newEmail,
    salt,
    otpHash,
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    lastSentAt: now,
  };

  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim() || 'onboarding@resend.dev';
  const safeEmail = escapeHtml(newEmail);

  try {
    const resend = new Resend(resendApiKey);
    const { error } = await resend.emails.send({
      from: fromEmail,
      to: newEmail,
      subject: 'QuickClip Admin Email Change OTP',
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #0f172a;">
          <h2 style="margin: 0 0 12px; font-size: 20px;">Confirm your new QuickClip admin email</h2>
          <p style="margin: 0 0 16px; font-size: 14px; color: #475569;">
            Enter the 6-digit verification code below in the QuickClip Admin Settings panel to update the admin email to <strong>${safeEmail}</strong>:
          </p>
          <div style="background: #f1f5f9; border-radius: 10px; padding: 16px; text-align: center; font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #1d4ed8;">
            ${otp}
          </div>
          <p style="margin: 16px 0 0; font-size: 12px; color: #64748b;">
            This code expires in 10 minutes. If you did not request this change, update your admin password immediately.
          </p>
        </div>
      `,
    });

    if (error) {
      pendingAdminEmailOtp = null;
      console.error('Resend admin OTP error:', error);
      res.status(502).json({
        error:
          error.message ||
          'Unable to send verification email. Verify your sender domain in Resend.',
      });
      return;
    }

    res.json({
      ok: true,
      maskedEmail: maskEmail(newEmail),
      expiresInSec: Math.floor(OTP_TTL_MS / 1000),
    });
  } catch (err) {
    pendingAdminEmailOtp = null;
    console.error('Admin OTP send exception:', err);
    res.status(502).json({ error: 'Email delivery failed. Check your Resend configuration.' });
  }
});

app.post('/api/admin/settings/email/verify-otp', requireAdminAuth, (req, res) => {
  const ip = getClientIp(req);
  const limit = otpVerifyLimiter.check(`admin-email-verify:${ip}`);
  if (!limit.allowed) {
    res.status(429).json({ error: `Too many verification attempts. Wait ${limit.retryAfterSec}s.` });
    return;
  }

  const newEmail = typeof req.body?.newEmail === 'string' ? req.body.newEmail.trim().toLowerCase() : '';
  const otp = typeof req.body?.otp === 'string' ? req.body.otp.replace(/\D/g, '') : '';

  if (!newEmail || !EMAIL_REGEX.test(newEmail) || otp.length !== 6) {
    res.status(400).json({ error: 'Enter the email address and 6-digit OTP code.' });
    return;
  }

  if (!pendingAdminEmailOtp) {
    res.status(400).json({ error: 'No pending OTP found. Request a new verification code.' });
    return;
  }

  if (Date.now() > pendingAdminEmailOtp.expiresAt) {
    pendingAdminEmailOtp = null;
    res.status(400).json({ error: 'Verification code expired. Request a new OTP.' });
    return;
  }

  if (pendingAdminEmailOtp.email !== newEmail) {
    res.status(400).json({ error: 'Email address does not match the pending OTP request.' });
    return;
  }

  if (pendingAdminEmailOtp.attempts >= 5) {
    pendingAdminEmailOtp = null;
    res.status(429).json({ error: 'Too many incorrect attempts. Request a new OTP.' });
    return;
  }

  pendingAdminEmailOtp.attempts += 1;
  const ok = verifyEmailOtpHash(
    ADMIN_OTP_SCOPE,
    newEmail,
    otp,
    pendingAdminEmailOtp.salt,
    pendingAdminEmailOtp.otpHash
  );
  if (!ok) {
    res.status(400).json({ error: 'Incorrect verification code. Please check your inbox.' });
    return;
  }

  pendingAdminEmailOtp = null;
  const emailUpdatedAt = updateAdminEmail(newEmail);
  recordAccountEvent({
    eventType: 'account_updated',
    zprn: '',
    studentName: 'Administrator',
    detail: `Verified and updated admin email (${maskEmail(newEmail)})`,
    actor: 'admin',
  });
  res.json({ ok: true, adminEmail: newEmail, emailUpdatedAt });
});

app.get('/api/admin/registry/bundled-excel', requireAdminAuth, async (_req, res) => {
  const filePath = path.resolve(__dirname, 'students_final_list.xlsx');
  if (!filePath.startsWith(__dirname + path.sep) || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'students_final_list.xlsx was not found on the server.' });
    return;
  }
  try {
    const buf = fs.readFileSync(filePath);
    const sheets = await readXlsxFile(buf);
    const firstSheet = sheets[0];
    if (!firstSheet || firstSheet.data.length === 0) {
      res.status(400).json({ error: 'Spreadsheet has no sheets or rows.' });
      return;
    }
    const [headerRow, ...dataRows] = firstSheet.data;
    const headers = headerRow.map((h) => (h == null ? '' : String(h).trim()));
    const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
    const rows: Array<Record<string, unknown>> = [];
    for (const row of dataRows) {
      const obj: Record<string, unknown> = {};
      let hasValue = false;
      for (let i = 0; i < headers.length; i += 1) {
        const key = headers[i];
        if (!key || FORBIDDEN_KEYS.has(key)) continue;
        const val = row[i] ?? '';
        if (val !== '') hasValue = true;
        obj[key] = val instanceof Date ? val.toISOString() : val;
      }
      if (hasValue) rows.push(obj);
    }
    res.json({
      fileName: 'students_final_list.xlsx',
      rowCount: rows.length,
      rows,
    });
  } catch (err) {
    console.error('Failed to read students_final_list.xlsx:', err);
    res.status(500).json({ error: 'Failed to read students_final_list.xlsx on the server.' });
  }
});

const pruneTimer = setInterval(() => {
  zPrnLookupLimiter.prune();
  identityVerifyLimiter.prune();
  otpSendLimiter.prune();
  otpVerifyLimiter.prune();
  recoveryLimiter.prune();
  visitLimiter.prune();
  feedbackLimiter.prune();
  profileRequestLimiter.prune();
  profileRequestReadLimiter.prune();
  selfDeleteLimiter.prune();
  adminLoginLimiter.prune();
  const now = Date.now();
  for (const [key, entry] of pendingEmailOtps.entries()) {
    if (now > entry.expiresAt) {
      pendingEmailOtps.delete(key);
    }
  }
  if (pendingAdminEmailOtp && now > pendingAdminEmailOtp.expiresAt) {
    pendingAdminEmailOtp = null;
  }
}, 60_000);
pruneTimer.unref();

const server = http.createServer(app);

async function start(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`QuickClip server listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start QuickClip server:', err);
  process.exit(1);
});
