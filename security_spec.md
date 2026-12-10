# Kova Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Every document across `settings`, `sessions`, `messages`, `memories`, `skills`, `automations`, and `artifacts` is strictly isolated under `/users/{userId}/...`.
2. A caller must be authenticated (`request.auth != null`) and have a verified email (`request.auth.token.email_verified == true`), and `request.auth.uid == userId` on every read and write.
3. Every document's `ownerId` must equal `request.auth.uid` on create and remain immutable on update.
4. A message under `/users/{userId}/sessions/{sessionId}/messages/{messageId}` cannot be created unless the parent session `/users/{userId}/sessions/{sessionId}` exists and belongs to `userId`, and `incoming().sessionId == sessionId`.
5. Every string field enforces strict `.size()` bounds and ID fields match `^[a-zA-Z0-9_\-]+$` (slugs match `^[a-z0-9\-]+$`).
6. Every array field (`tags`, `triggers`, `toolSummaries`, `citationLinks`) enforces a hard `.size() <= MAX` cap and validates element types.
7. Timestamps (`createdAt` on create, `updatedAt` on create/update) must equal `request.time`, and `createdAt` is immutable after creation.
8. Archived sessions (`status == 'archived'`) are terminal and cannot be modified via update.

## 2. The Dirty Dozen Payloads (All Must Fail With PERMISSION_DENIED)
1. **Cross-Tenant Read**: User B attempts `get` or `list` on `/users/userA/memories`.
2. **Owner Spoofing**: User A creates `/users/userA/memories/m1` with `ownerId: "userB"`.
3. **Unverified Email Write**: Caller with `email_verified: false` attempts to create a memory or skill.
4. **Shadow / Ghost Field Injection**: User A creates a memory with an extra `"isAdmin": true` key.
5. **Path ID Poisoning**: User A attempts to create a document with a 200-char or symbol-laden ID (`../evil`).
6. **Orphan Message Write**: User A creates a message under `/users/userA/sessions/nonexistent/messages/msg1`.
7. **Session ID Mismatch**: User A creates a message under `sessions/s1` with `sessionId: "s2"`.
8. **Immutable Field Tampering**: User A updates `createdAt` or `ownerId` on an existing skill.
9. **Client Timestamp Forgery**: User A creates a memory with a forged `createdAt` not equal to `request.time`.
10. **Array Exhaustion / Type Poisoning**: User A submits 25 tags or a numeric element in `tags: [123]`.
11. **Oversized String Denial-of-Wallet**: User A submits a 50,000-character memory `title`.
12. **Terminal Session Modification**: User A attempts to update a session whose existing `status` is `'archived'`.
