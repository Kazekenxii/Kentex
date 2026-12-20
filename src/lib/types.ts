import type { Timestamp } from 'firebase/firestore';

export type VisibilityScope = 'everyone' | 'contacts' | 'nobody';
export type NavTab = 'chats' | 'contacts' | 'calls' | 'stories' | 'settings';
export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'file'
  | 'location'
  | 'sticker'
  | 'gif'
  | 'system';

export interface Profile {
  uid: string;
  kentexId: string;
  displayName: string;
  username: string;
  bio: string;
  photoUrl: string;
  onlineStatus: 'online' | 'offline' | 'hidden';
  isVerified: boolean;
  suspended: boolean;
  safetyNumber: string;
  lastSeenAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PrivateAccount {
  uid: string;
  email: string;
  phone: string;
  twoFactorEnabled: boolean;
  notificationPreviewHidden: boolean;
  notificationsEnabled: boolean;
  theme: 'dark' | 'light';
  language: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PrivacySettings {
  uid: string;
  profilePhoto: VisibilityScope;
  phoneNumber: VisibilityScope;
  lastSeen: VisibilityScope;
  onlineStatus: VisibilityScope;
  whoCanContact: VisibilityScope;
  whoCanAddGroups: VisibilityScope;
  whoCanCall: VisibilityScope;
  whoCanViewStories: VisibilityScope;
  readReceipts: boolean;
  typingIndicators: boolean;
  disappearingDefault: number;
  updatedAt?: Timestamp;
}

export interface DeviceSession {
  deviceId: string;
  uid: string;
  deviceName: string;
  deviceType: 'web' | 'mobile' | 'desktop';
  publicKeyFingerprint: string;
  revoked: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EncryptionKeyBundle {
  uid: string;
  kentexId: string;
  ecdhPublicJwk: JsonWebKey;
  signingPublicJwk: JsonWebKey;
  fingerprint: string;
  keyVersion: number;
  updatedAt?: Timestamp;
}

export interface ContactEntry {
  ownerUid: string;
  contactUid: string;
  kentexId: string;
  displayName: string;
  username: string;
  photoUrl: string;
  nickname: string;
  createdAt?: Timestamp;
}

export interface ContactRequest {
  requestId: string;
  fromUid: string;
  toUid: string;
  fromKentexId: string;
  toKentexId: string;
  fromDisplayName: string;
  toDisplayName: string;
  status: 'pending' | 'accepted' | 'declined';
  note: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BlockedUser {
  ownerUid: string;
  blockedUid: string;
  blockedKentexId: string;
  blockedDisplayName: string;
  mode: 'blocked' | 'restricted';
  createdAt?: Timestamp;
}

export interface Conversation {
  conversationId: string;
  type: 'direct' | 'group';
  title: string;
  description: string;
  photoUrl: string;
  createdBy: string;
  participantUids: string[];
  adminUids: string[];
  isEncrypted: boolean;
  currentKeyEpoch?: number;
  disappearingSeconds: number;
  pinnedMessageId: string;
  lastMessageCiphertext: string;
  lastMessageIv: string;
  lastMessagePreview: string;
  lastMessageSenderUid: string;
  lastMessageAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GroupSenderKeyEnvelope {
  docId: string;
  conversationId: string;
  epoch: number;
  recipientUid: string;
  senderUid: string;
  wrappedKeyCiphertext: string;
  wrappedKeyIv: string;
  alg: string;
  createdAt?: Timestamp;
}

export interface MessageReaction {
  uid: string;
  emoji: string;
  updatedAt?: Timestamp;
}

export interface FcmTokenRecord {
  tokenId: string;
  uid: string;
  token: string;
  platform: 'web';
  previewHidden: boolean;
  updatedAt?: Timestamp;
}

export interface MemberPreference {
  uid: string;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  unreadCount: number;
  updatedAt?: Timestamp;
}

export interface MessageItem {
  messageId: string;
  conversationId: string;
  senderUid: string;
  senderKentexId: string;
  senderDisplayName: string;
  type: MessageType;
  ciphertext: string;
  iv: string;
  alg: string;
  plaintextBody: string;
  isEncrypted: boolean;
  keyEpoch?: number;
  replyToId: string;
  forwardedFrom: string;
  mediaUrl?: string;
  mediaName: string;
  mediaMime: string;
  mediaSize: number;
  locationLat?: number;
  locationLng?: number;
  locationLabel?: string;
  reactions: Record<string, string[]>;
  edited: boolean;
  deleted: boolean;
  pinned: boolean;
  expiresAtMs: number;
  readByUids: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TypingStatus {
  uid: string;
  displayName: string;
  isTyping: boolean;
  updatedAt?: Timestamp;
}

export interface Story {
  storyId: string;
  authorUid: string;
  authorName: string;
  authorKentexId: string;
  authorPhoto: string;
  mediaType: 'text' | 'image';
  mediaUrl?: string;
  caption: string;
  bgGradient: string;
  visibility: 'everyone' | 'contacts' | 'custom';
  audienceUids: string[];
  hiddenFromUids: string[];
  expiresAtMs: number;
  createdAt?: Timestamp;
}

export interface StoryView {
  viewerUid: string;
  viewerName: string;
  viewerKentexId: string;
  reaction: string;
  viewedAt?: Timestamp;
}

export interface CallRecord {
  callId: string;
  callerUid: string;
  calleeUid: string;
  participantUids: string[];
  callerName: string;
  calleeName: string;
  callerKentexId: string;
  calleeKentexId: string;
  type: 'voice' | 'video';
  status: 'ringing' | 'active' | 'ended' | 'declined' | 'missed';
  offerSdp: string;
  answerSdp: string;
  durationSeconds: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface NotificationItem {
  notificationId: string;
  recipientUid: string;
  actorUid: string;
  type: 'message' | 'call' | 'missed_call' | 'group_invite' | 'story' | 'contact_request' | 'security';
  title: string;
  summary: string;
  targetId: string;
  read: boolean;
  createdAt?: Timestamp;
}

export interface ReportItem {
  reportId: string;
  reporterUid: string;
  targetType: 'user' | 'group' | 'story';
  targetId: string;
  reason: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'error';
  text: string;
}
