# KenTex Infrastructure & External Setup Guide

This document describes the external services and local steps required to complete KenTex's testing and production infrastructure. None of these secrets should ever be committed to source control.

## 1. Running Firestore Security Rules Emulator Tests

The repository includes `firebase.json` and a multi-user `@firebase/rules-unit-testing` suite at `tests/firestore.rules.test.ts`.

**Prerequisite**: Java 11+ (not installed in the cloud build container).

```bash
# Run against the local Firestore emulator
npm run test:rules
```

The emulator suite verifies:
- Unauthenticated access denials
- Cross-user profile, KenTex ID, and username impersonation blocks
- Strict owner-only access to `users_private`, `privacy_settings`, `fcm_tokens`, and `devices`
- Rejection of private JWK `'d'` parameters in `encryption_key_bundles`
- Direct conversation and group admin permission boundaries
- Per-user message reactions (`/reactions/{uid}`) preventing cross-user tampering
- Group sender-key envelope (`/sender_keys/{docId}`) recipient-only reads
- Story privacy (`hiddenFromUids` forbidden on `everyone`, explicit `audienceUids` allowlists)
- Admin privileges requiring `email_verified == true` and read-only `/admins`
- Safe account cleanup preventing cross-user deletion and preserving `/user_ids`

## 2. WebRTC TURN Relay Configuration (Voice & Video Calls)

KenTex defaults to public Google STUN servers (`stun:stun.l.google.com:19302`). STUN alone fails on many mobile carrier NATs and strict corporate firewalls.

To enable cross-network calling, deploy or subscribe to a TURN relay (e.g., self-hosted `coturn`, Cloudflare Calls, Metered, or Twilio NTS) and set:

```bash
VITE_TURN_URL="turn:turn.example.com:3478,turns:turn.example.com:5349"
VITE_TURN_USERNAME="<short-lived-or-relay-username>"
VITE_TURN_CREDENTIAL="<short-lived-or-relay-credential>"
```

**Production recommendation**: Generate ephemeral time-limited TURN credentials from a trusted backend endpoint rather than exposing long-lived static credentials in client env vars.

**Status**: Cross-network reliability has **not** been tested without an active TURN relay.

## 3. Firebase Cloud Messaging (Web Push Notifications)

Client-side FCM registration (`src/lib/messaging.ts`), owner-only token storage (`/fcm_tokens/{uid}/tokens/{tokenId}`), and a preview-hiding service worker (`public/firebase-messaging-sw.js`) are prepared.

Required external setup:
1. In **Firebase Console -> Project Settings -> Cloud Messaging**, generate a **Web Push certificate (VAPID key)**.
2. Set `VITE_FIREBASE_VAPID_KEY` in the app's environment variables.
3. Deploy a trusted server-side trigger (Cloud Function or backend using `firebase-admin`) that reads recipients' `/fcm_tokens/{uid}/tokens/*` and dispatches **data-only** FCM payloads with `previewHidden: "true"` and no plaintext E2EE message bodies for `message`, `missed_call`, `contact_request`, and `security` events.

## 4. Email/Password Authentication

In **Firebase Console -> Authentication -> Sign-in method**, enable **Email/Password** if users should register with email in addition to Google Sign-In.

## 5. Group End-to-End Encryption Notes

KenTex now encrypts new group chats on-device using a random 256-bit AES-256-GCM **epoch key** wrapped individually for each authorized member via ECDH P-256 + HKDF-SHA256 (`/conversations/{id}/sender_keys/{epoch}_{uid}`). Adding members or manually rotating creates a new epoch key. Groups missing any member's public key bundle remain honestly labeled as **TLS only (not end-to-end encrypted)**.

For full Signal-grade group security (per-device Sender Keys ratchet, forward secrecy per message, post-compromise recovery, and out-of-order message key handling), integrate an audited library such as `libsignal` or MLS and commission an independent third-party cryptography audit before handling sensitive production communications.
