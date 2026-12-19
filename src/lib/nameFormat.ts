import type { StudentRecord } from '../types';

/**
 * Collapses a multi-part name down to "First Last" by removing middle names.
 */
export function toFirstLastName(raw: string): string {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 2) {
    return parts.join(' ');
  }
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

/**
 * Returns "First Last" for display everywhere across QuickClip except Profile.
 */
export function getStudentShortName(
  student: Pick<StudentRecord, 'firstName' | 'surname' | 'fullName'>
): string {
  const first = student.firstName?.trim() || '';
  const surname = student.surname?.trim() || '';
  if (first && surname) {
    return `${first} ${surname}`;
  }
  return toFirstLastName(student.fullName || first || surname);
}

/**
 * Returns the complete "First Middle Last" name (used exclusively in Profile).
 */
export function getStudentFullName(
  student: Pick<StudentRecord, 'firstName' | 'middleName' | 'surname' | 'fullName'>
): string {
  const first = student.firstName?.trim() || '';
  const middle = student.middleName?.trim() || '';
  const surname = student.surname?.trim() || '';
  const composed = [first, middle, surname].filter(Boolean).join(' ');
  if (first && middle && surname) {
    return composed;
  }
  return student.fullName.trim() || composed;
}
