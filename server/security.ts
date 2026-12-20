import crypto from 'node:crypto';

const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const ROOM_CODE_LENGTH = 6;

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface SessionPayload {
  zprn: string;
  iat: number;
  exp: number;
}

export function generateRoomCode(): string {
  const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashRoomPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyRoomPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) {
    return false;
  }
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, original);
}

export function generateSaltHex(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function computeRecoveryHash(
  zprn: string,
  middleName: string,
  department: string,
  recoverySalt: string
): string {
  const normZprn = zprn.trim().toUpperCase();
  const normMiddle = middleName.trim().toUpperCase().replace(/\s+/g, ' ');
  const normDept = department.trim().toUpperCase().replace(/\s+/g, ' ');
  const payload = `${normZprn}|${normMiddle}|${normDept}`;
  return crypto.pbkdf2Sync(payload, recoverySalt, 100_000, 32, 'sha256').toString('hex');
}

export function signSessionToken(zprn: string): string {
  const now = Date.now();
  const payload: SessionPayload = {
    zprn,
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.zprn || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface IdentityTokenPayload {
  kind: 'identity';
  zprn: string;
  iat: number;
  exp: number;
}

export interface EmailVerifiedTokenPayload {
  kind: 'email_verified';
  zprn: string;
  email: string;
  iat: number;
  exp: number;
}

function signScopedToken(payload: object): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function verifyScopedToken<T extends { exp?: number }>(token: string): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as T;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signIdentityToken(zprn: string): string {
  const now = Date.now();
  const payload: IdentityTokenPayload = {
    kind: 'identity',
    zprn,
    iat: now,
    exp: now + 20 * 60 * 1000,
  };
  return signScopedToken(payload);
}

export function verifyIdentityToken(token: string): IdentityTokenPayload | null {
  const parsed = verifyScopedToken<IdentityTokenPayload>(token);
  if (!parsed || parsed.kind !== 'identity' || !parsed.zprn) {
    return null;
  }
  return parsed;
}

export function signEmailVerifiedToken(zprn: string, email: string): string {
  const now = Date.now();
  const payload: EmailVerifiedTokenPayload = {
    kind: 'email_verified',
    zprn,
    email,
    iat: now,
    exp: now + 20 * 60 * 1000,
  };
  return signScopedToken(payload);
}

export function verifyEmailVerifiedToken(token: string): EmailVerifiedTokenPayload | null {
  const parsed = verifyScopedToken<EmailVerifiedTokenPayload>(token);
  if (!parsed || parsed.kind !== 'email_verified' || !parsed.zprn || !parsed.email) {
    return null;
  }
  return parsed;
}

export interface AdminTokenPayload {
  kind: 'admin';
  role: 'admin';
  email: string;
  iat: number;
  exp: number;
}

const ADMIN_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

export function signAdminToken(email: string): string {
  const now = Date.now();
  const payload: AdminTokenPayload = {
    kind: 'admin',
    role: 'admin',
    email: email.trim().toLowerCase(),
    iat: now,
    exp: now + ADMIN_TOKEN_TTL_MS,
  };
  return signScopedToken(payload);
}

export function verifyAdminToken(token: string): AdminTokenPayload | null {
  const parsed = verifyScopedToken<AdminTokenPayload>(token);
  if (
    !parsed ||
    parsed.kind !== 'admin' ||
    parsed.role !== 'admin' ||
    typeof parsed.email !== 'string' ||
    !parsed.email.trim()
  ) {
    return null;
  }
  return parsed;
}

export function hashAdminPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyAdminPassword(password: string, saltHex: string, expectedHashHex: string): boolean {
  if (!password || !saltHex || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(password, saltHex, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyPlaintextSecretTimingSafe(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function hashEmailOtp(zprn: string, email: string, otp: string, saltHex: string): string {
  return crypto
    .createHmac('sha256', saltHex)
    .update(`${zprn}|${email}|${otp}`)
    .digest('hex');
}

export function verifyEmailOtpHash(
  zprn: string,
  email: string,
  otp: string,
  saltHex: string,
  expectedHashHex: string
): boolean {
  const actual = Buffer.from(hashEmailOtp(zprn, email, otp, saltHex), 'hex');
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export class SlidingRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    active.push(now);
    this.buckets.set(key, active);
    return { allowed: true, retryAfterSec: 0 };
  }

  prune(): void {
    const cutoff = Date.now() - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
  }
}
