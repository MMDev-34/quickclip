const CREATOR_KEYS_PREFIX = 'quickclip-room-creator-keys:';

function storageKey(zprn: string): string {
  return `${CREATOR_KEYS_PREFIX}${zprn.trim().toUpperCase()}`;
}

function readMap(zprn: string): Record<string, string> {
  if (!zprn.trim()) return {};
  try {
    const raw = localStorage.getItem(storageKey(zprn));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'string' && /^[a-f0-9]{64}$/.test(val)) {
        result[key.toUpperCase()] = val;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeMap(zprn: string, map: Record<string, string>): void {
  if (!zprn.trim()) return;
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(storageKey(zprn));
    } else {
      localStorage.setItem(storageKey(zprn), JSON.stringify(map));
    }
  } catch {
    // ignore storage errors
  }
}

export function generateRoomCreatorKeyHash(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function saveRoomCreatorKey(zprn: string, roomCode: string, keyHash: string): void {
  if (!/^[a-f0-9]{64}$/.test(keyHash)) return;
  const code = roomCode.trim().toUpperCase();
  const map = readMap(zprn);
  map[code] = keyHash;
  writeMap(zprn, map);
}

export function getRoomCreatorKey(zprn: string, roomCode: string): string | null {
  const code = roomCode.trim().toUpperCase();
  const map = readMap(zprn);
  return map[code] ?? null;
}

export function hasRoomCreatorKey(zprn: string, roomCode: string): boolean {
  return getRoomCreatorKey(zprn, roomCode) !== null;
}

export function removeRoomCreatorKey(zprn: string, roomCode: string): void {
  const code = roomCode.trim().toUpperCase();
  const map = readMap(zprn);
  if (!(code in map)) return;
  delete map[code];
  writeMap(zprn, map);
}
