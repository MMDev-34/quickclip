import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { OperationType, auth, db, ensureAnonymousSession, handleFirestoreError } from '../firebase';
import type { FeedbackCategory, RoomPublicSummary } from '../types';

export const ADMIN_GOOGLE_EMAIL = 'peter34wilson@gmail.com';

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

export function isFirebaseGoogleAdmin(): boolean {
  const user = auth.currentUser;
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === ADMIN_GOOGLE_EMAIL.toLowerCase()
  );
}

export async function signInFirebaseAdminWithGoogle(): Promise<{
  email: string;
  uid: string;
}> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const email = cred.user.email ?? '';
  if (!cred.user.emailVerified || email.toLowerCase() !== ADMIN_GOOGLE_EMAIL.toLowerCase()) {
    throw new Error(`Signed in as ${email || 'unknown'}, which is not authorized for Firestore admin moderation.`);
  }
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

