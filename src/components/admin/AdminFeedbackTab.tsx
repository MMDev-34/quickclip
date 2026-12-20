import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  Search,
  Star,
  StickyNote,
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
import type { FeedbackCategory, FeedbackItem, FeedbackStatus } from '../../types';
import { formatCategoryLabel, formatDateTime, getInitials } from './adminFormatters';

interface AdminFeedbackTabProps {
  items: FeedbackItem[];
  noteDrafts: Record<string, string>;
  busyId: string | null;
  onNoteDraftChange: (id: string, value: string) => void;
  onSaveNote: (item: FeedbackItem) => Promise<void>;
  onUpdateStatus: (item: FeedbackItem, nextStatus: FeedbackStatus) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

function getStatusVariant(status: FeedbackStatus): 'warning' | 'info' | 'positive' {
  if (status === 'resolved') return 'positive';
  if (status === 'reviewed') return 'info';
  return 'warning';
}

export function AdminFeedbackTab({
  items,
  noteDrafts,
  busyId,
  onNoteDraftChange,
  onSaveNote,
  onUpdateStatus,
  onDelete,
}: AdminFeedbackTabProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | FeedbackStatus>('new');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FeedbackCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FeedbackItem | null>(null);

  const counts = useMemo(() => {
    const c = { all: items.length, new: 0, reviewed: 0, resolved: 0 };
    for (const item of items) {
      if (item.status === 'new') c.new += 1;
      else if (item.status === 'reviewed') c.reviewed += 1;
      else if (item.status === 'resolved') c.resolved += 1;
    }
    return c;
  }, [items]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (q) {
        const hay = `${f.senderName} ${f.zprn} ${f.senderEmail} ${f.message} ${f.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, categoryFilter, searchQuery]);

  const selectedIndex = useMemo(
    () => (selectedId ? filtered.findIndex((i) => i.id === selectedId) : -1),
    [filtered, selectedId]
  );

  const selectedItem = useMemo(() => {
    if (!selectedId) return null;
    return items.find((i) => i.id === selectedId) ?? null;
  }, [items, selectedId]);

  const hasFilters = statusFilter !== 'all' || categoryFilter !== 'all' || searchQuery.trim().length > 0;
  const hasNonDefaultFilters =
    statusFilter !== 'new' || categoryFilter !== 'all' || searchQuery.trim().length > 0;

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar: Status + Topic filters on one row + Search */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            value={statusFilter}
            onValueChange={(value) => {
              if (value) setStatusFilter(value as 'all' | FeedbackStatus);
            }}
            aria-label="Filter feedback by status"
          >
            <ToggleGroupItem value="all">
              All
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {counts.all}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="new">
              New
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {counts.new}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="reviewed">
              Reviewed
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {counts.reviewed}
              </span>
            </ToggleGroupItem>
            <ToggleGroupItem value="resolved">
              Resolved
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {counts.resolved}
              </span>
            </ToggleGroupItem>
          </ToggleGroup>

          <ToggleGroup
            type="single"
            value={categoryFilter}
            onValueChange={(value) => {
              if (value) setCategoryFilter(value as 'all' | FeedbackCategory);
            }}
            aria-label="Filter feedback by topic"
          >
            <ToggleGroupItem value="all">All topics</ToggleGroupItem>
            <ToggleGroupItem value="general">General</ToggleGroupItem>
            <ToggleGroupItem value="bug">Bug</ToggleGroupItem>
            <ToggleGroupItem value="feature">Feature</ToggleGroupItem>
            <ToggleGroupItem value="ux">UI / UX</ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="flex w-full items-center gap-2 sm:w-auto">
          <InputGroup className="w-full sm:w-56">
            <InputGroupAddon align="inline-start">
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search sender, ZPRN, message..."
              aria-label="Search feedback"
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

          {hasNonDefaultFilters && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setStatusFilter('new');
                setCategoryFilter('all');
                setSearchQuery('');
              }}
              className="shrink-0 text-muted-foreground"
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Compact, scannable inbox listing table */}
      <Card className="overflow-hidden">
        {filtered.length === 0 ? (
          <Empty className="border-0 bg-transparent py-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquare aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {statusFilter === 'new' && items.length > 0 && categoryFilter === 'all' && !searchQuery.trim()
                  ? 'All caught up'
                  : hasFilters
                    ? 'No matching feedback'
                    : 'Inbox is empty'}
              </EmptyTitle>
              <EmptyDescription>
                {statusFilter === 'new' && items.length > 0 && categoryFilter === 'all' && !searchQuery.trim()
                  ? 'There are no new feedback entries waiting for review.'
                  : hasFilters
                    ? 'Try adjusting your filters or search query to see other feedback items.'
                    : 'Messages submitted from the Feedback button at the bottom of the website appear here.'}
              </EmptyDescription>
            </EmptyHeader>
            {hasFilters && (
              <EmptyContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setStatusFilter('all');
                    setCategoryFilter('all');
                    setSearchQuery('');
                  }}
                >
                  View all feedback
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Sender</TableHead>
                  <TableHead>Feedback</TableHead>
                  <TableHead>Rating</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="w-10 text-right">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((item) => {
                  const hasNote = Boolean(item.adminNote && item.adminNote.trim().length > 0);
                  const isSelected = selectedId === item.id;
                  return (
                    <TableRow
                      key={item.id}
                      data-state={isSelected ? 'selected' : undefined}
                      onClick={() => setSelectedId(item.id)}
                      className="cursor-pointer"
                    >
                      <TableCell className="whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <Avatar className="size-8">
                            <AvatarFallback>{getInitials(item.senderName)}</AvatarFallback>
                          </Avatar>
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate font-medium text-foreground">
                              {item.senderName}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                              {item.zprn || item.senderEmail || 'Guest'}
                            </span>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="max-w-[380px]">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">
                            {item.message}
                          </p>
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span>{formatCategoryLabel(item.category)}</span>
                            {hasNote && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-foreground/80">
                                  <StickyNote className="size-3" aria-hidden="true" />
                                  Note saved
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground tabular-nums">
                          <Star
                            className="size-3.5 text-primary"
                            fill="currentColor"
                            aria-hidden="true"
                          />
                          {item.rating}/5
                        </span>
                      </TableCell>

                      <TableCell className="whitespace-nowrap">
                        <Badge variant={getStatusVariant(item.status)} className="capitalize">
                          {item.status}
                        </Badge>
                      </TableCell>

                      <TableCell className="text-right font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatDateTime(item.createdAt)}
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
                Showing {filtered.length} of {items.length} feedback{' '}
                {items.length === 1 ? 'entry' : 'entries'}
              </span>
              <span>Select any row to read, reply with a note, or change status.</span>
            </CardFooter>
          </>
        )}
      </Card>

      {/* Detail Slide-over Sheet */}
      <Sheet open={selectedItem !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        {selectedItem && (
          <SheetContent>
            <SheetHeader>
              <div className="flex items-center gap-3">
                <Avatar className="size-9">
                  <AvatarFallback>{getInitials(selectedItem.senderName)}</AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <SheetTitle className="truncate">{selectedItem.senderName}</SheetTitle>
                  <SheetDescription className="truncate">
                    {[
                      selectedItem.zprn || null,
                      selectedItem.senderEmail || null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Guest submission'}
                  </SheetDescription>
                </div>
              </div>
            </SheetHeader>

            <SheetBody>
              {/* Clean unboxed metadata summary row */}
              <div className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/35 p-3.5 text-xs">
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-muted-foreground">Topic</span>
                  <span className="font-medium text-foreground">
                    {formatCategoryLabel(selectedItem.category)}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-muted-foreground">Rating</span>
                  <span className="inline-flex items-center gap-0.5" aria-label={`${selectedItem.rating} out of 5 stars`}>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={cn(
                          'size-3.5',
                          star <= selectedItem.rating ? 'text-primary' : 'text-muted-foreground/30'
                        )}
                        fill={star <= selectedItem.rating ? 'currentColor' : 'none'}
                        aria-hidden="true"
                      />
                    ))}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-muted-foreground">Received</span>
                  <span className="font-mono text-[11px] font-medium text-foreground tabular-nums">
                    {formatDateTime(selectedItem.createdAt)}
                  </span>
                </div>
              </div>

              {/* Message */}
              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-foreground">Message</span>
                <p className="whitespace-pre-wrap rounded-lg border border-border bg-background p-4 text-sm leading-relaxed text-foreground">
                  {selectedItem.message}
                </p>
              </div>

              <Separator />

              {/* Triage controls */}
              <FieldGroup>
                <Field>
                  <FieldLabel id="feedback-status-label">Status</FieldLabel>
                  <ToggleGroup
                    type="single"
                    value={selectedItem.status}
                    aria-labelledby="feedback-status-label"
                    onValueChange={(value) => {
                      if (value && value !== selectedItem.status) {
                        void onUpdateStatus(selectedItem, value as FeedbackStatus);
                      }
                    }}
                    className="w-full"
                  >
                    <ToggleGroupItem
                      value="new"
                      disabled={busyId === selectedItem.id}
                      className="flex-1"
                    >
                      New
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="reviewed"
                      disabled={busyId === selectedItem.id}
                      className="flex-1"
                    >
                      Reviewed
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="resolved"
                      disabled={busyId === selectedItem.id}
                      className="flex-1"
                    >
                      Resolved
                    </ToggleGroupItem>
                  </ToggleGroup>
                </Field>

                <Field>
                  <FieldLabel htmlFor="feedback-admin-note">Internal admin note</FieldLabel>
                  <Textarea
                    id="feedback-admin-note"
                    value={noteDrafts[selectedItem.id] ?? ''}
                    onChange={(e) => onNoteDraftChange(selectedItem.id, e.target.value)}
                    placeholder="Add triage notes or follow-up details..."
                    rows={3}
                  />
                  <FieldDescription>
                    Visible only to administrators inside this console.
                  </FieldDescription>
                  <div className="flex justify-end pt-1">
                    <Button
                      size="sm"
                      disabled={busyId === selectedItem.id}
                      onClick={() => void onSaveNote(selectedItem)}
                    >
                      {busyId === selectedItem.id && <Spinner data-icon="inline-start" />}
                      Save note
                    </Button>
                  </div>
                </Field>
              </FieldGroup>
            </SheetBody>

            <SheetFooter>
              <Button
                variant="outline-destructive"
                size="sm"
                disabled={busyId === selectedItem.id}
                onClick={() => setDeleteTarget(selectedItem)}
              >
                <Trash2 data-icon="inline-start" aria-hidden="true" />
                Delete
              </Button>

              <div className="flex items-center gap-2">
                {selectedIndex !== -1 && filtered.length > 1 && (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      disabled={selectedIndex <= 0}
                      onClick={() => setSelectedId(filtered[selectedIndex - 1].id)}
                      aria-label="Previous feedback"
                    >
                      <ChevronLeft aria-hidden="true" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      disabled={selectedIndex >= filtered.length - 1}
                      onClick={() => setSelectedId(filtered[selectedIndex + 1].id)}
                      aria-label="Next feedback"
                    >
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  </div>
                )}
                <Button variant="outline" size="sm" onClick={() => setSelectedId(null)}>
                  Done
                </Button>
              </div>
            </SheetFooter>
          </SheetContent>
        )}
      </Sheet>

      {/* Delete Confirmation AlertDialog */}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete feedback entry?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the message submitted by{' '}
              <span className="font-medium text-foreground">{deleteTarget?.senderName}</span>.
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
              Delete feedback
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
