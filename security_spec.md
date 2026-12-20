# KenTex Security Specification

## Core Data Invariants
1. **Permanent Unique KenTex IDs**: Once written to `/user_ids/{kentexId}`, the mapping `{ kentexId, uid, createdAt }` is immutable and cannot be overwritten, reassigned, or deleted by non-admins.
2. **Strict PII Isolation**: Email addresses, phone numbers, and 2FA settings are stored exclusively in `/users_private/{uid}`, readable and writable only by the owning UID. Public `/profiles/{uid}` documents never contain email or phone fields.
3. **Zero Enumeration on Identity Registries**: `/user_ids`, `/usernames`, and `/profiles` forbid non-admin `list` queries. Users resolve peers via exact `get` lookups on `/user_ids/{kentexId}` or `/usernames/{username}`.
4. **End-to-End Encryption Key Hygiene**: Only public JWK material (`ecdhPublicJwk`, `signingPublicJwk`, SHA-256 `fingerprint`) is written to `/encryption_key_bundles/{uid}`. Private keys remain strictly inside browser IndexedDB.
5. **Participant-Bound Conversation Access**: Messages, member preferences, and typing indicators inherit access control from the parent `/conversations/{conversationId}` document's `participantUids`.
6. **Verified Admin Gate**: Moderation actions on `/reports` and account suspension require `request.auth.token.email_verified == true` matching the configured admin email or an entry in `/admins/{uid}`.

## Adversarial Test Cases ("Dirty Dozen")
1. Unauthenticated read on `/profiles/{uid}` -> Denied.
2. Non-owner read on `/users_private/{otherUid}` -> Denied.
3. Overwriting an existing `/user_ids/KTX-12345678` entry -> Denied.
4. Spoofed `ownerUid` / `uid` / `senderUid` mismatching `request.auth.uid` -> Denied.
5. Shadow field injection (`isAdmin: true`, `isVerified: true`) on `/profiles/{uid}` -> Denied by `hasOnly()`.
6. Spoofed admin email with `email_verified: false` -> Denied by `isAdmin()`.
7. Oversized message ID (>128 chars or invalid regex) -> Denied by `isValidId()`.
8. Blanket `list` scraping of `/profiles`, `/user_ids`, or `/usernames` -> Denied.
9. Reading `/conversations/{id}/messages` as a non-participant -> Denied by parent Master Gate.
10. Modifying `createdAt` or `kentexId` after profile creation -> Denied by immutability guards.
11. Client-forged `createdAt` timestamp not equal to `request.time` -> Denied.
12. Mutating a `calls/{callId}` document from `ended` or `declined` back to `active` -> Denied by terminal state lock.
