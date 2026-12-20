# KenTex Security & Infrastructure Status

This document records the current implementation and verification status across all 7 priorities without claiming production readiness until live emulator tests, TURN relay setup, FCM backend delivery, and an independent cryptography audit are completed.

## Modified & Added Files

- `firebase.json` — Local Firestore emulator configuration (`rules: "firestore.rules"`, port `8080`).
- `package.json` — Added `test:security` and `test:rules` scripts; added `@firebase/rules-unit-testing` devDependency.
- `.env.example` — Documented optional `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL`, and `VITE_FIREBASE_VAPID_KEY` (no secrets).
- `firebase-blueprint.json` — Added `MessageReaction`, `GroupSenderKeyEnvelope`, `FcmToken` schemas and collection paths, plus optional `currentKeyEpoch` / `keyEpoch`.
- `firestore.rules` — Added `/reactions/{uid}` (removing legacy shared `reactions` update branch), `/sender_keys/{docId}`, `/fcm_tokens/{uid}/tokens/{tokenId}`, optional `currentKeyEpoch` / `keyEpoch`, and strict `hiddenFromUids == []` enforcement on `visibility == 'everyone'` stories (with `!audienceUids.hasAny(hiddenFromUids)`). **NOT deployed in this turn** pending live emulator verification.
- `src/lib/types.ts` — Added `MessageReaction`, `GroupSenderKeyEnvelope`, `FcmTokenRecord`, and optional `currentKeyEpoch` / `keyEpoch`.
- `src/lib/crypto.ts` — Added standard Web Crypto helpers: `generateGroupEpochKey`, `wrapGroupKeyForPeer`, `unwrapGroupKeyFromSender`, `encryptGroupMessage`, and `clearLocalKeyStore`.
- `src/lib/services.ts` — Added `distributeGroupEpochKey`, `fetchMyGroupEpochKeys`, `rotateGroupKeyEpoch`, encrypted group send/edit support, `toggleUserMessageReaction` (per-user subcollection), and expanded `deleteCurrentAccount` cleanup (devices, owned username, FCM tokens, local keystore; preserves `/user_ids/{kentexId}`).
- `src/lib/webrtc.ts` — Added optional TURN env configuration (`hasTurnServerConfigured`), SDP sanity validation, remote ICE candidate buffering, and bounded `restartIce()` recovery.
- `src/lib/messaging.ts` — Added privacy-preserving FCM token registration (`registerWebPushToken`), foreground message handling, and preview masking (`formatSafeNotificationPreview`).
- `public/firebase-messaging-sw.js` — Added FCM background push service worker hiding private message previews by default.
- `src/components/ChatWorkspace.tsx` — Wired live per-user `/reactions` subcollection listeners, group epoch decryption, honest group encryption labels (TLS-only groups are never labeled end-to-end encrypted), key rotation on adding members, and manual **Rotate Group Key** button for admins.
- `src/components/StoriesView.tsx` — Restricted `hiddenFromUids` to `custom` visibility stories only, with explicit audience notice.
- `src/components/SettingsView.tsx` — Updated encryption/TURN descriptions and added browser push activation control.
- `src/App.tsx` — Added `where('hiddenFromUids', '==', [])` to public stories query to satisfy strict query-safe Firestore rules.
- `tests/firestore.rules.test.ts` — Complete multi-user `@firebase/rules-unit-testing` suite (ready to run with Java 11+).
- `tests/security.audit.test.ts` — Expanded automated security & crypto verification suite.
- `docs/INFRASTRUCTURE_SETUP.md` — Setup guide for Firestore Emulator, TURN relay, FCM backend sender, and Signal Sender Keys roadmap.

## Verification Status Matrix

| Priority | Status | Evidence / Outstanding Requirement |
| :--- | :--- | :--- |
| **1. Firestore Security Testing** | **Implemented, Emulator NOT Executed** | `firebase.json` + `tests/firestore.rules.test.ts` type-check cleanly (`tsc --noEmit`). **Java (JVM) is not installed** in this container, so `npm run test:rules` was **not** run. Run locally with Java 11+ before deploying updated rules. |
| **2. Message Reaction Security** | **Implemented & Statically/Type Tested (Rules Not Yet Deployed)** | Moved to `/messages/{messageId}/reactions/{uid}`, removed legacy shared `reactions` update branch from `firestore.rules`, updated `ChatWorkspace.tsx` to preserve reaction pills UI. Needs live emulator verification before deployment. |
| **3. Story Privacy** | **Implemented & Statically/Type Tested (Rules Not Yet Deployed)** | Forbids non-empty `hiddenFromUids` on `visibility == 'everyone'`, blocks overlap with `audienceUids`, enforces `where('hiddenFromUids', '==', [])` in `App.tsx`, and clears `hiddenFromUids` for non-custom stories in `StoriesView.tsx`. Needs live emulator verification before deployment. |
| **4. Group End-to-End Encryption** | **Partially Implemented & Crypto-Tested** | Random 256-bit AES-256-GCM epoch keys wrapped per member via ECDH P-256 + HKDF-SHA256 (`tests/security.audit.test.ts` verifies authorized unwrap, third-party rejection, and epoch rotation). TLS-only groups are honestly labeled and never called E2EE. Full per-device Signal Sender Keys / MLS double-ratchet forward secrecy and third-party audit are still outstanding. |
| **5. Voice & Video Calling** | **Hardened & Build-Tested (Cross-Network Untested)** | Added optional TURN env support, SDP validation, ICE candidate buffering, and bounded `restartIce()` recovery. Cross-network reliability is **untested** until an actual TURN relay is configured and tested across separate NATs. |
| **6. Account & Device Cleanup** | **Implemented & Statically/Type Tested** | `deleteCurrentAccount()` verifies `auth.currentUser.uid === uid`, deletes owned `/devices`, owned `/usernames/{name}`, `/fcm_tokens/{uid}/tokens/*`, profile/private/privacy/key bundle docs, wipes local IndexedDB keystore + device ID, and preserves `/user_ids/{kentexId}` to prevent ID reuse. Needs live emulator test verification. |
| **7. Push Notifications (FCM)** | **Prepared (External Setup Required)** | Client helper (`src/lib/messaging.ts`), owner-only token rules, preview-hiding service worker (`public/firebase-messaging-sw.js`), and Settings UI button are implemented. Requires `VITE_FIREBASE_VAPID_KEY` and a trusted server-side sender (Cloud Function / Admin SDK) to actually dispatch pushes. |

## Executed Checks

- `npx tsx tests/security.audit.test.ts` — **24 passed, 0 failed**
- `tsc --noEmit` — **Passed (0 errors)**
- `vite build` — **Succeeded (0 errors)**
- `npm run test:rules` (Firestore Emulator) — **Not executed** (Java not installed in this container)
- **Firestore rules deployment** — **Intentionally held back** (previous Turn 3 rules remain deployed) because updated rules have not yet been verified against a live Firestore Emulator.
