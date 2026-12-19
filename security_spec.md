# QuickClip Firestore Security Specification

## 1. Data Invariants
1. A user profile at `/users/{userId}` can only be read, created, or updated by `request.auth.uid == userId` with a valid `^[A-Z0-9]{6,20}$` ZPRN identifier.
2. A room at `/rooms/{roomCode}` must use a strict 6-character cryptographic code matching `roomCode`, set `creatorUid == request.auth.uid`, start with `status == 'active'`, and enforce `createdAt == request.time`.
3. Once a room reaches `status == 'expired'`, no further updates, participant joins, or clip writes are permitted.
4. A room's password hash at `/rooms/{roomCode}/private/security` is strictly readable and writable only by the room creator (`creatorUid == request.auth.uid`).
5. A participant document at `/rooms/{roomCode}/participants/{uid}` cannot be created if the room is expired, locked (unless creator), the user is in `/rooms/{roomCode}/banned/{uid}`, or `room.hasPassword == true` without a matching `passcodeProof`.
6. Clips at `/rooms/{roomCode}/clips/{clipId}` can only be read, listed, or created by active, non-banned room members while the room is active and not expired, and only when `allowParticipantPosts == true` or the caller is the room creator.
7. Every clip enforces `authorUid == request.auth.uid`, `content.size() <= 16384`, `sizeBytes <= 16384`, and `createdAt == request.time`.
8. The shared room board at `/rooms/{roomCode}/board/main` is readable only by active, non-banned room members and writable only when `allowParticipantPosts == true` or by the room creator, with `content.size() <= 16384` and `updatedAt == request.time`.
9. Personal saved texts at `/users/{userId}/savedTexts/{itemId}` are strictly owned and accessible only by `request.auth.uid == userId`.
10. Registered student accounts store PBKDF2 PIN and recovery hashes in `/studentAccounts/{zprn}/private/secret` with `allow get, list: if false;` so hashes are never readable by any client.
11. Writing `/users/{userId}` requires a verified `/studentAccounts/{zprn}/sessions/{uid}` document proving the 6-digit PIN matches `private/secret.pinHash`, and resetting a forgotten PIN requires `recoveryProof == private/secret.recoveryHash` verified server-side against college student records.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Room Create**: Adding `isAdmin: true` to `/rooms/{code}` -> blocked by `hasOnly(...)`.
2. **Creator Impersonation**: Creating `/rooms/{code}` with `creatorUid: "victim_uid"` -> blocked by `incoming().creatorUid == request.auth.uid`.
3. **Unauthenticated Write**: Writing to `/rooms/{code}` when `request.auth == null` -> blocked by `isVerifiedUser()`.
4. **Password Hash Theft**: Reading `/rooms/{code}/private/security` as a non-creator -> blocked by `isRoomCreator(roomCode)`.
5. **Password Bypass Join**: Creating `/rooms/{code}/participants/{uid}` on a password-protected room with empty or wrong `passcodeProof` -> blocked by `passcodeProof == get(.../private/security).data.passwordHash`.
6. **Locked Room Entry**: Non-creator joining `/rooms/{code}/participants/{uid}` when `isLocked == true` -> blocked by `!roomData(roomCode).isLocked`.
7. **Banned User Re-entry**: Kicked user in `/rooms/{code}/banned/{uid}` attempting to recreate `/rooms/{code}/participants/{uid}` -> blocked by `!isRoomBanned(roomCode)`.
8. **Read-Only Post Bypass**: Non-creator posting a clip when `allowParticipantPosts == false` -> blocked by `roomData(roomCode).allowParticipantPosts || isRoomCreator(roomCode)`.
9. **Oversized Clip / Denial of Wallet**: Posting a clip with `content` > 16,384 chars -> blocked by `data.content.size() <= 16384`.
10. **Terminal State Mutation**: Modifying a room or posting a clip after `status == 'expired'` -> blocked by `existing().status != 'expired'` and `isRoomActive(roomCode)`.
11. **Clip Author Spoofing / Force Pin**: Non-creator creating a clip with `pinned: true` or `authorUid: "other"` -> blocked by `data.pinned == false` and `data.authorUid == request.auth.uid`.
12. **Cross-User Profile Scrape**: Listing `/users` or reading `/users/{otherUid}` -> blocked by `isOwner(userId)` and no `list` rule.
