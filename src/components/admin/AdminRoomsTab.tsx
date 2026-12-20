import { Radio, RefreshCw, Shield } from 'lucide-react';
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
import type { RoomLogEntry } from '../../types';

interface AdminRoomsTabProps {
  googleAdminConnected: boolean;
  googleAuthBusy: boolean;
  loadingRooms: boolean;
  rooms: RoomLogEntry[];
  roomBusyCode: string | null;
  onConnectGoogleAdmin: () => Promise<void>;
  onReloadRooms: () => Promise<void>;
  onExpireRoom: (room: RoomLogEntry) => Promise<void>;
}

function formatLogDateTime(ts: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '—';
  try {
    return new Date(ts).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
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
}: AdminRoomsTabProps) {
  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle>Live &amp; expired room logs</CardTitle>
        <CardDescription>
          Rooms are automatically deleted when they expire. Review room history and force-expire
          live rooms.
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
              Reload logs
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
              Sign in with the designated admin Google account ({ADMIN_GOOGLE_EMAIL}) to view room
              logs or force-expire live rooms.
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
                <EmptyTitle>No room logs found</EmptyTitle>
                <EmptyDescription>
                  Live and expired room logs will appear here once rooms are created.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Created</TableHead>
                  <TableHead>Expired</TableHead>
                  <TableHead>Code</TableHead>
                  <TableHead>Room name</TableHead>
                  <TableHead>Creator</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rooms.map((r) => {
                  const busy = roomBusyCode === r.code;
                  const isLive = r.status === 'active';
                  return (
                    <TableRow key={r.code}>
                      <TableCell className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {formatLogDateTime(r.createdAt)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        {isLive ? '—' : formatLogDateTime(r.expiredAt)}
                      </TableCell>
                      <TableCell className="font-mono font-medium text-primary tabular-nums whitespace-nowrap">
                        {formatRoomCode(r.code)}
                      </TableCell>
                      <TableCell className="font-medium text-foreground">{r.name}</TableCell>
                      <TableCell className="text-muted-foreground whitespace-nowrap">
                        {r.creatorName}{' '}
                        <span className="font-mono text-[11px] tabular-nums">
                          ({r.creatorZprn || '–'})
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant={isLive ? 'positive' : 'secondary'}>
                          {isLive ? 'Live' : 'Expired'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {isLive ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy}
                            onClick={() => void onExpireRoom(r)}
                          >
                            {busy && <Spinner data-icon="inline-start" />}
                            Force expire
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
