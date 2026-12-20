import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { DIRECT_ZPRN_LOGIN_ENABLED } from '../authMode';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { getStudentShortName, toFirstLastName } from '../lib/nameFormat';
import {
  generateRoomCreatorKeyHash,
  getRoomCreatorKey,
  removeRoomCreatorKey,
  saveRoomCreatorKey,
} from '../lib/roomCreatorKeys';
import type {
  ClipItem,
  ClipLanguage,
  RoomActivityAction,
  RoomActivityItem,
  RoomBoard,
  RoomParticipant,
  RoomPublicSummary,
  RoomState,
  StudentRecord,
  UserSavedText,
} from '../types';

const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const ROOM_CODE_LENGTH = 6;
export const MAX_CLIP_BYTES = 20480;

// 1 hr, 12 hr, 2 days, 7 days (in minutes)
export const ALLOWED_TTL_MINUTES = [60, 720, 2880, 10080] as const;

function toMillis(value: unknown, fallback = Date.now()): number {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  if (value && typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof value === 'number') {
    return value;
  }
  return fallback;
}

export function generateCryptoRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

export async function hashRoomPasscode(roomCode: string, password: string): Promise<string> {
  const trimmed = password.trim();
  if (!trimmed) return '';
  const data = new TextEncoder().encode(`${roomCode}:${trimmed}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function makeActivityId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `act_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeActorName(student: StudentRecord): string {
  const clean = getStudentShortName(student).trim().slice(0, 80);
  return clean.length >= 2 ? clean : 'Student';
}

function normalizeDetail(detail: string): string {
  const clean = detail.trim().slice(0, 120);
  return clean.length >= 1 ? clean : 'updated room';
}

function addActivityToBatch(
  batch: ReturnType<typeof writeBatch>,
  code: string,
  uid: string,
  student: StudentRecord,
  action: RoomActivityAction,
  detail: string
): void {
  const activityId = makeActivityId();
  batch.set(doc(db, 'rooms', code, 'activities', activityId), {
    id: activityId,
    roomCode: code,
    actorUid: uid,
    actorZprn: student.zprn,
    actorName: normalizeActorName(student),
    action,
    detail: normalizeDetail(detail),
    createdAt: serverTimestamp(),
  });
}

export async function logRoomActivity(
  code: string,
  uid: string,
  student: StudentRecord,
  action: RoomActivityAction,
  detail: string
): Promise<void> {
  const activityId = makeActivityId();
  try {
    await setDoc(doc(db, 'rooms', code, 'activities', activityId), {
      id: activityId,
      roomCode: code,
      actorUid: uid,
      actorZprn: student.zprn,
      actorName: normalizeActorName(student),
      action,
      detail: normalizeDetail(detail),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Best-effort log; ignore if room expired or permission ended
  }
}

export interface RegisteredAccountMeta {
  zprn: string;
  fullName: string;
  department: string;
  year: string;
  pinSalt: string;
  recoverySalt: string;
  emailLinked: boolean;
}

export function generateRandomSaltHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashUserPin(pin: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(saltHex),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function getStudentAccountMeta(zprn: string): Promise<RegisteredAccountMeta | null> {
  const path = `studentAccounts/${zprn}`;
  try {
    const snap = await getDoc(doc(db, 'studentAccounts', zprn));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      zprn: String(data.zprn || zprn),
      fullName: String(data.fullName || ''),
      department: String(data.department || ''),
      year: String(data.year || ''),
      pinSalt: String(data.pinSalt || ''),
      recoverySalt: String(data.recoverySalt || ''),
      emailLinked: Boolean(data.emailLinked),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function hasValidPinSession(uid: string, zprn: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'studentAccounts', zprn, 'sessions', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function deleteStudentPinSession(uid: string, zprn: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'studentAccounts', zprn, 'sessions', uid));
  } catch {
    // ignore if already removed or signed out
  }
}

export async function deleteStudentAccount(uid: string, zprn: string): Promise<void> {
  const accountPath = `studentAccounts/${zprn}`;
  let accountExists = false;
  let ownsAccount = false;

  try {
    const accSnap = await getDoc(doc(db, 'studentAccounts', zprn));
    if (accSnap.exists()) {
      accountExists = true;
      ownsAccount = accSnap.data()?.ownerUid === uid;
    }
  } catch {
    // proceed to clean up user profile and local session
  }

  if (accountExists && ownsAccount) {
    try {
      await deleteDoc(doc(db, 'studentAccounts', zprn, 'private', 'secret'));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${accountPath}/private/secret`);
    }

    try {
      await deleteDoc(doc(db, 'studentAccounts', zprn, 'private', 'email'));
    } catch {
      // ignore if legacy account had no private/email doc
    }

    try {
      await deleteDoc(doc(db, 'studentAccounts', zprn));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, accountPath);
    }

    try {
      await deleteDoc(doc(db, 'studentAccounts', zprn, 'sessions', uid));
    } catch {
      // ignore if already removed
    }
  }

  try {
    const savedSnap = await getDocs(query(collection(db, 'users', uid, 'savedTexts'), limit(100)));
    if (!savedSnap.empty) {
      const batch = writeBatch(db);
      savedSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch {
    // ignore savedTexts cleanup failures if empty or unavailable
  }

  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch {
    // ignore if already removed
  }
}

async function readPrivateAccountEmail(zprn: string): Promise<string | undefined> {
  try {
    const snap = await getDoc(doc(db, 'studentAccounts', zprn, 'private', 'email'));
    if (!snap.exists()) return undefined;
    const email = String(snap.data().email || '').trim().toLowerCase();
    return email || undefined;
  } catch {
    return undefined;
  }
}

export async function registerStudentWithPin(
  uid: string,
  student: StudentRecord,
  pin: string,
  email: string,
  recoverySalt: string,
  recoveryHash: string
): Promise<StudentRecord> {
  const cleanEmail = email.trim().toLowerCase();
  const pinSalt = generateRandomSaltHex();
  const pinHash = await hashUserPin(pin, pinSalt);
  const accountPath = `studentAccounts/${student.zprn}`;

  try {
    await setDoc(doc(db, 'studentAccounts', student.zprn), {
      zprn: student.zprn,
      fullName: student.fullName,
      department: student.department,
      year: student.year,
      pinSalt,
      recoverySalt,
      ownerUid: uid,
      emailLinked: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, accountPath);
  }

  try {
    await setDoc(doc(db, 'studentAccounts', student.zprn, 'private', 'secret'), {
      zprn: student.zprn,
      ownerUid: uid,
      pinHash,
      recoveryHash,
      recoveryProof: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${accountPath}/private/secret`);
  }

  try {
    await setDoc(doc(db, 'studentAccounts', student.zprn, 'sessions', uid), {
      uid,
      zprn: student.zprn,
      pinProof: pinHash,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${accountPath}/sessions/${uid}`);
  }

  try {
    await setDoc(doc(db, 'studentAccounts', student.zprn, 'private', 'email'), {
      zprn: student.zprn,
      ownerUid: uid,
      email: cleanEmail,
      emailVerified: true,
      verifiedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${accountPath}/private/email`);
  }

  const enrichedStudent: StudentRecord = { ...student, email: cleanEmail };
  await saveUserProfile(uid, enrichedStudent);
  return enrichedStudent;
}

export async function loginStudentWithPin(
  uid: string,
  student: StudentRecord,
  meta: RegisteredAccountMeta,
  pin: string
): Promise<StudentRecord> {
  const pinProof = await hashUserPin(pin, meta.pinSalt);
  const sessionPath = `studentAccounts/${student.zprn}/sessions/${uid}`;

  try {
    await setDoc(doc(db, 'studentAccounts', student.zprn, 'sessions', uid), {
      uid,
      zprn: student.zprn,
      pinProof,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (code === 'permission-denied' || msg.includes('permission')) {
      throw new Error('Incorrect 6-digit PIN.');
    }
    handleFirestoreError(error, OperationType.CREATE, sessionPath);
  }

  try {
    await updateDoc(doc(db, 'studentAccounts', student.zprn), {
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `studentAccounts/${student.zprn}`);
  }

  const linkedEmail = meta.emailLinked ? await readPrivateAccountEmail(student.zprn) : undefined;
  const enrichedStudent: StudentRecord = linkedEmail ? { ...student, email: linkedEmail } : student;
  await saveUserProfile(uid, enrichedStudent);
  return enrichedStudent;
}

export async function resetStudentPinAndLogin(
  uid: string,
  student: StudentRecord,
  newPin: string,
  recoveryProof: string
): Promise<StudentRecord> {
  const newPinSalt = generateRandomSaltHex();
  const newPinHash = await hashUserPin(newPin, newPinSalt);
  const secretPath = `studentAccounts/${student.zprn}/private/secret`;

  try {
    await updateDoc(doc(db, 'studentAccounts', student.zprn, 'private', 'secret'), {
      ownerUid: uid,
      pinHash: newPinHash,
      recoveryProof,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (code === 'permission-denied' || msg.includes('permission')) {
      throw new Error('Recovery verification failed.');
    }
    handleFirestoreError(error, OperationType.UPDATE, secretPath);
  }

  try {
    await setDoc(doc(db, 'studentAccounts', student.zprn, 'sessions', uid), {
      uid,
      zprn: student.zprn,
      pinProof: newPinHash,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `studentAccounts/${student.zprn}/sessions/${uid}`
    );
  }

  try {
    await updateDoc(doc(db, 'studentAccounts', student.zprn), {
      pinSalt: newPinSalt,
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `studentAccounts/${student.zprn}`);
  }

  const linkedEmail = await readPrivateAccountEmail(student.zprn);
  const enrichedStudent: StudentRecord = linkedEmail ? { ...student, email: linkedEmail } : student;
  await saveUserProfile(uid, enrichedStudent);
  return enrichedStudent;
}

export async function loadUserProfile(uid: string): Promise<StudentRecord | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const fullName = String(data.fullName || '').trim();
    const parts = fullName.split(/\s+/).filter(Boolean);
    const firstName =
      typeof data.firstName === 'string' && data.firstName.trim()
        ? data.firstName.trim()
        : parts[0] || '';
    const middleName =
      typeof data.middleName === 'string'
        ? data.middleName.trim()
        : parts.length >= 3
          ? parts.slice(1, -1).join(' ')
          : '';
    const surname =
      typeof data.surname === 'string'
        ? data.surname.trim()
        : parts.length >= 2
          ? parts[parts.length - 1]
          : '';
    const email = typeof data.email === 'string' && data.email.trim() ? data.email.trim() : undefined;
    return {
      zprn: String(data.zprn || ''),
      firstName,
      middleName: middleName || undefined,
      surname: surname || undefined,
      fullName,
      department: String(data.department || ''),
      year: String(data.year || ''),
      ...(email ? { email } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserProfile(uid: string, student: StudentRecord): Promise<void> {
  const path = `users/${uid}`;
  const cleanFullName = student.fullName.trim().slice(0, 80);
  const cleanFirst = student.firstName?.trim().slice(0, 40);
  const cleanMiddle = student.middleName?.trim().slice(0, 40);
  const cleanSurname = student.surname?.trim().slice(0, 40);
  const cleanEmail = student.email?.trim().toLowerCase().slice(0, 120);

  try {
    await setDoc(doc(db, 'users', uid), {
      uid,
      zprn: student.zprn,
      fullName: cleanFullName,
      ...(cleanFirst ? { firstName: cleanFirst } : {}),
      ...(cleanMiddle !== undefined ? { middleName: cleanMiddle } : {}),
      ...(cleanSurname !== undefined ? { surname: cleanSurname } : {}),
      department: student.department.trim().slice(0, 80) || 'Student',
      year: student.year.trim().slice(0, 40) || 'Student',
      ...(cleanEmail ? { email: cleanEmail } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateStudentSettingsFirestore(
  uid: string,
  updatedStudent: StudentRecord,
  options?: { newPin?: string }
): Promise<StudentRecord> {
  await saveUserProfile(uid, updatedStudent);

  const cleanEmail = updatedStudent.email?.trim().toLowerCase();
  const cleanFullName = updatedStudent.fullName.trim().slice(0, 80);
  const zprn = updatedStudent.zprn;
  const newPin = options?.newPin?.trim();

  const accSnap = await getDoc(doc(db, 'studentAccounts', zprn));

  if (accSnap.exists()) {
    const accData = accSnap.data();
    const hasSession = await hasValidPinSession(uid, zprn);

    if (hasSession && accData?.ownerUid === uid) {
      if (cleanEmail) {
        try {
          const emailRef = doc(db, 'studentAccounts', zprn, 'private', 'email');
          const emailSnap = await getDoc(emailRef);
          if (emailSnap.exists()) {
            await updateDoc(emailRef, {
              ownerUid: uid,
              email: cleanEmail,
              emailVerified: true,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(emailRef, {
              zprn,
              ownerUid: uid,
              email: cleanEmail,
              emailVerified: true,
              verifiedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `studentAccounts/${zprn}/private/email`);
        }
      }

      if (newPin && /^\d{6}$/.test(newPin)) {
        const newPinSalt = generateRandomSaltHex();
        const newPinHash = await hashUserPin(newPin, newPinSalt);

        try {
          await updateDoc(doc(db, 'studentAccounts', zprn, 'private', 'secret'), {
            ownerUid: uid,
            pinHash: newPinHash,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `studentAccounts/${zprn}/private/secret`
          );
        }

        try {
          await setDoc(doc(db, 'studentAccounts', zprn, 'sessions', uid), {
            uid,
            zprn,
            pinProof: newPinHash,
            createdAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.WRITE,
            `studentAccounts/${zprn}/sessions/${uid}`
          );
        }

        try {
          await updateDoc(doc(db, 'studentAccounts', zprn), {
            fullName: cleanFullName,
            pinSalt: newPinSalt,
            ...(cleanEmail ? { emailLinked: true } : {}),
            ownerUid: uid,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `studentAccounts/${zprn}`);
        }
      } else {
        try {
          await updateDoc(doc(db, 'studentAccounts', zprn), {
            fullName: cleanFullName,
            ...(cleanEmail ? { emailLinked: true } : {}),
            ownerUid: uid,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // ignore if unchanged or non-critical
        }
      }
    } else if (newPin && /^\d{6}$/.test(newPin)) {
      throw new Error(
        'Sign in with your current 6-digit PIN session before resetting the PIN for this ZPRN.'
      );
    }
  } else if (newPin && /^\d{6}$/.test(newPin)) {
    const pinSalt = generateRandomSaltHex();
    const pinHash = await hashUserPin(newPin, pinSalt);
    const recoverySalt = generateRandomSaltHex();
    const recoveryHash = `${generateRandomSaltHex()}${generateRandomSaltHex()}`;

    try {
      await setDoc(doc(db, 'studentAccounts', zprn), {
        zprn,
        fullName: cleanFullName,
        department: updatedStudent.department.trim().slice(0, 80) || 'Student',
        year: updatedStudent.year.trim().slice(0, 40) || 'Student',
        pinSalt,
        recoverySalt,
        ownerUid: uid,
        emailLinked: Boolean(cleanEmail),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}`);
    }

    try {
      await setDoc(doc(db, 'studentAccounts', zprn, 'private', 'secret'), {
        zprn,
        ownerUid: uid,
        pinHash,
        recoveryHash,
        recoveryProof: '',
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}/private/secret`);
    }

    try {
      await setDoc(doc(db, 'studentAccounts', zprn, 'sessions', uid), {
        uid,
        zprn,
        pinProof: pinHash,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}/sessions/${uid}`);
    }

    if (cleanEmail) {
      try {
        await setDoc(doc(db, 'studentAccounts', zprn, 'private', 'email'), {
          zprn,
          ownerUid: uid,
          email: cleanEmail,
          emailVerified: true,
          verifiedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}/private/email`);
      }
    }
  }

  return updatedStudent;
}

export async function updateVerifiedEmailFirestore(
  uid: string,
  student: StudentRecord,
  verifiedEmail: string
): Promise<StudentRecord> {
  const cleanEmail = verifiedEmail.trim().toLowerCase().slice(0, 120);
  const updatedStudent: StudentRecord = { ...student, email: cleanEmail };
  await saveUserProfile(uid, updatedStudent);

  const zprn = updatedStudent.zprn;
  const accSnap = await getDoc(doc(db, 'studentAccounts', zprn));
  if (accSnap.exists()) {
    const accData = accSnap.data();
    const hasSession = await hasValidPinSession(uid, zprn);
    if (hasSession && accData?.ownerUid === uid) {
      try {
        const emailRef = doc(db, 'studentAccounts', zprn, 'private', 'email');
        const emailSnap = await getDoc(emailRef);
        if (emailSnap.exists()) {
          await updateDoc(emailRef, {
            ownerUid: uid,
            email: cleanEmail,
            emailVerified: true,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(emailRef, {
            zprn,
            ownerUid: uid,
            email: cleanEmail,
            emailVerified: true,
            verifiedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `studentAccounts/${zprn}/private/email`);
      }

      try {
        await updateDoc(doc(db, 'studentAccounts', zprn), {
          fullName: updatedStudent.fullName.trim().slice(0, 80),
          emailLinked: true,
          ownerUid: uid,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // non-critical if metadata already matches
      }
    }
  }

  return updatedStudent;
}

export async function resetStudentPinViaEmailOtp(
  uid: string,
  student: StudentRecord,
  newPin: string,
  recovery: { recoverySalt: string; recoveryHash: string; recoveryProof?: string }
): Promise<StudentRecord> {
  if (!/^\d{6}$/.test(newPin)) {
    throw new Error('New PIN must be exactly 6 numeric digits.');
  }

  const zprn = student.zprn;
  const cleanEmail = student.email?.trim().toLowerCase().slice(0, 120);
  const accSnap = await getDoc(doc(db, 'studentAccounts', zprn));

  if (accSnap.exists()) {
    if (!recovery.recoveryProof) {
      throw new Error('Could not verify account recovery proof. Please request a new OTP.');
    }
    return resetStudentPinAndLogin(uid, student, newPin, recovery.recoveryProof);
  }

  const pinSalt = generateRandomSaltHex();
  const pinHash = await hashUserPin(newPin, pinSalt);
  const cleanFullName = student.fullName.trim().slice(0, 80);

  try {
    await setDoc(doc(db, 'studentAccounts', zprn), {
      zprn,
      fullName: cleanFullName,
      department: student.department.trim().slice(0, 80) || 'Student',
      year: student.year.trim().slice(0, 40) || 'Student',
      pinSalt,
      recoverySalt: recovery.recoverySalt,
      ownerUid: uid,
      emailLinked: Boolean(cleanEmail),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}`);
  }

  try {
    await setDoc(doc(db, 'studentAccounts', zprn, 'private', 'secret'), {
      zprn,
      ownerUid: uid,
      pinHash,
      recoveryHash: recovery.recoveryHash,
      recoveryProof: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}/private/secret`);
  }

  try {
    await setDoc(doc(db, 'studentAccounts', zprn, 'sessions', uid), {
      uid,
      zprn,
      pinProof: pinHash,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}/sessions/${uid}`);
  }

  if (cleanEmail) {
    try {
      await setDoc(doc(db, 'studentAccounts', zprn, 'private', 'email'), {
        zprn,
        ownerUid: uid,
        email: cleanEmail,
        emailVerified: true,
        verifiedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `studentAccounts/${zprn}/private/email`);
    }
  }

  await saveUserProfile(uid, student);
  return student;
}

const cleanupInFlight = new Set<string>();

async function deleteSubcollectionDocs(code: string, subName: string): Promise<void> {
  for (let pass = 0; pass < 5; pass++) {
    let snap;
    try {
      snap = await getDocs(query(collection(db, 'rooms', code, subName), limit(200)));
    } catch {
      return;
    }
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    try {
      await batch.commit();
    } catch {
      return;
    }
    if (snap.size < 200) return;
  }
}

export async function purgeExpiredRoomFirestore(
  code: string,
  options?: { uid?: string; requireLogUpdate?: boolean }
): Promise<boolean> {
  if (cleanupInFlight.has(code)) return false;
  cleanupInFlight.add(code);
  try {
    let logUpdated = false;
    try {
      await updateDoc(doc(db, 'roomLogs', code), {
        status: 'expired',
        expiredAt: serverTimestamp(),
      });
      logUpdated = true;
    } catch {
      logUpdated = false;
    }

    if (options?.requireLogUpdate && !logUpdated) {
      return false;
    }

    // Delete subcollections BEFORE deleting the parent room doc so roomExists()/isRoomExpired() remain valid.
    await Promise.all([
      deleteSubcollectionDocs(code, 'clips'),
      deleteSubcollectionDocs(code, 'activities'),
      deleteSubcollectionDocs(code, 'banned'),
      deleteDoc(doc(db, 'rooms', code, 'board', 'main')).catch(() => undefined),
      deleteDoc(doc(db, 'rooms', code, 'private', 'security')).catch(() => undefined),
      options?.uid
        ? deleteDoc(doc(db, 'rooms', code, 'claims', options.uid)).catch(() => undefined)
        : Promise.resolve(),
    ]);
    await deleteSubcollectionDocs(code, 'participants');

    await deleteDoc(doc(db, 'rooms', code));
    return true;
  } catch {
    return false;
  } finally {
    cleanupInFlight.delete(code);
  }
}

export function subscribeToLiveRooms(
  onRooms: (rooms: RoomPublicSummary[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'rooms';
  const q = query(collection(db, 'rooms'), where('status', '==', 'active'), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const mapped: RoomPublicSummary[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          code: String(data.code || d.id),
          name: String(data.name || 'Clipboard Room'),
          creatorUid: String(data.creatorUid || ''),
          creatorZprn: String(data.creatorZprn || ''),
          creatorName: toFirstLastName(String(data.creatorName || '')),
          status: (data.status === 'expired' ? 'expired' : 'active') as 'active' | 'expired',
          hasPassword: Boolean(data.hasPassword),
          isLocked: Boolean(data.isLocked),
          expiresAt: toMillis(data.expiresAt, now),
        };
      });

      const expiredRooms = mapped.filter((r) => r.status === 'expired' || r.expiresAt <= now);
      if (expiredRooms.length > 0) {
        for (const r of expiredRooms) {
          void purgeExpiredRoomFirestore(r.code, { requireLogUpdate: true });
        }
      }

      const rooms = mapped
        .filter((r) => r.status === 'active' && r.expiresAt > now)
        .sort((a, b) => b.expiresAt - a.expiresAt);
      onRooms(rooms);
    },
    (error) => {
      if (onError) {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    }
  );
}

export async function createFirestoreRoom(
  uid: string,
  student: StudentRecord,
  options: {
    name?: string;
    password?: string;
    inactivityMinutes: number;
    allowParticipantPosts: boolean;
  }
): Promise<RoomState> {
  const code = generateCryptoRoomCode();
  const shortName = normalizeActorName(student);
  const cleanName =
    (options.name ?? '').trim().slice(0, 60) || `${shortName.split(' ')[0]}'s Room`;
  const ttlMinutes = ALLOWED_TTL_MINUTES.includes(
    options.inactivityMinutes as (typeof ALLOWED_TTL_MINUTES)[number]
  )
    ? options.inactivityMinutes
    : 60;
  const inactivityTtlMs = ttlMinutes * 60 * 1000;
  const trimmedPassword = (options.password ?? '').trim();
  const hasPassword = trimmedPassword.length > 0;
  const passwordHash = hasPassword ? await hashRoomPasscode(code, trimmedPassword) : '';
  const creatorKeyHash = generateRoomCreatorKeyHash();
  const now = Date.now();
  const expiresAtMs = now + inactivityTtlMs;

  const roomPath = `rooms/${code}`;
  try {
    await setDoc(doc(db, 'rooms', code), {
      code,
      name: cleanName,
      creatorUid: uid,
      creatorZprn: student.zprn,
      creatorName: shortName,
      status: 'active',
      hasPassword,
      isLocked: false,
      allowParticipantPosts: options.allowParticipantPosts,
      maxTextBytes: MAX_CLIP_BYTES,
      inactivityTtlMs,
      createdAt: serverTimestamp(),
      lastActivityAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(expiresAtMs),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, roomPath);
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'rooms', code, 'private', 'security'), {
      roomCode: code,
      creatorUid: uid,
      passwordHash,
      creatorKeyHash,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'rooms', code, 'participants', uid), {
      uid,
      roomCode: code,
      zprn: student.zprn,
      fullName: shortName,
      department: student.department,
      year: student.year,
      isCreator: true,
      passcodeProof: passwordHash,
      online: true,
      joinedAt: serverTimestamp(),
      lastSeenAt: serverTimestamp(),
    });
    batch.set(doc(db, 'rooms', code, 'board', 'main'), {
      roomCode: code,
      content: '',
      sizeBytes: 0,
      updatedByUid: uid,
      updatedByZprn: student.zprn,
      updatedByName: shortName,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'roomLogs', code), {
      code,
      name: cleanName,
      creatorUid: uid,
      creatorZprn: student.zprn,
      creatorName: shortName,
      status: 'active',
      createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(expiresAtMs),
    });
    addActivityToBatch(batch, code, uid, student, 'created', 'created room');
    await batch.commit();
    saveRoomCreatorKey(student.zprn, code, creatorKeyHash);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${roomPath}/participants/${uid}`);
  }

  return {
    code,
    name: cleanName,
    creatorUid: uid,
    creatorZprn: student.zprn,
    creatorName: shortName,
    status: 'active',
    hasPassword,
    isLocked: false,
    allowParticipantPosts: options.allowParticipantPosts,
    maxTextBytes: MAX_CLIP_BYTES,
    inactivityTtlMs,
    createdAt: now,
    lastActivityAt: now,
    expiresAt: expiresAtMs,
    clips: [],
    participants: [
      {
        uid,
        zprn: student.zprn,
        fullName: shortName,
        department: student.department,
        year: student.year,
        isCreator: true,
        joinedAt: now,
        online: true,
      },
    ],
  };
}

export async function previewFirestoreRoom(
  uid: string,
  rawCode: string
): Promise<{
  summary: RoomPublicSummary;
  alreadyAdmitted: boolean;
  isBanned: boolean;
  maxTextBytes: number;
} | null> {
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== ROOM_CODE_LENGTH) return null;

  const roomPath = `rooms/${code}`;
  let roomSnap;
  try {
    roomSnap = await getDoc(doc(db, 'rooms', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, roomPath);
  }

  if (!roomSnap.exists()) return null;
  const data = roomSnap.data();
  const expiresAt = toMillis(data.expiresAt, 0);
  if (data.status === 'expired' || expiresAt <= Date.now()) {
    return null;
  }

  let alreadyAdmitted = false;
  let isBanned = false;

  try {
    const bannedSnap = await getDoc(doc(db, 'rooms', code, 'banned', uid));
    isBanned = bannedSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `rooms/${code}/banned/${uid}`);
  }

  if (!isBanned) {
    try {
      const partSnap = await getDoc(doc(db, 'rooms', code, 'participants', uid));
      alreadyAdmitted = partSnap.exists();
    } catch {
      alreadyAdmitted = false;
    }
  }

  return {
    summary: {
      code: String(data.code || code),
      name: String(data.name || 'Clipboard Room'),
      creatorUid: String(data.creatorUid || ''),
      creatorZprn: String(data.creatorZprn || ''),
      creatorName: toFirstLastName(String(data.creatorName || '')),
      status: data.status === 'expired' ? 'expired' : 'active',
      hasPassword: Boolean(data.hasPassword),
      isLocked: Boolean(data.isLocked),
      expiresAt,
    },
    alreadyAdmitted,
    isBanned,
    maxTextBytes: Math.max(Number(data.maxTextBytes || MAX_CLIP_BYTES), MAX_CLIP_BYTES),
  };
}

async function cleanupStaleCreatorParticipants(
  code: string,
  currentUid: string,
  creatorZprn: string
): Promise<void> {
  if (!creatorZprn) return;
  try {
    const snap = await getDocs(
      query(collection(db, 'rooms', code, 'participants'), limit(50))
    );
    const staleDocs = snap.docs.filter((d) => {
      if (d.id === currentUid) return false;
      const p = d.data();
      return String(p.zprn || '') === creatorZprn && !Boolean(p.online);
    });
    if (staleDocs.length === 0) return;
    const batch = writeBatch(db);
    for (const stale of staleDocs) {
      batch.delete(stale.ref);
    }
    await batch.commit();
  } catch {
    // Best-effort cleanup; display list is also deduplicated by ZPRN
  }
}

export async function reclaimRoomOwnershipFirestore(
  rawCode: string,
  uid: string,
  student: StudentRecord,
  creatorZprn: string
): Promise<boolean> {
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code || !creatorZprn || student.zprn !== creatorZprn) {
    return false;
  }

  const storedKey = getRoomCreatorKey(student.zprn, code);
  if (DIRECT_ZPRN_LOGIN_ENABLED && !storedKey) {
    return false;
  }

  try {
    await setDoc(doc(db, 'rooms', code, 'claims', uid), {
      uid,
      roomCode: code,
      proof: storedKey ?? '',
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'rooms', code), {
      creatorUid: uid,
      lastActivityAt: serverTimestamp(),
    });
    await cleanupStaleCreatorParticipants(code, uid, creatorZprn);
    return true;
  } catch {
    return false;
  }
}

export async function joinFirestoreRoom(
  uid: string,
  student: StudentRecord,
  rawCode: string,
  password?: string
): Promise<RoomState> {
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const roomPath = `rooms/${code}`;

  let roomSnap;
  try {
    roomSnap = await getDoc(doc(db, 'rooms', code));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, roomPath);
  }

  if (!roomSnap.exists()) {
    throw new Error('Room not found or expired.');
  }

  const data = roomSnap.data();
  const now = Date.now();
  const expiresAt = toMillis(data.expiresAt, 0);
  if (data.status === 'expired' || expiresAt <= now) {
    throw new Error('This room has expired.');
  }

  let isBanned = false;
  try {
    const bannedSnap = await getDoc(doc(db, 'rooms', code, 'banned', uid));
    isBanned = bannedSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `rooms/${code}/banned/${uid}`);
  }
  if (isBanned) {
    throw new Error('You were removed from this room.');
  }

  let alreadyMember = false;
  let existingIsCreator = false;
  try {
    const existingPart = await getDoc(doc(db, 'rooms', code, 'participants', uid));
    alreadyMember = existingPart.exists();
    existingIsCreator = existingPart.exists() && Boolean(existingPart.data().isCreator);
  } catch {
    alreadyMember = false;
  }

  const roomCreatorZprn = String(data.creatorZprn || '');
  let effectiveCreatorUid = String(data.creatorUid);
  let isCreator = effectiveCreatorUid === uid;

  if (!isCreator && roomCreatorZprn === student.zprn) {
    const reclaimed = await reclaimRoomOwnershipFirestore(code, uid, student, roomCreatorZprn);
    if (reclaimed) {
      effectiveCreatorUid = uid;
      isCreator = true;
    }
  }

  const hasPassword = Boolean(data.hasPassword);
  const isLocked = Boolean(data.isLocked);

  if (!alreadyMember) {
    if (isLocked && !isCreator) {
      throw new Error('Room is locked.');
    }
    if (hasPassword && !isCreator && !(password && password.trim().length > 0)) {
      throw new Error('Password required.');
    }

    const passcodeProof =
      hasPassword && password ? await hashRoomPasscode(code, password) : '';

    const partPath = `rooms/${code}/participants/${uid}`;
    try {
      await setDoc(doc(db, 'rooms', code, 'participants', uid), {
        uid,
        roomCode: code,
        zprn: student.zprn,
        fullName: normalizeActorName(student),
        department: student.department,
        year: student.year,
        isCreator,
        passcodeProof,
        online: true,
        joinedAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, partPath);
    }
  } else {
    try {
      const updatePayload: Record<string, unknown> = {
        online: true,
        lastSeenAt: serverTimestamp(),
      };
      if (isCreator && !existingIsCreator) {
        updatePayload.isCreator = true;
      }
      await updateDoc(doc(db, 'rooms', code, 'participants', uid), updatePayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `rooms/${code}/participants/${uid}`);
    }
  }

  if (isCreator) {
    await cleanupStaleCreatorParticipants(code, uid, roomCreatorZprn);
  }

  await logRoomActivity(code, uid, student, 'connected', 'connected');

  return {
    code,
    name: String(data.name || 'Clipboard Room'),
    creatorUid: effectiveCreatorUid,
    creatorZprn: roomCreatorZprn,
    creatorName: toFirstLastName(String(data.creatorName)),
    status: 'active',
    hasPassword,
    isLocked,
    allowParticipantPosts: Boolean(data.allowParticipantPosts),
    maxTextBytes: Math.max(Number(data.maxTextBytes || MAX_CLIP_BYTES), MAX_CLIP_BYTES),
    inactivityTtlMs: Number(data.inactivityTtlMs || 60 * 60 * 1000),
    createdAt: toMillis(data.createdAt, now),
    lastActivityAt: toMillis(data.lastActivityAt, now),
    expiresAt,
    clips: [],
    participants: [],
  };
}

export function subscribeToRoom(
  code: string,
  uid: string,
  callbacks: {
    onRoomMeta: (meta: Omit<RoomState, 'clips' | 'participants'>) => void;
    onParticipants: (participants: RoomParticipant[]) => void;
    onClips: (clips: ClipItem[]) => void;
    onRoomClosed: (reason: string) => void;
    onError: (err: Error) => void;
  }
): Unsubscribe {
  const unsubRoom = onSnapshot(
    doc(db, 'rooms', code),
    (snap) => {
      if (!snap.exists()) {
        callbacks.onRoomClosed('This room has expired or been closed.');
        return;
      }
      const d = snap.data();
      const expiresAt = toMillis(d.expiresAt, Date.now());
      if (d.status === 'expired' || expiresAt <= Date.now()) {
        void purgeExpiredRoomFirestore(code, { uid, requireLogUpdate: true });
        callbacks.onRoomClosed('This room has expired.');
        return;
      }
      callbacks.onRoomMeta({
        code: String(d.code || code),
        name: String(d.name || 'Clipboard Room'),
        creatorUid: String(d.creatorUid),
        creatorZprn: String(d.creatorZprn),
        creatorName: toFirstLastName(String(d.creatorName)),
        status: d.status === 'expired' ? 'expired' : 'active',
        hasPassword: Boolean(d.hasPassword),
        isLocked: Boolean(d.isLocked),
        allowParticipantPosts: Boolean(d.allowParticipantPosts),
        maxTextBytes: Math.max(Number(d.maxTextBytes || MAX_CLIP_BYTES), MAX_CLIP_BYTES),
        inactivityTtlMs: Number(d.inactivityTtlMs || 60 * 60 * 1000),
        createdAt: toMillis(d.createdAt, Date.now()),
        lastActivityAt: toMillis(d.lastActivityAt, Date.now()),
        expiresAt,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `rooms/${code}`);
      } catch (wrapped) {
        callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  const unsubParticipants = onSnapshot(
    query(collection(db, 'rooms', code, 'participants'), limit(50)),
    (snap) => {
      const rawList: RoomParticipant[] = snap.docs.map((d) => {
        const p = d.data();
        return {
          uid: String(p.uid || d.id),
          zprn: String(p.zprn || ''),
          fullName: toFirstLastName(String(p.fullName || '')),
          department: String(p.department || ''),
          year: String(p.year || ''),
          isCreator: Boolean(p.isCreator),
          joinedAt: toMillis(p.joinedAt, Date.now()),
          online: Boolean(p.online),
        };
      });

      if (!rawList.some((p) => p.uid === uid)) {
        callbacks.onRoomClosed('You were removed from the room.');
        return;
      }

      const byIdentity = new Map<string, RoomParticipant>();
      for (const participant of rawList) {
        const key = participant.zprn || participant.uid;
        const existing = byIdentity.get(key);
        if (!existing) {
          byIdentity.set(key, participant);
          continue;
        }
        const rank = (item: RoomParticipant): number =>
          (item.uid === uid ? 8 : 0) +
          (item.online ? 4 : 0) +
          (item.isCreator ? 2 : 0);
        const existingRank = rank(existing);
        const nextRank = rank(participant);
        if (
          nextRank > existingRank ||
          (nextRank === existingRank && participant.joinedAt > existing.joinedAt)
        ) {
          byIdentity.set(key, participant);
        }
      }

      const list = Array.from(byIdentity.values()).sort((a, b) => {
        if (a.isCreator !== b.isCreator) return a.isCreator ? -1 : 1;
        if (a.online !== b.online) return a.online ? -1 : 1;
        return a.joinedAt - b.joinedAt;
      });

      callbacks.onParticipants(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('permission')) {
        callbacks.onRoomClosed('Your access to this room ended.');
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, `rooms/${code}/participants`);
      } catch (wrapped) {
        callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  const unsubClips = onSnapshot(
    query(collection(db, 'rooms', code, 'clips'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      const list: ClipItem[] = snap.docs.map((d) => {
        const c = d.data();
        return {
          id: String(c.id || d.id),
          roomCode: String(c.roomCode || code),
          authorUid: String(c.authorUid || ''),
          authorZprn: String(c.authorZprn || ''),
          authorName: toFirstLastName(String(c.authorName || '')),
          authorDepartment: String(c.authorDepartment || ''),
          title: String(c.title || ''),
          content: String(c.content || ''),
          language: (c.language === 'code' || c.language === 'link' ? c.language : 'plain') as ClipLanguage,
          createdAt: toMillis(c.createdAt, Date.now()),
          sizeBytes: Number(c.sizeBytes || 0),
          pinned: Boolean(c.pinned),
        };
      });
      callbacks.onClips(list);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('permission')) {
        callbacks.onRoomClosed('Room access ended or room expired.');
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, `rooms/${code}/clips`);
      } catch (wrapped) {
        callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  return () => {
    unsubRoom();
    unsubParticipants();
    unsubClips();
  };
}

const recentOfflineLogAt = new Map<string, number>();

export async function markParticipantOffline(
  code: string,
  uid: string,
  student?: StudentRecord
): Promise<void> {
  if (student) {
    const key = `${code}:${uid}`;
    const now = Date.now();
    const last = recentOfflineLogAt.get(key) ?? 0;
    if (now - last > 3000) {
      recentOfflineLogAt.set(key, now);
      await logRoomActivity(code, uid, student, 'left', 'left');
    }
  }
  try {
    await updateDoc(doc(db, 'rooms', code, 'participants', uid), {
      online: false,
      lastSeenAt: serverTimestamp(),
    });
  } catch {
    // Ignore if room expired or participant removed
  }
}

export async function markParticipantOnline(
  code: string,
  uid: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'rooms', code, 'participants', uid), {
      online: true,
      lastSeenAt: serverTimestamp(),
    });
  } catch {
    // Ignore if room expired or participant removed
  }
}

export async function createClipFirestore(
  room: RoomState,
  uid: string,
  student: StudentRecord,
  payload: { title: string; content: string; language: ClipLanguage }
): Promise<void> {
  const clipId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `clip_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const sizeBytes = new TextEncoder().encode(payload.content).length;
  if (sizeBytes < 1 || sizeBytes > room.maxTextBytes || payload.content.length > room.maxTextBytes) {
    throw new Error(`Clip must be between 1 and ${room.maxTextBytes} bytes.`);
  }

  const nextExpiresAt = Timestamp.fromMillis(Date.now() + room.inactivityTtlMs);
  const path = `rooms/${room.code}/clips/${clipId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'rooms', room.code, 'clips', clipId), {
      id: clipId,
      roomCode: room.code,
      authorUid: uid,
      authorZprn: student.zprn,
      authorName: normalizeActorName(student),
      authorDepartment: student.department,
      title: payload.title.trim().slice(0, 80),
      content: payload.content,
      language: payload.language,
      sizeBytes,
      pinned: false,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'rooms', room.code), {
      lastActivityAt: serverTimestamp(),
      expiresAt: nextExpiresAt,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteClipFirestore(code: string, clipId: string): Promise<void> {
  const path = `rooms/${code}/clips/${clipId}`;
  try {
    await deleteDoc(doc(db, 'rooms', code, 'clips', clipId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function pinClipFirestore(
  code: string,
  clipId: string,
  pinned: boolean
): Promise<void> {
  const path = `rooms/${code}/clips/${clipId}`;
  try {
    await updateDoc(doc(db, 'rooms', code, 'clips', clipId), { pinned });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function clearClipsFirestore(room: RoomState): Promise<void> {
  const path = `rooms/${room.code}/clips`;
  try {
    const batch = writeBatch(db);
    for (const clip of room.clips) {
      batch.delete(doc(db, 'rooms', room.code, 'clips', clip.id));
    }
    batch.update(doc(db, 'rooms', room.code), {
      lastActivityAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + room.inactivityTtlMs),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateRoomSettingsFirestore(
  room: RoomState,
  uid: string,
  settings: {
    isLocked?: boolean;
    allowParticipantPosts?: boolean;
    newPassword?: string;
    clearPassword?: boolean;
  },
  student?: StudentRecord
): Promise<void> {
  const path = `rooms/${room.code}`;
  let nextHasPassword = room.hasPassword;
  let newHash: string | null = null;

  if (settings.clearPassword) {
    nextHasPassword = false;
    newHash = '';
  } else if (settings.newPassword && settings.newPassword.trim()) {
    nextHasPassword = true;
    newHash = await hashRoomPasscode(room.code, settings.newPassword);
  }

  let activityDetail = 'updated settings';
  if (typeof settings.isLocked === 'boolean' && settings.isLocked !== room.isLocked) {
    activityDetail = settings.isLocked ? 'locked room' : 'unlocked room';
  } else if (
    typeof settings.allowParticipantPosts === 'boolean' &&
    settings.allowParticipantPosts !== room.allowParticipantPosts
  ) {
    activityDetail = settings.allowParticipantPosts ? 'board editable' : 'host-only board';
  } else if (settings.clearPassword) {
    activityDetail = 'removed password';
  } else if (settings.newPassword && settings.newPassword.trim()) {
    activityDetail = 'updated password';
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'rooms', room.code), {
      isLocked: typeof settings.isLocked === 'boolean' ? settings.isLocked : room.isLocked,
      allowParticipantPosts:
        typeof settings.allowParticipantPosts === 'boolean'
          ? settings.allowParticipantPosts
          : room.allowParticipantPosts,
      hasPassword: nextHasPassword,
      lastActivityAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + room.inactivityTtlMs),
    });
    if (newHash !== null) {
      batch.update(doc(db, 'rooms', room.code, 'private', 'security'), {
        creatorUid: uid,
        passwordHash: newHash,
        updatedAt: serverTimestamp(),
      });
    }
    if (student) {
      addActivityToBatch(batch, room.code, uid, student, 'settings_updated', activityDetail);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function formatTtlLabel(minutes: number): string {
  if (minutes === 60) return '1 hr';
  if (minutes === 720) return '12 hr';
  if (minutes === 2880) return '2 days';
  if (minutes === 10080) return '7 days';
  return `${minutes} min`;
}

export async function extendRoomTimerFirestore(
  room: RoomState,
  minutes?: number,
  uid?: string,
  student?: StudentRecord
): Promise<void> {
  const path = `rooms/${room.code}`;
  const validMinutes =
    typeof minutes === 'number' &&
    ALLOWED_TTL_MINUTES.includes(minutes as (typeof ALLOWED_TTL_MINUTES)[number])
      ? minutes
      : null;
  const nextTtlMs = validMinutes !== null ? validMinutes * 60 * 1000 : room.inactivityTtlMs;
  const detail =
    validMinutes !== null ? `set timer ${formatTtlLabel(validMinutes)}` : 'reset timer';

  const nextExpiresAt = Date.now() + nextTtlMs;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'rooms', room.code), {
      inactivityTtlMs: nextTtlMs,
      lastActivityAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(nextExpiresAt),
    });
    if (uid && student) {
      addActivityToBatch(batch, room.code, uid, student, 'timer_extended', detail);
    }
    await batch.commit();
    await updateDoc(doc(db, 'roomLogs', room.code), {
      expiresAt: Timestamp.fromMillis(nextExpiresAt),
    }).catch(() => undefined);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function kickParticipantFirestore(
  code: string,
  creatorUid: string,
  targetUid: string,
  actorStudent?: StudentRecord,
  targetName?: string
): Promise<void> {
  const path = `rooms/${code}/participants/${targetUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'rooms', code, 'participants', targetUid));
    batch.set(doc(db, 'rooms', code, 'banned', targetUid), {
      uid: targetUid,
      roomCode: code,
      bannedByUid: creatorUid,
      createdAt: serverTimestamp(),
    });
    if (actorStudent) {
      addActivityToBatch(
        batch,
        code,
        creatorUid,
        actorStudent,
        'kicked',
        targetName ? `removed ${targetName}` : 'removed a member'
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function expireRoomNowFirestore(
  code: string,
  uid?: string,
  student?: StudentRecord
): Promise<void> {
  const path = `rooms/${code}`;
  try {
    const deleted = await purgeExpiredRoomFirestore(code, { uid });
    if (!deleted && !cleanupInFlight.has(code)) {
      // Fallback: try deleting room doc directly if log update was unavailable.
      await deleteDoc(doc(db, 'rooms', code)).catch(() => undefined);
    }
    if (student?.zprn) {
      removeRoomCreatorKey(student.zprn, code);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeToRoomBoard(
  code: string,
  onBoard: (board: RoomBoard | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `rooms/${code}/board/main`;
  return onSnapshot(
    doc(db, 'rooms', code, 'board', 'main'),
    (snap) => {
      if (!snap.exists()) {
        onBoard(null);
        return;
      }
      const d = snap.data();
      onBoard({
        roomCode: String(d.roomCode || code),
        content: String(d.content ?? ''),
        sizeBytes: Number(d.sizeBytes ?? 0),
        updatedByUid: String(d.updatedByUid || ''),
        updatedByZprn: String(d.updatedByZprn || ''),
        updatedByName: toFirstLastName(String(d.updatedByName || '')),
        updatedAt: toMillis(d.updatedAt, Date.now()),
      });
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('permission')) {
        return;
      }
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveRoomBoardFirestore(
  room: RoomState,
  uid: string,
  student: StudentRecord,
  content: string
): Promise<void> {
  const sizeBytes = new TextEncoder().encode(content).length;
  if (sizeBytes > room.maxTextBytes || content.length > room.maxTextBytes) {
    throw new Error(`Board text exceeds ${room.maxTextBytes} bytes.`);
  }

  const nextExpiresAt = Timestamp.fromMillis(Date.now() + room.inactivityTtlMs);
  const path = `rooms/${room.code}/board/main`;
  const isCleared = content.length === 0;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'rooms', room.code, 'board', 'main'), {
      roomCode: room.code,
      content,
      sizeBytes,
      updatedByUid: uid,
      updatedByZprn: student.zprn,
      updatedByName: normalizeActorName(student),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'rooms', room.code), {
      lastActivityAt: serverTimestamp(),
      expiresAt: nextExpiresAt,
    });
    addActivityToBatch(
      batch,
      room.code,
      uid,
      student,
      isCleared ? 'board_cleared' : 'board_saved',
      isCleared ? 'cleared board' : 'updated board'
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToRoomActivities(
  code: string,
  onActivities: (activities: RoomActivityItem[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `rooms/${code}/activities`;
  return onSnapshot(
    query(collection(db, 'rooms', code, 'activities'), orderBy('createdAt', 'desc'), limit(60)),
    (snap) => {
      const items: RoomActivityItem[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          roomCode: String(data.roomCode || code),
          actorUid: String(data.actorUid || ''),
          actorZprn: String(data.actorZprn || ''),
          actorName: toFirstLastName(String(data.actorName || '')),
          action: (data.action || 'connected') as RoomActivityAction,
          detail: String(data.detail || ''),
          createdAt: toMillis(data.createdAt, Date.now()),
        };
      });
      onActivities(items);
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('permission')) {
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeToUserSavedTexts(
  uid: string,
  onItems: (items: UserSavedText[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `users/${uid}/savedTexts`;
  return onSnapshot(
    query(collection(db, 'users', uid, 'savedTexts'), orderBy('createdAt', 'desc'), limit(50)),
    (snap) => {
      const items: UserSavedText[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          uid: String(data.uid || uid),
          roomCode: String(data.roomCode || ''),
          roomName: String(data.roomName || ''),
          content: String(data.content || ''),
          sizeBytes: Number(data.sizeBytes || 0),
          createdAt: toMillis(data.createdAt, Date.now()),
        };
      });
      onItems(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveUserTextFirestore(
  uid: string,
  room: RoomState,
  content: string
): Promise<void> {
  const sizeBytes = new TextEncoder().encode(content).length;
  if (sizeBytes < 1 || sizeBytes > room.maxTextBytes || content.length > room.maxTextBytes) {
    throw new Error(`Saved text must be between 1 and ${room.maxTextBytes} bytes.`);
  }

  const itemId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `saved_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const path = `users/${uid}/savedTexts/${itemId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'savedTexts', itemId), {
      id: itemId,
      uid,
      roomCode: room.code,
      roomName: room.name.slice(0, 60),
      content,
      sizeBytes,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteUserSavedTextFirestore(uid: string, itemId: string): Promise<void> {
  const path = `users/${uid}/savedTexts/${itemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'savedTexts', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createPersonalSavedTextFirestore(
  uid: string,
  title: string,
  content: string
): Promise<void> {
  const sizeBytes = new TextEncoder().encode(content).length;
  if (sizeBytes < 1 || sizeBytes > MAX_CLIP_BYTES || content.length > MAX_CLIP_BYTES) {
    throw new Error(`Note must be between 1 and ${MAX_CLIP_BYTES} bytes.`);
  }

  const itemId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `saved_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const cleanTitle = title.trim().slice(0, 60) || 'Personal note';
  const path = `users/${uid}/savedTexts/${itemId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'savedTexts', itemId), {
      id: itemId,
      uid,
      roomCode: '',
      roomName: cleanTitle,
      content,
      sizeBytes,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateUserSavedTextFirestore(
  uid: string,
  itemId: string,
  title: string,
  content: string
): Promise<{ roomName: string; content: string; sizeBytes: number }> {
  const sizeBytes = new TextEncoder().encode(content).length;
  if (sizeBytes < 1 || sizeBytes > MAX_CLIP_BYTES || content.length > MAX_CLIP_BYTES) {
    throw new Error(`Saved text must be between 1 and ${MAX_CLIP_BYTES} bytes.`);
  }

  const cleanTitle = title.trim().slice(0, 60) || 'Personal note';
  const path = `users/${uid}/savedTexts/${itemId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'savedTexts', itemId), {
      roomName: cleanTitle,
      content,
      sizeBytes,
    });
    return { roomName: cleanTitle, content, sizeBytes };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface UserPreferences {
  theme?: 'light' | 'dark';
  avatarId?: string;
}

const VALID_AVATAR_ID_REGEX = /^[a-z0-9-]{2,40}$/;

export async function loadUserPreferences(rawZprn: string): Promise<UserPreferences | null> {
  const zprn = rawZprn.trim().toUpperCase();
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) return null;
  const path = `userPreferences/${zprn}`;
  try {
    const snap = await getDoc(doc(db, 'userPreferences', zprn));
    if (!snap.exists()) return null;
    const data = snap.data();
    const result: UserPreferences = {};
    if (data.theme === 'light' || data.theme === 'dark') {
      result.theme = data.theme;
    }
    if (typeof data.avatarId === 'string' && VALID_AVATAR_ID_REGEX.test(data.avatarId)) {
      result.avatarId = data.avatarId;
    }
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserPreferences(
  uid: string,
  rawZprn: string,
  patch: UserPreferences
): Promise<void> {
  const zprn = rawZprn.trim().toUpperCase();
  if (!uid || !/^[A-Z0-9]{6,20}$/.test(zprn)) return;
  const payload: Record<string, unknown> = {
    zprn,
    ownerUid: uid,
    updatedAt: serverTimestamp(),
  };
  if (patch.theme === 'light' || patch.theme === 'dark') {
    payload.theme = patch.theme;
  }
  if (typeof patch.avatarId === 'string' && VALID_AVATAR_ID_REGEX.test(patch.avatarId)) {
    payload.avatarId = patch.avatarId;
  }
  if (!('theme' in payload) && !('avatarId' in payload)) return;

  const path = `userPreferences/${zprn}`;
  try {
    await setDoc(doc(db, 'userPreferences', zprn), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
