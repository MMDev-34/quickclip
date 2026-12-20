import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileEdit,
  Search,
  Trash2,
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
import { Avatar, AvatarFallback } from '@/src/components/ui/avatar';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card, CardFooter } from '@/src/components/ui/card';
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
import { Separator } from '@/src/components/ui/separator';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/src/components/ui/sheet';
import { Spinner } from '@/src/components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';
import { Textarea } from '@/src/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/src/components/ui/toggle-group';
import { cn } from '@/src/lib/utils';
import type { ProfileChangeRequestItem, ProfileChangeStatus } from '../../types';
import { formatDateTime, getInitials } from './adminFormatters';

export interface RequestEditDraft {
  firstName: string;
  middleName: string;
  surname: string;
  department: string;
  year: string;
}

interface AdminRequestsTabProps {
  requests: ProfileChangeRequestItem[];
  noteDrafts: Record<string, string>;
  editDrafts: Record<string, RequestEditDraft>;
  busyId: string | null;
  onNoteDraftChange: (id: string, value: string) => void;
  onEditDraftChange: (id: string, next: RequestEditDraft) => void;
  onResolve: (req: ProfileChangeRequestItem, nextStatus: 'approved' | 'rejected') => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function getRequestedName(req: ProfileChangeRequestItem): string {
  return [req.requestedFirstName, req.requestedMiddleName, req.requestedSurname]
    .filter(Boolean)
    .join(' ');
}

function getRequestChanges(req: ProfileChangeRequestItem): Array<{
  label: string;
  from: string;
  to: string;
}> {
  const changes: Array<{ label: string; from: string; to: string }> = [];
  const requestedName = getRequestedName(req);
  if (requestedName.trim() !== req.currentName.trim()) {
    changes.push({ label: 'Name', from: req.currentName, to: requestedName });
  }
  if (req.requestedDepartment.trim() !== req.currentDepartment.trim()) {
    changes.push({
      label: 'Branch',
      from: req.currentDepartment,
      to: req.requestedDepartment,
    });
  }
  if (req.requestedYear.trim() !== req.currentYear.trim()) {
    changes.push({ label: 'Year', from: req.currentYear, to: req.requestedYear });
  }
  return changes;
}

function getStatusBadgeVariant(status: ProfileChangeStatus): 'warning' | 'positive' | 'destructive' {
  if (status === 'approved') return 'positive';
  if (status === 'rejected') return 'destructive';
  return 'warning';
}

export function AdminRequestsTab({
  requests,
  noteDrafts,
  editDrafts,
  busyId,
  onNoteDraftChange,
  onEditDraftChange,
  onResolve,
  onDelete,
}: AdminRequestsTabProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | ProfileChangeStatus>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProfileChangeRequestItem | null>(null);

  const counts = useMemo(() => {
    const c = { all: requests.length, pending: 0, approved: 0, rejected: 0 };
    for (const r of requests) {
      if (r.status === 'pending') c.pending += 1;
      else if (r.status === 'approved') c.approved += 1;
      else if (r.status === 'rejected') c.rejected += 1;
    }
    return c;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.zprn} ${r.currentName} ${getRequestedName(r)} ${r.currentDepartment} ${r.requestedDepartment} ${r.currentYear} ${r.requestedYear} ${r.reason || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, statusFilter, searchQuery]);

  const selectedIndex = useMemo(
    () => (selectedId ? filteredRequests.findIndex((r) => r.id === selectedId) : -1),
    [filteredRequests, selectedId]
  );

  const selectedRequest = useMemo(() => {
    if (!selectedId) return null;
    return requests.find((r) => r.id === selectedId) ?? null;
  }, [requests, selectedId]);

  const hasFilters = statusFilter !== 'all' || searchQuery.trim().length > 0;

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar: Status counts + Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ToggleGroup
          type="single"
          value={statusFilter}
          onValueChange={(value) => {
            if (value) setStatusFilter(value as 'all' | ProfileChangeStatus);
          }}
          aria-label="Filter profile change requests"
        >
          <ToggleGroupItem value="pending">
            Pending
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {counts.pending}
            </span>
          </ToggleGroupItem>
          <ToggleGroupItem value="all">
            All
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {counts.all}
            </span>
          </ToggleGroupItem>
          <ToggleGroupItem value="approved">
            Approved
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {counts.approved}
            </span>
          </ToggleGroupItem>
          <ToggleGroupItem value="rejected">
            Rejected
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {counts.rejected}
            </span>
          </ToggleGroupItem>
        </ToggleGroup>

        <InputGroup className="w-full sm:w-64">
          <InputGroupAddon align="inline-start">
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ZPRN, name, branch..."
            aria-label="Search profile change requests"
          />
          {searchQuery && (
            <InputGroupAddon align="inline-end">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                <X aria-hidden="true" />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
      </div>

      {/* Compact, scannable review table */}
      <Card className="overflow-hidden">
        {filteredRequests.length === 0 ? (
          <Empty className="border-0 bg-transparent py-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileEdit aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {statusFilter === 'pending' && !searchQuery.trim()
                  ? 'No pending requests'
                  : hasFilters
                    ? 'No matching requests'
                    : 'No profile change requests'}
              </EmptyTitle>
              <EmptyDescription>
                {statusFilter === 'pending' && !searchQuery.trim()
                  ? 'All submitted requests have been reviewed. Switch to All to view past decisions.'
                  : hasFilters
                    ? 'Try clearing your search or switching status filters.'
                    : 'When students request updates to their name, branch, or year from Settings, they appear here for review.'}
              </EmptyDescription>
            </EmptyHeader>
            {hasFilters && (
              <EmptyContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setStatusFilter('all');
                    setSearchQuery('');
                  }}
                >
                  {statusFilter === 'pending' && !searchQuery.trim()
                    ? 'View all requests'
                    : 'Clear filters'}
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Student</TableHead>
                  <TableHead>Requested changes</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Submitted</TableHead>
                  <TableHead className="w-10 text-right">
                    <span className="sr-only">Review</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRequests.map((req) => {
                  const changes = getRequestChanges(req);
                  const isSelected = selectedId === req.id;
                  return (
                    <TableRow
                      key={req.id}
                      data-state={isSelected ? 'selected' : undefined}
                      onClick={() => setSelectedId(req.id)}
                      className="cursor-pointer"
                    >
                      <TableCell className="whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <Avatar className="size-8">
                            <AvatarFallback>{getInitials(req.currentName)}</AvatarFallback>
                          </Avatar>
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate font-medium text-foreground">
                              {req.currentName}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                              {req.zprn} · {req.currentDepartment}
                            </span>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="max-w-[380px]">
                        {changes.length === 0 ? (
                          <span className="text-xs text-muted-foreground">No field differences</span>
                        ) : (
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <div className="flex items-center gap-1.5 truncate text-xs">
                              <span className="text-muted-foreground">{changes[0].label}:</span>
                              <span className="truncate text-muted-foreground line-through">
                                {changes[0].from}
                              </span>
                              <ArrowRight
                                className="size-3 shrink-0 text-primary"
                                aria-hidden="true"
                              />
                              <span className="truncate font-medium text-foreground">
                                {changes[0].to}
                              </span>
                            </div>
                            {changes.length > 1 && (
                              <span className="text-[11px] text-muted-foreground">
                                +{changes.length - 1} more{' '}
                                {changes.length - 1 === 1 ? 'field' : 'fields'} (
                                {changes
                                  .slice(1)
                                  .map((c) => c.label)
                                  .join(', ')}
                                )
                              </span>
                            )}
                          </div>
                        )}
                      </TableCell>

                      <TableCell className="whitespace-nowrap">
                        <Badge variant={getStatusBadgeVariant(req.status)} className="capitalize">
                          {req.status === 'pending' && <Clock aria-hidden="true" />}
                          {req.status === 'approved' && <Check aria-hidden="true" />}
                          {req.status === 'rejected' && <X aria-hidden="true" />}
                          {req.status}
                        </Badge>
                      </TableCell>

                      <TableCell className="text-right font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatDateTime(req.createdAt)}
                      </TableCell>

                      <TableCell className="text-right">
                        <ChevronRight
                          className="ml-auto size-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            <CardFooter className="justify-between text-[11px] text-muted-foreground">
              <span className="font-mono tabular-nums">
                Showing {filteredRequests.length} of {requests.length}{' '}
                {requests.length === 1 ? 'request' : 'requests'}
              </span>
              <span>Select any row to inspect the diff, edit fields, approve, or reject.</span>
            </CardFooter>
          </>
        )}
      </Card>

      {/* Review Slide-over Sheet */}
      <Sheet open={selectedRequest !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        {selectedRequest && (() => {
          const busy = busyId === selectedRequest.id;
          const draft = editDrafts[selectedRequest.id] || {
            firstName: selectedRequest.requestedFirstName,
            middleName: selectedRequest.requestedMiddleName,
            surname: selectedRequest.requestedSurname,
            department: selectedRequest.requestedDepartment,
            year: selectedRequest.requestedYear,
          };
          const requestedName = getRequestedName(selectedRequest);
          const diffRows = [
            {
              label: 'Full name',
              current: selectedRequest.currentName,
              requested: requestedName,
              changed: requestedName.trim() !== selectedRequest.currentName.trim(),
            },
            {
              label: 'Branch',
              current: selectedRequest.currentDepartment,
              requested: selectedRequest.requestedDepartment,
              changed:
                selectedRequest.requestedDepartment.trim() !==
                selectedRequest.currentDepartment.trim(),
            },
            {
              label: 'Year',
              current: selectedRequest.currentYear,
              requested: selectedRequest.requestedYear,
              changed:
                selectedRequest.requestedYear.trim() !== selectedRequest.currentYear.trim(),
            },
          ];

          return (
            <SheetContent className="max-w-xl">
              <SheetHeader>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="size-9">
                      <AvatarFallback>{getInitials(selectedRequest.currentName)}</AvatarFallback>
                    </Avatar>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <SheetTitle className="truncate">{selectedRequest.currentName}</SheetTitle>
                      <SheetDescription className="font-mono text-[11px] tabular-nums">
                        {selectedRequest.zprn} · Submitted {formatDateTime(selectedRequest.createdAt)}
                      </SheetDescription>
                    </div>
                  </div>
                  <Badge
                    variant={getStatusBadgeVariant(selectedRequest.status)}
                    className="capitalize shrink-0"
                  >
                    {selectedRequest.status}
                  </Badge>
                </div>
              </SheetHeader>

              <SheetBody>
                {/* Field-by-field diff table */}
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-medium text-foreground">Requested changes</span>
                  <div className="overflow-hidden rounded-lg border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 hover:bg-muted/40">
                          <TableHead className="w-24">Field</TableHead>
                          <TableHead>Current</TableHead>
                          <TableHead>Requested</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {diffRows.map((row) => (
                          <TableRow key={row.label} className="hover:bg-transparent">
                            <TableCell className="font-medium text-muted-foreground">
                              {row.label}
                            </TableCell>
                            <TableCell
                              className={cn(
                                row.changed
                                  ? 'text-muted-foreground line-through'
                                  : 'text-foreground'
                              )}
                            >
                              {row.current}
                            </TableCell>
                            <TableCell
                              className={cn(
                                row.changed
                                  ? 'bg-primary/5 font-medium text-foreground'
                                  : 'text-muted-foreground'
                              )}
                            >
                              {row.requested}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                {selectedRequest.reason && (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-foreground">Student reason</span>
                    <p className="rounded-lg border border-border bg-muted/35 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
                      {selectedRequest.reason}
                    </p>
                  </div>
                )}

                {selectedRequest.status === 'pending' && (
                  <>
                    <Separator />
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs font-medium text-foreground">
                          Adjust before approving
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          You can refine any field below before applying changes to the student
                          registry.
                        </span>
                      </div>

                      <FieldGroup className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Field>
                          <FieldLabel htmlFor={`req-first-${selectedRequest.id}`}>
                            First name
                          </FieldLabel>
                          <Input
                            id={`req-first-${selectedRequest.id}`}
                            value={draft.firstName}
                            onChange={(e) =>
                              onEditDraftChange(selectedRequest.id, {
                                ...draft,
                                firstName: e.target.value,
                              })
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`req-mid-${selectedRequest.id}`}>
                            Middle name
                          </FieldLabel>
                          <Input
                            id={`req-mid-${selectedRequest.id}`}
                            value={draft.middleName}
                            onChange={(e) =>
                              onEditDraftChange(selectedRequest.id, {
                                ...draft,
                                middleName: e.target.value,
                              })
                            }
                          />
                        </Field>
                        <Field className="sm:col-span-2">
                          <FieldLabel htmlFor={`req-last-${selectedRequest.id}`}>
                            Surname
                          </FieldLabel>
                          <Input
                            id={`req-last-${selectedRequest.id}`}
                            value={draft.surname}
                            onChange={(e) =>
                              onEditDraftChange(selectedRequest.id, {
                                ...draft,
                                surname: e.target.value,
                              })
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`req-dept-${selectedRequest.id}`}>
                            Branch
                          </FieldLabel>
                          <Input
                            id={`req-dept-${selectedRequest.id}`}
                            value={draft.department}
                            onChange={(e) =>
                              onEditDraftChange(selectedRequest.id, {
                                ...draft,
                                department: e.target.value,
                              })
                            }
                          />
                        </Field>
                        <Field>
                          <FieldLabel htmlFor={`req-year-${selectedRequest.id}`}>Year</FieldLabel>
                          <Input
                            id={`req-year-${selectedRequest.id}`}
                            value={draft.year}
                            onChange={(e) =>
                              onEditDraftChange(selectedRequest.id, {
                                ...draft,
                                year: e.target.value,
                              })
                            }
                          />
                        </Field>
                      </FieldGroup>
                    </div>
                  </>
                )}

                <Separator />

                <Field>
                  <FieldLabel htmlFor={`req-note-${selectedRequest.id}`}>Admin note</FieldLabel>
                  <Textarea
                    id={`req-note-${selectedRequest.id}`}
                    value={noteDrafts[selectedRequest.id] ?? ''}
                    onChange={(e) => onNoteDraftChange(selectedRequest.id, e.target.value)}
                    disabled={selectedRequest.status !== 'pending'}
                    placeholder="Optional note explaining approval or rejection..."
                    rows={2}
                  />
                  <FieldDescription>
                    Recorded with the decision for future reference.
                  </FieldDescription>
                </Field>
              </SheetBody>

              <SheetFooter>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline-destructive"
                    size="sm"
                    disabled={busy}
                    onClick={() => setDeleteTarget(selectedRequest)}
                  >
                    <Trash2 data-icon="inline-start" aria-hidden="true" />
                    Delete
                  </Button>
                  {selectedIndex !== -1 && filteredRequests.length > 1 && (
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon-sm"
                        disabled={selectedIndex <= 0}
                        onClick={() => setSelectedId(filteredRequests[selectedIndex - 1].id)}
                        aria-label="Previous request"
                      >
                        <ChevronLeft aria-hidden="true" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon-sm"
                        disabled={selectedIndex >= filteredRequests.length - 1}
                        onClick={() => setSelectedId(filteredRequests[selectedIndex + 1].id)}
                        aria-label="Next request"
                      >
                        <ChevronRight aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {selectedRequest.status === 'pending' ? (
                    <>
                      <Button
                        variant="outline-destructive"
                        size="sm"
                        disabled={busy}
                        onClick={() => void onResolve(selectedRequest, 'rejected')}
                      >
                        <X data-icon="inline-start" aria-hidden="true" />
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void onResolve(selectedRequest, 'approved')}
                      >
                        {busy ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <Check data-icon="inline-start" aria-hidden="true" />
                        )}
                        Approve &amp; apply
                      </Button>
                    </>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => setSelectedId(null)}>
                      Done
                    </Button>
                  )}
                </div>
              </SheetFooter>
            </SheetContent>
          );
        })()}
      </Sheet>

      {/* Delete Confirmation AlertDialog */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete change request?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the profile change request submitted by{' '}
              <span className="font-medium text-foreground">{deleteTarget?.currentName}</span> (
              <span className="font-mono">{deleteTarget?.zprn}</span>).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async (e) => {
                e.preventDefault();
                if (!deleteTarget) return;
                const deletedId = deleteTarget.id;
                await onDelete(deletedId);
                setDeleteTarget(null);
                if (selectedId === deletedId) setSelectedId(null);
              }}
            >
              Delete request
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
