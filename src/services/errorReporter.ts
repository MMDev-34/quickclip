import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, ensureAnonymousSession } from '../firebase';
import type { ClientErrorSource } from '../types';

export const USER_FACING_ERROR_MESSAGE = 'An error occurred. Please try again.';

interface ReporterUserContext {
  zprn?: string;
  fullName?: string;
}

let currentUserContext: ReporterUserContext = {};
let isReporting = false;
let reportsThisSession = 0;
let handlersInstalled = false;
const recentFingerprints = new Map<string, number>();

const MAX_REPORTS_PER_SESSION = 25;
const DEDUPE_WINDOW_MS = 10_000;

export function setErrorReporterUser(user: ReporterUserContext | null): void {
  if (!user) {
    currentUserContext = {};
    return;
  }
  currentUserContext = {
    zprn: user.zprn?.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20) || '',
    fullName: user.fullName?.trim().slice(0, 80) || '',
  };
}

function isAdminPortalPath(): boolean {
  try {
    const cleanPath = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    const portalParam = new URLSearchParams(window.location.search)
      .get('portal')
      ?.trim()
      .toLowerCase();
    return cleanPath === '/qu-admin' || portalParam === 'qu-admin';
  } catch {
    return false;
  }
}

function makeErrorDocId(): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `err_${raw}`.slice(0, 64);
}

function sanitizeErrorText(raw: string, maxLen: number): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(password|passcode|pin|secret|token|otp)\s*[:=]\s*["']?[^\s"',}]+["']?/gi, '$1=[REDACTED]')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLen);
}

function getSafePath(): string {
  try {
    const raw = `${window.location.pathname || '/'}${window.location.search || ''}`
      .replace(/[\r\n\t]/g, '')
      .trim()
      .slice(0, 120);
    return raw.startsWith('/') ? raw : `/${raw}`;
  } catch {
    return '/';
  }
}

export function extractErrorDetails(error: unknown): {
  message: string;
  stack: string;
  isFirestore: boolean;
  firestorePath?: string;
} {
  let message = 'Unknown error';
  let stack = '';
  let isFirestore = false;
  let firestorePath: string | undefined;

  if (error instanceof Error) {
    stack = error.stack ?? '';
    const rawMsg = error.message || error.name || 'Unknown error';
    try {
      const parsed = JSON.parse(rawMsg) as {
        error?: string;
        operationType?: string;
        path?: string | null;
      };
      if (parsed && typeof parsed.error === 'string' && parsed.operationType) {
        isFirestore = true;
        firestorePath = parsed.path ?? undefined;
        message = `[Firestore ${parsed.operationType}${parsed.path ? ` ${parsed.path}` : ''}] ${parsed.error}`;
      } else {
        message = rawMsg;
      }
    } catch {
      const code = (error as { code?: string }).code;
      message = code && !rawMsg.includes(code) ? `[${code}] ${rawMsg}` : rawMsg;
    }
  } else if (typeof error === 'string') {
    message = error || 'Unknown error';
  } else if (error && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      message = rec.message;
    } else {
      try {
        message = JSON.stringify(error);
      } catch {
        message = String(error);
      }
    }
    if (typeof rec.stack === 'string') stack = rec.stack;
  } else if (error !== null && error !== undefined) {
    message = String(error);
  }

  return {
    message: sanitizeErrorText(message, 1000) || 'Unknown error',
    stack: sanitizeErrorText(stack, 3000),
    isFirestore,
    firestorePath,
  };
}

