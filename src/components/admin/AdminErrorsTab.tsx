import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  RotateCcw,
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
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/src/components/ui/empty';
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
import { ToggleGroup, ToggleGroupItem } from '@/src/components/ui/toggle-group';
import type { ClientErrorItem, ClientErrorSource, ClientErrorStatus } from '../../types';
import { formatDateTime } from './adminFormatters';

interface AdminErrorsTabProps {
  items: ClientErrorItem[];
  busyId: string | null;
  clearing: boolean;
  onUpdateStatus: (id: string, nextStatus: ClientErrorStatus) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

function formatSourceLabel(source: ClientErrorSource): string {
  switch (source) {
    case 'boundary':
      return 'Page crash';
    case 'runtime':
      return 'Runtime';
    case 'promise':
      return 'Async';
    case 'firestore':
      return 'Database';
    default:
      return 'User action';
  }
}

function getSourceVariant(
  source: ClientErrorSource
): 'destructive' | 'warning' | 'info' | 'secondary' {
  switch (source) {
    case 'boundary':
      return 'destructive';
    case 'firestore':
      return 'warning';
    case 'runtime':
    case 'promise':
      return 'info';
    default:
      return 'secondary';
  }
}

export function AdminErrorsTab({
  items,
  busyId,
  clearing,
  onUpdateStatus,
  onDelete,
  onClearAll,
}: AdminErrorsTabProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | ClientErrorStatus>('new');
  const [sourceFilter, setSourceFilter] = useState<'all' | ClientErrorSource>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClientErrorItem | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c = { all: items.length, new: 0, resolved: 0 };
    for (const item of items) {
      if (item.status === 'resolved') c.resolved += 1;
      else c.new += 1;
    }
    return c;
  }, [items]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
      if (q) {
        const hay = `${item.message} ${item.context} ${item.path} ${item.zprn} ${item.studentName} ${item.source}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, sourceFilter, searchQuery]);

  const selectedItem = useMemo(
    () => (selectedId ? items.find((i) => i.id === selectedId) ?? null : null),
    [items, selectedId]
  );

  async function handleCopyError(item: ClientErrorItem) {
    const details = [
      `Time: ${new Date(item.createdAt).toISOString()}`,
      `Status: ${item.status}`,
      `Source: ${formatSourceLabel(item.source)} (${item.source})`,
      `User: ${item.studentName || 'Anonymous'} ${item.zprn ? `(${item.zprn})` : ''}`.trim(),
      `Path: ${item.path}`,
      item.context ? `Context: ${item.context}` : '',
      `Device: ${item.device}`,
      item.userAgent ? `User-Agent: ${item.userAgent}` : '',
      '',
      `Message: ${item.message}`,
      item.stack ? `\nStack:\n${item.stack}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(details);
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === item.id ? null : curr));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            value={statusFilter}
            onValueChange={(value) => {
              if (value) setStatusFilter(value as 'all' | ClientErrorStatus);
            }}
            aria-label="Filter errors by status"
          >
            <ToggleGroupItem value="new">
              Open
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {counts.new}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="resolved">
              Resolved
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {counts.resolved}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="all">
              All
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {counts.all}
              </span>
            </ToggleGroupItem>
          </ToggleGroup>

          <ToggleGroup
            type="single"
            value={sourceFilter}
            onValueChange={(value) => {
              if (value) setSourceFilter(value as 'all' | ClientErrorSource);
            }}
            aria-label="Filter errors by type"
          >
            <ToggleGroupItem value="all">All types</ToggleGroupItem>
            <ToggleGroupItem value="boundary">Crash</ToggleGroupItem>
            <ToggleGroupItem value="firestore">Database</ToggleGroupItem>
            <ToggleGroupItem value="runtime">Runtime</ToggleGroupItem>
            <ToggleGroupItem value="promise">Async</ToggleGroupItem>
            <ToggleGroupItem value="action">Action</ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="flex items-center gap-2">
          <InputGroup className="w-full sm:w-64">
            <InputGroupAddon>
              <Search className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search errors, path, ZPRN..."
              aria-label="Search captured errors"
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

          {items.length > 0 && (
            <Button
              type="button"
              variant="outline-destructive"
              size="sm"
              disabled={clearing}
              onClick={() => setClearConfirmOpen(true)}
            >
              {clearing ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Trash2 data-icon="inline-start" aria-hidden="true" />
              )}
              Clear all
            </Button>
          )}
        </div>
      </div>

      {/* Table Card */}
      <Card className="overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-6">
            <Empty className="border-0 bg-transparent py-10">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  {items.length === 0 ? (
                    <CheckCircle2 aria-hidden="true" />
                  ) : (
                    <AlertTriangle aria-hidden="true" />
                  )}
                </EmptyMedia>
                <EmptyTitle>
                  {items.length === 0 ? 'No captured errors' : 'No matching errors'}
                </EmptyTitle>
                <EmptyDescription>
                  {items.length === 0
                    ? 'When an error happens on the user-facing website, users see a generic message and the real error is listed here.'
                    : 'Adjust your status, type, or search filter to see other captured errors.'}
                </EmptyDescription>
              </EmptyHeader>
              {items.length > 0 && (statusFilter !== 'all' || sourceFilter !== 'all' || searchQuery) && (
                <EmptyContent>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setStatusFilter('all');
                      setSourceFilter('all');
                      setSearchQuery('');
                    }}
                  >
                    Reset filters
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Time</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Page / Context</TableHead>
                  <TableHead>Error message</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((item) => {
                  const busy = busyId === item.id;
                  const resolved = item.status === 'resolved';
                  return (
                    <TableRow
                      key={item.id}
                      className="cursor-pointer"
                      onClick={() => setSelectedId(item.id)}
                    >
                      <TableCell className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatDateTime(item.createdAt)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={getSourceVariant(item.source)}>
                          {formatSourceLabel(item.source)}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex flex-col">
                          <span className="text-xs font-medium text-foreground">
                            {item.studentName || 'Visitor'}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {item.zprn || item.device}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[200px]">
                        <div className="flex flex-col min-w-0">
                          <span className="truncate text-xs font-medium text-foreground">
                            {item.context || 'General error'}
                          </span>
                          <span className="truncate font-mono text-[11px] text-muted-foreground">
                            {item.path}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[320px]">
                        <p className="line-clamp-2 font-mono text-[11px] text-foreground break-words">
                          {item.message}
                        </p>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={resolved ? 'positive' : 'destructive'}>
                          {resolved ? 'Resolved' : 'Open'}
                        </Badge>
                      </TableCell>
                      <TableCell
                        className="text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void onUpdateStatus(item.id, resolved ? 'new' : 'resolved')
                            }
                          >
                            {busy ? (
                              <Spinner data-icon="inline-start" />
                            ) : resolved ? (
                              <RotateCcw data-icon="inline-start" aria-hidden="true" />
                            ) : (
                              <Check data-icon="inline-start" aria-hidden="true" />
                            )}
                            {resolved ? 'Reopen' : 'Resolve'}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={busy}
                            aria-label="Delete error log"
                            onClick={() => setDeleteTarget(item)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      {/* Error Detail Sheet */}
      <Sheet open={Boolean(selectedItem)} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent className="w-full sm:max-w-lg">
          {selectedItem && (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={getSourceVariant(selectedItem.source)}>
                    {formatSourceLabel(selectedItem.source)}
                  </Badge>
                  <Badge variant={selectedItem.status === 'resolved' ? 'positive' : 'destructive'}>
                    {selectedItem.status === 'resolved' ? 'Resolved' : 'Open'}
                  </Badge>
                </div>
                <SheetTitle className="mt-1">
                  {selectedItem.context || 'Captured error'}
                </SheetTitle>
                <SheetDescription>
                  Recorded {formatDateTime(selectedItem.createdAt)} on {selectedItem.path}
                </SheetDescription>
              </SheetHeader>

              <SheetBody className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                  <div>
                    <p className="text-muted-foreground">User</p>
                    <p className="mt-0.5 font-medium text-foreground">
                      {selectedItem.studentName || 'Visitor'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">ZPRN</p>
                    <p className="mt-0.5 font-mono text-foreground">
                      {selectedItem.zprn || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Device</p>
                    <p className="mt-0.5 capitalize text-foreground">{selectedItem.device}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Route</p>
                    <p className="mt-0.5 font-mono text-foreground break-all">
                      {selectedItem.path}
                    </p>
                  </div>
                  {selectedItem.resolvedAt && (
                    <div className="col-span-2">
                      <p className="text-muted-foreground">Resolved at</p>
                      <p className="mt-0.5 text-foreground">
                        {formatDateTime(selectedItem.resolvedAt)}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="text-xs font-medium text-foreground">Actual error message</p>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-destructive/30 bg-destructive/5 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                    {selectedItem.message}
                  </pre>
                </div>

                {selectedItem.stack && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-xs font-medium text-foreground">Stack trace</p>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
                      {selectedItem.stack}
                    </pre>
                  </div>
                )}

                {selectedItem.userAgent && (
                  <>
                    <Separator />
                    <div className="flex flex-col gap-1">
                      <p className="text-xs font-medium text-muted-foreground">Browser / User agent</p>
                      <p className="font-mono text-[11px] text-muted-foreground break-all">
                        {selectedItem.userAgent}
                      </p>
                    </div>
                  </>
                )}
              </SheetBody>

              <SheetFooter className="flex-row flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleCopyError(selectedItem)}
                  >
                    {copiedId === selectedItem.id ? (
                      <>
                        <Check data-icon="inline-start" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy data-icon="inline-start" aria-hidden="true" />
                        Copy details
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline-destructive"
                    size="sm"
                    disabled={busyId === selectedItem.id}
                    onClick={() => setDeleteTarget(selectedItem)}
                  >
                    <Trash2 data-icon="inline-start" aria-hidden="true" />
                    Delete
                  </Button>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busyId === selectedItem.id}
                  onClick={() =>
                    void onUpdateStatus(
                      selectedItem.id,
                      selectedItem.status === 'resolved' ? 'new' : 'resolved'
                    )
                  }
                >
                  {busyId === selectedItem.id ? (
                    <Spinner data-icon="inline-start" />
                  ) : selectedItem.status === 'resolved' ? (
                    <RotateCcw data-icon="inline-start" aria-hidden="true" />
                  ) : (
                    <Check data-icon="inline-start" aria-hidden="true" />
                  )}
                  {selectedItem.status === 'resolved' ? 'Reopen error' : 'Mark resolved'}
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Delete Single Confirmation */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete error log?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the captured error record from Firestore.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!deleteTarget) return;
                const id = deleteTarget.id;
                setDeleteTarget(null);
                if (selectedId === id) setSelectedId(null);
                void onDelete(id);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Clear All Confirmation */}
      <AlertDialog open={clearConfirmOpen} onOpenChange={setClearConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all error logs?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes all captured user-side errors from Firestore.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setClearConfirmOpen(false);
                setSelectedId(null);
                void onClearAll();
              }}
            >
              Clear all
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
