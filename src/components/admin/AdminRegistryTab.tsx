import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import readXlsxFile from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/src/components/ui/alert-dialog';
import { Alert, AlertDescription, AlertTitle } from '@/src/components/ui/alert';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/src/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/src/components/ui/dialog';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/src/components/ui/empty';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/src/components/ui/field';
import { Input } from '@/src/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/src/components/ui/input-group';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Spinner } from '@/src/components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';
import { adminLoadBundledStudentsExcel } from '../../api';
import {
  batchUpsertRegistryStudents,
  deleteRegistryStudent,
  fetchRegistryCountFromFirestore,
  fetchRegistryPageFromFirestore,
  fetchRegistryStudentByExactZprn,
  getActiveAdminGoogleEmail,
  upsertRegistryStudent,
} from '../../services/firestoreAdmin';
import type { StudentRegistryEntry } from '../../types';
import { formatDateTime } from './adminFormatters';

interface AdminRegistryTabProps {
  adminToken: string;
  googleAdminConnected: boolean;
  googleAuthBusy: boolean;
  onConnectGoogleAdmin: () => Promise<void>;
  onBanner: (kind: 'ok' | 'err', text: string) => void;
}

interface ParsedBatch {
  fileName: string;
  valid: StudentRegistryEntry[];
  duplicates: Array<{ row: number; zprn: string }>;
  invalid: Array<{ row: number; reason: string }>;
}

const EMPTY_FORM: StudentRegistryEntry = {
  zprn: '',
  firstName: '',
  middleName: '',
  surname: '',
  fullName: '',
  department: '',
  year: '',
};

function normKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function getCell(row: Record<string, unknown>, aliases: string[]): string {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const target = normKey(alias);
    for (const [k, v] of entries) {
      if (normKey(k) === target && v != null) {
        const text = String(v).trim();
        if (text) return text;
      }
    }
  }
  return '';
}

function splitFullName(fullName: string): {
  firstName: string;
  middleName: string;
  surname: string;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', middleName: '', surname: '' };
  if (parts.length === 1) return { firstName: parts[0], middleName: '', surname: '' };
  if (parts.length === 2) return { firstName: parts[0], middleName: '', surname: parts[1] };
  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    surname: parts[parts.length - 1],
  };
}

function parseRowsToBatch(fileName: string, rawRows: Array<Record<string, unknown>>): ParsedBatch {
  const seen = new Set<string>();
  const valid: StudentRegistryEntry[] = [];
  const duplicates: Array<{ row: number; zprn: string }> = [];
  const invalid: Array<{ row: number; reason: string }> = [];

  rawRows.forEach((row, index) => {
    const rowNum = index + 2; // 1-indexed + header row
    const rawZprn = getCell(row, ['zprn', 'prn', 'rollno', 'rollnumber', 'studentid', 'id']);
    const zprn = rawZprn.toUpperCase().replace(/[^A-Z0-9]/g, '');

    if (!zprn) {
      invalid.push({ row: rowNum, reason: 'Missing ZPRN' });
      return;
    }
    if (!/^[A-Z0-9]{6,20}$/.test(zprn)) {
      invalid.push({ row: rowNum, reason: `Invalid ZPRN "${rawZprn}" (must be 6–20 letters/digits)` });
      return;
    }
    if (seen.has(zprn)) {
      duplicates.push({ row: rowNum, zprn });
      return;
    }

    let firstName = getCell(row, ['firstname', 'first', 'fname']);
    let middleName = getCell(row, [
      'middlename',
      'middle',
      'mname',
      'fathername',
      'fathermiddlename',
    ]);
    let surname = getCell(row, ['surname', 'lastname', 'last', 'lname']);
    const rawFullName = getCell(row, [
      'fullname',
      'fullnameasinpdf',
      'name',
      'studentname',
    ]);

    if (!firstName && rawFullName) {
      const split = splitFullName(rawFullName);
      firstName = split.firstName;
      middleName = middleName || split.middleName;
      surname = surname || split.surname;
    }

    const fullName =
      rawFullName ||
      [firstName, middleName, surname].filter(Boolean).join(' ').replace(/\s+/g, ' ');
    const department = getCell(row, ['department', 'dept', 'branch', 'program', 'course']);
    const year = getCell(row, ['year', 'academicyear', 'class', 'semester', 'batch']);

    if (!firstName || fullName.length < 2) {
      invalid.push({ row: rowNum, reason: `${zprn}: Missing student name` });
      return;
    }
    if (!department) {
      invalid.push({ row: rowNum, reason: `${zprn}: Missing department / branch` });
      return;
    }
    if (!year) {
      invalid.push({ row: rowNum, reason: `${zprn}: Missing year / class` });
      return;
    }

    seen.add(zprn);
    valid.push({
      zprn: zprn.slice(0, 20),
      firstName: firstName.slice(0, 40),
      middleName: middleName.slice(0, 40),
      surname: surname.slice(0, 40),
      fullName: fullName.slice(0, 100),
      department: department.slice(0, 80),
      year: year.slice(0, 40),
    });
  });

  return { fileName, valid, duplicates, invalid };
}

