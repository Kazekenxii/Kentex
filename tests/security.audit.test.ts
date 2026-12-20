/**
 * KenTex Automated Security Verification Suite
 * Tests:
 * 1. Real Web Crypto API primitives (ECDH P-256, HKDF-SHA256, AES-256-GCM, SHA-256 safety numbers, KenTex ID entropy/format)
 * 2. Exact URL & attachment sanitizer parity between src/lib/services.ts and firestore.rules
 * 3. Exhaustive firestore.rules static security contract verification against firebase-blueprint.json
 * 4. Client code hygiene checks (zero unsafe DOM sinks, SVG/HTML upload guards, admin-only UI gates)
 *
 * NOTE: Live multi-user Firestore emulator rule execution requires a JVM (Java),
 * which is not installed in this container. This suite validates cryptographic correctness,
 * sanitizer parity, and rules/code contracts statically and functionally.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeFingerprint,
  computePairSafetyNumber,
  decryptMessage,
  encryptGroupMessage,
  encryptMessage,
  generateGroupEpochKey,
  generateKenTexId,
  generateSafeId,
} from '../src/lib/crypto.ts';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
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

function readWorkspaceFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function extractMatchBlock(rules: string, headerPattern: RegExp): string {
  const match = rules.match(headerPattern);
  assert.ok(match && match.index !== undefined, `Could not find rules block matching ${headerPattern}`);
  const headerEnd = match.index + match[0].length;
  const start = rules.indexOf('{', headerEnd);
  assert.ok(start !== -1, `Opening brace not found for ${headerPattern}`);
  let depth = 0;
  for (let i = start; i < rules.length; i++) {
    if (rules[i] === '{') depth++;
    else if (rules[i] === '}') {
      depth--;
      if (depth === 0) return rules.slice(match.index, i + 1);
    }
  }
  throw new Error(`Unclosed brace in block matching ${headerPattern}`);
}

async function run() {
  console.log('\n=== KenTex Security Audit Test Suite ===\n');

  // ------------------------------------------------------------------
  // 1. Real Web Crypto & KenTex ID tests
  // ------------------------------------------------------------------
  console.log('1. Cryptography & KenTex ID Tests');

  await test('KenTex IDs match ^KTX-[A-Z0-9]{8}$ and are unique across 1,000 samples', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = generateKenTexId();
      assert.match(id, /^KTX-[A-Z0-9]{8}$/, `Invalid KenTex ID format: ${id}`);
      assert.ok(!seen.has(id), `Duplicate KenTex ID detected: ${id}`);
      seen.add(id);
    }
  });

  await test('generateSafeId produces cryptographically random prefixed IDs matching rules isValidId', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const id = generateSafeId('msg');
      assert.match(id, /^msg_[a-f0-9]{24}$/);
      assert.match(id, /^[a-zA-Z0-9_-]{1,128}$/);
      assert.ok(!seen.has(id));
      seen.add(id);
    }
  });

  await test('ECDH P-256 + HKDF-SHA256 + AES-256-GCM symmetric round-trip & tamper rejection', async () => {
    const alice = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const bob = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const alicePub = await crypto.subtle.exportKey('jwk', alice.publicKey);
    const bobPub = await crypto.subtle.exportKey('jwk', bob.publicKey);

    assert.equal('d' in alicePub, false, 'Exported public JWK must not contain private parameter d');
    assert.equal('d' in bobPub, false, 'Exported public JWK must not contain private parameter d');

    const derive = async (priv: CryptoKey, pubJwk: JsonWebKey, u1: string, u2: string) => {
      const pub = await crypto.subtle.importKey('jwk', pubJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
      const hkdf = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
      const salt = new TextEncoder().encode(`kentex-e2ee-v1:${[u1, u2].sort().join(':')}`);
      return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('message-key') },
        hkdf,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    };

    const kAlice = await derive(alice.privateKey, bobPub, 'uid_alice', 'uid_bob');
    const kBob = await derive(bob.privateKey, alicePub, 'uid_bob', 'uid_alice');

    const secret = 'Confidential KenTex test message 🔐';
    const enc1 = await encryptMessage(kAlice, secret);
    const enc2 = await encryptMessage(kAlice, secret);

    assert.equal(enc1.alg, 'ECDH-P256-AES256-GCM');
    assert.notEqual(enc1.iv, enc2.iv, 'Each encryption must use a fresh random 96-bit IV');
    assert.notEqual(enc1.ciphertext, enc2.ciphertext, 'Ciphertexts must differ for identical plaintexts');
    assert.equal(await decryptMessage(kBob, enc1.ciphertext, enc1.iv), secret);
    assert.equal(await decryptMessage(kBob, enc2.ciphertext, enc2.iv), secret);

    // Tamper with a single byte in the ciphertext -> AES-GCM auth tag MUST reject it
    const ctBytes = Buffer.from(enc1.ciphertext, 'base64');
    ctBytes[0] ^= 0xff;
    const tamperedB64 = ctBytes.toString('base64');
    await assert.rejects(
      () => decryptMessage(kBob, tamperedB64, enc1.iv),
      'Tampered ciphertext must fail AES-GCM authentication'
    );

    // Wrong peer key MUST fail to decrypt
    const eve = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const kEve = await derive(eve.privateKey, alicePub, 'uid_eve', 'uid_alice');
    await assert.rejects(
      () => decryptMessage(kEve, enc1.ciphertext, enc1.iv),
      'Third party key must fail to decrypt message'
    );
  });

  await test('Fingerprint & symmetric pair safety numbers are deterministic and order-independent', async () => {
    const a = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const b = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const fpA = await computeFingerprint(await crypto.subtle.exportKey('jwk', a.publicKey));
    const fpB = await computeFingerprint(await crypto.subtle.exportKey('jwk', b.publicKey));

    assert.match(fpA.fingerprint, /^([0-9A-F]{4}:){7}[0-9A-F]{4}$/);
    const snAB = await computePairSafetyNumber(fpA.fingerprint, fpB.fingerprint);
    const snBA = await computePairSafetyNumber(fpB.fingerprint, fpA.fingerprint);
    assert.equal(snAB, snBA, 'Pair safety number must match for both participants');
  });

  // ------------------------------------------------------------------
  // 2. URL & Media Sanitizer Parity Tests
  // ------------------------------------------------------------------
  console.log('\n2. URL & Attachment Sanitizer Tests (services.ts <-> firestore.rules)');

  const rules = readWorkspaceFile('firestore.rules');
  const services = readWorkspaceFile('src/lib/services.ts');
  const blueprint = JSON.parse(readWorkspaceFile('firebase-blueprint.json')) as {
    firestore: Record<string, unknown>;
  };

  await test('Media URL allowlist regex blocks dangerous schemes and matches firestore.rules exactly', () => {
    const rulesMatch = rules.match(/url\.matches\('\^(data:[^']+)'\)/);
    assert.ok(rulesMatch, 'Missing data URI allowlist regex in firestore.rules');
    const rulesPattern = rulesMatch[1].replace(/\\\\/g, '\\');
    const rulesRegex = new RegExp(`^${rulesPattern}`);

    const servicesMatch = services.match(/return \/\^(data:.*)\$\/\.test\(\s*url\s*\);/s);
    assert.ok(servicesMatch, 'Missing data URI allowlist regex in src/lib/services.ts');
    const servicesRegex = new RegExp(`^${servicesMatch[1]}$`);

    // Must match identical allowlist semantics
    const dangerousPayloads = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(document.cookie)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      'data:application/xhtml+xml;base64,PHhtbD48L3htbD4=',
      'data:text/javascript;base64,YWxlcnQoMSk=',
      'data:application/octet-stream;base64,TVqQAAMAAAA=',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'https://example.com/a b.png',
    ];
    for (const payload of dangerousPayloads) {
      assert.equal(rulesRegex.test(payload), false, `Rules regex must reject: ${payload}`);
      assert.equal(servicesRegex.test(payload), false, `Services regex must reject: ${payload}`);
    }

    const safePayloads = [
      'data:image/png;base64,iVBORw0KGgo=',
      'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      'data:image/webp;base64,UklGRh4AAABX',
      'data:image/gif;base64,R0lGODlhAQAB',
      'data:audio/webm;codecs=opus;base64,GkXfo59ChoEB',
      'data:audio/ogg;codecs=opus;base64,T2dnUwACAAAA',
      'data:video/mp4;base64,AAAAIGZ0eXBpc29t',
      'data:application/pdf;base64,JVBERi0xLjQK',
      'data:text/plain;base64,SGVsbG8=',
    ];
    for (const payload of safePayloads) {
      assert.equal(rulesRegex.test(payload), true, `Rules regex must accept: ${payload}`);
      assert.equal(servicesRegex.test(payload), true, `Services regex must accept: ${payload}`);
    }
  });

  // ------------------------------------------------------------------
  // 3. Exhaustive firestore.rules Contract Tests
  // ------------------------------------------------------------------
  console.log('\n3. Firestore Security Rules Contract Tests');

  await test('Uses rules_version 2 with global default-deny catch-all', () => {
    assert.match(rules, /rules_version\s*=\s*'2';/);
    assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  });

  await test('Every collection in firebase-blueprint.json has an explicit match block in firestore.rules', () => {
    for (const docPath of Object.keys(blueprint.firestore)) {
      const segments = docPath.split('/').filter(Boolean);
      const leafPair = `/${segments.slice(-2).join('/')}`;
      const fullPath = `/${segments.join('/')}`;
      assert.ok(
        rules.includes(`match ${fullPath}`) || rules.includes(`match ${leafPair}`),
        `Missing firestore.rules match block for ${docPath} (checked match ${fullPath} and match ${leafPair})`
      );
    }
  });

  await test('No blanket allow read/list for any signed-in user or public', () => {
    assert.equal(/allow\s+(read|write|list|get)\s*:\s*if\s+true\b/.test(rules), false, 'Found allow: if true');
    assert.equal(
      /allow\s+list\s*:\s*if\s+isSignedIn\(\)\s*;/.test(rules),
      false,
      'Found unrestricted allow list: if isSignedIn()'
    );
  });

  await test('Admin privilege check requires email_verified == true and /admins is non-writable by clients', () => {
    assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/);
    const adminsBlock = extractMatchBlock(rules, /match \/admins\/\{uid\}/);
    assert.match(adminsBlock, /allow list, write: if false;/);
  });

  await test('Profiles prevent self-verification, self-unsuspension, KenTex ID spoofing, and username hijacking', () => {
    const block = extractMatchBlock(rules, /match \/profiles\/\{uid\}/);
    assert.match(block, /incoming\(\)\.isVerified == false/);
    assert.match(block, /incoming\(\)\.suspended == false/);
    assert.match(block, /incoming\(\)\.username == ''/);
    assert.match(block, /getAfter\(\/databases\/\$\(database\)\/documents\/user_ids\/\$\(incoming\(\)\.kentexId\)\)\.data\.uid == uid/);
    assert.match(block, /incoming\(\)\.kentexId == existing\(\)\.kentexId/);
    assert.match(block, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
    assert.match(block, /getAfter\(\/databases\/\$\(database\)\/documents\/usernames\/\$\(incoming\(\)\.username\)\)\.data\.uid == uid/);
    assert.match(block, /affectedKeys\(\)\.hasOnly\(\['isVerified', 'suspended', 'updatedAt'\]\)/);
  });

  await test('users_private is strictly owner-only (not readable by admins or listable)', () => {
    const block = extractMatchBlock(rules, /match \/users_private\/\{uid\}/);
    assert.match(block, /allow get: if isOwner\(uid\)/);
    assert.match(block, /allow list: if false;/);
    assert.equal(block.includes('isAdmin()'), false, 'Admins must not access users_private PII');
  });

  await test('encryption_key_bundles blocks private JWK field "d" and binds to profile kentexId', () => {
    assert.match(rules, /!\('d' in d\.ecdhPublicJwk\)/);
    assert.match(rules, /!\('d' in d\.signingPublicJwk\)/);
    const block = extractMatchBlock(rules, /match \/encryption_key_bundles\/\{uid\}/);
    assert.match(block, /getAfter\(\/databases\/\$\(database\)\/documents\/profiles\/\$\(uid\)\)\.data\.kentexId == incoming\(\)\.kentexId/);
  });

  await test('user_ids are immutable and cannot be modified or deleted by ordinary users', () => {
    const block = extractMatchBlock(rules, /match \/user_ids\/\{kentexId\}/);
    assert.match(block, /allow update: if false;/);
    assert.match(block, /allow delete: if isAdmin\(\);/);
    assert.match(block, /incoming\(\)\.uid == request\.auth\.uid/);
  });

  await test('Conversations enforce participant isolation, admin subset, strict create, safe leave, and no unilateral direct delete', () => {
    assert.match(rules, /d\.adminUids\.hasOnly\(d\.participantUids\)/);
    const block = extractMatchBlock(rules, /match \/conversations\/\{conversationId\}/);
    assert.match(block, /allow get: if isSignedIn\(\) && isValidId\(conversationId\) && request\.auth\.uid in existing\(\)\.participantUids;/);
    assert.match(block, /allow list: if isSignedIn\(\) && request\.auth\.uid in resource\.data\.participantUids;/);
    assert.match(block, /isNotSuspended\(\)/);
    assert.match(block, /incoming\(\)\.participantUids\.size\(\) == 2/);
    assert.match(block, /incoming\(\)\.isEncrypted == true/);
    assert.match(block, /incoming\(\)\.adminUids == \[request\.auth\.uid\]/);
    assert.match(block, /incoming\(\)\.lastMessageSenderUid == request\.auth\.uid/);
    assert.match(block, /incoming\(\)\.participantUids == existing\(\)\.participantUids\.removeAll\(\[request\.auth\.uid\]\)/);
    assert.match(block, /existing\(\)\.type == 'group' && request\.auth\.uid in existing\(\)\.adminUids/);
  });

  await test('Messages enforce participant gate, anti-spoofing, no plaintext on encrypted msgs, bounded expiry, and admin-only group pin', () => {
    const block = extractMatchBlock(rules, /match \/messages\/\{messageId\}/);
    assert.match(block, /isConversationMember\(conversationId\)/);
    assert.match(block, /isNotSuspended\(\)/);
    assert.match(block, /incoming\(\)\.senderUid == request\.auth\.uid/);
    assert.match(block, /incoming\(\)\.edited == false/);
    assert.match(block, /incoming\(\)\.deleted == false/);
    assert.match(block, /incoming\(\)\.pinned == false/);
    assert.match(block, /incoming\(\)\.readByUids == \[request\.auth\.uid\]/);
    assert.match(block, /\(!incoming\(\)\.isEncrypted \|\| incoming\(\)\.plaintextBody == ''\)/);
    assert.match(block, /hasMatchingKenTexId\(request\.auth\.uid, incoming\(\)\.senderKentexId\)/);
    assert.match(block, /incoming\(\)\.type != 'system' \|\| isConversationAdmin\(conversationId\)/);
    assert.match(block, /incoming\(\)\.senderKentexId == existing\(\)\.senderKentexId/);
    assert.match(block, /existing\(\)\.deleted == false/);
    assert.match(block, /existing\(\)\.type != 'system'/);
    assert.match(block, /isDirectConversation\(conversationId\) \|\| isConversationAdmin\(conversationId\)/);
    assert.match(block, /incoming\(\)\.readByUids\.hasAll\(existing\(\)\.readByUids\)/);
    assert.match(rules, /d\.locationLat >= -90 && d\.locationLat <= 90/);
    assert.match(rules, /d\.locationLng >= -180 && d\.locationLng <= 180/);
  });

  await test('Stories cap lifetime to 25h, forbid hiddenFromUids on everyone stories, and check exists() before get()', () => {
    const fnBlock = extractMatchBlock(rules, /function canViewStory\(storyId\)/);
    const existsIdx = fnBlock.indexOf('exists(/databases/$(database)/documents/stories/$(storyId))');
    const getIdx = fnBlock.indexOf('get(/databases/$(database)/documents/stories/$(storyId))');
    assert.ok(existsIdx > 0 && getIdx > existsIdx, 'canViewStory must verify exists() before calling get()');

    const block = extractMatchBlock(rules, /match \/stories\/\{storyId\}/);
    assert.match(block, /incoming\(\)\.expiresAtMs <= request\.time\.toMillis\(\) \+ 90000000/);
    assert.match(block, /incoming\(\)\.expiresAtMs == existing\(\)\.expiresAtMs/);
    assert.match(block, /incoming\(\)\.visibility != 'everyone' \|\| incoming\(\)\.hiddenFromUids == \[\]/);
    assert.match(block, /!incoming\(\)\.audienceUids\.hasAny\(incoming\(\)\.hiddenFromUids\)/);
    assert.match(block, /resource\.data\.visibility == 'everyone' && resource\.data\.hiddenFromUids == \[\]/);
    assert.match(block, /hasMatchingKenTexId\(request\.auth\.uid, incoming\(\)\.authorKentexId\)/);
    assert.match(block, /canViewStory\(storyId\)/);
  });

  await test('Per-user reactions subcollection prevents tampering and removes legacy shared map update branch', () => {
    const msgBlock = extractMatchBlock(rules, /match \/messages\/\{messageId\}/);
    assert.equal(
      /affectedKeys\(\)\.hasOnly\(\['reactions', 'updatedAt'\]\)/.test(msgBlock),
      false,
      'Legacy shared reactions update branch must be removed'
    );
    const rxBlock = extractMatchBlock(rules, /match \/reactions\/\{uid\}/);
    assert.match(rxBlock, /allow create, update: if isOwner\(uid\)/);
    assert.match(rxBlock, /allow delete: if isOwner\(uid\)/);
    assert.match(rxBlock, /data\.deleted == false/);
  });

  await test('Group sender_keys enforce recipient-only reads, immutability, and membership checks', () => {
    const skBlock = extractMatchBlock(rules, /match \/sender_keys\/\{docId\}/);
    assert.match(skBlock, /existing\(\)\.recipientUid == request\.auth\.uid/);
    assert.match(skBlock, /resource\.data\.recipientUid == request\.auth\.uid/);
    assert.match(skBlock, /allow update: if false;/);
    assert.match(skBlock, /incoming\(\)\.senderUid == request\.auth\.uid/);
    assert.match(skBlock, /isConversationAdmin\(conversationId\) \|\| incoming\(\)\.epoch == 1/);
  });

  await test('Group epoch AES-256-GCM wrapping excludes unauthorized third parties & supports rotation', async () => {
    const epoch1 = await generateGroupEpochKey();
    const epoch2 = await generateGroupEpochKey();
    const admin = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const member = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const removed = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const adminPub = await crypto.subtle.exportKey('jwk', admin.publicKey);
    const memberPub = await crypto.subtle.exportKey('jwk', member.publicKey);

    const derive = async (priv: CryptoKey, pubJwk: JsonWebKey, a: string, b: string) => {
      const pub = await crypto.subtle.importKey('jwk', pubJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
      const hkdf = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
      const salt = new TextEncoder().encode(`kentex-e2ee-v1:${[a, b].sort().join(':')}`);
      return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('message-key') },
        hkdf,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    };

    // Wrap epoch1 for member
    const raw1 = await crypto.subtle.exportKey('raw', epoch1);
    const kekAM = await derive(admin.privateKey, memberPub, 'admin', 'member');
    const ivWrap = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivWrap }, kekAM, raw1);

    // Authorized member unwraps epoch1
    const kekMA = await derive(member.privateKey, adminPub, 'member', 'admin');
    const unwrappedRaw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivWrap }, kekMA, wrapped);
    const memberEpoch1 = await crypto.subtle.importKey('raw', unwrappedRaw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

    // Encrypt/decrypt group message under epoch1
    const msg1 = await encryptGroupMessage(epoch1, 'Epoch 1 group secret');
    assert.equal(msg1.alg, 'GROUP-AES256-GCM');
    assert.equal(await decryptMessage(memberEpoch1, msg1.ciphertext, msg1.iv), 'Epoch 1 group secret');

    // Removed user cannot unwrap member's envelope
    const kekRA = await derive(removed.privateKey, adminPub, 'removed', 'admin');
    await assert.rejects(() => crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivWrap }, kekRA, wrapped));

    // Epoch 2 message cannot be decrypted with Epoch 1 key (key rotation works)
    const msg2 = await encryptGroupMessage(epoch2, 'Post-removal epoch 2 secret');
    await assert.rejects(() => decryptMessage(memberEpoch1, msg2.ciphertext, msg2.iv));
  });

  await test('FCM tokens are strictly owner-only and background worker hides private previews', () => {
    const fcmBlock = extractMatchBlock(rules, /match \/fcm_tokens\/\{uid\}\/tokens\/\{tokenId\}/);
    assert.match(fcmBlock, /allow get, list: if isOwner\(uid\);/);
    assert.match(fcmBlock, /allow create, update: if isOwner\(uid\)/);
    assert.match(fcmBlock, /allow delete: if isOwner\(uid\);/);
    const sw = readWorkspaceFile('public/firebase-messaging-sw.js');
    assert.match(sw, /previewHidden = data\.previewHidden !== 'false'/);
    assert.match(sw, /New encrypted message/);
  });

  await test('Account deletion cleans devices, usernames, FCM tokens, and local keystore while preserving user_ids', () => {
    const delBlock = services.slice(services.indexOf('export async function deleteCurrentAccount'));
    assert.match(delBlock, /auth\.currentUser\.uid !== uid/);
    assert.match(delBlock, /collection\(db, 'devices'\)/);
    assert.match(delBlock, /doc\(db, 'usernames'/);
    assert.match(delBlock, /collection\(db, 'fcm_tokens', uid, 'tokens'\)/);
    assert.match(delBlock, /clearLocalKeyStore\(\)/);
    assert.equal(/deleteDoc\(doc\(db, 'user_ids'/.test(delBlock), false, 'Must NEVER delete reserved user_ids');
  });

  await test('Contact requests, calls, and notifications block suspended/blocked senders and spoofing', () => {
    const cr = extractMatchBlock(rules, /match \/contact_requests\/\{requestId\}/);
    assert.match(cr, /isNotSuspended\(\)/);
    assert.match(cr, /!isBlockedBy\(incoming\(\)\.toUid\)/);
    assert.match(cr, /hasMatchingKenTexId\(request\.auth\.uid, incoming\(\)\.fromKentexId\)/);
    assert.match(cr, /incoming\(\)\.fromKentexId == existing\(\)\.fromKentexId/);

    const calls = extractMatchBlock(rules, /match \/calls\/\{callId\}/);
    assert.match(calls, /isNotSuspended\(\)/);
    assert.match(calls, /incoming\(\)\.answerSdp == ''/);
    assert.match(calls, /!isBlockedBy\(incoming\(\)\.calleeUid\)/);
    assert.match(calls, /request\.auth\.uid == existing\(\)\.calleeUid/);
    assert.match(rules, /d\.callerUid != d\.calleeUid/);
    assert.match(rules, /d\.participantUids\.hasAll\(\[d\.callerUid, d\.calleeUid\]\)/);

    const ntf = extractMatchBlock(rules, /match \/notifications\/\{notificationId\}/);
    assert.match(ntf, /isNotSuspended\(\)/);
    assert.match(ntf, /!isBlockedBy\(incoming\(\)\.recipientUid\)/);
    assert.match(ntf, /incoming\(\)\.type != 'security' \|\| incoming\(\)\.recipientUid == request\.auth\.uid/);
  });

  // ------------------------------------------------------------------
  // 4. Client Security Hygiene Checks
  // ------------------------------------------------------------------
  console.log('\n4. Client Code Security Hygiene Tests');

  await test('No dangerous HTML injection or dynamic eval sinks in src/', () => {
    const srcFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) srcFiles.push(full);
      }
    };
    walk(path.resolve(process.cwd(), 'src'));
    const sinkPattern = /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|document\.write\(|\beval\(|new Function\(|window\.open\(/;
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(sinkPattern.test(content), false, `Unsafe sink found in ${file}`);
    }
  });

  await test('ChatWorkspace and StoriesView validate media URLs before rendering and reject unsafe uploads', () => {
    const chat = readWorkspaceFile('src/components/ChatWorkspace.tsx');
    const stories = readWorkspaceFile('src/components/StoriesView.tsx');
    assert.match(chat, /isSafeMediaUrl\(dataUrl\)/);
    assert.match(chat, /msg\.type === 'image' && msg\.mediaUrl && isSafeMediaUrl\(msg\.mediaUrl\)/);
    assert.match(chat, /msg\.type === 'file' && msg\.mediaUrl && isSafeMediaUrl\(msg\.mediaUrl\)/);
    assert.match(chat, /deleteDoc\(doc\(db, 'conversations', activeConv\.conversationId\)\)/);
    assert.match(chat, /\(activeConv\.type === 'direct' \|\| isGroupAdmin\) && \(\s*<button/);
    assert.match(stories, /image\/png,image\/jpeg,image\/webp,image\/gif/);
    assert.match(stories, /story\.mediaUrl && isSafeMediaUrl\(story\.mediaUrl\)/);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
