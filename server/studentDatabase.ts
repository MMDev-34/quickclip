import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StudentRecord } from '../src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STUDENTS_JSON_PATH = path.resolve(__dirname, 'students.json');

export interface InternalStudentRecord extends StudentRecord {
  middleName: string;
}

function loadRawStudents(): Array<Partial<InternalStudentRecord>> {
  const b64 = process.env.STUDENTS_JSON_BASE64?.trim();
  if (b64) {
    try {
      const decoded = Buffer.from(b64, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      if (Array.isArray(parsed)) return parsed as Array<Partial<InternalStudentRecord>>;
    } catch (err) {
      console.error('Failed to parse STUDENTS_JSON_BASE64:', err);
    }
  }

  const targetPath = process.env.STUDENTS_JSON_PATH?.trim()
    ? path.resolve(process.env.STUDENTS_JSON_PATH.trim())
    : DEFAULT_STUDENTS_JSON_PATH;

  if (fs.existsSync(targetPath)) {
    const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    if (Array.isArray(parsed)) return parsed as Array<Partial<InternalStudentRecord>>;
  }

  console.warn(
    `Student registry file not found at ${targetPath}. Set STUDENTS_JSON_BASE64 or provide server/students.json.`
  );
  return [];
}

const parsedStudents = loadRawStudents();

const COLLEGE_STUDENTS: ReadonlyArray<InternalStudentRecord> = parsedStudents.map((student) => ({
  zprn: String(student.zprn ?? '').trim().toUpperCase(),
  firstName: String(student.firstName ?? '').trim(),
  surname: String(student.surname ?? '').trim(),
  middleName: String(student.middleName ?? '').trim(),
  fullName: String(student.fullName ?? '').trim(),
  department: String(student.department ?? '').trim(),
  year: String(student.year ?? '').trim(),
}));

const STUDENT_MAP = new Map<string, InternalStudentRecord>(
  COLLEGE_STUDENTS.map((student) => [student.zprn, student])
);

export function isStudentRegistryLoaded(): boolean {
  return STUDENT_MAP.size > 0;
}

export function normalizeZprn(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function findInternalStudentByZprn(rawZprn: string): InternalStudentRecord | null {
  const normalized = normalizeZprn(rawZprn);
  if (!normalized || normalized.length < 6 || normalized.length > 20) {
    return null;
  }
  const found = STUDENT_MAP.get(normalized);
  return found ? { ...found } : null;
}

export function formatFullNameWithMiddle(record: InternalStudentRecord): string {
  const first = (record.firstName ?? '').trim();
  const middle = (record.middleName ?? '').trim();
  const surname = (record.surname ?? '').trim();
  const parts = [first, middle, surname].filter(Boolean);
  if (parts.length > 0) {
    return parts.join(' ').slice(0, 80);
  }
  return record.fullName.trim().slice(0, 80);
}

export function toPublicStudent(record: InternalStudentRecord): StudentRecord {
  return {
    zprn: record.zprn,
    firstName: record.firstName,
    surname: record.surname,
    fullName: record.fullName,
    department: record.department,
    year: record.year,
  };
}

export function findStudentByZprn(rawZprn: string): StudentRecord | null {
  const found = findInternalStudentByZprn(rawZprn);
  return found ? toPublicStudent(found) : null;
}

function getRegistryWritePath(): string {
  return process.env.STUDENTS_JSON_PATH?.trim()
    ? path.resolve(process.env.STUDENTS_JSON_PATH.trim())
    : DEFAULT_STUDENTS_JSON_PATH;
}

function persistStudentMap(): void {
  const targetPath = getRegistryWritePath();
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const list = Array.from(STUDENT_MAP.values()).map((s) => ({
    zprn: s.zprn,
    firstName: s.firstName || '',
    surname: s.surname || '',
    middleName: s.middleName || '',
    fullName: s.fullName,
    department: s.department,
    year: s.year,
  }));
  const tmpPath = `${targetPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(list), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

export function getStudentRegistryCount(): number {
  return STUDENT_MAP.size;
}

export function listAllStudents(): InternalStudentRecord[] {
  return Array.from(STUDENT_MAP.values()).map((s) => ({ ...s }));
}

export function getRegistryDepartmentCounts(): Array<{ department: string; count: number }> {
  const counts = new Map<string, number>();
  for (const s of STUDENT_MAP.values()) {
    const dept = s.department || 'Other';
    counts.set(dept, (counts.get(dept) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([department, count]) => ({ department, count }))
    .sort((a, b) => b.count - a.count || a.department.localeCompare(b.department));
}

export function addStudentToRegistry(input: {
  zprn: string;
  firstName: string;
  middleName?: string;
  surname: string;
  department: string;
  year: string;
}): InternalStudentRecord {
  const zprn = normalizeZprn(input.zprn);
  if (!/^[A-Z0-9]{6,20}$/.test(zprn)) {
    throw new Error('ZPRN must be 6–20 uppercase letters or numbers.');
  }
  if (STUDENT_MAP.has(zprn)) {
    throw new Error(`ZPRN ${zprn} already exists in the student registry.`);
  }

  const firstName = input.firstName.trim().slice(0, 40);
  const middleName = (input.middleName ?? '').trim().slice(0, 40);
  const surname = input.surname.trim().slice(0, 40);
  const department = input.department.trim().slice(0, 80);
  const year = input.year.trim().slice(0, 40);

  if (firstName.length < 1 || surname.length < 1) {
    throw new Error('First name and surname are required.');
  }
  if (department.length < 2 || year.length < 2) {
    throw new Error('Department and year are required.');
  }

  const fullName = `${firstName} ${surname}`.trim().slice(0, 80);
  const record: InternalStudentRecord = {
    zprn,
    firstName,
    middleName,
    surname,
    fullName,
    department,
    year,
  };

  STUDENT_MAP.set(zprn, record);
  persistStudentMap();
  return { ...record };
}

export function removeStudentFromRegistry(rawZprn: string): InternalStudentRecord | null {
  const zprn = normalizeZprn(rawZprn);
  const existing = STUDENT_MAP.get(zprn);
  if (!existing) {
    return null;
  }
  STUDENT_MAP.delete(zprn);
  persistStudentMap();
  return { ...existing };
}

export function updateStudentInRegistry(
  rawZprn: string,
  updates: {
    firstName?: string;
    middleName?: string;
    surname?: string;
    department?: string;
    year?: string;
  }
): { previous: InternalStudentRecord; updated: InternalStudentRecord } {
  const zprn = normalizeZprn(rawZprn);
  const existing = STUDENT_MAP.get(zprn);
  if (!existing) {
    throw new Error(`Student ${zprn} not found in the registry.`);
  }

  const previous = { ...existing };

  const firstName =
    typeof updates.firstName === 'string'
      ? updates.firstName.trim().slice(0, 40)
      : existing.firstName || '';
  const middleName =
    typeof updates.middleName === 'string'
      ? updates.middleName.trim().slice(0, 40)
      : existing.middleName || '';
  const surname =
    typeof updates.surname === 'string'
      ? updates.surname.trim().slice(0, 40)
      : existing.surname || '';
  const department =
    typeof updates.department === 'string'
      ? updates.department.trim().slice(0, 80)
      : existing.department || '';
  const year =
    typeof updates.year === 'string'
      ? updates.year.trim().slice(0, 40)
      : existing.year || '';

  if (firstName.length < 1 || surname.length < 1) {
    throw new Error('First name and surname are required.');
  }
  if (department.length < 2 || year.length < 2) {
    throw new Error('Branch (department) and year are required.');
  }

  const fullName = `${firstName} ${surname}`.trim().slice(0, 80);
  const updated: InternalStudentRecord = {
    zprn: existing.zprn,
    firstName,
    middleName,
    surname,
    fullName,
    department,
    year,
  };

  STUDENT_MAP.set(zprn, updated);
  persistStudentMap();
  return { previous, updated: { ...updated } };
}


