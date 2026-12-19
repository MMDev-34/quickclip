/**
 * Dirty Dozen Security Rule Verification Matrix for QuickClip Firestore Rules.
 * Documents the expected PERMISSION_DENIED assertions against firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  {
    name: 'Shadow field injection on /rooms/{roomCode}',
    path: '/rooms/A9R2BD',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Creator UID impersonation on /rooms/{roomCode}',
    path: '/rooms/A9R2BD',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Unauthenticated write (request.auth == null)',
    path: '/rooms/A9R2BD',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Non-creator read of /rooms/{roomCode}/private/security',
    path: '/rooms/A9R2BD/private/security',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Password bypass join with invalid passcodeProof',
    path: '/rooms/A9R2BD/participants/student2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Locked room join by non-creator',
    path: '/rooms/A9R2BD/participants/student2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Banned student re-entry into /participants',
    path: '/rooms/A9R2BD/participants/bannedStudent',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Participant posting when allowParticipantPosts == false',
    path: '/rooms/A9R2BD/clips/clip123456',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Oversized clip exceeding 16384 bytes',
    path: '/rooms/A9R2BD/clips/clip123456',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Mutation on expired room (status == expired)',
    path: '/rooms/A9R2BD',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Clip author spoofing or force pinning on create',
    path: '/rooms/A9R2BD/clips/clip123456',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Cross-user /users/{otherUid} profile read or list',
    path: '/users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
] as const;
