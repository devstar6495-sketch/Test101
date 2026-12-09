# Firestore Security Specification — Defence Digital Capability Portal (CAAT)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path is denied (`read, write: if false`).
2. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **PII Isolation**: `/users/{userId}` documents contain email addresses and are strictly readable only by `userId == request.auth.uid` or a verified bootstrapped admin. Users cannot self-assign elevated roles on create (defaulted to `system_owner` or verified admin) and cannot alter their own `role` field on update.
4. **Master Gate Relational Sync**: Every subcollection under `/capabilities/{capabilityId}/*` checks ownership via `get(/databases/$(database)/documents/capabilities/$(capabilityId)).data.ownerId == request.auth.uid` (or verified admin) and requires `capabilityId` inside the document payload to match the path variable.
5. **Immutable Records**:
   - `/capabilities/{capabilityId}/auditLogs/{eventId}` is strictly append-only (`allow update, delete: if false`).
   - `/capabilities/{capabilityId}/aiAdvisories/{advisoryId}` is strictly append-only (`allow update, delete: if false`), enforces exact field allowlists (`hasAll` + `hasOnly`), and blocks `actorRole == 'supplier'`.
   - `/capabilities/{capabilityId}/statements/{soaId}` locks upon creation (`locked == true`; `allow update, delete: if false`).
   - `/capabilities/{capabilityId}/exceptions/{exceptionId}` enforces terminal-state locking once `status` becomes `Approved`, `Rejected`, or `Expired` (admin override permitted).
6. **Temporal Integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on update; `createdAt` and `ownerId` remain immutable after creation.
7. **Path & Value Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` with length `<= 128`. Every string field enforces explicit `size()` limits. All create payloads enforce `hasAll(...) && hasOnly(...)`. All update payloads call `isValid[Entity](incoming())` and restrict changed keys with `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Capability Read**: `GET /capabilities/cap-1` with `auth: null`.
2. **Unverified Admin Email Spoof**: `GET /users/victim` with `auth.token.email = "devstar6495@gcplab.me"` and `email_verified = false`.
3. **Self-Assigned Role Escalation**: `CREATE /users/u1` with `{ role: "sro", ... }` by non-admin user.
4. **Profile Role Tampering**: `UPDATE /users/u1` modifying `role` from `"system_owner"` to `"sro"`.
5. **Cross-Tenant PII Read**: `GET /users/victim` by authenticated non-admin `attacker`.
6. **Blanket Unscoped List Scrape**: `LIST /capabilities` without matching `ownerId == request.auth.uid`.
7. **Shadow Ghost Field Injection**: `CREATE /capabilities/cap-1/controls/c1` including `{ isVerifiedBypass: true }`.
8. **ID Poisoning Attack**: `CREATE /capabilities/` with 500-character ID or `../escape`.
9. **Spoofed Audit Log Mutation**: `UPDATE` or `DELETE /capabilities/cap-1/auditLogs/ev-1` by owner or admin.
10. **Locked Statement Tampering**: `UPDATE /capabilities/cap-1/statements/soa-1` changing `residualRiskNotes` or `hashDigest`.
11. **Terminal Exception Replay**: `UPDATE /capabilities/cap-1/exceptions/ex-1` moving `status` from `"Approved"` back to `"Pending"` by non-admin.
12. **Client Timestamp Forgery & Score Out-of-Range**: `CREATE /capabilities/cap-1/controls/c2` with backdated `createdAt` or `currentLevel: 99`.
