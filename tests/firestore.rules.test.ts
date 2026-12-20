/**
 * KenTex Multi-User Firestore Security Rules Emulator Test Suite
 * Uses @firebase/rules-unit-testing against the local Firestore Emulator.
 *
 * RUN LOCALLY (requires Java 11+):
 *   npm run test:rules
 *
 * NOTE: Java is not installed in the cloud build container, so this suite was
 * compiled/type-checked here but NOT executed against a live JVM emulator.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'kentex-emulator-test';
const ADMIN_EMAIL = 'kazemichael4real@gmail.com';

const PUB_JWK = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };
const PRIV_JWK = { ...PUB_JWK, d: 'jpsQnnGQmL-YBIffH1136cspYG6-0iY7X1fCE9-E9LI' };

let testEnv: RulesTestEnvironment;
let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err instanceof Error ? err.message : String(err)}`);
  }
}

function makeProfile(uid: string, kentexId: string, displayName: string, extra: Record<string, unknown> = {}) {
  return {
    uid,
    kentexId,
    displayName,
    username: '',
    bio: 'Test bio',
    photoUrl: '',
    onlineStatus: 'online',
    isVerified: false,
    suspended: false,
    safetyNumber: '12345 67890',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...extra,
  };
}

function makeKeyBundle(uid: string, kentexId: string, jwk: Record<string, unknown> = PUB_JWK) {
  return {
    uid,
    kentexId,
    ecdhPublicJwk: jwk,
    signingPublicJwk: PUB_JWK,
    fingerprint: 'ABCD:1234:EF56:7890:1122:3344:5566:7788',
    keyVersion: 1,
    updatedAt: serverTimestamp(),
  };
}

async function seedIdentity(uid: string, kentexId: string, name: string, username = '', suspended = false) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const sdb = ctx.firestore();
    await setDoc(doc(sdb, 'user_ids', kentexId), { kentexId, uid, createdAt: new Date() });
    await setDoc(doc(sdb, 'profiles', uid), {
      uid,
      kentexId,
      displayName: name,
      username,
      bio: '',
      photoUrl: '',
      onlineStatus: 'online',
      isVerified: false,
      suspended,
      safetyNumber: '12345 67890',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    if (username) {
      await setDoc(doc(sdb, 'usernames', username), { username, uid, createdAt: new Date() });
    }
    await setDoc(doc(sdb, 'users_private', uid), {
      uid,
      email: `${uid}@example.com`,
      phone: '+10000000000',
      twoFactorEnabled: false,
      notificationPreviewHidden: true,
      notificationsEnabled: true,
      theme: 'dark',
      language: 'en',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await setDoc(doc(sdb, 'privacy_settings', uid), {
      uid,
      profilePhoto: 'contacts',
      phoneNumber: 'nobody',
      lastSeen: 'contacts',
      onlineStatus: 'contacts',
      whoCanContact: 'everyone',
      whoCanAddGroups: 'contacts',
      whoCanCall: 'contacts',
      whoCanViewStories: 'contacts',
      readReceipts: true,
      typingIndicators: true,
      disappearingDefault: 0,
      updatedAt: new Date(),
    });
    await setDoc(doc(sdb, 'encryption_key_bundles', uid), {
      uid,
      kentexId,
      ecdhPublicJwk: PUB_JWK,
      signingPublicJwk: PUB_JWK,
      fingerprint: 'ABCD:1234:EF56:7890:1122:3344:5566:7788',
      keyVersion: 1,
      updatedAt: new Date(),
    });
    await setDoc(doc(sdb, 'devices', `dev_${uid}`), {
      deviceId: `dev_${uid}`,
      uid,
      deviceName: 'Chrome on Linux',
      deviceType: 'web',
      publicKeyFingerprint: 'ABCD:1234:EF56:7890:1122:3344:5566:7788',
      revoked: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });
}

async function run() {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });

  try {
    console.log('\n=== KenTex Firestore Emulator Rules Test Suite ===\n');

    await testEnv.clearFirestore();
    await seedIdentity('alice', 'KTX-AAAA1111', 'Alice', 'alice_user');
    await seedIdentity('bob', 'KTX-BBBB2222', 'Bob', 'bob_user');
    await seedIdentity('charlie', 'KTX-CCCC3333', 'Charlie');
    await seedIdentity('eve', 'KTX-EEEE4444', 'Eve');
    await seedIdentity('suspended', 'KTX-SSSS5555', 'Suspended', '', true);

    const anon = testEnv.unauthenticatedContext().firestore();
    const alice = testEnv.authenticatedContext('alice', { email: 'alice@example.com', email_verified: true }).firestore();
    const bob = testEnv.authenticatedContext('bob', { email: 'bob@example.com', email_verified: true }).firestore();
    const charlie = testEnv.authenticatedContext('charlie', { email: 'charlie@example.com', email_verified: true }).firestore();
    const eve = testEnv.authenticatedContext('eve', { email: 'eve@example.com', email_verified: true }).firestore();
    const suspended = testEnv.authenticatedContext('suspended', { email: 'sus@example.com', email_verified: true }).firestore();
    const adminUnverified = testEnv.authenticatedContext('adm_unv', { email: ADMIN_EMAIL, email_verified: false }).firestore();
    const adminVerified = testEnv.authenticatedContext('adm_ok', { email: ADMIN_EMAIL, email_verified: true }).firestore();

    // 1. Unauthenticated denials
    await test('Unauthenticated user cannot read profiles, conversations, or stories', async () => {
      await assertFails(getDoc(doc(anon, 'profiles', 'alice')));
      await assertFails(getDocs(collection(anon, 'conversations')));
      await assertFails(getDocs(collection(anon, 'stories')));
    });

    // 2. Identity & Impersonation
    await test('New user can atomically provision matching profile + user_ids + key bundle', async () => {
      const newbie = testEnv.authenticatedContext('newbie', { email: 'n@example.com', email_verified: true }).firestore();
      const batch = writeBatch(newbie);
      batch.set(doc(newbie, 'user_ids', 'KTX-NNNN9999'), { kentexId: 'KTX-NNNN9999', uid: 'newbie', createdAt: serverTimestamp() });
      batch.set(doc(newbie, 'profiles', 'newbie'), makeProfile('newbie', 'KTX-NNNN9999', 'Newbie'));
      batch.set(doc(newbie, 'encryption_key_bundles', 'newbie'), makeKeyBundle('newbie', 'KTX-NNNN9999'));
      await assertSucceeds(batch.commit());
    });

    await test('User cannot spoof another KenTex ID or self-verify on profile create', async () => {
      const imp = testEnv.authenticatedContext('impostor', { email: 'i@example.com', email_verified: true }).firestore();
      await assertFails(setDoc(doc(imp, 'profiles', 'impostor'), makeProfile('impostor', 'KTX-AAAA1111', 'Fake Alice')));
      await assertFails(setDoc(doc(imp, 'profiles', 'impostor'), makeProfile('impostor', 'KTX-IIII8888', 'Fake', { isVerified: true })));
    });

    await test('User cannot modify another user profile or change their own KenTex ID', async () => {
      await assertFails(updateDoc(doc(eve, 'profiles', 'alice'), { displayName: 'Hacked', updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(alice, 'profiles', 'alice'), { kentexId: 'KTX-ZZZZ9999', updatedAt: serverTimestamp() }));
    });

    // 3. Private records & Encryption key bundles
    await test('users_private is strictly owner-only (denied to other users and verified admins)', async () => {
      await assertSucceeds(getDoc(doc(alice, 'users_private', 'alice')));
      await assertFails(getDoc(doc(bob, 'users_private', 'alice')));
      await assertFails(getDoc(doc(adminVerified, 'users_private', 'alice')));
      await assertFails(getDocs(collection(adminVerified, 'users_private')));
    });

    await test('encryption_key_bundles rejects private JWK field d and cross-user writes', async () => {
      await assertFails(setDoc(doc(alice, 'encryption_key_bundles', 'alice'), makeKeyBundle('alice', 'KTX-AAAA1111', PRIV_JWK)));
      await assertFails(setDoc(doc(eve, 'encryption_key_bundles', 'alice'), makeKeyBundle('alice', 'KTX-AAAA1111')));
      await assertSucceeds(getDoc(doc(bob, 'encryption_key_bundles', 'alice')));
    });

    // 4. Admin privileges
    await test('Unverified admin email is denied; ordinary user cannot write /admins', async () => {
      await assertFails(getDocs(collection(adminUnverified, 'profiles')));
      await assertFails(setDoc(doc(eve, 'admins', 'eve'), { role: 'admin' }));
      await assertSucceeds(getDocs(collection(adminVerified, 'profiles')));
    });

    // 5. Direct & Group Conversations
    await test('Direct chat enforces encryption, 2 participants, and blocks outsider access', async () => {
      await assertFails(setDoc(doc(alice, 'conversations', 'dm_bad'), {
        conversationId: 'dm_bad', type: 'direct', title: '', description: '', photoUrl: '',
        createdBy: 'alice', participantUids: ['alice', 'bob'], adminUids: ['alice', 'bob'],
        isEncrypted: false, disappearingSeconds: 0, pinnedMessageId: '',
        lastMessageCiphertext: '', lastMessageIv: '', lastMessagePreview: '', lastMessageSenderUid: 'alice',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }));
      await assertSucceeds(setDoc(doc(alice, 'conversations', 'dm_ab'), {
        conversationId: 'dm_ab', type: 'direct', title: '', description: '', photoUrl: '',
        createdBy: 'alice', participantUids: ['alice', 'bob'], adminUids: ['alice', 'bob'],
        isEncrypted: true, disappearingSeconds: 0, pinnedMessageId: '',
        lastMessageCiphertext: '', lastMessageIv: '', lastMessagePreview: 'Started', lastMessageSenderUid: 'alice',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }));
      await assertFails(getDoc(doc(eve, 'conversations', 'dm_ab')));
      await assertFails(deleteDoc(doc(alice, 'conversations', 'dm_ab'))); // no unilateral direct wipe
    });

    await test('Group permissions: non-admin cannot kick/escalate/pin; safe self-leave allowed', async () => {
      await assertSucceeds(setDoc(doc(alice, 'conversations', 'grp_1'), {
        conversationId: 'grp_1', type: 'group', title: 'Team', description: '', photoUrl: '',
        createdBy: 'alice', participantUids: ['alice', 'bob', 'charlie'], adminUids: ['alice'],
        isEncrypted: false, currentKeyEpoch: 0, disappearingSeconds: 0, pinnedMessageId: '',
        lastMessageCiphertext: '', lastMessageIv: '', lastMessagePreview: 'Created', lastMessageSenderUid: 'alice',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }));
      // Bob cannot kick Charlie or make himself admin
      await assertFails(updateDoc(doc(bob, 'conversations', 'grp_1'), { participantUids: ['alice', 'bob'], updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(bob, 'conversations', 'grp_1'), { adminUids: ['alice', 'bob'], updatedAt: serverTimestamp() }));
      // Bob cannot change disappearing timer
      await assertFails(updateDoc(doc(bob, 'conversations', 'grp_1'), { disappearingSeconds: 60, updatedAt: serverTimestamp() }));
      // Bob CAN leave himself only
      await assertSucceeds(updateDoc(doc(bob, 'conversations', 'grp_1'), { participantUids: ['alice', 'charlie'], updatedAt: serverTimestamp() }));
    });

    // 6. Group Sender Keys & Messages & Per-User Reactions
    await test('sender_keys envelopes are recipient-only readable and immutable', async () => {
      await assertSucceeds(setDoc(doc(alice, 'conversations', 'grp_1', 'sender_keys', '1_alice'), {
        docId: '1_alice', conversationId: 'grp_1', epoch: 1, recipientUid: 'alice', senderUid: 'alice',
        wrappedKeyCiphertext: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', wrappedKeyIv: 'BBBBBBBBBBBB',
        alg: 'ECDH-P256-KW-AES256-GCM', createdAt: serverTimestamp(),
      }));
      await assertSucceeds(setDoc(doc(alice, 'conversations', 'grp_1', 'sender_keys', '1_charlie'), {
        docId: '1_charlie', conversationId: 'grp_1', epoch: 1, recipientUid: 'charlie', senderUid: 'alice',
        wrappedKeyCiphertext: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', wrappedKeyIv: 'DDDDDDDDDDDD',
        alg: 'ECDH-P256-KW-AES256-GCM', createdAt: serverTimestamp(),
      }));
      // Charlie can read own envelope, NOT Alice's envelope
      await assertSucceeds(getDoc(doc(charlie, 'conversations', 'grp_1', 'sender_keys', '1_charlie')));
      await assertFails(getDoc(doc(charlie, 'conversations', 'grp_1', 'sender_keys', '1_alice')));
      // Eve (non-member) cannot read either
      await assertFails(getDoc(doc(eve, 'conversations', 'grp_1', 'sender_keys', '1_alice')));
      // Envelopes are immutable
      await assertFails(updateDoc(doc(alice, 'conversations', 'grp_1', 'sender_keys', '1_alice'), { wrappedKeyCiphertext: 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE' }));
    });

    await test('Per-user reactions prevent tampering with another user reaction and legacy map edits', async () => {
      await assertSucceeds(setDoc(doc(alice, 'conversations', 'dm_ab', 'messages', 'msg_1'), {
        messageId: 'msg_1', conversationId: 'dm_ab', senderUid: 'alice', senderKentexId: 'KTX-AAAA1111',
        senderDisplayName: 'Alice', type: 'text', ciphertext: 'YWJj', iv: 'MTIz', alg: 'ECDH-P256-AES256-GCM',
        plaintextBody: '', isEncrypted: true, keyEpoch: 0, replyToId: '', forwardedFrom: '',
        mediaName: '', mediaMime: '', mediaSize: 0, reactions: {}, edited: false, deleted: false, pinned: false,
        expiresAtMs: 0, readByUids: ['alice'], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }));
      // Legacy shared reactions field update MUST FAIL
      await assertFails(updateDoc(doc(bob, 'conversations', 'dm_ab', 'messages', 'msg_1'), {
        reactions: { '👍': ['bob'] }, updatedAt: serverTimestamp(),
      }));
      // Owner reaction CRUD succeeds
      await assertSucceeds(setDoc(doc(alice, 'conversations', 'dm_ab', 'messages', 'msg_1', 'reactions', 'alice'), {
        uid: 'alice', emoji: '❤️', updatedAt: serverTimestamp(),
      }));
      // Bob cannot modify or delete Alice's reaction
      await assertFails(updateDoc(doc(bob, 'conversations', 'dm_ab', 'messages', 'msg_1', 'reactions', 'alice'), {
        emoji: '👎', updatedAt: serverTimestamp(),
      }));
      await assertFails(deleteDoc(doc(bob, 'conversations', 'dm_ab', 'messages', 'msg_1', 'reactions', 'alice')));
      // Eve (non-member) cannot react or read
      await assertFails(getDoc(doc(eve, 'conversations', 'dm_ab', 'messages', 'msg_1', 'reactions', 'alice')));
      // Alice can delete her own reaction
      await assertSucceeds(deleteDoc(doc(alice, 'conversations', 'dm_ab', 'messages', 'msg_1', 'reactions', 'alice')));
    });

    await test('Encrypted messages must have empty plaintextBody; suspended users cannot send', async () => {
      await assertFails(setDoc(doc(alice, 'conversations', 'dm_ab', 'messages', 'msg_leak'), {
        messageId: 'msg_leak', conversationId: 'dm_ab', senderUid: 'alice', senderKentexId: 'KTX-AAAA1111',
        senderDisplayName: 'Alice', type: 'text', ciphertext: 'YWJj', iv: 'MTIz', alg: 'ECDH-P256-AES256-GCM',
        plaintextBody: 'LEAKED', isEncrypted: true, keyEpoch: 0, replyToId: '', forwardedFrom: '',
        mediaName: '', mediaMime: '', mediaSize: 0, reactions: {}, edited: false, deleted: false, pinned: false,
        expiresAtMs: 0, readByUids: ['alice'], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      }));
      await assertFails(setDoc(doc(suspended, 'stories', 'sty_sus'), {
        storyId: 'sty_sus', authorUid: 'suspended', authorName: 'S', authorKentexId: 'KTX-SSSS5555',
        authorPhoto: '', mediaType: 'text', caption: 'hi', bgGradient: 'from-blue-500',
        visibility: 'everyone', audienceUids: [], hiddenFromUids: [],
        expiresAtMs: Date.now() + 3600000, createdAt: serverTimestamp(),
      }));
    });

    // 7. Story Privacy
    await test('Stories disallow hiddenFromUids on everyone visibility and block excluded users', async () => {
      const exp = Date.now() + 3600 * 1000;
      await assertFails(setDoc(doc(alice, 'stories', 'sty_bad'), {
        storyId: 'sty_bad', authorUid: 'alice', authorName: 'Alice', authorKentexId: 'KTX-AAAA1111',
        authorPhoto: '', mediaType: 'text', caption: 'hidden from bob', bgGradient: 'g',
        visibility: 'everyone', audienceUids: [], hiddenFromUids: ['bob'], expiresAtMs: exp, createdAt: serverTimestamp(),
      }));
      await assertSucceeds(setDoc(doc(alice, 'stories', 'sty_custom'), {
        storyId: 'sty_custom', authorUid: 'alice', authorName: 'Alice', authorKentexId: 'KTX-AAAA1111',
        authorPhoto: '', mediaType: 'text', caption: 'only charlie', bgGradient: 'g',
        visibility: 'custom', audienceUids: ['charlie'], hiddenFromUids: ['bob'], expiresAtMs: exp, createdAt: serverTimestamp(),
      }));
      await assertSucceeds(getDoc(doc(charlie, 'stories', 'sty_custom')));
      await assertFails(getDoc(doc(bob, 'stories', 'sty_custom')));
      await assertFails(setDoc(doc(bob, 'stories', 'sty_custom', 'views', 'bob'), {
        viewerUid: 'bob', viewerName: 'Bob', viewerKentexId: 'KTX-BBBB2222', reaction: '❤️', viewedAt: serverTimestamp(),
      }));
      // Query-safe public stories list works with hiddenFromUids == []
      await assertSucceeds(getDocs(query(collection(bob, 'stories'), where('visibility', '==', 'everyone'), where('hiddenFromUids', '==', []))));
    });

    // 8. Account Cleanup & FCM Tokens
    await test('Users cannot delete another user devices/usernames or reserved user_ids', async () => {
      await assertFails(deleteDoc(doc(eve, 'devices', 'dev_alice')));
      await assertFails(deleteDoc(doc(eve, 'usernames', 'alice_user')));
      await assertFails(deleteDoc(doc(alice, 'user_ids', 'KTX-AAAA1111')));
      await assertSucceeds(deleteDoc(doc(alice, 'devices', 'dev_alice')));
      await assertSucceeds(deleteDoc(doc(alice, 'usernames', 'alice_user')));
    });

    await test('FCM tokens are strictly owner-only', async () => {
      await assertSucceeds(setDoc(doc(alice, 'fcm_tokens', 'alice', 'tokens', 'fcm_1'), {
        tokenId: 'fcm_1', uid: 'alice', token: 'a'.repeat(40), platform: 'web', previewHidden: true, updatedAt: serverTimestamp(),
      }));
      await assertFails(getDoc(doc(bob, 'fcm_tokens', 'alice', 'tokens', 'fcm_1')));
      await assertSucceeds(deleteDoc(doc(alice, 'fcm_tokens', 'alice', 'tokens', 'fcm_1')));
    });

    console.log(`\nEmulator Rules Summary: ${passed} passed, ${failed} failed\n`);
    if (failed > 0) process.exit(1);
  } finally {
    await testEnv.cleanup();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