export async function reportClientError(payload: {
  error: unknown;
  context?: string;
  source?: ClientErrorSource;
  extraStack?: string | null;
  includeAdminPath?: boolean;
}): Promise<void> {
  if (!payload.includeAdminPath && isAdminPortalPath()) return;
  if (isReporting) return;
  if (reportsThisSession >= MAX_REPORTS_PER_SESSION) return;

  const details = extractErrorDetails(payload.error);
  // Avoid feedback loops if logging to clientErrors itself fails
  if (details.firestorePath?.includes('clientErrors') || details.message.includes('clientErrors')) {
    return;
  }

  const source: ClientErrorSource = details.isFirestore
    ? 'firestore'
    : (payload.source ?? 'runtime');
  const context = sanitizeErrorText(payload.context ?? '', 160);
  const combinedStack = sanitizeErrorText(
    [details.stack, payload.extraStack ?? ''].filter(Boolean).join('\n--- Component Stack ---\n'),
    3000
  );

  const fingerprint = `${source}|${context}|${details.message.slice(0, 140)}`;
  const now = Date.now();
  const lastSeen = recentFingerprints.get(fingerprint);
  if (lastSeen && now - lastSeen < DEDUPE_WINDOW_MS) {
    return;
  }
  recentFingerprints.set(fingerprint, now);
  reportsThisSession += 1;

  isReporting = true;
  try {
    const user = auth.currentUser ?? (await ensureAnonymousSession());
    const id = makeErrorDocId();
    const zprn =
      currentUserContext.zprn && /^[A-Z0-9]{6,20}$/.test(currentUserContext.zprn)
        ? currentUserContext.zprn
        : '';
    const studentName = currentUserContext.fullName
      ? sanitizeErrorText(currentUserContext.fullName, 80)
      : '';
    const userAgent =
      typeof navigator !== 'undefined' && navigator.userAgent
        ? sanitizeErrorText(navigator.userAgent, 240)
        : '';
    const device: 'desktop' | 'mobile' =
      typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'desktop';

    await setDoc(doc(db, 'clientErrors', id), {
      id,
      uid: user.uid,
      ...(zprn ? { zprn } : {}),
      ...(studentName ? { studentName } : {}),
      source,
      message: details.message,
      ...(combinedStack ? { stack: combinedStack } : {}),
      ...(context ? { context } : {}),
      path: getSafePath(),
      device,
      ...(userAgent ? { userAgent } : {}),
      status: 'new',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Never surface error-reporting failures to end users
  } finally {
    isReporting = false;
  }
}

export function captureUserError(
  error: unknown,
  context: string,
  source: ClientErrorSource = 'action'
): string {
  void reportClientError({ error, context, source });
  return USER_FACING_ERROR_MESSAGE;
}

export function handleUserActionError(
  error: unknown,
  context: string,
  options?: { safeExactMessages?: string[]; allowHttp4xx?: boolean }
): string {
  if (error instanceof Error) {
    const msg = error.message?.trim() ?? '';
    const status = (error as { status?: number }).status;

    if (options?.safeExactMessages?.includes(msg)) {
      return msg;
    }

    const looksTechnical =
      msg.startsWith('{') ||
      msg.includes('Missing or insufficient permissions') ||
      msg.includes('permission-denied') ||
      msg.includes('FirebaseError') ||
      msg.includes('Failed to fetch') ||
      msg.includes('NetworkError') ||
      msg.includes('TypeError') ||
      msg.includes('SyntaxError') ||
      msg.includes('Request failed (5');

    if (
      options?.allowHttp4xx &&
      typeof status === 'number' &&
      status >= 400 &&
      status < 500 &&
      msg &&
      !looksTechnical
    ) {
      return msg;
    }
  }

  return captureUserError(error, context, 'action');
}

export function installGlobalErrorHandlers(): void {
  if (handlersInstalled || typeof window === 'undefined') return;
  handlersInstalled = true;

  window.addEventListener('error', (event) => {
    const msg = event.message || '';
    // Ignore benign browser resize observer notices and opaque cross-origin script errors
    if (
      msg === 'Script error.' ||
      msg.includes('ResizeObserver loop limit exceeded') ||
      msg.includes('ResizeObserver loop completed with undelivered notifications')
    ) {
      return;
    }
    const errObj = event.error ?? (msg ? new Error(msg) : null);
    if (!errObj) return;
    const locationHint = event.filename
      ? ` ${event.filename.split('/').pop()}:${event.lineno}:${event.colno}`
      : '';
    void reportClientError({
      error: errObj,
      context: `Global runtime error${locationHint}`,
      source: 'runtime',
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    if (!reason) return;
    const text = reason instanceof Error ? reason.message : String(reason);
    if (text.includes('clientErrors') || text.includes('ResizeObserver loop')) {
      return;
    }
    void reportClientError({
      error: reason,
      context: 'Unhandled promise rejection',
      source: 'promise',
    });
  });
}
