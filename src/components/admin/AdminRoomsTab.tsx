import { useState } from 'react';
import { Radio, RefreshCw, Shield, Trash2 } from 'lucide-react';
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
import { formatRoomCode } from '../../api';
import { ADMIN_GOOGLE_EMAIL } from '../../services/firestoreAdmin';
import type { RoomPublicSummary } from '../../types';

interface AdminRoomsTabProps {
  googleAdminConnected: boolean;
  googleAuthBusy: boolean;
  loadingRooms: boolean;
  rooms: RoomPublicSummary[];
  roomBusyCode: string | null;
  onConnectGoogleAdmin: () => Promise<void>;
  onReloadRooms: () => Promise<void>;
  onExpireRoom: (code: string) => Promise<void>;
  onDeleteRoom: (code: string) => Promise<void>;
}

export function AdminRoomsTab({
  googleAdminConnected,
  googleAuthBusy,
  loadingRooms,
  rooms,
  roomBusyCode,
  onConnectGoogleAdmin,
  onReloadRooms,
  onExpireRoom,
  onDeleteRoom,
}: AdminRoomsTabProps) {
  const [deleteTarget, setDeleteTarget] = useState<RoomPublicSummary | null>(null);

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle>Firestore live rooms moderation</CardTitle>
        <CardDescription>
          Inspect, force-expire, or delete active clip rooms stored in Firestore.
        </CardDescription>
        <CardAction>
          {!googleAdminConnected ? (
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
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={loadingRooms}
              onClick={() => void onReloadRooms()}
            >
              <RefreshCw
                data-icon="inline-start"
                className={loadingRooms ? 'animate-spin' : undefined}
                aria-hidden="true"
              />
              Reload rooms
            </Button>
          )}
        </CardAction>
      </CardHeader>

      <CardContent className={googleAdminConnected ? 'px-0 pb-0' : undefined}>
        {!googleAdminConnected ? (
          <Alert variant="info">
            <Shield aria-hidden="true" />
            <AlertTitle>Firebase Google sign-in required</AlertTitle>
            <AlertDescription>
              Sign in with the designated admin Google account ({ADMIN_GOOGLE_EMAIL}) to inspect or
              expire live Firestore rooms.
            </AlertDescription>
          </Alert>
        ) : loadingRooms ? (
          <div className="flex flex-col gap-3 border-t border-border p-5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <Skeleton key={idx} className="h-9 w-full" />
            ))}
          </div>
        ) : rooms.length === 0 ? (
          <div className="border-t border-border p-6">
            <Empty className="border-0 bg-transparent py-8">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Radio aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>No Firestore rooms found</EmptyTitle>
                <EmptyDescription>
                  Active and expired clip rooms will appear here once created by students.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : (
          <div className="border-t border-border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Code</TableHead>
                  <TableHead>Room name</TableHead>
                  <TableHead>Creator</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rooms.map((r) => {
                  const busy = roomBusyCode === r.code;
                  return (
                    <TableRow key={r.code}>
                      <TableCell className="font-mono font-medium text-primary tabular-nums whitespace-nowrap">
                        {formatRoomCode(r.code)}
                      </TableCell>
                      <TableCell className="font-medium text-foreground">{r.name}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {r.creatorName}{' '}
                        <span className="font-mono text-[11px] tabular-nums">
                          ({r.creatorZprn || '–'})
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={r.status === 'active' ? 'positive' : 'secondary'}
                          className="capitalize"
                        >
                          {r.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {r.status === 'active' && (
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={busy}
                              onClick={() => void onExpireRoom(r.code)}
                            >
                              {busy && <Spinner data-icon="inline-start" />}
                              Force expire
                            </Button>
                          )}
                          <Button
                            variant="outline-destructive"
                            size="icon-xs"
                            disabled={busy}
                            onClick={() => setDeleteTarget(r)}
                            aria-label={`Delete room ${formatRoomCode(r.code)}`}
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
      </CardContent>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Firestore room?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes room{' '}
              <span className="font-mono font-medium text-foreground">
                {deleteTarget ? formatRoomCode(deleteTarget.code) : ''}
              </span>{' '}
              ({deleteTarget?.name}) from Firestore.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={async (e) => {
                e.preventDefault();
                if (!deleteTarget) return;
                await onDeleteRoom(deleteTarget.code);
                setDeleteTarget(null);
              }}
            >
              Delete room
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
