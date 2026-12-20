import {
  Timestamp,
  collection,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { OperationType, auth, db, ensureAnonymousSession, handleFirestoreError } from '../firebase';
import type {
  AccountEventItem,
  AccountEventType,
  AdminBanRecord,
  AdminDailyMetric,
  AdminOverviewData,
  AdminRegisteredAccount,
  ClientErrorItem,
  ClientErrorSource,
  ClientErrorStatus,
  FeedbackCategory,
  FeedbackItem,
  FeedbackStatus,
  ProfileChangeRequestItem,
  ProfileChangeStatus,
  RoomLogEntry,
  SiteVisitItem,
  StudentRegistryEntry,
} from '../types';

export const ADMIN_GOOGLE_EMAIL = 'peter34wilson@gmail.com';
let activeAdminGoogleEmail = ADMIN_GOOGLE_EMAIL;

export function getActiveAdminGoogleEmail(): string {
  return activeAdminGoogleEmail;
}

export function setActiveAdminGoogleEmail(email: string): void {
  const clean = email.trim().toLowerCase();
  if (clean && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    activeAdminGoogleEmail = clean;
  }
}

function toMillis(value: unknown, fallback = Date.now()): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (value && typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof value === 'number') return value;
  return fallback;
}

function makeDocId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${raw}`.slice(0, 64);
}

export function isFirebaseGoogleAdmin(expectedEmail?: string): boolean {
  const user = auth.currentUser;
  const target = (expectedEmail || activeAdminGoogleEmail).trim().toLowerCase();
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === target
  );
}

export async function signInFirebaseAdminWithGoogle(expectedEmail?: string): Promise<{
  email: string;
  uid: string;
}> {
  const target = (expectedEmail || activeAdminGoogleEmail).trim().toLowerCase();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const email = (cred.user.email ?? '').toLowerCase();
  if (!cred.user.emailVerified || email !== target) {
    throw new Error(
      `Signed in as ${email || 'unknown'}, which does not match the configured admin email (${target}).`
    );
  }
  activeAdminGoogleEmail = target;
  return { email, uid: cred.user.uid };
}

export async function submitFeedbackToFirestore(payload: {
  id?: string;
  zprn?: string;
  senderName: string;
  senderEmail?: string;
  category: FeedbackCategory;
  message: string;
  rating: number;
  page: string;
}): Promise<FeedbackItem> {
  const user = await ensureAnonymousSession();
  const id = payload.id && /^[a-zA-Z0-9_-]{8,64}$/.test(payload.id) ? payload.id : makeDocId('fb');
  const zprn = (payload.zprn ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  const senderName = payload.senderName.trim().slice(0, 80) || 'Visitor';
  const senderEmail = (payload.senderEmail ?? '').trim().slice(0, 120);
  const message = payload.message.trim().slice(0, 2000);
  const rating = Math.min(5, Math.max(1, Math.round(payload.rating)));
  const page = payload.page.trim().slice(0, 120) || '/';
  const path = `feedback/${id}`;
  const now = Date.now();
  try {
    await setDoc(doc(db, 'feedback', id), {
      id,
      uid: user.uid,
      ...(zprn ? { zprn } : {}),
      senderName,
      ...(senderEmail ? { senderEmail } : {}),
      category: payload.category,
      message,
      rating,
      status: 'new',
      page,
      createdAt: serverTimestamp(),
    });
    return {
      id,
      zprn,
      senderName,
      senderEmail,
      category: payload.category,
      message,
      rating,
      page,
      status: 'new',
      adminNote: '',
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function recordSiteVisitInFirestore(payload: {
  visitorId?: string;
  path: string;
  device: 'desktop' | 'mobile';
  referrerType?: 'direct' | 'invite';
  zprn?: string;
}): Promise<void> {
  try {
    const user = await ensureAnonymousSession();
    const id = makeDocId('vis');
    const rawPath = payload.path.replace(/[\r\n\t]/g, '').trim().slice(0, 120) || '/';
    const cleanPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const cleanZprn = (payload.zprn ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    const cleanVisitorId = (payload.visitorId ?? '').replace(/[\r\n\t]/g, '').trim().slice(0, 80);
    await setDoc(doc(db, 'siteVisits', id), {
      id,
      uid: user.uid,
      ...(cleanVisitorId ? { visitorId: cleanVisitorId } : {}),
      ...(cleanZprn ? { zprn: cleanZprn } : {}),
      path: cleanPath,
      device: payload.device === 'mobile' ? 'mobile' : 'desktop',
      referrerType: payload.referrerType === 'invite' ? 'invite' : 'direct',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking analytics write
  }
}

export async function recordAccountEventInFirestore(payload: {
  eventType: AccountEventType;
  zprn?: string;
  studentName?: string;
  detail: string;
  actor: 'admin' | 'student' | 'system';
}): Promise<void> {
  try {
    const user = auth.currentUser ?? (await ensureAnonymousSession());
    const id = makeDocId('evt');
    const cleanZprn = (payload.zprn ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    const cleanName = (payload.studentName ?? '').trim().slice(0, 80);
    const cleanDetail = payload.detail.trim().slice(0, 200) || payload.eventType;
    await setDoc(doc(db, 'accountEvents', id), {
      id,
      actorUid: user.uid,
      ...(cleanZprn ? { zprn: cleanZprn } : {}),
      ...(cleanName ? { studentName: cleanName } : {}),
      eventType: payload.eventType,
      detail: cleanDetail,
      actor: payload.actor,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit log write
  }
}

export async function mirrorBanToFirestore(zprn: string, reason: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) return;
  const cleanZprn = zprn.trim().toUpperCase();
  const path = `bannedStudents/${cleanZprn}`;
  try {
    await setDoc(doc(db, 'bannedStudents', cleanZprn), {
      zprn: cleanZprn,
      reason: reason.trim().slice(0, 300) || 'Suspended by administrator',
      bannedByEmail: auth.currentUser?.email || ADMIN_GOOGLE_EMAIL,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function mirrorUnbanFromFirestore(zprn: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) return;
  const cleanZprn = zprn.trim().toUpperCase();
  const path = `bannedStudents/${cleanZprn}`;
  try {
    await deleteDoc(doc(db, 'bannedStudents', cleanZprn));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function checkFirestoreBanned(zprn: string): Promise<string | null> {
  try {
    if (!auth.currentUser) return null;
    const snap = await getDoc(doc(db, 'bannedStudents', zprn.trim().toUpperCase()));
    if (!snap.exists()) return null;
    return String(snap.data()?.reason || 'Suspended by administrator');
  } catch {
    return null;
  }
}

async function deleteRoomSubcollectionAdmin(roomCode: string, subName: string): Promise<void> {
  for (let pass = 0; pass < 10; pass++) {
    const snap = await getDocs(query(collection(db, 'rooms', roomCode, subName), limit(200)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    if (snap.size < 200) return;
  }
}

async function purgeRoomWithSubcollectionsAdmin(roomCode: string): Promise<void> {
  await Promise.all([
    deleteRoomSubcollectionAdmin(roomCode, 'clips').catch(() => undefined),
    deleteRoomSubcollectionAdmin(roomCode, 'activities').catch(() => undefined),
    deleteRoomSubcollectionAdmin(roomCode, 'banned').catch(() => undefined),
    deleteRoomSubcollectionAdmin(roomCode, 'participants').catch(() => undefined),
    deleteDoc(doc(db, 'rooms', roomCode, 'board', 'main')).catch(() => undefined),
    deleteDoc(doc(db, 'rooms', roomCode, 'private', 'security')).catch(() => undefined),
  ]);
  await deleteDoc(doc(db, 'rooms', roomCode)).catch(() => undefined);
}

function normalizeRoomLogDoc(code: string, data: Record<string, unknown>, now: number): RoomLogEntry {
  const createdAt = toMillis(data.createdAt, now);
  const expiresAt = toMillis(data.expiresAt, createdAt);
  const hasExpiredAt = data.expiredAt !== undefined && data.expiredAt !== null;
  const expiredAt = hasExpiredAt ? toMillis(data.expiredAt, expiresAt) : null;
  const isExpired = data.status === 'expired' || expiresAt <= now;
  return {
    code: String(data.code || code),
    name: String(data.name || 'Clipboard Room'),
    creatorUid: String(data.creatorUid || ''),
    creatorZprn: String(data.creatorZprn || ''),
    creatorName: String(data.creatorName || ''),
    status: isExpired ? 'expired' : 'active',
    createdAt,
    expiresAt,
    expiredAt: isExpired ? (expiredAt ?? Math.min(expiresAt, now)) : null,
  };
}

export async function fetchRoomLogsForAdmin(): Promise<RoomLogEntry[]> {
  if (!isFirebaseGoogleAdmin()) return [];
  const path = 'roomLogs';
  try {
    const now = Date.now();
    const [logsSnap, roomsSnap] = await Promise.all([
      getDocs(query(collection(db, 'roomLogs'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'rooms'), limit(50))),
    ]);

    const logMap = new Map<string, RoomLogEntry>();
    const staleActiveLogCodes: Array<{ code: string; expiresAt: number }> = [];

    for (const d of logsSnap.docs) {
      const raw = d.data() as Record<string, unknown>;
      const entry = normalizeRoomLogDoc(d.id, raw, now);
      logMap.set(entry.code, entry);
      if (raw.status === 'active' && entry.expiresAt <= now) {
        staleActiveLogCodes.push({ code: entry.code, expiresAt: entry.expiresAt });
      }
    }

    const cleanupTasks: Promise<unknown>[] = [];

    for (const item of staleActiveLogCodes) {
      cleanupTasks.push(
        updateDoc(doc(db, 'roomLogs', item.code), {
          status: 'expired',
          expiredAt: Timestamp.fromMillis(Math.min(item.expiresAt, now)),
        }).catch(() => undefined)
      );
    }

    for (const d of roomsSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const code = String(data.code || d.id);
      const createdAtMs = toMillis(data.createdAt, now);
      const expiresAtMs = toMillis(data.expiresAt, now);
      const lastActivityMs = toMillis(data.lastActivityAt, Math.min(expiresAtMs, now));
      const isExpired = data.status === 'expired' || expiresAtMs <= now;
      const existingLog = logMap.get(code);

      const safeCreatorUid = String(data.creatorUid || 'legacy');
      const safeCreatorZprn = String(data.creatorZprn || '000000').toUpperCase();
      const safeCreatorNameRaw = String(data.creatorName || 'Student');
      const safeCreatorName = safeCreatorNameRaw.length >= 2 ? safeCreatorNameRaw : 'Student';
      const safeName = String(data.name || 'Clipboard Room').slice(0, 60) || 'Clipboard Room';

      if (isExpired) {
        const expiredAtMs = existingLog?.expiredAt ?? Math.min(lastActivityMs || expiresAtMs, now);
        logMap.set(code, {
          code,
          name: existingLog?.name || safeName,
          creatorUid: existingLog?.creatorUid || safeCreatorUid,
          creatorZprn: existingLog?.creatorZprn || safeCreatorZprn,
          creatorName: existingLog?.creatorName || safeCreatorName,
          status: 'expired',
          createdAt: existingLog?.createdAt ?? createdAtMs,
          expiresAt: existingLog?.expiresAt ?? expiresAtMs,
          expiredAt: expiredAtMs,
        });

        cleanupTasks.push(
          (async () => {
            if (existingLog) {
              await updateDoc(doc(db, 'roomLogs', code), {
                status: 'expired',
                expiredAt: Timestamp.fromMillis(expiredAtMs),
              }).catch(() => undefined);
            } else {
              await setDoc(doc(db, 'roomLogs', code), {
                code,
                name: safeName,
                creatorUid: safeCreatorUid,
                creatorZprn: safeCreatorZprn,
                creatorName: safeCreatorName,
                status: 'expired',
                createdAt: Timestamp.fromMillis(createdAtMs),
                expiresAt: Timestamp.fromMillis(expiresAtMs),
                expiredAt: Timestamp.fromMillis(expiredAtMs),
              }).catch(() => undefined);
            }
            await purgeRoomWithSubcollectionsAdmin(code);
          })()
        );
      } else {
        if (!existingLog) {
          logMap.set(code, {
            code,
            name: safeName,
            creatorUid: safeCreatorUid,
            creatorZprn: safeCreatorZprn,
            creatorName: safeCreatorName,
            status: 'active',
            createdAt: createdAtMs,
            expiresAt: expiresAtMs,
            expiredAt: null,
          });
          cleanupTasks.push(
            setDoc(doc(db, 'roomLogs', code), {
              code,
              name: safeName,
              creatorUid: safeCreatorUid,
              creatorZprn: safeCreatorZprn,
              creatorName: safeCreatorName,
              status: 'active',
              createdAt: Timestamp.fromMillis(createdAtMs),
              expiresAt: Timestamp.fromMillis(expiresAtMs),
            }).catch(() => undefined)
          );
        } else {
          // Keep live status in sync if timer was extended
          logMap.set(code, {
            ...existingLog,
            status: 'active',
            expiresAt: expiresAtMs,
            expiredAt: null,
          });
        }
      }
    }

    if (cleanupTasks.length > 0) {
      await Promise.all(cleanupTasks);
    }

    return Array.from(logMap.values()).sort((a, b) => b.createdAt - a.createdAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminExpireRoomInFirestore(
  roomCode: string,
  fallback?: RoomLogEntry
): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to moderate live Firestore rooms.');
  }
  const logPath = `roomLogs/${roomCode}`;
  try {
    const [logSnap, roomSnap] = await Promise.all([
      getDoc(doc(db, 'roomLogs', roomCode)),
      getDoc(doc(db, 'rooms', roomCode)),
    ]);

    if (logSnap.exists()) {
      await updateDoc(doc(db, 'roomLogs', roomCode), {
        status: 'expired',
        expiredAt: serverTimestamp(),
      });
    } else {
      const now = Date.now();
      const source = roomSnap.exists() ? (roomSnap.data() as Record<string, unknown>) : null;
      const createdAtMs = source
        ? toMillis(source.createdAt, fallback?.createdAt ?? now)
        : (fallback?.createdAt ?? now);
      const expiresAtMs = source
        ? toMillis(source.expiresAt, fallback?.expiresAt ?? now)
        : (fallback?.expiresAt ?? now);
      const creatorNameRaw = String(source?.creatorName || fallback?.creatorName || 'Student');
      await setDoc(doc(db, 'roomLogs', roomCode), {
        code: roomCode,
        name: String(source?.name || fallback?.name || 'Clipboard Room').slice(0, 60) || 'Clipboard Room',
        creatorUid: String(source?.creatorUid || fallback?.creatorUid || 'legacy'),
        creatorZprn: String(source?.creatorZprn || fallback?.creatorZprn || '000000').toUpperCase(),
        creatorName: creatorNameRaw.length >= 2 ? creatorNameRaw : 'Student',
        status: 'expired',
        createdAt: Timestamp.fromMillis(createdAtMs),
        expiresAt: Timestamp.fromMillis(expiresAtMs),
        expiredAt: serverTimestamp(),
      });
    }

    await purgeRoomWithSubcollectionsAdmin(roomCode);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, logPath);
  }
}

function mapProfileChangeDoc(id: string, d: Record<string, unknown>): ProfileChangeRequestItem {
  const createdAt = toMillis(d.createdAt, Date.now());
  const updatedAt = d.updatedAt ? toMillis(d.updatedAt, createdAt) : createdAt;
  const rawStatus = String(d.status || 'pending');
  const status: ProfileChangeStatus =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
  return {
    id: String(d.id || id),
    zprn: String(d.zprn || ''),
    currentName: String(d.currentName || ''),
    currentDepartment: String(d.currentDepartment || ''),
    currentYear: String(d.currentYear || ''),
    requestedFirstName: String(d.requestedFirstName || ''),
    requestedMiddleName: String(d.requestedMiddleName || ''),
    requestedSurname: String(d.requestedSurname || ''),
    requestedDepartment: String(d.requestedDepartment || ''),
    requestedYear: String(d.requestedYear || ''),
    reason: String(d.reason || ''),
    status,
    adminNote: String(d.adminNote || ''),
    createdAt,
    updatedAt,
  };
}

export async function submitProfileChangeRequestToFirestore(payload: {
  id?: string;
  zprn: string;
  currentName: string;
  currentDepartment: string;
  currentYear: string;
  requestedFirstName: string;
  requestedMiddleName?: string;
  requestedSurname: string;
  requestedDepartment: string;
  requestedYear: string;
  reason?: string;
}): Promise<ProfileChangeRequestItem> {
  const user = await ensureAnonymousSession();
  const id = payload.id && /^[a-zA-Z0-9_-]{8,64}$/.test(payload.id) ? payload.id : makeDocId('req');
  const zprn = payload.zprn.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  const currentName = payload.currentName.trim().slice(0, 80) || 'Student';
  const currentDepartment = payload.currentDepartment.trim().slice(0, 80) || 'Student';
  const currentYear = payload.currentYear.trim().slice(0, 40) || 'Student';
  const requestedFirstName = payload.requestedFirstName.trim().slice(0, 40);
  const requestedMiddleName = (payload.requestedMiddleName ?? '').trim().slice(0, 40);
  const requestedSurname = payload.requestedSurname.trim().slice(0, 40);
  const requestedDepartment = payload.requestedDepartment.trim().slice(0, 80);
  const requestedYear = payload.requestedYear.trim().slice(0, 40);
  const reason = (payload.reason ?? '').trim().slice(0, 400);
  const path = `profileChangeRequests/${id}`;
  const now = Date.now();
  try {
    await setDoc(doc(db, 'profileChangeRequests', id), {
      id,
      uid: user.uid,
      zprn,
      currentName,
      currentDepartment,
      currentYear,
      requestedFirstName,
      requestedMiddleName,
      requestedSurname,
      requestedDepartment,
      requestedYear,
      reason,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    return {
      id,
      zprn,
      currentName,
      currentDepartment,
      currentYear,
      requestedFirstName,
      requestedMiddleName,
      requestedSurname,
      requestedDepartment,
      requestedYear,
      reason,
      status: 'pending',
      adminNote: '',
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchMyProfileChangeRequestsFromFirestore(
  uid?: string
): Promise<ProfileChangeRequestItem[]> {
  try {
    const activeUid = uid || auth.currentUser?.uid;
    if (!activeUid) return [];
    const snap = await getDocs(
      query(
        collection(db, 'profileChangeRequests'),
        where('uid', '==', activeUid),
        limit(50)
      )
    );
    return snap.docs
      .map((d) => mapProfileChangeDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'profileChangeRequests');
  }
}
export async function fetchRegisteredAccountsForAdmin(): Promise<AdminRegisteredAccount[]> {
  if (!isFirebaseGoogleAdmin()) return [];
  try {
    const [accountsSnap, usersSnap, bansSnap] = await Promise.all([
      getDocs(query(collection(db, 'studentAccounts'), limit(200))),
      getDocs(query(collection(db, 'users'), limit(200))),
      getDocs(query(collection(db, 'bannedStudents'), limit(200))),
    ]);

    const bansByZprn = new Map<string, { reason: string; bannedAt: number }>();
    for (const d of bansSnap.docs) {
      const data = d.data();
      const zprn = String(data.zprn || d.id).trim().toUpperCase();
      bansByZprn.set(zprn, {
        reason: String(data.reason || 'Suspended by administrator'),
        bannedAt: toMillis(data.createdAt, 0),
      });
    }

    const latestUserByZprn = new Map<
      string,
      {
        uid: string;
        fullName: string;
        firstName: string;
        middleName: string;
        surname: string;
        department: string;
        year: string;
        email: string;
        updatedAt: number;
      }
    >();

    for (const d of usersSnap.docs) {
      const data = d.data();
      const zprn = String(data.zprn || '').trim().toUpperCase();
      if (!zprn) continue;
      const updatedAt = toMillis(data.updatedAt, 0);
      const email = String(data.email || '').trim().toLowerCase();
      const prev = latestUserByZprn.get(zprn);
      if (!prev) {
        latestUserByZprn.set(zprn, {
          uid: String(data.uid || d.id),
          fullName: String(data.fullName || ''),
          firstName: String(data.firstName || ''),
          middleName: String(data.middleName || ''),
          surname: String(data.surname || ''),
          department: String(data.department || ''),
          year: String(data.year || ''),
          email,
          updatedAt,
        });
      } else {
        const useNewer = updatedAt >= prev.updatedAt;
        latestUserByZprn.set(zprn, {
          uid: useNewer ? String(data.uid || d.id) : prev.uid,
          fullName: useNewer ? String(data.fullName || prev.fullName) : prev.fullName || String(data.fullName || ''),
          firstName: useNewer ? String(data.firstName || prev.firstName) : prev.firstName || String(data.firstName || ''),
          middleName: useNewer ? String(data.middleName || prev.middleName) : prev.middleName || String(data.middleName || ''),
          surname: useNewer ? String(data.surname || prev.surname) : prev.surname || String(data.surname || ''),
          department: useNewer ? String(data.department || prev.department) : prev.department || String(data.department || ''),
          year: useNewer ? String(data.year || prev.year) : prev.year || String(data.year || ''),
          email: email && (!prev.email || useNewer) ? email : prev.email,
          updatedAt: Math.max(prev.updatedAt, updatedAt),
        });
      }
    }

    const emailEntries = await Promise.all(
      accountsSnap.docs.map(async (d) => {
        const data = d.data();
        const zprn = String(data.zprn || d.id).trim().toUpperCase();
        if (!data.emailLinked) {
          return { zprn, email: '', emailVerified: false, verifiedAt: 0 };
        }
        try {
          const emailSnap = await getDoc(doc(db, 'studentAccounts', zprn, 'private', 'email'));
          if (!emailSnap.exists()) {
            return { zprn, email: '', emailVerified: false, verifiedAt: 0 };
          }
          const eData = emailSnap.data();
          return {
            zprn,
            email: String(eData.email || '').trim().toLowerCase(),
            emailVerified: Boolean(eData.emailVerified),
            verifiedAt: toMillis(eData.verifiedAt, 0),
          };
        } catch {
          return { zprn, email: '', emailVerified: false, verifiedAt: 0 };
        }
      })
    );

    const privateEmailByZprn = new Map<
      string,
      { email: string; emailVerified: boolean; verifiedAt: number }
    >();
    for (const entry of emailEntries) {
      if (entry.email) {
        privateEmailByZprn.set(entry.zprn, {
          email: entry.email,
          emailVerified: entry.emailVerified,
          verifiedAt: entry.verifiedAt,
        });
      }
    }

    const mergedByZprn = new Map<string, AdminRegisteredAccount>();

    for (const d of accountsSnap.docs) {
      const data = d.data();
      const zprn = String(data.zprn || d.id).trim().toUpperCase();
      if (!zprn) continue;
      const privateEmail = privateEmailByZprn.get(zprn);
      const userProfile = latestUserByZprn.get(zprn);
      const resolvedEmail = privateEmail?.email || userProfile?.email || '';
      if (!resolvedEmail) continue;

      const ban = bansByZprn.get(zprn);
      const createdAt = toMillis(data.createdAt, userProfile?.updatedAt || 0);
      const updatedAt = Math.max(
        toMillis(data.updatedAt, 0),
        userProfile?.updatedAt || 0,
        privateEmail?.verifiedAt || 0
      );

      mergedByZprn.set(zprn, {
        zprn,
        ownerUid: String(data.ownerUid || userProfile?.uid || ''),
        fullName: String(data.fullName || userProfile?.fullName || zprn),
        firstName: userProfile?.firstName || '',
        middleName: userProfile?.middleName || '',
        surname: userProfile?.surname || '',
        department: String(data.department || userProfile?.department || 'Student'),
        year: String(data.year || userProfile?.year || 'Student'),
        email: resolvedEmail,
        emailVerified: Boolean(privateEmail?.emailVerified),
        hasPinAccount: true,
        registeredAt: createdAt || updatedAt,
        updatedAt: updatedAt || createdAt,
        banned: Boolean(ban),
        banReason: ban?.reason ?? null,
        bannedAt: ban?.bannedAt || null,
      });
    }

    // Include portal users who linked/verified an email on their profile even without a PIN account doc
    for (const [zprn, userProfile] of latestUserByZprn.entries()) {
      if (mergedByZprn.has(zprn)) continue;
      if (!userProfile.email) continue;
      const ban = bansByZprn.get(zprn);
      mergedByZprn.set(zprn, {
        zprn,
        ownerUid: userProfile.uid,
        fullName: userProfile.fullName || zprn,
        firstName: userProfile.firstName,
        middleName: userProfile.middleName,
        surname: userProfile.surname,
        department: userProfile.department || 'Student',
        year: userProfile.year || 'Student',
        email: userProfile.email,
        emailVerified: false,
        hasPinAccount: false,
        registeredAt: userProfile.updatedAt,
        updatedAt: userProfile.updatedAt,
        banned: Boolean(ban),
        banReason: ban?.reason ?? null,
        bannedAt: ban?.bannedAt || null,
      });
    }

    const items = Array.from(mergedByZprn.values());
    items.sort((a, b) => {
      if (a.banned !== b.banned) return a.banned ? -1 : 1;
      return b.registeredAt - a.registeredAt;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'studentAccounts');
  }
}

export async function adminUpdateRegisteredAccountInFirestore(
  zprn: string,
  payload: { fullName: string; department: string; year: string }
): Promise<void> {
  if (!isFirebaseGoogleAdmin()) return;
  const cleanZprn = zprn.trim().toUpperCase();
  const path = `studentAccounts/${cleanZprn}`;
  try {
    const snap = await getDoc(doc(db, 'studentAccounts', cleanZprn));
    if (!snap.exists()) return;
    await updateDoc(doc(db, 'studentAccounts', cleanZprn), {
      fullName: payload.fullName.trim().slice(0, 80),
      department: payload.department.trim().slice(0, 80) || 'Student',
      year: payload.year.trim().slice(0, 40) || 'Student',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteRegisteredAccountInFirestore(
  account: Pick<AdminRegisteredAccount, 'zprn' | 'ownerUid' | 'hasPinAccount'>
): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to remove registered accounts.');
  }
  const cleanZprn = account.zprn.trim().toUpperCase();
  if (account.hasPinAccount) {
    await deleteDoc(doc(db, 'studentAccounts', cleanZprn, 'private', 'email')).catch(() => undefined);
    await deleteDoc(doc(db, 'studentAccounts', cleanZprn, 'private', 'secret')).catch(() => undefined);
    try {
      await deleteDoc(doc(db, 'studentAccounts', cleanZprn));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `studentAccounts/${cleanZprn}`);
    }
  }
  if (account.ownerUid) {
    await deleteDoc(doc(db, 'users', account.ownerUid)).catch(() => undefined);
  }
}

// --- Admin Security Config (adminConfig/security) ---

export async function updateFirestoreAdminEmail(newEmail: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Sign in with the current Google admin account first to sync Firestore permissions.');
  }
  const cleanEmail = newEmail.trim().toLowerCase();
  const actorEmail = (auth.currentUser?.email ?? activeAdminGoogleEmail).trim().toLowerCase();
  const path = 'adminConfig/security';
  try {
    await setDoc(doc(db, 'adminConfig', 'security'), {
      adminEmail: cleanEmail,
      updatedByEmail: actorEmail,
      updatedAt: serverTimestamp(),
    });
    activeAdminGoogleEmail = cleanEmail;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// --- Student Registry (studentRegistry/{zprn}) ---

function normalizeRegistryEntry(raw: StudentRegistryEntry) {
  const zprn = raw.zprn.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  const firstName = raw.firstName.trim().slice(0, 40);
  const middleName = (raw.middleName ?? '').trim().slice(0, 40);
  const surname = (raw.surname ?? '').trim().slice(0, 40);
  const computedFull = [firstName, middleName, surname].filter(Boolean).join(' ').replace(/\s+/g, ' ');
  const fullName = (raw.fullName?.trim() || computedFull || firstName).slice(0, 100);
  const department = raw.department.trim().slice(0, 80);
  const year = raw.year.trim().slice(0, 40);
  return { zprn, firstName, middleName, surname, fullName, department, year };
}

function mapRegistryDoc(id: string, data: Record<string, unknown>): StudentRegistryEntry {
  return {
    zprn: String(data.zprn || id).trim().toUpperCase(),
    firstName: String(data.firstName || '').trim(),
    middleName: String(data.middleName || '').trim(),
    surname: String(data.surname || '').trim(),
    fullName: String(data.fullName || '').trim(),
    department: String(data.department || '').trim(),
    year: String(data.year || '').trim(),
    updatedByEmail: data.updatedByEmail ? String(data.updatedByEmail) : undefined,
    updatedAt: data.updatedAt ? toMillis(data.updatedAt) : undefined,
  };
}

export async function lookupStudentInFirestoreRegistry(
  rawZprn: string
): Promise<StudentRegistryEntry | null> {
  const zprn = rawZprn.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) return null;
  await ensureAnonymousSession();
  const path = `studentRegistry/${zprn}`;
  try {
    const snap = await getDoc(doc(db, 'studentRegistry', zprn));
    if (!snap.exists()) return null;
    return mapRegistryDoc(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    // Graceful fallback if rules are not yet pasted in Firebase Console
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
      return null;
    }
    console.warn(`Firestore registry lookup skipped for ${path}:`, msg);
    return null;
  }
}

export async function fetchRegistryCountFromFirestore(): Promise<number> {
  if (!isFirebaseGoogleAdmin()) return 0;
  try {
    const snap = await getCountFromServer(collection(db, 'studentRegistry'));
    return snap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'studentRegistry');
  }
}

export async function fetchRegistryPageFromFirestore(options: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot | null;
}): Promise<{
  items: StudentRegistryEntry[];
  lastCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  if (!isFirebaseGoogleAdmin()) {
    return { items: [], lastCursor: null, hasMore: false };
  }
  const pageSize = Math.min(100, Math.max(10, options.pageSize ?? 30));
  try {
    const baseQuery = options.cursor
      ? query(
          collection(db, 'studentRegistry'),
          orderBy(documentId()),
          startAfter(options.cursor),
          limit(pageSize + 1)
        )
      : query(collection(db, 'studentRegistry'), orderBy(documentId()), limit(pageSize + 1));

    const snap = await getDocs(baseQuery);
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = docs.map((d) => mapRegistryDoc(d.id, d.data() as Record<string, unknown>));
    return {
      items,
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'studentRegistry');
  }
}

export async function fetchRegistryStudentByExactZprn(
  rawZprn: string
): Promise<StudentRegistryEntry | null> {
  if (!isFirebaseGoogleAdmin()) return null;
  const zprn = rawZprn.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) return null;
  try {
    const snap = await getDoc(doc(db, 'studentRegistry', zprn));
    if (!snap.exists()) return null;
    return mapRegistryDoc(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `studentRegistry/${zprn}`);
  }
}

export async function upsertRegistryStudent(entry: StudentRegistryEntry): Promise<StudentRegistryEntry> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect Google admin access to save students.');
  }
  const clean = normalizeRegistryEntry(entry);
  if (!/^[A-Z0-9]{6,20}$/.test(clean.zprn)) {
    throw new Error('ZPRN must be 6–20 uppercase letters or numbers.');
  }
  if (!clean.firstName || clean.fullName.length < 2 || !clean.department || !clean.year) {
    throw new Error('First name, department, and year are required.');
  }
  const adminEmail = (auth.currentUser?.email ?? activeAdminGoogleEmail).trim().toLowerCase();
  const path = `studentRegistry/${clean.zprn}`;
  try {
    await setDoc(doc(db, 'studentRegistry', clean.zprn), {
      ...clean,
      updatedByEmail: adminEmail,
      updatedAt: serverTimestamp(),
    });
    return { ...clean, updatedByEmail: adminEmail, updatedAt: Date.now() };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteRegistryStudent(rawZprn: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect Google admin access to delete students.');
  }
  const zprn = rawZprn.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const path = `studentRegistry/${zprn}`;
  try {
    await deleteDoc(doc(db, 'studentRegistry', zprn));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchUpsertRegistryStudents(
  entries: StudentRegistryEntry[],
  onProgress?: (done: number, total: number) => void
): Promise<{ written: number; failedBatches: number }> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect Google admin access to bulk import students.');
  }
  const adminEmail = (auth.currentUser?.email ?? activeAdminGoogleEmail).trim().toLowerCase();
  const CHUNK_SIZE = 400;
  let written = 0;
  let failedBatches = 0;

  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    const chunk = entries.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const raw of chunk) {
      const clean = normalizeRegistryEntry(raw);
      batch.set(doc(db, 'studentRegistry', clean.zprn), {
        ...clean,
        updatedByEmail: adminEmail,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
      written += chunk.length;
      onProgress?.(written, entries.length);
    } catch (error) {
      failedBatches += 1;
      handleFirestoreError(error, OperationType.WRITE, 'studentRegistry');
    }
  }

  return { written, failedBatches };
}

function toIsoDateKey(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

export async function fetchAdminOverviewFromFirestore(): Promise<AdminOverviewData> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to load Firestore logs and requests.');
  }
  const path = 'siteVisits';
  try {
    const [
      visitCountSnap,
      visitsSnap,
      eventsSnap,
      feedbackSnap,
      requestsSnap,
      bansSnap,
      clientErrorsSnap,
      registryCountSnap,
      registrySampleSnap,
    ] = await Promise.all([
      getCountFromServer(collection(db, 'siteVisits')),
      getDocs(query(collection(db, 'siteVisits'), orderBy('createdAt', 'desc'), limit(500))),
      getDocs(query(collection(db, 'accountEvents'), orderBy('createdAt', 'desc'), limit(500))),
      getDocs(query(collection(db, 'feedback'), orderBy('createdAt', 'desc'), limit(500))),
      getDocs(
        query(collection(db, 'profileChangeRequests'), orderBy('createdAt', 'desc'), limit(500))
      ),
      getDocs(query(collection(db, 'bannedStudents'), limit(500))),
      getDocs(query(collection(db, 'clientErrors'), orderBy('createdAt', 'desc'), limit(250))),
      getCountFromServer(collection(db, 'studentRegistry')),
      getDocs(query(collection(db, 'studentRegistry'), limit(500))),
    ]);

    const now = Date.now();
    const todayKey = toIsoDateKey(now);

    const recentVisits: SiteVisitItem[] = visitsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        visitorId: String(data.visitorId || data.uid || d.id),
        path: String(data.path || '/'),
        device: data.device === 'mobile' ? 'mobile' : 'desktop',
        referrerType: data.referrerType === 'invite' ? 'invite' : 'direct',
        zprn: String(data.zprn || ''),
        createdAt: toMillis(data.createdAt, now),
      };
    });

    const uniqueVisitors = new Set(recentVisits.map((v) => v.visitorId)).size;
    const todayVisits = recentVisits.filter((v) => toIsoDateKey(v.createdAt) === todayKey).length;

    const accountEvents: AccountEventItem[] = eventsSnap.docs.map((d) => {
      const data = d.data();
      const rawActor = String(data.actor || 'system');
      const actor: 'admin' | 'student' | 'system' =
        rawActor === 'admin' || rawActor === 'student' ? rawActor : 'system';
      return {
        id: String(data.id || d.id),
        eventType: String(data.eventType || 'student_login') as AccountEventType,
        zprn: String(data.zprn || ''),
        studentName: String(data.studentName || ''),
        detail: String(data.detail || ''),
        actor,
        createdAt: toMillis(data.createdAt, now),
      };
    });

    const addedSet = new Set<string>();
    let addedCount = 0;
    let deletedCount = 0;
    let selfDeletedCount = 0;
    let todayLogins = 0;
    for (const ev of accountEvents) {
      if (ev.eventType === 'student_login' && toIsoDateKey(ev.createdAt) === todayKey) {
        todayLogins += 1;
      } else if (ev.eventType === 'account_added') {
        addedCount += 1;
        if (ev.zprn) addedSet.add(ev.zprn);
      } else if (ev.eventType === 'account_deleted' || ev.eventType === 'account_self_deleted') {
        deletedCount += 1;
        if (ev.eventType === 'account_self_deleted') selfDeletedCount += 1;
      }
    }

    const dailyMap = new Map<string, AdminDailyMetric>();
    for (let offset = 89; offset >= 0; offset -= 1) {
      const dayTs = now - offset * 24 * 60 * 60 * 1000;
      const key = toIsoDateKey(dayTs);
      dailyMap.set(key, {
        date: key,
        visits: 0,
        logins: 0,
        added: 0,
        deleted: 0,
        desktop: 0,
        mobile: 0,
      });
    }
    for (const v of recentVisits) {
      const bucket = dailyMap.get(toIsoDateKey(v.createdAt));
      if (!bucket) continue;
      bucket.visits += 1;
      if (v.device === 'mobile') bucket.mobile = (bucket.mobile ?? 0) + 1;
      else bucket.desktop = (bucket.desktop ?? 0) + 1;
    }
    for (const ev of accountEvents) {
      const bucket = dailyMap.get(toIsoDateKey(ev.createdAt));
      if (!bucket) continue;
      if (ev.eventType === 'student_login') bucket.logins += 1;
      else if (ev.eventType === 'account_added') bucket.added += 1;
      else if (ev.eventType === 'account_deleted' || ev.eventType === 'account_self_deleted') {
        bucket.deleted += 1;
      }
    }

    const feedback: FeedbackItem[] = feedbackSnap.docs.map((d) => {
      const data = d.data();
      const createdAt = toMillis(data.createdAt, now);
      const updatedAt = data.updatedAt ? toMillis(data.updatedAt, createdAt) : createdAt;
      const rawStatus = String(data.status || 'new');
      const status: FeedbackStatus =
        rawStatus === 'reviewed' || rawStatus === 'resolved' ? rawStatus : 'new';
      const rawCat = String(data.category || 'general');
      const category: FeedbackCategory =
        rawCat === 'bug' || rawCat === 'feature' || rawCat === 'ux' ? rawCat : 'general';
      return {
        id: String(data.id || d.id),
        zprn: String(data.zprn || ''),
        senderName: String(data.senderName || 'Visitor'),
        senderEmail: String(data.senderEmail || ''),
        category,
        message: String(data.message || ''),
        rating: Number(data.rating || 5),
        page: String(data.page || '/'),
        status,
        adminNote: String(data.adminNote || ''),
        createdAt,
        updatedAt,
      };
    });

    const profileRequests: ProfileChangeRequestItem[] = requestsSnap.docs.map((d) =>
      mapProfileChangeDoc(d.id, d.data() as Record<string, unknown>)
    );

    const bans: AdminBanRecord[] = bansSnap.docs.map((d) => {
      const data = d.data();
      return {
        zprn: String(data.zprn || d.id),
        reason: String(data.reason || 'Suspended by administrator'),
        bannedBy: String(data.bannedByEmail || ADMIN_GOOGLE_EMAIL),
        bannedAt: toMillis(data.createdAt, now),
      };
    });

    const clientErrors: ClientErrorItem[] = clientErrorsSnap.docs.map((d) => {
      const data = d.data();
      const rawSource = String(data.source || 'runtime');
      const source: ClientErrorSource =
        rawSource === 'boundary' ||
        rawSource === 'promise' ||
        rawSource === 'action' ||
        rawSource === 'firestore'
          ? rawSource
          : 'runtime';
      const status: ClientErrorStatus = data.status === 'resolved' ? 'resolved' : 'new';
      const createdAt = toMillis(data.createdAt, now);
      return {
        id: String(data.id || d.id),
        uid: String(data.uid || ''),
        zprn: String(data.zprn || ''),
        studentName: String(data.studentName || ''),
        source,
        message: String(data.message || 'Unknown error'),
        stack: String(data.stack || ''),
        context: String(data.context || ''),
        path: String(data.path || '/'),
        device: data.device === 'mobile' ? 'mobile' : 'desktop',
        userAgent: String(data.userAgent || ''),
        status,
        createdAt,
        resolvedAt: data.resolvedAt ? toMillis(data.resolvedAt, createdAt) : null,
      };
    });

    const deptCounts = new Map<string, number>();
    for (const d of registrySampleSnap.docs) {
      const dept = String(d.data()?.department || 'Other').trim() || 'Other';
      deptCounts.set(dept, (deptCounts.get(dept) ?? 0) + 1);
    }
    const departments = Array.from(deptCounts.entries())
      .map(([department, count]) => ({ department, count }))
      .sort((a, b) => b.count - a.count);

    return {
      summary: {
        totalVisits: visitCountSnap.data().count,
        uniqueVisitors,
        todayVisits,
        todayLogins,
        addedCount,
        deletedCount,
        selfDeletedCount,
        bannedCount: bans.length,
        feedbackTotal: feedback.length,
        feedbackOpen: feedback.filter((f) => f.status === 'new').length,
        pendingProfileRequests: profileRequests.filter((r) => r.status === 'pending').length,
        unresolvedErrors: clientErrors.filter((e) => e.status === 'new').length,
      },
      dailySeries: Array.from(dailyMap.values()),
      addedZprns: Array.from(addedSet),
      bans,
      recentVisits,
      accountEvents,
      feedback,
      profileRequests,
      clientErrors,
      registry: {
        totalStudents: registryCountSnap.data().count,
        departments,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminUpdateFeedbackInFirestore(
  id: string,
  payload: { status?: FeedbackStatus; adminNote?: string }
): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to update feedback.');
  }
  const path = `feedback/${id}`;
  try {
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (payload.status) patch.status = payload.status;
    if (typeof payload.adminNote === 'string') {
      patch.adminNote = payload.adminNote.trim().slice(0, 500);
    }
    await updateDoc(doc(db, 'feedback', id), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteFeedbackInFirestore(id: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to delete feedback.');
  }
  const path = `feedback/${id}`;
  try {
    await deleteDoc(doc(db, 'feedback', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminResolveProfileRequestInFirestore(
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
): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to resolve profile change requests.');
  }
  const path = `profileChangeRequests/${id}`;
  try {
    const patch: Record<string, unknown> = {
      status: payload.status,
      adminNote: (payload.adminNote ?? '').trim().slice(0, 400),
      updatedAt: serverTimestamp(),
    };
    if (payload.status === 'approved') {
      if (payload.firstName) patch.requestedFirstName = payload.firstName.trim().slice(0, 40);
      if (typeof payload.middleName === 'string') {
        patch.requestedMiddleName = payload.middleName.trim().slice(0, 40);
      }
      if (payload.surname) patch.requestedSurname = payload.surname.trim().slice(0, 40);
      if (payload.department) patch.requestedDepartment = payload.department.trim().slice(0, 80);
      if (payload.year) patch.requestedYear = payload.year.trim().slice(0, 40);
    }
    await updateDoc(doc(db, 'profileChangeRequests', id), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteProfileRequestInFirestore(id: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to delete profile change requests.');
  }
  const path = `profileChangeRequests/${id}`;
  try {
    await deleteDoc(doc(db, 'profileChangeRequests', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminClearSiteVisitsInFirestore(): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to clear site visits.');
  }
  const path = 'siteVisits';
  try {
    for (let pass = 0; pass < 10; pass += 1) {
      const snap = await getDocs(query(collection(db, 'siteVisits'), limit(200)));
      if (snap.empty) return;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 200) return;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminUpdateClientErrorStatusInFirestore(
  id: string,
  status: ClientErrorStatus
): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to update error status.');
  }
  const path = `clientErrors/${id}`;
  try {
    await updateDoc(doc(db, 'clientErrors', id), {
      status,
      resolvedAt: status === 'resolved' ? serverTimestamp() : deleteField(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteClientErrorInFirestore(id: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to delete error logs.');
  }
  const path = `clientErrors/${id}`;
  try {
    await deleteDoc(doc(db, 'clientErrors', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function adminClearClientErrorsInFirestore(): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to clear error logs.');
  }
  const path = 'clientErrors';
  try {
    for (let pass = 0; pass < 10; pass += 1) {
      const snap = await getDocs(query(collection(db, 'clientErrors'), limit(200)));
      if (snap.empty) return;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      if (snap.size < 200) return;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}


