import {
  Timestamp,
  collection,
  deleteDoc,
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
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { OperationType, auth, db, ensureAnonymousSession, handleFirestoreError } from '../firebase';
import type {
  AdminRegisteredAccount,
  FeedbackCategory,
  RoomPublicSummary,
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

export async function mirrorFeedbackToFirestore(payload: {
  id?: string;
  zprn?: string;
  senderName: string;
  senderEmail?: string;
  category: FeedbackCategory;
  message: string;
  rating: number;
  page: string;
}): Promise<void> {
  try {
    const user = await ensureAnonymousSession();
    const id = payload.id && /^[a-zA-Z0-9_-]{8,64}$/.test(payload.id) ? payload.id : makeDocId('fb');
    await setDoc(doc(db, 'feedback', id), {
      id,
      uid: user.uid,
      zprn: (payload.zprn ?? '').trim().toUpperCase().slice(0, 20),
      senderName: payload.senderName.trim().slice(0, 80) || 'Visitor',
      senderEmail: (payload.senderEmail ?? '').trim().slice(0, 120),
      category: payload.category,
      message: payload.message.trim().slice(0, 2000),
      rating: Math.min(5, Math.max(1, Math.round(payload.rating))),
      status: 'new',
      page: payload.page.trim().slice(0, 120) || '/',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Server store already persisted feedback cleanly; ignore offline/rules edge cases
  }
}

export async function mirrorVisitToFirestore(payload: {
  path: string;
  device: 'desktop' | 'mobile';
  zprn?: string;
}): Promise<void> {
  try {
    const user = auth.currentUser;
    if (!user) return;
    const id = makeDocId('vis');
    await setDoc(doc(db, 'siteVisits', id), {
      id,
      uid: user.uid,
      zprn: (payload.zprn ?? '').trim().toUpperCase().slice(0, 20),
      path: payload.path.trim().slice(0, 120) || '/',
      device: payload.device,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Best-effort Firestore mirror alongside Express store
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

export async function fetchAllRoomsForAdmin(): Promise<RoomPublicSummary[]> {
  if (!isFirebaseGoogleAdmin()) return [];
  const path = 'rooms';
  try {
    const snap = await getDocs(
      query(collection(db, path), orderBy('lastActivityAt', 'desc'), limit(50))
    );
    const now = Date.now();
    return snap.docs.map((d) => {
      const data = d.data();
      const expiresAt = toMillis(data.expiresAt, 0);
      const expired = data.status === 'expired' || expiresAt <= now;
      return {
        code: String(data.code || d.id),
        name: String(data.name || 'Clipboard Room'),
        creatorUid: String(data.creatorUid || ''),
        creatorZprn: String(data.creatorZprn || ''),
        creatorName: String(data.creatorName || ''),
        status: expired ? 'expired' : 'active',
        hasPassword: Boolean(data.hasPassword),
        isLocked: Boolean(data.isLocked),
        expiresAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminExpireRoomInFirestore(roomCode: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to moderate live Firestore rooms.');
  }
  const path = `rooms/${roomCode}`;
  try {
    await updateDoc(doc(db, 'rooms', roomCode), {
      status: 'expired',
      expiresAt: Timestamp.fromMillis(Date.now() - 1000),
      lastActivityAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteRoomInFirestore(roomCode: string): Promise<void> {
  if (!isFirebaseGoogleAdmin()) {
    throw new Error('Connect admin Google account to delete Firestore rooms.');
  }
  const path = `rooms/${roomCode}`;
  try {
    await deleteDoc(doc(db, 'rooms', roomCode));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function mirrorProfileChangeRequestToFirestore(payload: {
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
}): Promise<void> {
  try {
    const user = await ensureAnonymousSession();
    const id = payload.id && /^[a-zA-Z0-9_-]{8,64}$/.test(payload.id) ? payload.id : makeDocId('req');
    await setDoc(doc(db, 'profileChangeRequests', id), {
      id,
      uid: user.uid,
      zprn: payload.zprn.trim().toUpperCase().slice(0, 20),
      currentName: payload.currentName.trim().slice(0, 80) || 'Student',
      currentDepartment: payload.currentDepartment.trim().slice(0, 80) || 'Student',
      currentYear: payload.currentYear.trim().slice(0, 40) || 'Student',
      requestedFirstName: payload.requestedFirstName.trim().slice(0, 40),
      requestedMiddleName: (payload.requestedMiddleName ?? '').trim().slice(0, 40),
      requestedSurname: payload.requestedSurname.trim().slice(0, 40),
      requestedDepartment: payload.requestedDepartment.trim().slice(0, 80),
      requestedYear: payload.requestedYear.trim().slice(0, 40),
      reason: (payload.reason ?? '').trim().slice(0, 400),
      status: 'pending',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Express store already persisted request cleanly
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

