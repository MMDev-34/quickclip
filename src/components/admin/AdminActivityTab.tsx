import { useState } from 'react';
import { Activity, Trash2, Users } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/src/components/ui/alert-dialog';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/src/components/ui/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/src/components/ui/empty';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';
import type { AdminOverviewData } from '../../types';
import { formatDateTime, formatEventLabel, getEventBadgeVariant } from './adminFormatters';

interface AdminActivityTabProps {
  recentVisits: AdminOverviewData['recentVisits'];
  accountEvents: AdminOverviewData['accountEvents'];
  onClearVisits: () => Promise<void>;
}

export function AdminActivityTab({
  recentVisits,
  accountEvents,
  onClearVisits,
}: AdminActivityTabProps) {
  const [clearOpen, setClearOpen] = useState(false);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>Website visits ({recentVisits.length})</CardTitle>
          <CardDescription>Recent route loads by signed-in students and guests.</CardDescription>
          {recentVisits.length > 0 && (
            <CardAction>
              <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
                <AlertDialogTrigger asChild>
                  <Button variant="outline-destructive" size="xs">
                    <Trash2 data-icon="inline-start" aria-hidden="true" />
                    Clear logs
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Clear website visit logs?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This permanently deletes the recorded visit log entries from the admin
                      database.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={async (e) => {
                        e.preventDefault();
                        await onClearVisits();
                        setClearOpen(false);
                      }}
                    >
                      Clear logs
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </CardAction>
          )}
        </CardHeader>

        <CardContent className="px-0 pb-0">
          {recentVisits.length === 0 ? (
            <div className="px-5 pb-5">
              <Empty className="py-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Activity aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>No visit records yet</EmptyTitle>
                  <EmptyDescription>Page visits will appear here automatically.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            </div>
          ) : (
            <div className="max-h-[480px] overflow-y-auto border-t border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>Route &amp; visitor</TableHead>
                    <TableHead>Device</TableHead>
                    <TableHead className="text-right">Time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentVisits.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span className="font-mono text-xs font-medium text-foreground">
                            {v.path}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {v.zprn ? `ZPRN ${v.zprn}` : `Guest ${v.visitorId.slice(0, 8)}`}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-[11px] text-muted-foreground whitespace-nowrap">
                        {v.device} · {v.referrerType}
                      </TableCell>
                      <TableCell className="text-right font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatDateTime(v.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>Account lifecycle audit ({accountEvents.length})</CardTitle>
          <CardDescription>Logins, registry changes, bans, and self-deletions.</CardDescription>
        </CardHeader>

        <CardContent className="px-0 pb-0">
          {accountEvents.length === 0 ? (
            <div className="px-5 pb-5">
              <Empty className="py-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Users aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>No account audit events yet</EmptyTitle>
                  <EmptyDescription>
                    Lifecycle events from admin actions and student logins appear here.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            </div>
          ) : (
            <div className="max-h-[480px] overflow-y-auto border-t border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead>Event</TableHead>
                    <TableHead>Account &amp; detail</TableHead>
                    <TableHead className="text-right">Time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accountEvents.map((ev) => (
                    <TableRow key={ev.id}>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={getEventBadgeVariant(ev.eventType)}>
                          {formatEventLabel(ev.eventType)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {ev.zprn && (
                              <span className="font-mono text-[11px] font-medium text-primary tabular-nums">
                                {ev.zprn}
                              </span>
                            )}
                            {ev.studentName && (
                              <span className="text-xs font-medium text-foreground">
                                {ev.studentName}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-muted-foreground">{ev.detail}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatDateTime(ev.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
