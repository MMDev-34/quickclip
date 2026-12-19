import type { StudentRecord } from './types';

// Toggle to false to re-enable email OTP verification, registration, and 6-digit PIN login.
export const DIRECT_ZPRN_LOGIN_ENABLED = true;

const DIRECT_STUDENT_KEY_PREFIX = 'quickclip-direct-student:';

export function saveDirectSessionStudent(uid: string, student: StudentRecord): void {
  try {
    localStorage.setItem(`${DIRECT_STUDENT_KEY_PREFIX}${uid}`, JSON.stringify(student));
  } catch {
    // ignore storage failures
  }
}

export function loadDirectSessionStudent(uid: string): StudentRecord | null {
  try {
    const raw = localStorage.getItem(`${DIRECT_STUDENT_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudentRecord>;
    if (!parsed?.zprn || !parsed?.fullName) return null;
    return {
      zprn: String(parsed.zprn),
      firstName: parsed.firstName ? String(parsed.firstName) : undefined,
      middleName: typeof parsed.middleName === 'string' ? parsed.middleName : undefined,
      surname: parsed.surname ? String(parsed.surname) : undefined,
      fullName: String(parsed.fullName),
      department: String(parsed.department || 'Student'),
      year: String(parsed.year || 'Student'),
      ...(typeof parsed.email === 'string' && parsed.email.trim()
        ? { email: parsed.email.trim() }
        : {}),
    };
  } catch {
    return null;
  }
}

export function clearDirectSessionStudent(uid: string): void {
  try {
    localStorage.removeItem(`${DIRECT_STUDENT_KEY_PREFIX}${uid}`);
  } catch {
    // ignore
  }
}