export function AdminRegistryTab({
  adminToken,
  googleAdminConnected,
  googleAuthBusy,
  onConnectGoogleAdmin,
  onBanner,
}: AdminRegistryTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [totalCount, setTotalCount] = useState<number>(0);
  const [items, setItems] = useState<StudentRegistryEntry[]>([]);
  const [lastCursor, setLastCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchResult, setSearchResult] = useState<StudentRegistryEntry | 'not-found' | null>(null);

  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parsedBatch, setParsedBatch] = useState<ParsedBatch | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });

  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<'add' | 'edit'>('add');
  const [formDraft, setFormDraft] = useState<StudentRegistryEntry>(EMPTY_FORM);
  const [formBusy, setFormBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<StudentRegistryEntry | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadInitial = useCallback(async () => {
    if (!googleAdminConnected) return;
    setLoadingList(true);
    setSearchResult(null);
    try {
      const [count, page] = await Promise.all([
        fetchRegistryCountFromFirestore(),
        fetchRegistryPageFromFirestore({ pageSize: 30, cursor: null }),
      ]);
      setTotalCount(count);
      setItems(page.items);
      setLastCursor(page.lastCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      onBanner(
        'err',
        err instanceof Error
          ? err.message
          : 'Could not load studentRegistry from Firestore. Make sure the updated firestore.rules are pasted in Firebase Console.'
      );
    } finally {
      setLoadingList(false);
    }
  }, [googleAdminConnected, onBanner]);

  useEffect(() => {
    if (googleAdminConnected) {
      void loadInitial();
    }
  }, [googleAdminConnected, loadInitial]);

  async function handleLoadMore() {
    if (!lastCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchRegistryPageFromFirestore({ pageSize: 30, cursor: lastCursor });
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.zprn));
        return [...prev, ...page.items.filter((x) => !seen.has(x.zprn))];
      });
      setLastCursor(page.lastCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Failed to load more students.');
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = searchInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) {
      setSearchResult(null);
      return;
    }
    setSearchBusy(true);
    try {
      const found = await fetchRegistryStudentByExactZprn(cleaned);
      setSearchResult(found ?? 'not-found');
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearchBusy(false);
    }
  }

  function gridToObjects(grid: unknown[][]): Array<Record<string, unknown>> {
    if (grid.length === 0) return [];
    const headers = grid[0].map((h) => (h == null ? '' : String(h).trim()));
    const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
    const result: Array<Record<string, unknown>> = [];
    for (let r = 1; r < grid.length; r += 1) {
      const row = grid[r];
      const obj: Record<string, unknown> = {};
      let hasValue = false;
      for (let c = 0; c < headers.length; c += 1) {
        const key = headers[c];
        if (!key || forbidden.has(key)) continue;
        const val = row[c] ?? '';
        if (val !== '') hasValue = true;
        obj[key] = val instanceof Date ? val.toISOString() : val;
      }
      if (hasValue) result.push(obj);
    }
    return result;
  }

  function parseCsvText(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let inQuotes = false;
    const clean = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < clean.length; i += 1) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"' && clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && clean[i + 1] === '\n') i += 1;
        row.push(cell);
        if (row.some((v) => v.trim().length > 0)) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    row.push(cell);
    if (row.some((v) => v.trim().length > 0)) rows.push(row);
    return rows;
  }

  async function processFile(file: File) {
    setParsing(true);
    setParsedBatch(null);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json')) {
        const text = await file.text();
        const json = JSON.parse(text);
        if (!Array.isArray(json)) {
          throw new Error('JSON file must contain an array of student objects.');
        }
        setParsedBatch(parseRowsToBatch(file.name, json as Array<Record<string, unknown>>));
      } else if (lower.endsWith('.xlsx')) {
        const sheets = await readXlsxFile(file);
        const firstSheet = sheets[0];
        if (!firstSheet || firstSheet.data.length === 0) {
          throw new Error('No student rows were found in the first sheet.');
        }
        const rows = gridToObjects(firstSheet.data as unknown[][]);
        if (rows.length === 0) {
          throw new Error('No student rows were found in the first sheet.');
        }
        setParsedBatch(parseRowsToBatch(file.name, rows));
      } else if (lower.endsWith('.csv')) {
        const text = await file.text();
        const rows = gridToObjects(parseCsvText(text));
        if (rows.length === 0) {
          throw new Error('No student rows were found in the CSV file.');
        }
        setParsedBatch(parseRowsToBatch(file.name, rows));
      } else if (lower.endsWith('.xls')) {
        throw new Error('Legacy .xls format is not supported for security reasons. Please save the file as .xlsx or .csv and upload again.');
      } else {
        throw new Error('Unsupported file format. Please upload .xlsx, .csv, or .json.');
      }
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Could not parse uploaded file.');
    } finally {
      setParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleLoadBundledExcel() {
    setParsing(true);
    setParsedBatch(null);
    try {
      const res = await adminLoadBundledStudentsExcel(adminToken);
      if (!Array.isArray(res.rows) || res.rows.length === 0) {
        throw new Error('No student rows found in students_final_list.xlsx.');
      }
      setParsedBatch(parseRowsToBatch(res.fileName, res.rows));
    } catch (err) {
      onBanner(
        'err',
        err instanceof Error ? err.message : 'Could not load students_final_list.xlsx.'
      );
    } finally {
      setParsing(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  }

  async function handleCommitUpload() {
    if (!parsedBatch || parsedBatch.valid.length === 0 || uploading) return;
    setUploading(true);
    setUploadProgress({ done: 0, total: parsedBatch.valid.length });
    try {
      const result = await batchUpsertRegistryStudents(parsedBatch.valid, (done, total) => {
        setUploadProgress({ done, total });
      });
      onBanner(
        'ok',
        `Uploaded ${result.written.toLocaleString()} student${result.written === 1 ? '' : 's'} to Firestore from ${parsedBatch.fileName}.`
      );
      setParsedBatch(null);
      await loadInitial();
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Bulk upload failed.');
    } finally {
      setUploading(false);
    }
  }

  function handleDownloadTemplate() {
    const sheetData = [
      [
        { value: 'ZPRN', fontWeight: 'bold' as const },
        { value: 'First Name', fontWeight: 'bold' as const },
        { value: 'Middle Name', fontWeight: 'bold' as const },
        { value: 'Surname', fontWeight: 'bold' as const },
        { value: 'Department', fontWeight: 'bold' as const },
        { value: 'Year', fontWeight: 'bold' as const },
      ],
      [
        { value: '124BT10001' },
        { value: 'Aarav' },
        { value: 'Rajesh' },
        { value: 'Patil' },
        { value: 'COMPUTER' },
        { value: '2nd Year (S.Y. B.Tech)' },
      ],
      [
        { value: '124BT10002' },
        { value: 'Meera' },
        { value: '' },
        { value: 'Kulkarni' },
        { value: 'IT' },
        { value: '3rd Year (T.Y. B.Tech)' },
      ],
    ];
    void writeXlsxFile(sheetData, { sheet: 'Students' }).toFile('quickclip-students-template.xlsx');
  }

  function handleExportLoadedExcel() {
    const sheetData = [
      [
        { value: 'ZPRN', fontWeight: 'bold' as const },
        { value: 'First Name', fontWeight: 'bold' as const },
        { value: 'Middle Name', fontWeight: 'bold' as const },
        { value: 'Surname', fontWeight: 'bold' as const },
        { value: 'Full Name', fontWeight: 'bold' as const },
        { value: 'Department', fontWeight: 'bold' as const },
        { value: 'Year', fontWeight: 'bold' as const },
      ],
      ...items.map((s) => [
        { value: s.zprn },
        { value: s.firstName },
        { value: s.middleName },
        { value: s.surname },
        { value: s.fullName },
        { value: s.department },
        { value: s.year },
      ]),
    ];
    void writeXlsxFile(sheetData, { sheet: 'Registry' }).toFile('quickclip-student-registry.xlsx');
  }

  function openAddDialog() {
    setFormMode('add');
    setFormDraft(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEditDialog(entry: StudentRegistryEntry) {
    setFormMode('edit');
    setFormDraft({ ...entry });
    setFormOpen(true);
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setFormBusy(true);
    try {
      const fullName = [formDraft.firstName, formDraft.middleName, formDraft.surname]
        .map((p) => p.trim())
        .filter(Boolean)
        .join(' ');
      const saved = await upsertRegistryStudent({
        ...formDraft,
        fullName,
      });
      onBanner(
        'ok',
        formMode === 'add'
          ? `Added ${saved.zprn} (${saved.fullName}) to Firestore registry.`
          : `Updated ${saved.zprn} (${saved.fullName}).`
      );
      setFormOpen(false);
      if (searchResult && searchResult !== 'not-found' && searchResult.zprn === saved.zprn) {
        setSearchResult(saved);
      }
      await loadInitial();
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Could not save student.');
    } finally {
      setFormBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await deleteRegistryStudent(deleteTarget.zprn);
      onBanner('ok', `Removed ${deleteTarget.zprn} from Firestore registry.`);
      if (searchResult && searchResult !== 'not-found' && searchResult.zprn === deleteTarget.zprn) {
        setSearchResult(null);
      }
      setDeleteTarget(null);
      await loadInitial();
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Failed to delete student.');
    } finally {
      setDeleteBusy(false);
    }
  }

  const displayedRows = useMemo(() => {
    if (searchResult === 'not-found') return [];
    if (searchResult) return [searchResult];
    return items;
  }, [items, searchResult]);

  if (!googleAdminConnected) {
    return (
      <Card>
        <CardContent className="pt-6">
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Database aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Connect Google admin access</EmptyTitle>
              <EmptyDescription>
                Sign in with <span className="font-medium text-foreground">{getActiveAdminGoogleEmail()}</span> to bulk upload Excel student lists and manage the Firestore registry.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={onConnectGoogleAdmin} disabled={googleAuthBusy}>
                {googleAuthBusy && <Spinner aria-hidden="true" />}
                <span>{googleAuthBusy ? 'Connecting…' : 'Connect Google admin'}</span>
              </Button>
            </EmptyContent>
          </Empty>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Bulk Upload Card */}
      <Card>
        <CardHeader>
          <CardTitle>Bulk upload students (Excel)</CardTitle>
          <CardDescription>
            Upload an Excel file (.xlsx), CSV, or JSON roster. Existing ZPRNs are updated cleanly in batches of 400.
          </CardDescription>
          <CardAction>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleLoadBundledExcel}
                disabled={parsing || uploading}
              >
                {parsing ? (
                  <Spinner aria-hidden="true" />
                ) : (
                  <FileSpreadsheet data-icon="inline-start" aria-hidden="true" />
                )}
                <span>Load students_final_list.xlsx</span>
              </Button>
              <Button variant="outline" size="sm" onClick={handleDownloadTemplate}>
                <Download data-icon="inline-start" aria-hidden="true" />
                <span>Template (.xlsx)</span>
              </Button>
            </div>
          </CardAction>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => !parsing && !uploading && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center transition-colors ${
              dragging
                ? 'border-primary bg-primary/5'
                : 'border-border bg-muted/30 hover:bg-muted/50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void processFile(file);
              }}
            />
            {parsing ? (
              <Spinner className="size-6 text-primary" aria-hidden="true" />
            ) : (
              <FileSpreadsheet className="size-7 text-primary" aria-hidden="true" />
            )}
            <div className="flex flex-col gap-0.5">
              <p className="text-sm font-medium text-foreground">
                {parsing
                  ? 'Reading spreadsheet…'
                  : 'Drop your Excel file here or click to browse'}
              </p>
              <p className="text-xs text-muted-foreground">
                Columns: ZPRN, First Name, Middle Name, Surname, Department, Year (.xlsx, .csv, .json)
              </p>
            </div>
          </div>

          {parsedBatch && (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {parsedBatch.fileName}
                  </span>
                  <Badge variant="positive">{parsedBatch.valid.length.toLocaleString()} valid</Badge>
                  {parsedBatch.duplicates.length > 0 && (
                    <Badge variant="warning">
                      {parsedBatch.duplicates.length} duplicate{parsedBatch.duplicates.length === 1 ? '' : 's'} skipped
                    </Badge>
                  )}
                  {parsedBatch.invalid.length > 0 && (
                    <Badge variant="destructive">
                      {parsedBatch.invalid.length} invalid
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setParsedBatch(null)}
                    disabled={uploading}
                  >
                    <X data-icon="inline-start" aria-hidden="true" />
                    <span>Cancel</span>
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleCommitUpload}
                    disabled={uploading || parsedBatch.valid.length === 0}
                  >
                    {uploading ? (
                      <Spinner aria-hidden="true" />
                    ) : (
                      <Upload data-icon="inline-start" aria-hidden="true" />
                    )}
                    <span>
                      {uploading
                        ? `Uploading ${uploadProgress.done}/${uploadProgress.total}…`
                        : `Upload ${parsedBatch.valid.length.toLocaleString()} students`}
                    </span>
                  </Button>
                </div>
              </div>

              {uploading && uploadProgress.total > 0 && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((uploadProgress.done / uploadProgress.total) * 100))}%`,
                    }}
                  />
                </div>
              )}

              {parsedBatch.invalid.length > 0 && (
                <Alert variant="destructive">
                  <AlertTitle>Some rows were skipped</AlertTitle>
                  <AlertDescription className="flex flex-col gap-1 text-xs">
                    {parsedBatch.invalid.slice(0, 5).map((err) => (
                      <span key={`${err.row}-${err.reason}`}>
                        Row {err.row}: {err.reason}
                      </span>
                    ))}
                    {parsedBatch.invalid.length > 5 && (
                      <span>…and {parsedBatch.invalid.length - 5} more invalid row(s).</span>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {parsedBatch.valid.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>ZPRN</TableHead>
                        <TableHead>Full name</TableHead>
                        <TableHead>Department</TableHead>
                        <TableHead>Year</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {parsedBatch.valid.slice(0, 8).map((s) => (
                        <TableRow key={s.zprn}>
                          <TableCell className="font-mono text-xs font-medium text-primary">
                            {s.zprn}
                          </TableCell>
                          <TableCell className="text-xs">{s.fullName}</TableCell>
                          <TableCell className="text-xs">{s.department}</TableCell>
                          <TableCell className="text-xs">{s.year}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {parsedBatch.valid.length > 8 && (
                <p className="text-xs text-muted-foreground">
                  Showing first 8 of {parsedBatch.valid.length.toLocaleString()} valid rows ready to upload.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Registry Directory Card */}
      <Card>
        <CardHeader>
          <CardTitle>Firestore student registry</CardTitle>
          <CardDescription>
            {totalCount.toLocaleString()} student record{totalCount === 1 ? '' : 's'} stored in{' '}
            <span className="font-mono text-[11px]">studentRegistry</span>.
          </CardDescription>
          <CardAction>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleExportLoadedExcel} disabled={items.length === 0}>
                <Download data-icon="inline-start" aria-hidden="true" />
                <span>Export</span>
              </Button>
              <Button variant="outline" size="sm" onClick={loadInitial} disabled={loadingList}>
                <RefreshCw
                  data-icon="inline-start"
                  className={loadingList ? 'animate-spin' : undefined}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </Button>
              <Button size="sm" onClick={openAddDialog}>
                <Plus data-icon="inline-start" aria-hidden="true" />
                <span>Add student</span>
              </Button>
            </div>
          </CardAction>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2">
            <InputGroup className="max-w-sm flex-1">
              <InputGroupAddon>
                <Search className="size-4 text-muted-foreground" aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Search exact ZPRN (e.g. 124BT11238)"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  if (!e.target.value.trim()) setSearchResult(null);
                }}
              />
            </InputGroup>
            <Button type="submit" variant="secondary" size="sm" disabled={searchBusy}>
              {searchBusy && <Spinner aria-hidden="true" />}
              <span>Find</span>
            </Button>
            {searchResult && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearchInput('');
                  setSearchResult(null);
                }}
              >
                Clear
              </Button>
            )}
          </form>

          {loadingList ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
            </div>
          ) : searchResult === 'not-found' ? (
            <Empty className="py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Search aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>ZPRN not found</EmptyTitle>
                <EmptyDescription>
                  No record matches <span className="font-mono text-foreground">{searchInput.trim().toUpperCase()}</span> in Firestore yet.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : displayedRows.length === 0 ? (
            <Empty className="py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CheckCircle2 aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No students uploaded yet</EmptyTitle>
                <EmptyDescription>
                  Drop your Excel sheet or students.json file above to populate the Firestore registry.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ZPRN</TableHead>
                    <TableHead>Full name</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Year</TableHead>
                    <TableHead>Updated</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {displayedRows.map((entry) => (
                    <TableRow key={entry.zprn}>
                      <TableCell className="font-mono text-xs font-medium text-primary">
                        {entry.zprn}
                      </TableCell>
                      <TableCell className="text-xs font-medium text-foreground">
                        {entry.fullName}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {entry.department}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {entry.year}
                      </TableCell>
                      <TableCell className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {entry.updatedAt ? formatDateTime(entry.updatedAt) : '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Edit ${entry.zprn}`}
                            onClick={() => openEditDialog(entry)}
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Delete ${entry.zprn}`}
                            onClick={() => setDeleteTarget(entry)}
                          >
                            <Trash2 className="size-3.5 text-destructive" aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>

        {!searchResult && hasMore && (
          <CardFooter className="justify-between">
            <span className="text-xs text-muted-foreground">
              Showing {items.length.toLocaleString()} of {totalCount.toLocaleString()}
            </span>
            <Button variant="outline" size="sm" onClick={handleLoadMore} disabled={loadingMore}>
              {loadingMore && <Spinner aria-hidden="true" />}
              <span>{loadingMore ? 'Loading…' : 'Load more'}</span>
            </Button>
          </CardFooter>
        )}
      </Card>

      {/* Add / Edit Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {formMode === 'add' ? 'Add student to registry' : `Edit ${formDraft.zprn}`}
            </DialogTitle>
            <DialogDescription>
              Saved directly to Firestore under <span className="font-mono">studentRegistry</span>.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleFormSubmit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="reg-zprn">ZPRN</FieldLabel>
                <Input
                  id="reg-zprn"
                  value={formDraft.zprn}
                  disabled={formMode === 'edit'}
                  onChange={(e) =>
                    setFormDraft((prev) => ({
                      ...prev,
                      zprn: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                    }))
                  }
                  placeholder="124BT11238"
                  required
                />
                <FieldDescription>6–20 uppercase letters or digits.</FieldDescription>
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="reg-first">First name</FieldLabel>
                  <Input
                    id="reg-first"
                    value={formDraft.firstName}
                    onChange={(e) =>
                      setFormDraft((prev) => ({ ...prev, firstName: e.target.value }))
                    }
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="reg-middle">Middle name</FieldLabel>
                  <Input
                    id="reg-middle"
                    value={formDraft.middleName}
                    onChange={(e) =>
                      setFormDraft((prev) => ({ ...prev, middleName: e.target.value }))
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="reg-surname">Surname</FieldLabel>
                  <Input
                    id="reg-surname"
                    value={formDraft.surname}
                    onChange={(e) =>
                      setFormDraft((prev) => ({ ...prev, surname: e.target.value }))
                    }
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="reg-dept">Department / Branch</FieldLabel>
                  <Input
                    id="reg-dept"
                    value={formDraft.department}
                    onChange={(e) =>
                      setFormDraft((prev) => ({ ...prev, department: e.target.value }))
                    }
                    placeholder="COMPUTER"
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="reg-year">Year</FieldLabel>
                  <Input
                    id="reg-year"
                    value={formDraft.year}
                    onChange={(e) =>
                      setFormDraft((prev) => ({ ...prev, year: e.target.value }))
                    }
                    placeholder="3rd Year (T.Y. B.Tech)"
                    required
                  />
                </Field>
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={formBusy}>
                {formBusy && <Spinner aria-hidden="true" />}
                <span>{formMode === 'add' ? 'Add student' : 'Save changes'}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirm */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {deleteTarget?.zprn}?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes <strong>{deleteTarget?.fullName}</strong> from the Firestore student registry. You can re-add them anytime via Excel upload or the Add button.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDelete} disabled={deleteBusy}>
              {deleteBusy ? 'Removing…' : 'Remove student'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
