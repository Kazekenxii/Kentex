/**
 * KenTex Device-Side End-to-End Encryption Module
 * Uses standard Web Crypto API primitives only (zero custom cryptography):
 * - ECDH P-256 for peer key agreement
 * - HKDF-SHA256 for deriving 256-bit conversation keys
 * - AES-256-GCM (96-bit random IV) for authenticated message encryption
 * - ECDSA P-256 for device identity key bundle
 * Private keys are persisted locally inside browser IndexedDB and never leave the device.
 */

const DB_NAME = 'kentex_keystore_v1';
const STORE_NAME = 'keys';

export interface LocalKeyBundle {
  uid: string;
  ecdhPrivateKey: CryptoKey;
  ecdhPublicJwk: JsonWebKey;
  signingPublicJwk: JsonWebKey;
  fingerprint: string;
  safetyNumber: string;
}

const derivedKeyCache = new Map<string, CryptoKey>();

function openKeyStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function generateKenTexId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const random = new Uint8Array(8);
  crypto.getRandomValues(random);
  let suffix = '';
  for (let i = 0; i < 8; i++) {
    suffix += alphabet[random[i] % alphabet.length];
  }
  return `KTX-${suffix}`;
}

export function generateSafeId(prefix = 'id'): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function getOrCreateDeviceId(): string {
  const storageKey = 'kentex_device_id';
  let id = localStorage.getItem(storageKey);
  if (!id || !/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    id = generateSafeId('dev');
    localStorage.setItem(storageKey, id);
  }
  return id;
}

export async function computeFingerprint(jwk: JsonWebKey): Promise<{ fingerprint: string; safetyNumber: string }> {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  const bytes = new Uint8Array(digest);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  const fingerprint = hex.slice(0, 32).match(/.{1,4}/g)?.join(':') || hex.slice(0, 32);
  // 12-group numeric safety code inspired by Signal safety numbers
  const nums: string[] = [];
  for (let i = 0; i < 12; i++) {
    const val = ((bytes[i * 2] << 8) + bytes[i * 2 + 1]) % 100000;
    nums.push(val.toString().padStart(5, '0'));
  }
  return { fingerprint, safetyNumber: nums.join(' ') };
}

export async function computePairSafetyNumber(fpA: string, fpB: string): Promise<string> {
  const sorted = [fpA, fpB].sort().join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sorted));
  const bytes = new Uint8Array(digest);
  const nums: string[] = [];
  for (let i = 0; i < 8; i++) {
    const val = ((bytes[i * 2] << 8) + bytes[i * 2 + 1]) % 100000;
    nums.push(val.toString().padStart(5, '0'));
  }
  return nums.join(' ');
}

interface StoredKeyRecord {
  ecdhPrivateJwk: JsonWebKey;
  ecdhPublicJwk: JsonWebKey;
  signingPublicJwk: JsonWebKey;
  fingerprint: string;
  safetyNumber: string;
}

export async function ensureLocalKeyBundle(uid: string): Promise<LocalKeyBundle> {
  const keyName = `bundle_${uid}`;
  const stored = await idbGet<StoredKeyRecord>(keyName);

  if (stored?.ecdhPrivateJwk && stored?.ecdhPublicJwk && stored?.signingPublicJwk) {
    const ecdhPrivateKey = await crypto.subtle.importKey(
      'jwk',
      stored.ecdhPrivateJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    );
    return {
      uid,
      ecdhPrivateKey,
      ecdhPublicJwk: stored.ecdhPublicJwk,
      signingPublicJwk: stored.signingPublicJwk,
      fingerprint: stored.fingerprint,
      safetyNumber: stored.safetyNumber,
    };
  }

  const ecdhPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const signingPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );

  const ecdhPublicJwk = await crypto.subtle.exportKey('jwk', ecdhPair.publicKey);
  const ecdhPrivateJwk = await crypto.subtle.exportKey('jwk', ecdhPair.privateKey);
  const signingPublicJwk = await crypto.subtle.exportKey('jwk', signingPair.publicKey);

  const { fingerprint, safetyNumber } = await computeFingerprint(ecdhPublicJwk);

  await idbSet<StoredKeyRecord>(keyName, {
    ecdhPrivateJwk,
    ecdhPublicJwk,
    signingPublicJwk,
    fingerprint,
    safetyNumber,
  });

  const nonExtractablePrivate = await crypto.subtle.importKey(
    'jwk',
    ecdhPrivateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );

  return {
    uid,
    ecdhPrivateKey: nonExtractablePrivate,
    ecdhPublicJwk,
    signingPublicJwk,
    fingerprint,
    safetyNumber,
  };
}

