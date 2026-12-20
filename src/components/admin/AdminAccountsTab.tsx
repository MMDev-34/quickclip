import { useMemo, useState, type FormEvent } from 'react';
import {
  BadgeCheck,
  Ban,
  Mail,
  Pencil,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  Users,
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
import { Avatar, AvatarFallback } from '@/src/components/ui/avatar';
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
import { ToggleGroup, ToggleGroupItem } from '@/src/components/ui/toggle-group';
import { ADMIN_GOOGLE_EMAIL } from '../../services/firestoreAdmin';
import type { AdminRegisteredAccount } from '../../types';
import { formatDateTime, getInitials, type AccountFilter } from './adminFormatters';

interface AdminAccountsTabProps {
  googleAdminConnected: boolean;
  googleAuthBusy: boolean;
  loadingAccounts: boolean;
  accounts: AdminRegisteredAccount[];
  studentFilter: AccountFilter;
  studentSearch: string;
  rowBusyZprn: string | null;
  onConnectGoogleAdmin: () => Promise<void>;
  onReloadAccounts: () => Promise<void>;
  onFilterChange: (filter: AccountFilter) => void;
  onSearchChange: (search: string) => void;
  onUpdateAccount: (
    account: AdminRegisteredAccount,
    payload: {
      fullName: string;
      firstName: string;
      middleName: string;
      surname: string;
      department: string;
      year: string;
    }
  ) => Promise<boolean>;
  onBanAccount: (zprn: string, reason: string) => Promise<boolean>;
  onUnbanAccount: (zprn: string) => Promise<void>;
  onDeleteAccount: (account: AdminRegisteredAccount) => Promise<boolean>;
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

export function AdminAccountsTab({
  googleAdminConnected,
  googleAuthBusy,
  loadingAccounts,
  accounts,
  studentFilter,
  studentSearch,
  rowBusyZprn,
  onConnectGoogleAdmin,
  onReloadAccounts,
  onFilterChange,
  onSearchChange,
  onUpdateAccount,
  onBanAccount,
  onUnbanAccount,
  onDeleteAccount,
}: AdminAccountsTabProps) {
  // Edit dialog state
  const [editTarget, setEditTarget] = useState<AdminRegisteredAccount | null>(null);
  const [editFirst, setEditFirst] = useState('');
  const [editMiddle, setEditMiddle] = useState('');
  const [editSurname, setEditSurname] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editYear, setEditYear] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Ban dialog state
  const [banTarget, setBanTarget] = useState<AdminRegisteredAccount | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banning, setBanning] = useState(false);

  // Delete AlertDialog state
  const [deleteTarget, setDeleteTarget] = useState<AdminRegisteredAccount | null>(null);

  const counts = useMemo(() => {
    let active = 0;
    let verified = 0;
    let banned = 0;
    for (const acc of accounts) {
      if (acc.banned) banned += 1;
      else active += 1;
      if (acc.emailVerified) verified += 1;
    }
    return { all: accounts.length, active, verified, banned };
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (studentFilter === 'active' && acc.banned) return false;
      if (studentFilter === 'banned' && !acc.banned) return false;
      if (studentFilter === 'verified' && !acc.emailVerified) return false;
      if (!q) return true;
      return (
        acc.email.toLowerCase().includes(q) ||
        acc.zprn.toLowerCase().includes(q) ||
        acc.fullName.toLowerCase().includes(q) ||
        acc.department.toLowerCase().includes(q) ||
        acc.year.toLowerCase().includes(q)
      );
    });
  }, [accounts, studentFilter, studentSearch]);

  function openEditDialog(acc: AdminRegisteredAccount) {
    const fallback = splitFullName(acc.fullName);
    setEditTarget(acc);
    setEditFirst(acc.firstName || fallback.firstName);
    setEditMiddle(acc.middleName || fallback.middleName);
    setEditSurname(acc.surname || fallback.surname);
    setEditDept(acc.department);
    setEditYear(acc.year);
  }

  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    const first = editFirst.trim();
    const middle = editMiddle.trim();
    const surname = editSurname.trim();
    const fullName = [first, middle, surname].filter(Boolean).join(' ').trim();
    if (!fullName) return;

    setSavingEdit(true);
    try {
      const ok = await onUpdateAccount(editTarget, {
        fullName,
        firstName: first,
        middleName: middle,
        surname,
        department: editDept.trim(),
        year: editYear.trim(),
      });
      if (ok) setEditTarget(null);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleBanSubmit(e: FormEvent) {
    e.preventDefault();
    if (!banTarget) return;
    setBanning(true);
    try {
      const ok = await onBanAccount(banTarget.zprn, banReason);
      if (ok) {
        setBanTarget(null);
        setBanReason('');
      }
    } finally {
      setBanning(false);
    }
  }

  if (!googleAdminConnected) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Registered student accounts</CardTitle>
          <CardDescription>
            View real users who registered on the QuickClip portal with an email address.
          </CardDescription>
          <CardAction>
            <Button
              size="sm"
              disabled={googleAuthBusy}
              onClick={() => void onConnectGoogleAdmin()}
            >
              {googleAuthBusy ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Connecting...
                </>
              ) : (
                <>
                  <Shield data-icon="inline-start" aria-hidden="true" />
                  Connect Google Admin
                </>
              )}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <Alert variant="info">
            <Shield aria-hidden="true" />
            <AlertTitle>Firebase Google sign-in required</AlertTitle>
            <AlertDescription>
              Sign in with the designated admin Google account ({ADMIN_GOOGLE_EMAIL}) to load
              email-registered portal users from Firestore.
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar: ToggleGroup filters + Search + Reload */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ToggleGroup
          type="single"
          value={studentFilter}
          onValueChange={(value) => {
            if (value) onFilterChange(value as AccountFilter);
          }}
          aria-label="Filter registered accounts"
        >
          <ToggleGroupItem value="all">All ({counts.all})</ToggleGroupItem>
          <ToggleGroupItem value="active">Active ({counts.active})</ToggleGroupItem>
          <ToggleGroupItem value="verified">Verified ({counts.verified})</ToggleGroupItem>
          <ToggleGroupItem value="banned">Banned ({counts.banned})</ToggleGroupItem>
        </ToggleGroup>

        <div className="flex items-center gap-2">
          <InputGroup className="w-full sm:w-72">
            <InputGroupAddon align="inline-start">
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              value={studentSearch}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search email, ZPRN, name..."
              aria-label="Search registered accounts"
            />
            {studentSearch && (
              <InputGroupAddon align="inline-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                >
                  <X aria-hidden="true" />
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>

          <Button
            variant="outline"
            size="sm"
            disabled={loadingAccounts}
            onClick={() => void onReloadAccounts()}
          >
            <RefreshCw
              data-icon="inline-start"
              className={loadingAccounts ? 'animate-spin' : undefined}
              aria-hidden="true"
            />
            Reload
          </Button>
        </div>
      </div>

      {/* Registered Users Table */}
      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead>Student</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>ZPRN</TableHead>
              <TableHead>Registered</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loadingAccounts && accounts.length === 0 ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <TableRow key={idx} className="hover:bg-transparent">
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      <Skeleton className="size-8 rounded-full" />
                      <div className="flex flex-col gap-1.5">
                        <Skeleton className="h-3.5 w-36" />
                        <Skeleton className="h-3 w-24" />
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-44" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-24" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-24" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-16" />
                  </TableCell>
                  <TableCell className="text-right">
                    <Skeleton className="ml-auto h-7 w-28" />
                  </TableCell>
                </TableRow>
              ))
            ) : filteredAccounts.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={6} className="p-6">
                  <Empty className="border-0 bg-transparent py-8">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        {accounts.length === 0 ? (
                          <Mail aria-hidden="true" />
                        ) : (
                          <Users aria-hidden="true" />
                        )}
                      </EmptyMedia>
                      <EmptyTitle>
                        {accounts.length === 0
                          ? 'No registered users yet'
                          : 'No matching registered accounts'}
                      </EmptyTitle>
                      <EmptyDescription>
                        {accounts.length === 0
                          ? 'Students who register or link an email address on QuickClip will appear here.'
                          : 'Try clearing your search or switching the active filter.'}
                      </EmptyDescription>
                    </EmptyHeader>
                    {(studentSearch || studentFilter !== 'all') && (
                      <EmptyContent>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            onSearchChange('');
                            onFilterChange('all');
                          }}
                        >
                          Reset filters
                        </Button>
                      </EmptyContent>
                    )}
                  </Empty>
                </TableCell>
              </TableRow>
            ) : (
              filteredAccounts.map((acc) => {
                const busy = rowBusyZprn === acc.zprn;
                return (
                  <TableRow key={acc.zprn}>
                    <TableCell>
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar className="size-8">
                          <AvatarFallback className="text-[11px]">
                            {getInitials(acc.fullName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate font-medium text-foreground">
                            {acc.fullName}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {acc.department} · {acc.year}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-foreground">{acc.email}</span>
                        {acc.emailVerified && (
                          <BadgeCheck
                            className="size-3.5 shrink-0 text-primary"
                            aria-label="Verified email"
                          />
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono font-medium text-primary tabular-nums whitespace-nowrap">
                      {acc.zprn}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                      {acc.registeredAt > 0 ? formatDateTime(acc.registeredAt) : '–'}
                    </TableCell>
                    <TableCell>
                      {acc.banned ? (
                        <div className="flex flex-col gap-0.5">
                          <Badge variant="destructive">Banned</Badge>
                          {acc.banReason && (
                            <span
                              className="max-w-[160px] truncate text-[11px] text-muted-foreground"
                              title={acc.banReason}
                            >
                              {acc.banReason}
                            </span>
                          )}
                        </div>
                      ) : acc.emailVerified ? (
                        <Badge variant="positive">Verified</Badge>
                      ) : (
                        <Badge variant="secondary">Linked</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy}
                          onClick={() => openEditDialog(acc)}
                        >
                          <Pencil data-icon="inline-start" aria-hidden="true" />
                          Edit
                        </Button>
                        {acc.banned ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => void onUnbanAccount(acc.zprn)}
                          >
                            {busy ? (
                              <Spinner data-icon="inline-start" />
                            ) : (
                              <ShieldOff data-icon="inline-start" aria-hidden="true" />
                            )}
                            Unban
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => {
                              setBanReason('');
                              setBanTarget(acc);
                            }}
                          >
                            <Ban data-icon="inline-start" aria-hidden="true" />
                            Ban
                          </Button>
                        )}
                        <Button
                          variant="outline-destructive"
                          size="icon-xs"
                          disabled={busy}
                          onClick={() => setDeleteTarget(acc)}
                          aria-label={`Remove registration for ${acc.zprn}`}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>

        <CardFooter className="justify-between gap-4 text-xs text-muted-foreground">
          <span className="font-mono tabular-nums">
            Showing {filteredAccounts.length} of {accounts.length} registered{' '}
            {accounts.length === 1 ? 'account' : 'accounts'}
          </span>
          <span className="truncate">Source: Firestore registered accounts with email</span>
        </CardFooter>
      </Card>

      {/* Edit Registered Student Dialog */}
      <Dialog open={editTarget !== null} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit registered account</DialogTitle>
            <DialogDescription>
              Updating profile details for{' '}
              <span className="font-medium text-foreground">{editTarget?.email}</span> (
              <span className="font-mono">{editTarget?.zprn}</span>).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSubmit} className="flex flex-col gap-4">
            <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="edit-first">First name</FieldLabel>
                <Input
                  id="edit-first"
                  required
                  value={editFirst}
                  onChange={(e) => setEditFirst(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-middle">Middle name</FieldLabel>
                <Input
                  id="edit-middle"
                  value={editMiddle}
                  onChange={(e) => setEditMiddle(e.target.value)}
                  placeholder="Optional"
                />
              </Field>
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="edit-surname">Surname</FieldLabel>
                <Input
                  id="edit-surname"
                  required
                  value={editSurname}
                  onChange={(e) => setEditSurname(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-dept">Department</FieldLabel>
                <Input
                  id="edit-dept"
                  required
                  value={editDept}
                  onChange={(e) => setEditDept(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="edit-year">Year</FieldLabel>
                <Input
                  id="edit-year"
                  required
                  value={editYear}
                  onChange={(e) => setEditYear(e.target.value)}
                />
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Saving...
                  </>
                ) : (
                  'Save changes'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Ban Registered Student Dialog */}
      <Dialog open={banTarget !== null} onOpenChange={(open) => !open && setBanTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Suspend student account</DialogTitle>
            <DialogDescription>
              This blocks sign-in for{' '}
              <span className="font-medium text-foreground">{banTarget?.fullName}</span> (
              <span className="font-mono">{banTarget?.zprn}</span>).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleBanSubmit} className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="ban-reason">Reason</FieldLabel>
              <Input
                id="ban-reason"
                value={banReason}
                onChange={(e) => setBanReason(e.target.value)}
                placeholder="Suspended by administrator"
                autoFocus
              />
              <FieldDescription>
                Shown internally and mirrored to the suspension record.
              </FieldDescription>
            </Field>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setBanTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={banning}>
                {banning ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Suspending...
                  </>
                ) : (
                  <>
                    <Ban data-icon="inline-start" aria-hidden="true" />
                    Confirm ban
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Remove Registration AlertDialog */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove portal registration?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes{' '}
              <span className="font-medium text-foreground">{deleteTarget?.fullName}</span> (
              <span className="font-mono">{deleteTarget?.zprn}</span> · {deleteTarget?.email}) from
              registered portal accounts in Firestore. The student will need to register again to
              sign in.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={rowBusyZprn === deleteTarget?.zprn}
              onClick={async (e) => {
                e.preventDefault();
                if (!deleteTarget) return;
                const ok = await onDeleteAccount(deleteTarget);
                if (ok) setDeleteTarget(null);
              }}
            >
              {rowBusyZprn === deleteTarget?.zprn ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Removing...
                </>
              ) : (
                'Remove account'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
