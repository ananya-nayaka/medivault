# MediVault Firestore Security Specification (Phase 0)

## Data Invariants
1. **Identity & Role Integrity**: Users cannot self-assign `super_admin` on profile creation (`role` is restricted to non-admin roles `patient`, `doctor`, `hospital`, `laboratory`, `pharmacy`). Only the bootstrapped verified owner or `/admins/{uid}` grants admin access.
2. **PII Isolation**: Email, phone, allergies, and emergency contacts reside strictly in `/users/{userId}/private/info` and can only be read or written by the verified owner (`request.auth.uid == userId`) or a verified admin.
3. **Master Gate on Subcollections**: Writes to `/users/{userId}/records/{recordId}` and `/users/{userId}/private/{docId}` verify that the parent `/users/{userId}` document exists.
4. **Revocable QR Terminal Locking**: Once a `qrTokens/{tokenId}` document transitions to `status == 'revoked'`, non-admin clients cannot reactivate it.
5. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must equal `request.time` and `createdAt` is immutable.
6. **Zero Blanket Listing**: Every `allow list` rule enforces ownership (`resource.data.ownerUid == request.auth.uid || isAdmin()`).

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/users/u1` -> Denied (`!isSignedIn()`).
2. Creating `/users/u1` with `role: 'super_admin'` -> Denied (privilege escalation blocked).
3. Updating `/users/u1` with ghost field `isVerified: true` -> Denied (`keys().hasOnly` / `affectedKeys().hasOnly`).
4. Creating `/users/u2` while signed in as `u1` -> Denied (`uid != request.auth.uid`).
5. Reading `/users/u2/private/info` as `u1` -> Denied (PII isolation).
6. Reading `/users/u1` with unverified email spoofing admin email (`email_verified: false`) -> Denied (`email_verified == true` check).
7. Creating `/users/u1/records/r1` without parent `/users/u1` existing -> Denied (Master Gate `exists()` check).
8. Creating `/qrTokens/QR-1` with client-forged `createdAt: "2020-01-01"` -> Denied (`createdAt == request.time`).
9. Updating a `revoked` `/qrTokens/QR-1` back to `status: 'active'` -> Denied (terminal state lock).
10. Listing `/qrTokens` without `where('ownerUid', '==', uid)` -> Denied (`allow list` enforces `resource.data.ownerUid == request.auth.uid`).
11. Injecting a 2000-character string into `displayName` or `tokenId` -> Denied (`.size()` & regex guard).
12. Deleting another user's `/users/u2/records/r1` as `u1` -> Denied (`isOwner(userId)`).