export async function deriveSharedAesKey(
  myUid: string,
  peerUid: string,
  peerPublicJwk: JsonWebKey
): Promise<CryptoKey> {
  const cacheKey = `${myUid}:${peerUid}:${peerPublicJwk.x || ''}`;
  const existing = derivedKeyCache.get(cacheKey);
  if (existing) return existing;

  const bundle = await ensureLocalKeyBundle(myUid);
  const peerKey = await crypto.subtle.importKey(
    'jwk',
    peerPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    bundle.ecdhPrivateKey,
    256
  );

  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const sortedPair = [myUid, peerUid].sort().join(':');
  const salt = new TextEncoder().encode(`kentex-e2ee-v1:${sortedPair}`);

  const aesKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('message-key') },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  derivedKeyCache.set(cacheKey, aesKey);
  return aesKey;
}

export async function encryptMessage(
  aesKey: CryptoKey,
  plaintext: string
): Promise<{ ciphertext: string; iv: string; alg: string }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    encoded
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
    alg: 'ECDH-P256-AES256-GCM',
  };
}

export async function decryptMessage(
  aesKey: CryptoKey,
  ciphertextB64: string,
  ivB64: string
): Promise<string> {
  if (!ciphertextB64 || !ivB64) return '';
  const encryptedBytes = base64ToBytes(ciphertextB64);
  const ivBytes = base64ToBytes(ivB64);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
    aesKey,
    toArrayBuffer(encryptedBytes)
  );
  return new TextDecoder().decode(decrypted);
}

/**
 * Group Sender Key Envelope Helpers (standard Web Crypto API only):
 * Generates a fresh 256-bit AES-256-GCM symmetric epoch key per group epoch.
 * Wraps the raw epoch key separately for each authorized member using pairwise
 * ECDH P-256 + HKDF-SHA256 + AES-256-GCM so removed members never receive new epochs.
 */
export async function generateGroupEpochKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function wrapGroupKeyForPeer(
  myUid: string,
  peerUid: string,
  peerPublicJwk: JsonWebKey,
  groupKey: CryptoKey
): Promise<{ wrappedKeyCiphertext: string; wrappedKeyIv: string; alg: string }> {
  const rawGroupKey = new Uint8Array(await crypto.subtle.exportKey('raw', groupKey));
  const kek = await deriveSharedAesKey(myUid, peerUid, peerPublicJwk);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const wrapped = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    kek,
    toArrayBuffer(rawGroupKey)
  );
  rawGroupKey.fill(0);
  return {
    wrappedKeyCiphertext: bytesToBase64(new Uint8Array(wrapped)),
    wrappedKeyIv: bytesToBase64(iv),
    alg: 'ECDH-P256-KW-AES256-GCM',
  };
}

export async function unwrapGroupKeyFromSender(
  myUid: string,
  senderUid: string,
  senderPublicJwk: JsonWebKey,
  wrappedKeyCiphertext: string,
  wrappedKeyIv: string
): Promise<CryptoKey> {
  const kek = await deriveSharedAesKey(myUid, senderUid, senderPublicJwk);
  const decryptedRaw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(base64ToBytes(wrappedKeyIv)) },
    kek,
    toArrayBuffer(base64ToBytes(wrappedKeyCiphertext))
  );
  return crypto.subtle.importKey(
    'raw',
    decryptedRaw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptGroupMessage(
  groupKey: CryptoKey,
  plaintext: string
): Promise<{ ciphertext: string; iv: string; alg: string }> {
  const enc = await encryptMessage(groupKey, plaintext);
  return { ...enc, alg: 'GROUP-AES256-GCM' };
}

export async function clearLocalKeyStore(): Promise<void> {
  derivedKeyCache.clear();
  try {
    localStorage.removeItem('kentex_device_id');
  } catch {
    // Ignore storage unavailability
  }
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function detectDeviceLabel(): { name: string; type: 'web' | 'mobile' | 'desktop' } {
  const ua = navigator.userAgent;
  const isMobile = /Mobi|Android|iPhone|iPad/i.test(ua);
  let browser = 'Browser';
  if (ua.includes('Edg/')) browser = 'Edge';
  else if (ua.includes('Chrome/')) browser = 'Chrome';
  else if (ua.includes('Firefox/')) browser = 'Firefox';
  else if (ua.includes('Safari/')) browser = 'Safari';

  let os = 'Web';
  if (ua.includes('Windows')) os = 'Windows';
  else if (ua.includes('Mac OS')) os = 'macOS';
  else if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';
  else if (ua.includes('Linux')) os = 'Linux';

  return {
    name: `${browser} on ${os}`,
    type: isMobile ? 'mobile' : 'web',
  };
}
