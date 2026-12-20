import {
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteUser,
  sendEmailVerification,
  sendPasswordResetEmail,
  updatePassword,
  updateProfile as updateAuthProfile,
  type User,
} from 'firebase/auth';
import {
  auth,
  db,
  handleFirestoreError,
  isOfflineOrUnavailableError,
  OperationType,
} from './firebase';
import {
  clearLocalKeyStore,
  deriveSharedAesKey,
  detectDeviceLabel,
  encryptGroupMessage,
  encryptMessage,
  ensureLocalKeyBundle,
  generateGroupEpochKey,
  generateKenTexId,
  generateSafeId,
  getOrCreateDeviceId,
  unwrapGroupKeyFromSender,
  wrapGroupKeyForPeer,
} from './crypto';
import type {
  BlockedUser,
  ContactEntry,
  ContactRequest,
  Conversation,
  EncryptionKeyBundle,
  GroupSenderKeyEnvelope,
  MessageItem,
  MessageType,
  PrivacySettings,
  PrivateAccount,
  Profile,
  ReportItem,
  Story,
} from './types';

export function buildDirectConversationId(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  return `dm_${first}_${second}`;
}

export function isSafeHttpUrl(url: string): boolean {
  if (!url) return true;
  return /^https?:\/\/[^\s]+$/i.test(url.trim()) && url.trim().length <= 2000;
}

export function isSafeMediaUrl(url: string): boolean {
  if (!url) return true;
  if (url.length > 650000) return false;
  if (/^https?:\/\/[^\s]+$/i.test(url)) return true;
  return /^data:(image\/(png|jpeg|jpg|webp|gif)|audio\/(webm|mpeg|mp4|ogg|wav)|video\/(mp4|webm)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document)|text\/plain)(;[a-zA-Z0-9=\-]+)*;base64,[A-Za-z0-9+/=]+$/.test(
    url
  );
}

export async function provisionUserIdentity(user: User, preferredName?: string): Promise<Profile> {
  const profileRef = doc(db, 'profiles', user.uid);
  let existingSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      existingSnap = await getDoc(profileRef);
      lastError = null;
      break;
    } catch (e) {
      lastError = e;
      if (isOfflineOrUnavailableError(e) && attempt < 2) {
        await enableNetwork(db).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
        continue;
      }
      break;
    }
  }

  if (lastError !== null || !existingSnap) {
    handleFirestoreError(lastError, OperationType.GET, `profiles/${user.uid}`);
  }

  // Ensure local device crypto keys exist
  const keyBundle = await ensureLocalKeyBundle(user.uid);
  const deviceId = getOrCreateDeviceId();
  const deviceInfo = detectDeviceLabel();

  if (existingSnap.exists()) {
    const existingProfile = existingSnap.data() as Profile;
    // Refresh online status & register this device if new
    await updateDoc(profileRef, {
      onlineStatus: 'online',
      lastSeenAt: serverTimestamp(),
      safetyNumber: keyBundle.safetyNumber,
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    await setDoc(
      doc(db, 'encryption_key_bundles', user.uid),
      {
        uid: user.uid,
        kentexId: existingProfile.kentexId,
        ecdhPublicJwk: keyBundle.ecdhPublicJwk,
        signingPublicJwk: keyBundle.signingPublicJwk,
        fingerprint: keyBundle.fingerprint,
        keyVersion: 1,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch((e) =>
      handleFirestoreError(e, OperationType.WRITE, `encryption_key_bundles/${user.uid}`)
    );

    const devRef = doc(db, 'devices', deviceId);
    const devSnap = await getDoc(devRef).catch(() => null);
    if (!devSnap || !devSnap.exists()) {
      await setDoc(devRef, {
        deviceId,
        uid: user.uid,
        deviceName: deviceInfo.name,
        deviceType: deviceInfo.type,
        publicKeyFingerprint: keyBundle.fingerprint,
        revoked: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch((e) => handleFirestoreError(e, OperationType.CREATE, `devices/${deviceId}`));
    } else {
      await updateDoc(devRef, {
        publicKeyFingerprint: keyBundle.fingerprint,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    return existingProfile;
  }

  // Generate unique permanent KenTex ID (retry on extremely rare collision)
  let kentexId = generateKenTexId();
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidateRef = doc(db, 'user_ids', kentexId);
    const candidateSnap = await getDoc(candidateRef).catch(() => null);
    if (!candidateSnap || !candidateSnap.exists()) break;
    kentexId = generateKenTexId();
  }

  let pendingName = '';
  try {
    pendingName = sessionStorage.getItem('kentex_pending_display_name') || '';
    if (pendingName) sessionStorage.removeItem('kentex_pending_display_name');
  } catch {
    // Ignore storage unavailability
  }
  const displayName = (preferredName || pendingName || user.displayName || user.email?.split('@')[0] || 'KenTex User')
    .trim()
    .slice(0, 80);
  const safePhoto = user.photoURL && /^https?:\/\//i.test(user.photoURL) ? user.photoURL : '';

  const batch = writeBatch(db);

  batch.set(doc(db, 'user_ids', kentexId), {
    kentexId,
    uid: user.uid,
    createdAt: serverTimestamp(),
  });

  batch.set(profileRef, {
    uid: user.uid,
    kentexId,
    displayName,
    username: '',
    bio: 'Using KenTex for private communication.',
    photoUrl: safePhoto,
    onlineStatus: 'online',
    isVerified: false,
    suspended: false,
    safetyNumber: keyBundle.safetyNumber,
    lastSeenAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'users_private', user.uid), {
    uid: user.uid,
    email: user.email || '',
    phone: user.phoneNumber || '',
    twoFactorEnabled: false,
    notificationPreviewHidden: true,
    notificationsEnabled: true,
    theme: 'dark',
    language: 'en',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Privacy-minimizing defaults
  batch.set(doc(db, 'privacy_settings', user.uid), {
    uid: user.uid,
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
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'encryption_key_bundles', user.uid), {
    uid: user.uid,
    kentexId,
    ecdhPublicJwk: keyBundle.ecdhPublicJwk,
    signingPublicJwk: keyBundle.signingPublicJwk,
    fingerprint: keyBundle.fingerprint,
    keyVersion: 1,
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'devices', deviceId), {
    deviceId,
    uid: user.uid,
    deviceName: deviceInfo.name,
    deviceType: deviceInfo.type,
    publicKeyFingerprint: keyBundle.fingerprint,
    revoked: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `profiles/${user.uid}`);
  }

  return {
    uid: user.uid,
    kentexId,
    displayName,
    username: '',
    bio: 'Using KenTex for private communication.',
    photoUrl: safePhoto,
    onlineStatus: 'online',
    isVerified: false,
    suspended: false,
    safetyNumber: keyBundle.safetyNumber,
  };
}

export async function lookupUserByIdentifier(rawQuery: string): Promise<Profile | null> {
  const cleaned = rawQuery.trim();
  if (!cleaned) return null;

  let targetUid: string | null = null;
  const upper = cleaned.toUpperCase();
  const normalizedUsername = cleaned.replace(/^@/, '').toLowerCase();

  if (/^KTX-[A-Z0-9]{8}$/.test(upper)) {
    const snap = await getDoc(doc(db, 'user_ids', upper)).catch(() => null);
    if (snap && snap.exists()) targetUid = (snap.data() as { uid: string }).uid;
  } else if (/^[a-z0-9_]{3,32}$/.test(normalizedUsername)) {
    const snap = await getDoc(doc(db, 'usernames', normalizedUsername)).catch(() => null);
    if (snap && snap.exists()) targetUid = (snap.data() as { uid: string }).uid;
  }

  if (!targetUid) return null;
  const profileSnap = await getDoc(doc(db, 'profiles', targetUid)).catch(() => null);
  if (!profileSnap || !profileSnap.exists()) return null;
  return profileSnap.data() as Profile;
}

export async function updateUserProfile(
  uid: string,
  updates: { displayName?: string; bio?: string; photoUrl?: string; onlineStatus?: 'online' | 'offline' | 'hidden' }
): Promise<void> {
  const ref = doc(db, 'profiles', uid);
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (updates.displayName !== undefined) payload.displayName = updates.displayName.trim().slice(0, 80);
  if (updates.bio !== undefined) payload.bio = updates.bio.trim().slice(0, 280);
  if (updates.photoUrl !== undefined) {
    payload.photoUrl = /^https?:\/\//i.test(updates.photoUrl.trim()) ? updates.photoUrl.trim().slice(0, 2000) : '';
  }
  if (updates.onlineStatus !== undefined) payload.onlineStatus = updates.onlineStatus;

  try {
    await updateDoc(ref, payload);
    if (auth.currentUser && updates.displayName) {
      await updateAuthProfile(auth.currentUser, { displayName: updates.displayName.trim().slice(0, 80) }).catch(() => {});
    }
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `profiles/${uid}`);
  }
}

export async function claimUsername(uid: string, currentUsername: string, desiredRaw: string): Promise<string> {
  const desired = desiredRaw.trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{3,32}$/.test(desired)) {
    throw new Error('Username must be 3–32 characters using only lowercase letters, numbers, or underscores.');
  }
  if (desired === currentUsername) return desired;

  const newRef = doc(db, 'usernames', desired);
  const profileRef = doc(db, 'profiles', uid);

  await runTransaction(db, async (tx) => {
    const existingSnap = await tx.get(newRef);
    if (existingSnap.exists()) {
      throw new Error('That username is already taken.');
    }
    if (currentUsername && /^[a-z0-9_]{3,32}$/.test(currentUsername)) {
      tx.delete(doc(db, 'usernames', currentUsername));
    }
    tx.set(newRef, {
      username: desired,
      uid,
      createdAt: serverTimestamp(),
    });
    tx.update(profileRef, {
      username: desired,
      updatedAt: serverTimestamp(),
    });
  });

  return desired;
}

export async function updatePrivacySettings(uid: string, next: Partial<PrivacySettings>): Promise<void> {
  const ref = doc(db, 'privacy_settings', uid);
  try {
    await updateDoc(ref, {
      ...next,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `privacy_settings/${uid}`);
  }
}

export async function updatePrivateAccount(uid: string, next: Partial<PrivateAccount>): Promise<void> {
  const ref = doc(db, 'users_private', uid);
  try {
    await updateDoc(ref, {
      ...next,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `users_private/${uid}`);
  }
}

export async function sendContactRequest(fromProfile: Profile, toProfile: Profile, note = ''): Promise<void> {
  if (fromProfile.uid === toProfile.uid) throw new Error('You cannot add yourself as a contact.');
  const requestId = `cr_${fromProfile.uid}_${toProfile.uid}`;
  const ref = doc(db, 'contact_requests', requestId);
  try {
    await setDoc(ref, {
      requestId,
      fromUid: fromProfile.uid,
      toUid: toProfile.uid,
      fromKentexId: fromProfile.kentexId,
      toKentexId: toProfile.kentexId,
      fromDisplayName: fromProfile.displayName,
      toDisplayName: toProfile.displayName,
      status: 'pending',
      note: note.trim().slice(0, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await createNotification(
      toProfile.uid,
      fromProfile.uid,
      'contact_request',
      'New Contact Request',
      `${fromProfile.displayName} (${fromProfile.kentexId}) wants to connect.`,
      requestId
    );
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `contact_requests/${requestId}`);
  }
}

export async function respondToContactRequest(
  reqItem: ContactRequest,
  myProfile: Profile,
  action: 'accepted' | 'declined'
): Promise<void> {
  const reqRef = doc(db, 'contact_requests', reqItem.requestId);
  try {
    await updateDoc(reqRef, {
      status: action,
      updatedAt: serverTimestamp(),
    });
    if (action === 'accepted') {
      const peerProfileSnap = await getDoc(doc(db, 'profiles', reqItem.fromUid));
      const peerProfile = peerProfileSnap.exists() ? (peerProfileSnap.data() as Profile) : null;
      await addDirectContact(myProfile.uid, {
        uid: reqItem.fromUid,
        kentexId: reqItem.fromKentexId,
        displayName: peerProfile?.displayName || reqItem.fromDisplayName,
        username: peerProfile?.username || '',
        photoUrl: peerProfile?.photoUrl || '',
      });
    }
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `contact_requests/${reqItem.requestId}`);
  }
}

export async function addDirectContact(
  ownerUid: string,
  peer: Pick<Profile, 'uid' | 'kentexId' | 'displayName' | 'username' | 'photoUrl'>
): Promise<void> {
  const ref = doc(db, 'contacts', ownerUid, 'list', peer.uid);
  try {
    await setDoc(ref, {
      ownerUid,
      contactUid: peer.uid,
      kentexId: peer.kentexId,
      displayName: peer.displayName.slice(0, 80),
      username: peer.username || '',
      photoUrl: peer.photoUrl || '',
      nickname: '',
      createdAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `contacts/${ownerUid}/list/${peer.uid}`);
  }
}

export async function removeContact(ownerUid: string, contactUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'contacts', ownerUid, 'list', contactUid));
  } catch (e) {
    handleFirestoreError(e, OperationType.DELETE, `contacts/${ownerUid}/list/${contactUid}`);
  }
}

export async function blockOrRestrictUser(
  ownerUid: string,
  peer: Pick<Profile, 'uid' | 'kentexId' | 'displayName'>,
  mode: 'blocked' | 'restricted'
): Promise<void> {
  const ref = doc(db, 'blocked_users', ownerUid, 'list', peer.uid);
  try {
    await setDoc(ref, {
      ownerUid,
      blockedUid: peer.uid,
      blockedKentexId: peer.kentexId,
      blockedDisplayName: peer.displayName.slice(0, 80),
      mode,
      createdAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.WRITE, `blocked_users/${ownerUid}/list/${peer.uid}`);
  }
}

export async function unblockUser(ownerUid: string, blockedUid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'blocked_users', ownerUid, 'list', blockedUid));
  } catch (e) {
    handleFirestoreError(e, OperationType.DELETE, `blocked_users/${ownerUid}/list/${blockedUid}`);
  }
}

export async function getOrCreateDirectConversation(
  myProfile: Profile,
  peerProfile: Profile
): Promise<Conversation> {
  const conversationId = buildDirectConversationId(myProfile.uid, peerProfile.uid);
  const convRef = doc(db, 'conversations', conversationId);
  let existing = null;
  try {
    existing = await getDoc(convRef);
  } catch (e) {
    const code = (e as { code?: string })?.code;
    const message = e instanceof Error ? e.message : String(e);
    const isPermDenied =
      code === 'permission-denied' || /Missing or insufficient permissions/i.test(message);
    if (!isPermDenied) {
      handleFirestoreError(e, OperationType.GET, `conversations/${conversationId}`);
    }
    // firestore.rules checks `request.auth.uid in existing().participantUids`, which rejects
    // `get` on non-existent conversation docs with permission-denied. Proceed to create; if
    // the doc already exists and truly denies access, setDoc below will fail and report it.
  }

  if (existing && existing.exists()) {
    return existing.data() as Conversation;
  }

  const participants = [myProfile.uid, peerProfile.uid].sort();
  const payload = {
    conversationId,
    type: 'direct' as const,
    title: '',
    description: '',
    photoUrl: '',
    createdBy: myProfile.uid,
    participantUids: participants,
    adminUids: participants,
    isEncrypted: true,
    disappearingSeconds: 0,
    pinnedMessageId: '',
    lastMessageCiphertext: '',
    lastMessageIv: '',
    lastMessagePreview: 'End-to-end encrypted chat started',
    lastMessageSenderUid: myProfile.uid,
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(convRef, payload);
    // Initialize member preference doc for self
    await setDoc(doc(db, 'conversations', conversationId, 'members', myProfile.uid), {
      uid: myProfile.uid,
      pinned: false,
      archived: false,
      muted: false,
      unreadCount: 0,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `conversations/${conversationId}`);
  }

  return payload as unknown as Conversation;
}

export async function createGroupConversation(
  creator: Profile,
  title: string,
  description: string,
  memberUids: string[]
): Promise<Conversation> {
  const conversationId = generateSafeId('grp');
  const uniqueMembers = Array.from(new Set([creator.uid, ...memberUids])).slice(0, 50);
  const payload = {
    conversationId,
    type: 'group' as const,
    title: title.trim().slice(0, 100),
    description: description.trim().slice(0, 300),
    photoUrl: '',
    createdBy: creator.uid,
    participantUids: uniqueMembers,
    adminUids: [creator.uid],
    isEncrypted: false, // Upgraded to true immediately if all member public key bundles exist
    currentKeyEpoch: 0,
    disappearingSeconds: 0,
    pinnedMessageId: '',
    lastMessageCiphertext: '',
    lastMessageIv: '',
    lastMessagePreview: `${creator.displayName} created group "${title.trim()}"`,
    lastMessageSenderUid: creator.uid,
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    // Initialize group with honest default (upgraded to encrypted immediately if all member key bundles exist)
    batch.set(doc(db, 'conversations', conversationId), payload);
    batch.set(doc(db, 'conversations', conversationId, 'members', creator.uid), {
      uid: creator.uid,
      pinned: false,
      archived: false,
      muted: false,
      unreadCount: 0,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    // Attempt Epoch 1 sender-key envelope distribution to all members.
    // Falls back honestly to TLS-only if member key bundles are missing or sender_keys writes are denied.
    let encryptedOk = false;
    try {
      encryptedOk = await distributeGroupEpochKey(conversationId, creator.uid, uniqueMembers, 1);
      if (encryptedOk) {
        await updateDoc(doc(db, 'conversations', conversationId), {
          isEncrypted: true,
          currentKeyEpoch: 1,
          updatedAt: serverTimestamp(),
        });
        payload.isEncrypted = true;
        (payload as unknown as Conversation).currentKeyEpoch = 1;
      }
    } catch {
      encryptedOk = false;
    }

    // System welcome message (no sensitive message contents)
    const sysId = generateSafeId('msg');
    await setDoc(doc(db, 'conversations', conversationId, 'messages', sysId), {
      messageId: sysId,
      conversationId,
      senderUid: creator.uid,
      senderKentexId: creator.kentexId,
      senderDisplayName: creator.displayName,
      type: 'system',
      ciphertext: '',
      iv: '',
      alg: encryptedOk ? 'GROUP-EPOCH-1' : 'GROUP-TLS-ONLY',
      plaintextBody: encryptedOk
        ? `${creator.displayName} created this encrypted group (${uniqueMembers.length} member${uniqueMembers.length === 1 ? '' : 's'}, Epoch 1).`
        : `${creator.displayName} created this group with ${uniqueMembers.length} member${uniqueMembers.length === 1 ? '' : 's'} (TLS only — missing member encryption keys).`,
      isEncrypted: false,
      keyEpoch: encryptedOk ? 1 : 0,
      replyToId: '',
      forwardedFrom: '',
      mediaName: '',
      mediaMime: '',
      mediaSize: 0,
      reactions: {},
      edited: false,
      deleted: false,
      pinned: false,
      expiresAtMs: 0,
      readByUids: [creator.uid],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `conversations/${conversationId}`);
  }

  return payload as unknown as Conversation;
}

export async function distributeGroupEpochKey(
  conversationId: string,
  senderUid: string,
  memberUids: string[],
  epoch: number
): Promise<boolean> {
  const uniqueMembers = Array.from(new Set(memberUids));
  const bundles = await Promise.all(
    uniqueMembers.map(async (uid) => ({ uid, bundle: await fetchPeerKeyBundle(uid) }))
  );
  // Honestly refuse to claim group E2EE if any authorized member lacks a public key bundle
  if (bundles.some((b) => !b.bundle?.ecdhPublicJwk)) {
    return false;
  }

  const groupKey = await generateGroupEpochKey();
  const batch = writeBatch(db);
  for (const { uid, bundle } of bundles) {
    const wrapped = await wrapGroupKeyForPeer(senderUid, uid, bundle!.ecdhPublicJwk, groupKey);
    const docId = `${epoch}_${uid}`;
    batch.set(doc(db, 'conversations', conversationId, 'sender_keys', docId), {
      docId,
      conversationId,
      epoch,
      recipientUid: uid,
      senderUid,
      wrappedKeyCiphertext: wrapped.wrappedKeyCiphertext,
      wrappedKeyIv: wrapped.wrappedKeyIv,
      alg: wrapped.alg,
      createdAt: serverTimestamp(),
    });
  }
  await batch.commit();
  return true;
}

export async function fetchMyGroupEpochKeys(
  conversationId: string,
  myUid: string
): Promise<Map<number, CryptoKey>> {
  const snap = await getDocs(
    query(
      collection(db, 'conversations', conversationId, 'sender_keys'),
      where('recipientUid', '==', myUid),
      limit(100)
    )
  ).catch(() => null);

  const keyMap = new Map<number, CryptoKey>();
  if (!snap) return keyMap;

  const senderBundleCache = new Map<string, EncryptionKeyBundle | null>();
  await Promise.all(
    snap.docs.map(async (d) => {
      const env = d.data() as GroupSenderKeyEnvelope;
      let senderBundle = senderBundleCache.get(env.senderUid);
      if (senderBundle === undefined) {
        senderBundle = await fetchPeerKeyBundle(env.senderUid);
        senderBundleCache.set(env.senderUid, senderBundle);
      }
      if (!senderBundle?.ecdhPublicJwk) return;
      try {
        const key = await unwrapGroupKeyFromSender(
          myUid,
          env.senderUid,
          senderBundle.ecdhPublicJwk,
          env.wrappedKeyCiphertext,
          env.wrappedKeyIv
        );
        keyMap.set(env.epoch, key);
      } catch {
        // Ignore undecryptable historical epoch envelope (e.g. rotated device keys)
      }
    })
  );

  return keyMap;
}

export async function rotateGroupKeyEpoch(
  conversation: Conversation,
  actorUid: string,
  nextParticipantUids: string[]
): Promise<{ epoch: number; encrypted: boolean }> {
  const nextEpoch = (conversation.currentKeyEpoch || 0) + 1;
  await updateDoc(doc(db, 'conversations', conversation.conversationId), {
    participantUids: nextParticipantUids,
    updatedAt: serverTimestamp(),
  });
  const ok = await distributeGroupEpochKey(
    conversation.conversationId,
    actorUid,
    nextParticipantUids,
    nextEpoch
  );
  await updateDoc(doc(db, 'conversations', conversation.conversationId), {
    isEncrypted: ok,
    currentKeyEpoch: ok ? nextEpoch : conversation.currentKeyEpoch || 0,
    updatedAt: serverTimestamp(),
  });
  return { epoch: ok ? nextEpoch : conversation.currentKeyEpoch || 0, encrypted: ok };
}

export async function fetchPeerKeyBundle(peerUid: string): Promise<EncryptionKeyBundle | null> {
  const snap = await getDoc(doc(db, 'encryption_key_bundles', peerUid)).catch(() => null);
  if (!snap || !snap.exists()) return null;
  return snap.data() as EncryptionKeyBundle;
}

export async function sendChatMessage(params: {
  conversation: Conversation;
  sender: Profile;
  type: MessageType;
  body: string;
  peerUid?: string;
  replyToId?: string;
  forwardedFrom?: string;
  mediaUrl?: string;
  mediaName?: string;
  mediaMime?: string;
  mediaSize?: number;
  locationLat?: number;
  locationLng?: number;
  locationLabel?: string;
}): Promise<void> {
  const { conversation, sender, type, body, peerUid } = params;
  const messageId = generateSafeId('msg');
  const msgRef = doc(db, 'conversations', conversation.conversationId, 'messages', messageId);

  let ciphertext = '';
  let iv = '';
  let alg = 'PLAIN';
  let plaintextBody = body.slice(0, 4000);
  let isEncrypted = false;
  let lastPreview = body.trim().slice(0, 140) || type.toUpperCase();

  let keyEpoch = 0;

  if (conversation.type === 'direct' && conversation.isEncrypted && peerUid && peerUid !== sender.uid) {
    const peerBundle = await fetchPeerKeyBundle(peerUid);
    if (peerBundle?.ecdhPublicJwk) {
      const aesKey = await deriveSharedAesKey(sender.uid, peerUid, peerBundle.ecdhPublicJwk);
      const encrypted = await encryptMessage(aesKey, body);
      ciphertext = encrypted.ciphertext;
      iv = encrypted.iv;
      alg = encrypted.alg;
      plaintextBody = ''; // NEVER store plaintext on server for E2EE direct messages!
      isEncrypted = true;
      lastPreview = 'Encrypted message';
    }
  } else if (
    conversation.type === 'group' &&
    conversation.isEncrypted &&
    (conversation.currentKeyEpoch || 0) >= 1 &&
    type !== 'system'
  ) {
    const epoch = conversation.currentKeyEpoch!;
    const groupKeys = await fetchMyGroupEpochKeys(conversation.conversationId, sender.uid);
    const activeKey = groupKeys.get(epoch);
    if (!activeKey) {
      throw new Error('Missing group encryption key for the current epoch. Ask a group admin to rotate keys.');
    }
    const encrypted = await encryptGroupMessage(activeKey, body);
    ciphertext = encrypted.ciphertext;
    iv = encrypted.iv;
    alg = encrypted.alg;
    plaintextBody = ''; // NEVER store plaintext on server for encrypted group messages!
    isEncrypted = true;
    keyEpoch = epoch;
    lastPreview = 'Encrypted group message';
  } else if (type === 'image') {
    lastPreview = 'Photo';
  } else if (type === 'audio') {
    lastPreview = 'Voice message';
  } else if (type === 'file') {
    lastPreview = `File: ${params.mediaName || 'attachment'}`;
  } else if (type === 'location') {
    lastPreview = `Location: ${params.locationLabel || 'Shared pin'}`;
  }

  const expiresAtMs =
    conversation.disappearingSeconds > 0
      ? Date.now() + conversation.disappearingSeconds * 1000
      : 0;

  const docData: Record<string, unknown> = {
    messageId,
    conversationId: conversation.conversationId,
    senderUid: sender.uid,
    senderKentexId: sender.kentexId,
    senderDisplayName: sender.displayName,
    type,
    ciphertext,
    iv,
    alg,
    plaintextBody,
    isEncrypted,
    keyEpoch,
    replyToId: params.replyToId || '',
    forwardedFrom: params.forwardedFrom || '',
    mediaName: (params.mediaName || '').slice(0, 200),
    mediaMime: (params.mediaMime || '').slice(0, 100),
    mediaSize: Math.min(Math.max(0, Math.round(params.mediaSize || 0)), 25000000),
    reactions: {},
    edited: false,
    deleted: false,
    pinned: false,
    expiresAtMs,
    readByUids: [sender.uid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (params.mediaUrl) {
    if (!isSafeMediaUrl(params.mediaUrl)) {
      throw new Error('Unsupported or unsafe attachment format.');
    }
    docData.mediaUrl = params.mediaUrl;
  }
  if (params.locationLat !== undefined) docData.locationLat = params.locationLat;
  if (params.locationLng !== undefined) docData.locationLng = params.locationLng;
  if (params.locationLabel) docData.locationLabel = params.locationLabel.slice(0, 180);

  try {
    await setDoc(msgRef, docData);
    await updateDoc(doc(db, 'conversations', conversation.conversationId), {
      lastMessageCiphertext: isEncrypted ? ciphertext.slice(0, 1200) : '',
      lastMessageIv: isEncrypted ? iv : '',
      lastMessagePreview: lastPreview.slice(0, 160),
      lastMessageSenderUid: sender.uid,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `conversations/${conversation.conversationId}/messages/${messageId}`);
  }
}

export async function toggleUserMessageReaction(
  conversationId: string,
  messageId: string,
  uid: string,
  emoji: string,
  currentUserEmoji?: string
): Promise<void> {
  const ref = doc(db, 'conversations', conversationId, 'messages', messageId, 'reactions', uid);
  try {
    if (currentUserEmoji === emoji) {
      await deleteDoc(ref);
    } else {
      await setDoc(ref, {
        uid,
        emoji: emoji.slice(0, 16),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (e) {
    handleFirestoreError(e, OperationType.WRITE, ref.path);
  }
}

export async function editOrDeleteMessage(params: {
  conversation: Conversation;
  msg: MessageItem;
  senderUid: string;
  peerUid?: string;
  newBody?: string;
  softDelete?: boolean;
}): Promise<void> {
  const { conversation, msg, senderUid, peerUid, newBody, softDelete } = params;
  const ref = doc(db, 'conversations', conversation.conversationId, 'messages', msg.messageId);

  if (softDelete) {
    await updateDoc(ref, {
      ciphertext: '',
      iv: '',
      plaintextBody: '',
      deleted: true,
      updatedAt: serverTimestamp(),
    }).catch((e) => handleFirestoreError(e, OperationType.UPDATE, ref.path));
    return;
  }

  let ciphertext = '';
  let iv = '';
  let plaintextBody = (newBody || '').slice(0, 4000);
  if (conversation.type === 'direct' && conversation.isEncrypted && peerUid) {
    const peerBundle = await fetchPeerKeyBundle(peerUid);
    if (peerBundle?.ecdhPublicJwk) {
      const aesKey = await deriveSharedAesKey(senderUid, peerUid, peerBundle.ecdhPublicJwk);
      const enc = await encryptMessage(aesKey, newBody || '');
      ciphertext = enc.ciphertext;
      iv = enc.iv;
      plaintextBody = '';
    }
  } else if (conversation.type === 'group' && conversation.isEncrypted && (msg.keyEpoch || 0) >= 1) {
    const groupKeys = await fetchMyGroupEpochKeys(conversation.conversationId, senderUid);
    const epochKey = groupKeys.get(msg.keyEpoch!);
    if (!epochKey) {
      throw new Error('Cannot edit encrypted message: missing epoch key.');
    }
    const enc = await encryptGroupMessage(epochKey, newBody || '');
    ciphertext = enc.ciphertext;
    iv = enc.iv;
    plaintextBody = '';
  }

  await updateDoc(ref, {
    ciphertext,
    iv,
    plaintextBody,
    edited: true,
    updatedAt: serverTimestamp(),
  }).catch((e) => handleFirestoreError(e, OperationType.UPDATE, ref.path));
}

export async function togglePinMessage(conversationId: string, msg: MessageItem): Promise<void> {
  const nextPinned = !msg.pinned;
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', msg.messageId), {
      pinned: nextPinned,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'conversations', conversationId), {
      pinnedMessageId: nextPinned ? msg.messageId : '',
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function updateMemberPreference(
  conversationId: string,
  uid: string,
  updates: { pinned?: boolean; archived?: boolean; muted?: boolean; unreadCount?: number }
): Promise<void> {
  const ref = doc(db, 'conversations', conversationId, 'members', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        pinned: updates.pinned ?? false,
        archived: updates.archived ?? false,
        muted: updates.muted ?? false,
        unreadCount: updates.unreadCount ?? 0,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, { ...updates, updatedAt: serverTimestamp() });
    }
  } catch (e) {
    handleFirestoreError(e, OperationType.WRITE, `conversations/${conversationId}/members/${uid}`);
  }
}

export async function publishTypingStatus(
  conversationId: string,
  uid: string,
  displayName: string,
  isTyping: boolean
): Promise<void> {
  try {
    await setDoc(doc(db, 'conversations', conversationId, 'typing', uid), {
      uid,
      displayName: displayName.slice(0, 80),
      isTyping,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-critical typing error ignored silently
  }
}

export async function setDisappearingTimer(conversationId: string, seconds: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      disappearingSeconds: seconds,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function updateGroupDetails(
  conversationId: string,
  updates: { title?: string; description?: string; participantUids?: string[]; adminUids?: string[] }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function createStory(params: {
  author: Profile;
  mediaType: 'text' | 'image';
  mediaUrl?: string;
  caption: string;
  bgGradient: string;
  visibility: 'everyone' | 'contacts' | 'custom';
  audienceUids: string[];
  hiddenFromUids: string[];
}): Promise<void> {
  const storyId = generateSafeId('sty');
  const data: Record<string, unknown> = {
    storyId,
    authorUid: params.author.uid,
    authorName: params.author.displayName,
    authorKentexId: params.author.kentexId,
    authorPhoto: params.author.photoUrl || '',
    mediaType: params.mediaType,
    caption: params.caption.trim().slice(0, 400),
    bgGradient: params.bgGradient,
    visibility: params.visibility,
    audienceUids: params.audienceUids.slice(0, 100),
    hiddenFromUids: params.hiddenFromUids.slice(0, 100),
    expiresAtMs: Date.now() + 24 * 60 * 60 * 1000,
    createdAt: serverTimestamp(),
  };
  if (params.mediaUrl) {
    if (!isSafeMediaUrl(params.mediaUrl)) {
      throw new Error('Unsupported or unsafe story image format.');
    }
    data.mediaUrl = params.mediaUrl;
  }
  try {
    await setDoc(doc(db, 'stories', storyId), data);
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `stories/${storyId}`);
  }
}

export async function recordStoryView(story: Story, viewer: Profile, reaction = ''): Promise<void> {
  const ref = doc(db, 'stories', story.storyId, 'views', viewer.uid);
  try {
    await setDoc(ref, {
      viewerUid: viewer.uid,
      viewerName: viewer.displayName,
      viewerKentexId: viewer.kentexId,
      reaction: reaction.slice(0, 16),
      viewedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal
  }
}

export async function deleteStory(storyId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stories', storyId));
  } catch (e) {
    handleFirestoreError(e, OperationType.DELETE, `stories/${storyId}`);
  }
}

export async function createNotification(
  recipientUid: string,
  actorUid: string,
  type: 'message' | 'call' | 'missed_call' | 'group_invite' | 'story' | 'contact_request' | 'security',
  title: string,
  summary: string,
  targetId: string
): Promise<void> {
  const notificationId = generateSafeId('ntf');
  try {
    await setDoc(doc(db, 'notifications', notificationId), {
      notificationId,
      recipientUid,
      actorUid,
      type,
      title: title.slice(0, 120),
      summary: summary.slice(0, 200),
      targetId: targetId.slice(0, 128),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-critical notification failure
  }
}

export async function submitReport(
  reporterUid: string,
  targetType: 'user' | 'group' | 'story',
  targetId: string,
  reason: string
): Promise<void> {
  const reportId = generateSafeId('rpt');
  try {
    await setDoc(doc(db, 'reports', reportId), {
      reportId,
      reporterUid,
      targetType,
      targetId,
      reason: reason.trim().slice(0, 500),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.CREATE, `reports/${reportId}`);
  }
}

export async function revokeDevice(deviceId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'devices', deviceId), {
      revoked: true,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `devices/${deviceId}`);
  }
}

export async function fetchAllProfilesAdmin(): Promise<Profile[]> {
  try {
    const snap = await getDocs(query(collection(db, 'profiles'), limit(50)));
    return snap.docs.map((d) => d.data() as Profile);
  } catch (e) {
    handleFirestoreError(e, OperationType.LIST, 'profiles');
  }
}

export async function fetchAllReportsAdmin(): Promise<ReportItem[]> {
  try {
    const snap = await getDocs(query(collection(db, 'reports'), limit(50)));
    return snap.docs.map((d) => d.data() as ReportItem);
  } catch (e) {
    handleFirestoreError(e, OperationType.LIST, 'reports');
  }
}

export async function updateReportStatusAdmin(
  reportId: string,
  status: 'reviewed' | 'resolved' | 'dismissed'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reports', reportId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `reports/${reportId}`);
  }
}

export async function toggleSuspendUserAdmin(uid: string, suspended: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'profiles', uid), {
      suspended,
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    handleFirestoreError(e, OperationType.UPDATE, `profiles/${uid}`);
  }
}

export async function fetchBlockedUsers(uid: string): Promise<BlockedUser[]> {
  const snap = await getDocs(query(collection(db, 'blocked_users', uid, 'list'), limit(100)));
  return snap.docs.map((d) => d.data() as BlockedUser);
}

export async function fetchContactsOnce(uid: string): Promise<ContactEntry[]> {
  const snap = await getDocs(query(collection(db, 'contacts', uid, 'list'), limit(100)));
  return snap.docs.map((d) => d.data() as ContactEntry);
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function sendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) throw new Error('Not signed in.');
  await sendEmailVerification(auth.currentUser);
}

export async function changeAccountPassword(newPassword: string): Promise<void> {
  if (!auth.currentUser) throw new Error('Not signed in.');
  await updatePassword(auth.currentUser, newPassword);
}

export async function deleteCurrentAccount(uid: string): Promise<void> {
  // Verify caller owns this account before attempting any cleanup
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('You can only delete your own authenticated account.');
  }

  // Guard against partial deletion: Firebase Auth rejects deleteUser() if the last sign-in
  // is older than ~5 minutes. Require a fresh session BEFORE wiping Firestore records or local keys.
  const lastSignInStr = auth.currentUser.metadata?.lastSignInTime;
  if (lastSignInStr) {
    const lastSignInMs = Date.parse(lastSignInStr);
    if (!Number.isNaN(lastSignInMs) && Date.now() - lastSignInMs > 4 * 60 * 1000) {
      throw new Error('For your security, please sign out and sign back in right before deleting your account.');
    }
  }

  // Fetch profile first to identify stale username mapping (never delete /user_ids/{kentexId}!)
  const profileSnap = await getDoc(doc(db, 'profiles', uid)).catch(() => null);
  const profile = profileSnap && profileSnap.exists() ? (profileSnap.data() as Profile) : null;

  // 1. Clean up all device records owned by this user
  const devSnap = await getDocs(query(collection(db, 'devices'), where('uid', '==', uid), limit(100))).catch(() => null);
  if (devSnap) {
    await Promise.all(devSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
  }

  // 2. Clean up owned username reservation (only if mapped to this uid)
  if (profile?.username && /^[a-z0-9_]{3,32}$/.test(profile.username)) {
    const uRef = doc(db, 'usernames', profile.username);
    const uSnap = await getDoc(uRef).catch(() => null);
    if (uSnap && uSnap.exists() && (uSnap.data() as { uid: string }).uid === uid) {
      await deleteDoc(uRef).catch(() => {});
    }
  }

  // 3. Clean up owned FCM push tokens
  const fcmSnap = await getDocs(query(collection(db, 'fcm_tokens', uid, 'tokens'), limit(50))).catch(() => null);
  if (fcmSnap) {
    await Promise.all(fcmSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
  }

  // 4. Clean up user-owned records (NOTE: /user_ids/{kentexId} is intentionally preserved to prevent ID reuse)
  await deleteDoc(doc(db, 'profiles', uid)).catch(() => {});
  await deleteDoc(doc(db, 'users_private', uid)).catch(() => {});
  await deleteDoc(doc(db, 'privacy_settings', uid)).catch(() => {});
  await deleteDoc(doc(db, 'encryption_key_bundles', uid)).catch(() => {});

  // 5. Wipe local device keystore and device ID
  await clearLocalKeyStore();

  // 6. Remove Firebase Auth account
  await deleteUser(auth.currentUser);
}

export async function searchConversations(uid: string): Promise<Conversation[]> {
  const snap = await getDocs(
    query(collection(db, 'conversations'), where('participantUids', 'array-contains', uid), limit(50))
  );
  return snap.docs.map((d) => d.data() as Conversation);
}
