import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  Search,
  SquarePen,
  Users,
  Lock,
  ShieldCheck,
  Phone,
  Video,
  MoreVertical,
  Pin,
  Archive,
  BellOff,
  Clock,
  Send,
  Paperclip,
  Mic,
  Square,
  Smile,
  MapPin,
  Reply,
  Forward,
  Copy,
  Edit3,
  Trash2,
  X,
  Check,
  CheckCheck,
  FileText,
  ArrowLeft,
  Flag,
  LogOut,
  Plus,
  UserPlus,
  Info,
  KeyRound,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  computePairSafetyNumber,
  decryptMessage,
  deriveSharedAesKey,
} from '../lib/crypto';
import {
  createGroupConversation,
  editOrDeleteMessage,
  fetchMyGroupEpochKeys,
  fetchPeerKeyBundle,
  getOrCreateDirectConversation,
  isSafeMediaUrl,
  lookupUserByIdentifier,
  publishTypingStatus,
  rotateGroupKeyEpoch,
  sendChatMessage,
  setDisappearingTimer,
  submitReport,
  togglePinMessage,
  toggleUserMessageReaction,
  updateGroupDetails,
  updateMemberPreference,
} from '../lib/services';
import type {
  ContactEntry,
  Conversation,
  MemberPreference,
  MessageItem,
  MessageReaction,
  Profile,
  Story,
  TypingStatus,
} from '../lib/types';
import { Avatar } from './Avatar';

interface ChatWorkspaceProps {
  me: Profile;
  contacts: ContactEntry[];
  stories: Story[];
  initialConversationId?: string | null;
  onClearInitialConversation?: () => void;
  onStartCall: (peer: Profile, type: 'voice' | 'video') => void;
  onOpenStory: (story: Story) => void;
  onNewStory: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  theme: 'dark' | 'light';
}

const DISAPPEARING_OPTIONS = [
  { label: 'Off', seconds: 0 },
  { label: '30 seconds', seconds: 30 },
  { label: '1 minute', seconds: 60 },
  { label: '1 hour', seconds: 3600 },
  { label: '24 hours', seconds: 86400 },
  { label: '7 days', seconds: 604800 },
  { label: '30 days', seconds: 2592000 },
];

const QUICK_EMOJIS = ['👍', '❤️', '😂', '🔥', '👏', '🔒'];
const EMOJI_PALETTE = [
  '😀', '😄', '😁', '😎', '🤝', '🙌', '🙏', '🔥',
  '✨', '❤️', '💙', '💯', '🎉', '🚀', '🛡️', '🔒',
  '📍', '📸', '🎙️', '⚡', '✅', '👀', '🤔', '😅',
];
const STICKERS = [
  { label: 'Locked In', code: 'LOCKED IN' },
  { label: 'Encrypted', code: 'E2EE SAFE' },
  { label: 'On My Way', code: 'ON MY WAY' },
  { label: 'Roger That', code: 'CONFIRMED' },
];

function formatTime(ts?: { toDate?: () => Date }): string {
  if (!ts?.toDate) return '';
  const d = ts.toDate();
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatTimerLabel(seconds: number): string {
  if (!seconds) return 'Off';
  const match = DISAPPEARING_OPTIONS.find((o) => o.seconds === seconds);
  return match ? match.label : `${seconds}s`;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  me,
  contacts,
  stories,
  initialConversationId,
  onClearInitialConversation,
  onStartCall,
  onOpenStory,
  onNewStory,
  onToast,
  theme,
}) => {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [peerProfiles, setPeerProfiles] = useState<Record<string, Profile>>({});
  const [memberPrefs, setMemberPrefs] = useState<Record<string, MemberPreference>>({});
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread' | 'pinned' | 'archived'>('all');
  const [searchText, setSearchText] = useState('');

  // Messages for active conversation
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const [reactionsMap, setReactionsMap] = useState<Record<string, Record<string, string>>>({});
  const [typingUsers, setTypingUsers] = useState<TypingStatus[]>([]);
  const [composer, setComposer] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageItem | null>(null);
  const [forwardMsg, setForwardMsg] = useState<MessageItem | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showTimerMenu, setShowTimerMenu] = useState(false);
  const [showConvMenu, setShowConvMenu] = useState(false);
  const [activeMsgMenuId, setActiveMsgMenuId] = useState<string | null>(null);

  // Voice recording
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // Upload progress
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const groupEpochKeyCacheRef = useRef<{ cacheKey: string; keys: Map<number, CryptoKey> }>({
    cacheKey: '',
    keys: new Map(),
  });

  // Modals
  const [showNewDirect, setShowNewDirect] = useState(false);
  const [lookupInput, setLookupInput] = useState('');
  const [lookupResult, setLookupResult] = useState<Profile | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const [showNewGroup, setShowNewGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupMembers, setGroupMembers] = useState<string[]>([]);

  const [showSafetyModal, setShowSafetyModal] = useState(false);
  const [safetyPairCode, setSafetyPairCode] = useState('');
  const [safetyPeerFp, setSafetyPeerFp] = useState('');

  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [groupEditTitle, setGroupEditTitle] = useState('');
  const [groupEditDesc, setGroupEditDesc] = useState('');
  const [addMemberId, setAddMemberId] = useState('');

  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('');

  const activeConv = useMemo(
    () => conversations.find((c) => c.conversationId === activeConvId) || null,
    [conversations, activeConvId]
  );

  // Subscribe to user's conversations
  useEffect(() => {
    const q = query(
      collection(db, 'conversations'),
      where('participantUids', 'array-contains', me.uid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      async (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Conversation)
          .sort((a, b) => {
            const ta = a.lastMessageAt?.toMillis?.() || a.updatedAt?.toMillis?.() || 0;
            const tb = b.lastMessageAt?.toMillis?.() || b.updatedAt?.toMillis?.() || 0;
            return tb - ta;
          });
        setConversations(list);
        setLoadingConvs(false);

        // Fetch peer profiles for direct conversations not yet cached
        const missing = new Set<string>();
        list.forEach((c) => {
          if (c.type === 'direct') {
            const peer = c.participantUids.find((u) => u !== me.uid);
            if (peer && !peerProfiles[peer]) missing.add(peer);
          }
        });
        if (missing.size > 0) {
          const loaded: Record<string, Profile> = {};
          await Promise.all(
            Array.from(missing).map(async (uid) => {
              const pSnap = await getDoc(doc(db, 'profiles', uid)).catch(() => null);
              if (pSnap && pSnap.exists()) loaded[uid] = pSnap.data() as Profile;
            })
          );
          if (Object.keys(loaded).length > 0) {
            setPeerProfiles((prev) => ({ ...prev, ...loaded }));
          }
        }

        // Load member preferences (pinned/archived/muted) once per conversation
        list.forEach((c) => {
          getDoc(doc(db, 'conversations', c.conversationId, 'members', me.uid))
            .then((prefSnap) => {
              if (prefSnap.exists()) {
                setMemberPrefs((prev) => ({
                  ...prev,
                  [c.conversationId]: prefSnap.data() as MemberPreference,
                }));
              }
            })
            .catch(() => {});
        });
      },
      (err) => {
        console.error('Conversations listener error:', err);
        setLoadingConvs(false);
      }
    );
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.uid]);

  useEffect(() => {
    if (initialConversationId) {
      setActiveConvId(initialConversationId);
      onClearInitialConversation?.();
    }
  }, [initialConversationId, onClearInitialConversation]);

  const activeConvType = activeConv?.type ?? null;
  const activeConvEncrypted = activeConv?.isEncrypted ?? false;
  const activeConvEpoch = activeConv?.currentKeyEpoch ?? 0;
  const activeDirectPeerUid =
    activeConv?.type === 'direct'
      ? activeConv.participantUids.find((u) => u !== me.uid) ?? null
      : null;

  // Subscribe to messages & typing indicator in active conversation
  useEffect(() => {
    if (!activeConvId || !activeConvType) {
      setMessages([]);
      setReactionsMap({});
      setTypingUsers([]);
      return;
    }

    const q = query(
      collection(db, 'conversations', activeConvId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(120)
    );
    const unsubMsgs = onSnapshot(q, async (snap) => {
      const nowMs = Date.now();
      const raw = snap.docs
        .map((d) => d.data() as MessageItem)
        .filter((m) => m.expiresAtMs === 0 || m.expiresAtMs > nowMs);
      setMessages(raw);

      // Decrypt E2EE messages on-device
      if (activeConvType === 'direct' && activeConvEncrypted && activeDirectPeerUid) {
        const peerBundle = await fetchPeerKeyBundle(activeDirectPeerUid);
        if (peerBundle?.ecdhPublicJwk) {
          const aesKey = await deriveSharedAesKey(me.uid, activeDirectPeerUid, peerBundle.ecdhPublicJwk);
          const nextDec: Record<string, string> = {};
          await Promise.all(
            raw.map(async (m) => {
              if (m.deleted) {
                nextDec[m.messageId] = 'Message deleted';
              } else if (m.isEncrypted && m.ciphertext && m.iv) {
                try {
                  nextDec[m.messageId] = await decryptMessage(aesKey, m.ciphertext, m.iv);
                } catch {
                  nextDec[m.messageId] = '[Encrypted with a previous key on another device]';
                }
              } else {
                nextDec[m.messageId] = m.plaintextBody;
              }
            })
          );
          setDecryptedMap(nextDec);
        }
      } else if (activeConvType === 'group' && activeConvEncrypted && activeConvEpoch >= 1) {
        const epochCacheKey = `${activeConvId}:${activeConvEpoch}`;
        let epochKeys = groupEpochKeyCacheRef.current.keys;
        if (groupEpochKeyCacheRef.current.cacheKey !== epochCacheKey || epochKeys.size === 0) {
          epochKeys = await fetchMyGroupEpochKeys(activeConvId, me.uid);
          groupEpochKeyCacheRef.current = { cacheKey: epochCacheKey, keys: epochKeys };
        }
        const nextDec: Record<string, string> = {};
        await Promise.all(
          raw.map(async (m) => {
            if (m.deleted) {
              nextDec[m.messageId] = 'Message deleted';
            } else if (m.isEncrypted && m.ciphertext && m.iv) {
              const epochKey = epochKeys.get(m.keyEpoch || 1);
              if (!epochKey) {
                nextDec[m.messageId] = '[Encrypted — no access to this key epoch]';
              } else {
                try {
                  nextDec[m.messageId] = await decryptMessage(epochKey, m.ciphertext, m.iv);
                } catch {
                  nextDec[m.messageId] = '[Unable to decrypt group message]';
                }
              }
            } else {
              nextDec[m.messageId] = m.plaintextBody;
            }
          })
        );
        setDecryptedMap(nextDec);
      } else {
        const nextDec: Record<string, string> = {};
        raw.forEach((m) => {
          nextDec[m.messageId] = m.deleted ? 'Message deleted' : m.plaintextBody;
        });
        setDecryptedMap(nextDec);
      }

      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
    });

    const unsubTyping = onSnapshot(
      collection(db, 'conversations', activeConvId, 'typing'),
      (snap) => {
        const active = snap.docs
          .map((d) => d.data() as TypingStatus)
          .filter((t) => t.uid !== me.uid && t.isTyping);
        setTypingUsers(active);
      }
    );

    return () => {
      unsubMsgs();
      unsubTyping();
    };
  }, [activeConvId, activeConvType, activeConvEncrypted, activeConvEpoch, activeDirectPeerUid, me.uid]);

  // Subscribe to per-user reactions subcollections for visible non-deleted messages
  useEffect(() => {
    if (!activeConvId || messages.length === 0) {
      setReactionsMap({});
      return;
    }
    const unsubs = messages
      .filter((m) => !m.deleted && m.type !== 'system')
      .map((m) =>
        onSnapshot(
          collection(db, 'conversations', activeConvId, 'messages', m.messageId, 'reactions'),
          (snap) => {
            const perUser: Record<string, string> = {};
            snap.docs.forEach((d) => {
              const r = d.data() as MessageReaction;
              if (r.uid && r.emoji) perUser[r.uid] = r.emoji;
            });
            setReactionsMap((prev) => ({ ...prev, [m.messageId]: perUser }));
          },
          () => {}
        )
      );
    return () => unsubs.forEach((u) => u());
  }, [activeConvId, messages]);

  const getConvTitle = (c: Conversation): string => {
    if (c.type === 'group') return c.title || 'Untitled Group';
    const peerUid = c.participantUids.find((u) => u !== me.uid);
    if (!peerUid) return me.displayName;
    return peerProfiles[peerUid]?.displayName || 'KenTex User';
  };

  const getConvPeer = (c: Conversation): Profile | null => {
    if (c.type !== 'direct') return null;
    const peerUid = c.participantUids.find((u) => u !== me.uid);
    return peerUid ? peerProfiles[peerUid] || null : null;
  };

  const filteredConversations = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return conversations.filter((c) => {
      const pref = memberPrefs[c.conversationId];
      if (filter === 'archived' && !pref?.archived) return false;
      if (filter !== 'archived' && pref?.archived) return false;
      if (filter === 'pinned' && !pref?.pinned) return false;
      if (filter === 'unread' && (!pref || pref.unreadCount <= 0)) return false;

      if (!q) return true;
      const title = getConvTitle(c).toLowerCase();
      const peer = getConvPeer(c);
      const preview = (c.lastMessagePreview || '').toLowerCase();
      return (
        title.includes(q) ||
        preview.includes(q) ||
        (peer?.kentexId.toLowerCase().includes(q) ?? false) ||
        (peer?.username.toLowerCase().includes(q) ?? false)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, memberPrefs, filter, searchText, peerProfiles]);

  const handleComposerChange = (val: string) => {
    setComposer(val);
    if (!activeConvId) return;
    publishTypingStatus(activeConvId, me.uid, me.displayName, val.length > 0);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      publishTypingStatus(activeConvId, me.uid, me.displayName, false);
    }, 2400);
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeConv || !composer.trim() || sending) return;
    const text = composer.trim();
    const peer = getConvPeer(activeConv);
    setSending(true);
    setComposer('');
    setShowEmojiPicker(false);
    publishTypingStatus(activeConv.conversationId, me.uid, me.displayName, false);

    try {
      if (editingMsg) {
        await editOrDeleteMessage({
          conversation: activeConv,
          msg: editingMsg,
          senderUid: me.uid,
          peerUid: peer?.uid,
          newBody: text,
        });
        setEditingMsg(null);
        onToast('Message edited', 'success');
      } else {
        await sendChatMessage({
          conversation: activeConv,
          sender: me,
          type: 'text',
          body: text,
          peerUid: peer?.uid,
          replyToId: replyTo?.messageId || '',
        });
        setReplyTo(null);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send message', 'error');
      setComposer(text);
    } finally {
      setSending(false);
    }
  };

  const handleSendSticker = async (code: string) => {
    if (!activeConv) return;
    const peer = getConvPeer(activeConv);
    setShowEmojiPicker(false);
    await sendChatMessage({
      conversation: activeConv,
      sender: me,
      type: 'sticker',
      body: code,
      peerUid: peer?.uid,
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeConv) return;
    if (file.size > 450 * 1024) {
      onToast('Direct inline attachments are limited to 450 KB for fast encrypted sync.', 'error');
      return;
    }
    const ALLOWED_MIMES = new Set([
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      'image/gif',
      'audio/webm',
      'audio/mpeg',
      'audio/mp4',
      'audio/ogg',
      'audio/wav',
      'video/mp4',
      'video/webm',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
    ]);
    if (!ALLOWED_MIMES.has(file.type)) {
      onToast('Unsupported file type. SVG, HTML, and executable files are blocked.', 'error');
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      if (!isSafeMediaUrl(dataUrl)) {
        throw new Error('Attachment failed safety validation.');
      }
      const peer = getConvPeer(activeConv);
      const msgType = file.type.startsWith('image/')
        ? 'image'
        : file.type.startsWith('video/')
        ? 'video'
        : file.type.startsWith('audio/')
        ? 'audio'
        : 'file';

      await sendChatMessage({
        conversation: activeConv,
        sender: me,
        type: msgType,
        body: file.name,
        peerUid: peer?.uid,
        mediaUrl: dataUrl,
        mediaName: file.name,
        mediaMime: file.type || 'application/octet-stream',
        mediaSize: file.size,
      });
      onToast(`${file.name} sent`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleVoiceRecord = async () => {
    if (!activeConv) return;
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      setRecordSeconds(0);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const rawMime = (recorder.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
        const safeMime =
          rawMime === 'audio/mp4' || rawMime === 'audio/ogg' || rawMime === 'audio/wav' || rawMime === 'audio/mpeg'
            ? rawMime
            : 'audio/webm';
        const ext = safeMime === 'audio/mp4' ? 'mp4' : safeMime === 'audio/ogg' ? 'ogg' : safeMime === 'audio/wav' ? 'wav' : 'webm';
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || safeMime });
        if (blob.size > 450 * 1024) {
          onToast('Voice note exceeded 450 KB limit. Keep recordings brief.', 'error');
          return;
        }
        const targetConv = activeConv;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const dataUrl = String(reader.result);
            if (!isSafeMediaUrl(dataUrl)) {
              onToast('Voice note format is not supported in this browser.', 'error');
              return;
            }
            const peer = getConvPeer(targetConv);
            await sendChatMessage({
              conversation: targetConv,
              sender: me,
              type: 'audio',
              body: 'Voice message',
              peerUid: peer?.uid,
              mediaUrl: dataUrl,
              mediaName: `voice-note.${ext}`,
              mediaMime: safeMime,
              mediaSize: blob.size,
            });
          } catch (err) {
            onToast(err instanceof Error ? err.message : 'Failed to send voice message', 'error');
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      onToast('Microphone permission denied. Allow microphone access to send voice messages.', 'error');
    }
  };

  const handleShareLocation = () => {
    if (!activeConv) return;
    if (!navigator.geolocation) {
      onToast('Geolocation is not available in this browser.', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        const peer = getConvPeer(activeConv);
        await sendChatMessage({
          conversation: activeConv,
          sender: me,
          type: 'location',
          body: `Shared location (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`,
          peerUid: peer?.uid,
          locationLat: latitude,
          locationLng: longitude,
          locationLabel: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        });
        onToast('Location shared', 'success');
      },
      () => onToast('Location permission declined.', 'error')
    );
  };

  const handleLookupDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError('');
    setLookupResult(null);
    setLookupBusy(true);
    try {
      const found = await lookupUserByIdentifier(lookupInput);
      if (!found) setLookupError('No user found with that KenTex ID or @username.');
      else if (found.uid === me.uid) setLookupError('That is your own KenTex ID.');
      else setLookupResult(found);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Lookup failed');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleStartDirect = async (peer: Profile) => {
    try {
      const conv = await getOrCreateDirectConversation(me, peer);
      setPeerProfiles((prev) => ({ ...prev, [peer.uid]: peer }));
      setActiveConvId(conv.conversationId);
      setShowNewDirect(false);
      setLookupInput('');
      setLookupResult(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not open chat', 'error');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupTitle.trim()) return;
    try {
      const conv = await createGroupConversation(me, groupTitle, groupDesc, groupMembers);
      setActiveConvId(conv.conversationId);
      setShowNewGroup(false);
      setGroupTitle('');
      setGroupDesc('');
      setGroupMembers([]);
      onToast(`Group "${conv.title}" created`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create group', 'error');
    }
  };

  const handleOpenSafetyNumber = async () => {
    if (!activeConv) return;
    const peer = getConvPeer(activeConv);
    if (!peer) return;
    const bundle = await fetchPeerKeyBundle(peer.uid);
    const peerFp = bundle?.fingerprint || peer.safetyNumber || 'Not published';
    const pair = await computePairSafetyNumber(me.safetyNumber, peerFp);
    setSafetyPeerFp(peerFp);
    setSafetyPairCode(pair);
    setShowSafetyModal(true);
  };

  const handleTogglePref = async (convId: string, key: 'pinned' | 'archived' | 'muted') => {
    const cur = memberPrefs[convId]?.[key] ?? false;
    await updateMemberPreference(convId, me.uid, { [key]: !cur });
    setMemberPrefs((prev) => ({
      ...prev,
      [convId]: {
        uid: me.uid,
        pinned: prev[convId]?.pinned ?? false,
        archived: prev[convId]?.archived ?? false,
        muted: prev[convId]?.muted ?? false,
        unreadCount: prev[convId]?.unreadCount ?? 0,
        [key]: !cur,
      },
    }));
    onToast(
      key === 'pinned'
        ? !cur ? 'Chat pinned' : 'Chat unpinned'
        : key === 'archived'
        ? !cur ? 'Chat archived' : 'Chat moved to inbox'
        : !cur ? 'Notifications muted' : 'Notifications unmuted',
      'info'
    );
  };

  const pinnedMessage = useMemo(
    () => (activeConv?.pinnedMessageId ? messages.find((m) => m.messageId === activeConv.pinnedMessageId) : null),
    [activeConv, messages]
  );

  const activePeer = activeConv ? getConvPeer(activeConv) : null;
  const isGroupAdmin = Boolean(activeConv?.type === 'group' && activeConv.adminUids.includes(me.uid));

  return (
    <div className="flex-1 flex h-full min-h-0 overflow-hidden bg-[#F4F7FB] dark:bg-[#060D1A]">
      {/* Left Conversations Pane */}
      <aside
        className={`${
          activeConvId ? 'hidden md:flex' : 'flex'
        } flex-col w-full md:w-[340px] lg:w-[370px] shrink-0 bg-white dark:bg-[#0B1528] border-r border-slate-200 dark:border-slate-800/80 min-h-0`}
      >
        {/* Top Controls */}
        <div className="p-4 pb-3 border-b border-slate-100 dark:border-slate-800/70">
          <div className="flex items-center justify-between mb-3">
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Chats
            </h1>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowNewGroup(true)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                title="New group"
                aria-label="New group"
              >
                <Users className="w-4 h-4" />
              </button>
              <button
                onClick={() => setShowNewDirect(true)}
                className="w-9 h-9 rounded-lg flex items-center justify-center bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#2F7CF6] dark:hover:bg-[#4B8FFF] text-white transition-colors"
                title="New encrypted chat"
                aria-label="New encrypted chat"
              >
                <SquarePen className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search chats, IDs, or usernames"
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-transparent focus:border-[#2F7CF6] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none transition-colors"
            />
          </div>

          {/* Segmented Filters */}
          <div className="flex items-center gap-1 mt-3 p-1 rounded-lg bg-slate-100 dark:bg-[#081020]">
            {(['all', 'unread', 'pinned', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`flex-1 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  filter === tab
                    ? 'bg-white dark:bg-[#172846] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {/* Stories Strip */}
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800/70">
          <div className="flex items-center gap-3 overflow-x-auto ktx-no-scrollbar">
            <button
              onClick={onNewStory}
              className="flex flex-col items-center gap-1.5 shrink-0 group"
            >
              <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-[#111F38] border border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-[#2563EB] dark:text-blue-400 group-hover:border-[#2F7CF6] transition-colors">
                <Plus className="w-5 h-5" />
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 max-w-[54px] truncate">
                Your story
              </span>
            </button>
            {stories.slice(0, 12).map((story) => (
              <button
                key={story.storyId}
                onClick={() => onOpenStory(story)}
                className="flex flex-col items-center gap-1.5 shrink-0"
              >
                <div className="p-0.5 rounded-full bg-gradient-to-tr from-[#2563EB] to-[#60A5FA]">
                  <div className="p-0.5 rounded-full bg-white dark:bg-[#0B1528]">
                    <Avatar name={story.authorName} src={story.authorPhoto} size="sm" />
                  </div>
                </div>
                <span className="text-[11px] text-slate-700 dark:text-slate-300 max-w-[56px] truncate">
                  {story.authorUid === me.uid ? 'You' : story.authorName.split(' ')[0]}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto">
          {loadingConvs ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-center gap-3 animate-pulse">
                  <div className="w-11 h-11 rounded-full bg-slate-200 dark:bg-slate-800" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-3 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="p-8 text-center">
              <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-[#2563EB] dark:text-blue-400 flex items-center justify-center mx-auto mb-3">
                <Lock className="w-5 h-5" />
              </div>
              <p className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-1">
                {filter === 'all' ? 'No conversations yet' : `No ${filter} conversations`}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                Search for a friend by their permanent KenTex ID (<span className="font-mono">KTX-…</span>) or start a group.
              </p>
              <button
                onClick={() => setShowNewDirect(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
              >
                <SquarePen className="w-3.5 h-3.5" />
                Start Encrypted Chat
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/50">
              {filteredConversations.map((conv) => {
                const title = getConvTitle(conv);
                const peer = getConvPeer(conv);
                const pref = memberPrefs[conv.conversationId];
                const isActive = conv.conversationId === activeConvId;
                return (
                  <button
                    key={conv.conversationId}
                    onClick={() => setActiveConvId(conv.conversationId)}
                    className={`w-full flex items-center gap-3 px-4 py-3.5 text-left transition-colors ${
                      isActive
                        ? 'bg-blue-50 dark:bg-[#132440]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#0F1D34]'
                    }`}
                  >
                    <Avatar
                      name={title}
                      src={conv.type === 'group' ? conv.photoUrl : peer?.photoUrl}
                      size="md"
                      online={conv.type === 'direct' && peer?.onlineStatus === 'online'}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <span className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                          {conv.type === 'direct' && conv.isEncrypted && (
                            <Lock className="w-3 h-3 text-blue-500 shrink-0" />
                          )}
                          {conv.type === 'group' && (
                            <Users className="w-3 h-3 text-slate-400 shrink-0" />
                          )}
                          <span className="truncate">{title}</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                          {formatTime(conv.lastMessageAt || conv.updatedAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {conv.lastMessagePreview || 'No messages yet'}
                        </p>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {pref?.muted && <BellOff className="w-3 h-3 text-slate-400" />}
                          {pref?.pinned && <Pin className="w-3 h-3 text-blue-500" />}
                          {(pref?.unreadCount || 0) > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#2563EB] text-white font-mono text-[10px] font-semibold flex items-center justify-center">
                              {pref?.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Right Active Thread Pane */}
      <section
        className={`${
          !activeConvId ? 'hidden md:flex' : 'flex'
        } flex-1 flex-col min-w-0 min-h-0 relative`}
      >
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#F4F7FB] dark:bg-[#060D1A]">
            <div className="w-40 h-32 rounded-2xl overflow-hidden mb-6 border border-slate-200 dark:border-slate-800/80">
              <img
                src="/src/assets/images/kentex_brand_hero_1797777904867.jpg"
                alt="KenTex encrypted workspace"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mb-2">
              Your private workspace
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-sm leading-relaxed mb-6">
              Select a conversation or start a new end-to-end encrypted chat using a contact's permanent KenTex ID.
            </p>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setShowNewDirect(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors"
              >
                <SquarePen className="w-4 h-4" />
                New Message
              </button>
              <button
                onClick={() => setShowNewGroup(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-[#132440] text-slate-800 dark:text-white text-sm font-medium transition-colors"
              >
                <Users className="w-4 h-4" />
                New Group
              </button>
            </div>
            <p className="mt-8 text-xs text-slate-400 font-mono">
              Your ID: {me.kentexId}
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <header className="h-16 px-4 flex items-center justify-between gap-3 bg-white dark:bg-[#0B1528] border-b border-slate-200 dark:border-slate-800/80 shrink-0 z-20">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={() => setActiveConvId(null)}
                  className="md:hidden w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <Avatar
                  name={getConvTitle(activeConv)}
                  src={activeConv.type === 'group' ? activeConv.photoUrl : activePeer?.photoUrl}
                  size="sm"
                  online={activeConv.type === 'direct' && activePeer?.onlineStatus === 'online'}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                      {getConvTitle(activeConv)}
                    </h2>
                    {activeConv.type === 'direct' && activeConv.isEncrypted && (
                      <button
                        onClick={handleOpenSafetyNumber}
                        className="text-blue-500 hover:text-blue-400 shrink-0"
                        title="Verify encryption safety number"
                      >
                        <ShieldCheck className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                    {typingUsers.length > 0 ? (
                      <span className="text-blue-500 font-medium">
                        {typingUsers.map((t) => t.displayName.split(' ')[0]).join(', ')} typing…
                      </span>
                    ) : activeConv.type === 'direct' ? (
                      <>
                        <span>{activeConv.isEncrypted ? 'End-to-end encrypted' : 'Standard chat'}</span>
                        {activePeer?.kentexId && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{activePeer.kentexId}</span>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <span>Group chat</span>
                        <span aria-hidden="true">·</span>
                        <span>{activeConv.participantUids.length} members</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {activeConv.isEncrypted && (activeConv.currentKeyEpoch || 0) >= 1
                            ? `Epoch ${activeConv.currentKeyEpoch} encrypted`
                            : 'Standard transport (TLS)'}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0 relative">
                {activeConv.type === 'direct' && activePeer && (
                  <>
                    <button
                      onClick={() => onStartCall(activePeer, 'voice')}
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title="Voice call"
                      aria-label="Voice call"
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => onStartCall(activePeer, 'video')}
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title="Video call"
                      aria-label="Video call"
                    >
                      <Video className="w-4 h-4" />
                    </button>
                  </>
                )}

                {(activeConv.type === 'direct' || isGroupAdmin) && (
                  <button
                    onClick={() => { setShowTimerMenu((s) => !s); setShowConvMenu(false); }}
                    className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                      activeConv.disappearingSeconds > 0
                        ? 'text-blue-500 bg-blue-500/10'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Disappearing messages"
                    aria-label="Disappearing messages"
                  >
                    <Clock className="w-4 h-4" />
                  </button>
                )}

                {showTimerMenu && (activeConv.type === 'direct' || isGroupAdmin) && (
                  <div className="absolute right-10 top-12 w-52 rounded-xl bg-white dark:bg-[#0F1E36] border border-slate-200 dark:border-slate-700/80 shadow-xl py-2 z-30">
                    <div className="px-3 pb-1.5 mb-1 border-b border-slate-100 dark:border-slate-800">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">Disappearing Messages</p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        Recipients can still capture content externally.
                      </p>
                    </div>
                    {DISAPPEARING_OPTIONS.map((opt) => (
                      <button
                        key={opt.seconds}
                        onClick={async () => {
                          await setDisappearingTimer(activeConv.conversationId, opt.seconds);
                          setShowTimerMenu(false);
                          onToast(`Disappearing timer: ${opt.label}`, 'info');
                        }}
                        className="w-full px-3 py-1.5 text-left text-xs flex items-center justify-between hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                      >
                        <span>{opt.label}</span>
                        {activeConv.disappearingSeconds === opt.seconds && (
                          <Check className="w-3.5 h-3.5 text-blue-500" />
                        )}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  onClick={() => { setShowConvMenu((s) => !s); setShowTimerMenu(false); }}
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  aria-label="Conversation options"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {showConvMenu && (
                  <div className="absolute right-0 top-12 w-52 rounded-xl bg-white dark:bg-[#0F1E36] border border-slate-200 dark:border-slate-700/80 shadow-xl py-1.5 z-30">
                    {activeConv.type === 'direct' && (
                      <button
                        onClick={() => { setShowConvMenu(false); handleOpenSafetyNumber(); }}
                        className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-blue-500" />
                        Verify Safety Number
                      </button>
                    )}
                    {activeConv.type === 'group' && (
                      <button
                        onClick={() => {
                          setShowConvMenu(false);
                          setGroupEditTitle(activeConv.title);
                          setGroupEditDesc(activeConv.description);
                          setShowGroupInfo(true);
                        }}
                        className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                      >
                        <Info className="w-3.5 h-3.5" />
                        Group Info & Members
                      </button>
                    )}
                    <button
                      onClick={() => { setShowConvMenu(false); handleTogglePref(activeConv.conversationId, 'pinned'); }}
                      className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                    >
                      <Pin className="w-3.5 h-3.5" />
                      {memberPrefs[activeConv.conversationId]?.pinned ? 'Unpin Chat' : 'Pin Chat'}
                    </button>
                    <button
                      onClick={() => { setShowConvMenu(false); handleTogglePref(activeConv.conversationId, 'archived'); }}
                      className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      {memberPrefs[activeConv.conversationId]?.archived ? 'Unarchive Chat' : 'Archive Chat'}
                    </button>
                    <button
                      onClick={() => { setShowConvMenu(false); handleTogglePref(activeConv.conversationId, 'muted'); }}
                      className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                    >
                      <BellOff className="w-3.5 h-3.5" />
                      {memberPrefs[activeConv.conversationId]?.muted ? 'Unmute' : 'Mute'}
                    </button>
                    <button
                      onClick={() => { setShowConvMenu(false); setShowReportModal(true); }}
                      className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-red-500/10 text-red-600 dark:text-red-400"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      Report {activeConv.type === 'group' ? 'Group' : 'Contact'}
                    </button>
                    {activeConv.type === 'group' && (
                      <button
                        onClick={async () => {
                          setShowConvMenu(false);
                          try {
                            const nextParts = activeConv.participantUids.filter((u) => u !== me.uid);
                            if (nextParts.length === 0) {
                              await deleteDoc(doc(db, 'conversations', activeConv.conversationId));
                            } else {
                              const nextAdmins = activeConv.adminUids.filter((u) => u !== me.uid);
                              if (nextAdmins.length === 0) nextAdmins.push(nextParts[0]);
                              await updateGroupDetails(activeConv.conversationId, {
                                participantUids: nextParts,
                                adminUids: nextAdmins,
                              });
                            }
                            setActiveConvId(null);
                            onToast('Left group', 'info');
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : 'Could not leave group', 'error');
                          }
                        }}
                        className="w-full px-3 py-2 text-left text-xs flex items-center gap-2 hover:bg-red-500/10 text-red-600 dark:text-red-400"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Leave Group
                      </button>
                    )}
                  </div>
                )}
              </div>
            </header>

            {/* Pinned Message Banner */}
            {pinnedMessage && (
              <div className="px-4 py-2 bg-white/90 dark:bg-[#0E1B33]/90 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs z-10">
                <div className="flex items-center gap-2 min-w-0">
                  <Pin className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-slate-200 shrink-0">Pinned:</span>
                  <span className="text-slate-600 dark:text-slate-400 truncate">
                    {decryptedMap[pinnedMessage.messageId] || pinnedMessage.plaintextBody || 'Message'}
                  </span>
                </div>
                {(activeConv.type === 'direct' || isGroupAdmin) && (
                  <button
                    onClick={() => togglePinMessage(activeConv.conversationId, pinnedMessage)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Unpin message"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Message Feed */}
            <div className="flex-1 min-h-0 relative flex flex-col overflow-hidden">
              {theme === 'dark' && (
                <img
                  src="/src/assets/images/kentex_chat_wallpaper_1797777906060.jpg"
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover opacity-[0.18] pointer-events-none select-none z-0"
                />
              )}
              <div className="flex-1 overflow-y-auto relative z-10 px-4 py-5 space-y-3">
              <div className="max-w-3xl mx-auto space-y-3">
                {/* Honest Encryption Notice */}
                <div className="flex justify-center mb-4">
                  <div className="px-3.5 py-2 rounded-xl bg-white/80 dark:bg-[#0E1B33]/85 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 text-center max-w-md leading-relaxed">
                    {activeConv.type === 'direct' && activeConv.isEncrypted ? (
                      <>
                        Messages in this chat are encrypted on your device using ECDH P-256 and AES-256-GCM before upload. Plaintext is never stored on the server.
                      </>
                    ) : activeConv.type === 'group' && activeConv.isEncrypted && (activeConv.currentKeyEpoch || 0) >= 1 ? (
                      <>
                        Group messages are encrypted on-device with an AES-256-GCM epoch key (Epoch {activeConv.currentKeyEpoch}) wrapped per member via ECDH P-256. Membership changes rotate to a new epoch key.
                      </>
                    ) : (
                      <>
                        This group uses standard transport encryption (TLS only — not end-to-end encrypted). Group titles and messages are visible to server infrastructure for delivery.
                      </>
                    )}
                    {activeConv.disappearingSeconds > 0 && (
                      <span className="block mt-1 text-blue-600 dark:text-blue-400 font-medium">
                        Disappearing messages set to {formatTimerLabel(activeConv.disappearingSeconds)}.
                      </span>
                    )}
                  </div>
                </div>

                {messages.map((msg) => {
                  if (msg.type === 'system') {
                    return (
                      <div key={msg.messageId} className="flex justify-center my-2">
                        <span className="px-3 py-1 rounded-lg bg-slate-200/80 dark:bg-slate-800/80 text-[11px] text-slate-600 dark:text-slate-300">
                          {msg.plaintextBody}
                        </span>
                      </div>
                    );
                  }

                  const isMine = msg.senderUid === me.uid;
                  const body = decryptedMap[msg.messageId] ?? (msg.isEncrypted ? 'Decrypting…' : msg.plaintextBody);
                  const replied = msg.replyToId ? messages.find((m) => m.messageId === msg.replyToId) : null;
                  const userEmojiMap = reactionsMap[msg.messageId] || {};
                  const myReactionEmoji = userEmojiMap[me.uid];
                  const aggregatedReactions: Record<string, string[]> = {};
                  Object.entries(userEmojiMap).forEach(([uid, em]) => {
                    if (!aggregatedReactions[em]) aggregatedReactions[em] = [];
                    aggregatedReactions[em].push(uid);
                  });
                  // Fallback display for any legacy pre-migration reactions
                  if (Object.keys(aggregatedReactions).length === 0 && msg.reactions) {
                    Object.entries(msg.reactions).forEach(([em, users]) => {
                      if (users.length > 0) aggregatedReactions[em] = users;
                    });
                  }
                  const reactionEntries = Object.entries(aggregatedReactions).filter(([, arr]) => arr.length > 0);

                  return (
                    <div
                      key={msg.messageId}
                      className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div className={`relative max-w-[82%] sm:max-w-[70%] flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                        <div
                          onClick={() => setActiveMsgMenuId((prev) => (prev === msg.messageId ? null : msg.messageId))}
                          className={`cursor-pointer rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed transition-colors ${
                            msg.type === 'sticker'
                              ? 'bg-[#111F38] border border-blue-500/35 text-blue-200 font-display font-bold tracking-wider px-5 py-3 text-base'
                              : isMine
                              ? 'bg-[#2563EB] dark:bg-[#2466DC] text-white rounded-br-sm'
                              : 'bg-white dark:bg-[#111F38] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/60 rounded-bl-sm'
                          }`}
                        >
                          {!isMine && activeConv.type === 'group' && (
                            <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 mb-0.5">
                              {msg.senderDisplayName}
                            </p>
                          )}

                          {msg.forwardedFrom && (
                            <p className="text-[10px] opacity-80 italic mb-1">
                              Forwarded from {msg.forwardedFrom}
                            </p>
                          )}

                          {replied && (
                            <div className={`mb-1.5 px-2.5 py-1.5 rounded-lg text-[11px] ${isMine ? 'bg-black/20 text-blue-50' : 'bg-slate-100 dark:bg-[#0B1528] text-slate-600 dark:text-slate-300'}`}>
                              <span className="font-semibold block">{replied.senderDisplayName}</span>
                              <span className="truncate block">
                                {decryptedMap[replied.messageId] || replied.plaintextBody || replied.type}
                              </span>
                            </div>
                          )}

                          {msg.deleted ? (
                            <span className="italic opacity-70 text-xs">Message deleted</span>
                          ) : msg.type === 'image' && msg.mediaUrl && isSafeMediaUrl(msg.mediaUrl) ? (
                            <img
                              src={msg.mediaUrl}
                              alt={msg.mediaName || 'Shared image'}
                              className="rounded-xl max-h-72 object-cover mb-1"
                            />
                          ) : msg.type === 'video' && msg.mediaUrl && isSafeMediaUrl(msg.mediaUrl) ? (
                            <video src={msg.mediaUrl} controls className="rounded-xl max-h-72 mb-1" />
                          ) : msg.type === 'audio' && msg.mediaUrl && isSafeMediaUrl(msg.mediaUrl) ? (
                            <div className="min-w-[210px]">
                              <audio src={msg.mediaUrl} controls className="w-full h-9" />
                            </div>
                          ) : msg.type === 'file' && msg.mediaUrl && isSafeMediaUrl(msg.mediaUrl) ? (
                            <a
                              href={msg.mediaUrl}
                              download={msg.mediaName || 'download'}
                              onClick={(e) => e.stopPropagation()}
                              className={`flex items-center gap-2.5 py-1 hover:underline ${isMine ? 'text-white' : 'text-blue-600 dark:text-blue-400'}`}
                            >
                              <FileText className="w-5 h-5 shrink-0" />
                              <div className="min-w-0">
                                <span className="block text-xs font-medium truncate">{msg.mediaName}</span>
                                <span className="block text-[10px] opacity-75 font-mono">
                                  {(msg.mediaSize / 1024).toFixed(1)} KB
                                </span>
                              </div>
                            </a>
                          ) : (msg.type === 'image' || msg.type === 'video' || msg.type === 'audio' || msg.type === 'file') && msg.mediaUrl ? (
                            <span className="italic opacity-70 text-xs">Attachment blocked by safety filter</span>
                          ) : msg.type === 'location' && msg.locationLat !== undefined ? (
                            <a
                              href={`https://www.openstreetmap.org/?mlat=${msg.locationLat}&mlon=${msg.locationLng}#map=15/${msg.locationLat}/${msg.locationLng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="flex items-center gap-2 underline"
                            >
                              <MapPin className="w-4 h-4 shrink-0" />
                              <span className="text-xs">{msg.locationLabel || 'Open map location'}</span>
                            </a>
                          ) : (
                            <p className="whitespace-pre-wrap break-words">{body}</p>
                          )}

                          <div
                            className={`flex items-center justify-end gap-1 mt-1 text-[10px] font-mono ${
                              isMine ? 'text-blue-100/80' : 'text-slate-400'
                            }`}
                          >
                            {msg.pinned && <Pin className="w-2.5 h-2.5" />}
                            {msg.edited && <span>edited</span>}
                            <span>{formatTime(msg.createdAt)}</span>
                            {msg.isEncrypted && <Lock className="w-2.5 h-2.5" />}
                            {isMine && (
                              msg.readByUids.length > 1 ? (
                                <CheckCheck className="w-3 h-3 text-sky-200" />
                              ) : (
                                <Check className="w-3 h-3" />
                              )
                            )}
                          </div>
                        </div>

                        {/* Reactions */}
                        {reactionEntries.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {reactionEntries.map(([emoji, users]) => (
                              <button
                                key={emoji}
                                onClick={() =>
                                  toggleUserMessageReaction(
                                    activeConv.conversationId,
                                    msg.messageId,
                                    me.uid,
                                    emoji,
                                    myReactionEmoji
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition-colors ${
                                  users.includes(me.uid)
                                    ? 'bg-blue-500/15 border-blue-500/40 text-blue-600 dark:text-blue-300'
                                    : 'bg-white dark:bg-[#0F1E36] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                <span>{emoji}</span>
                                <span className="font-mono text-[10px]">{users.length}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Interactive Message Context Menu */}
                        {activeMsgMenuId === msg.messageId && !msg.deleted && (
                          <div className={`mt-1.5 ktx-animate-in rounded-xl bg-white dark:bg-[#0F1E36] border border-slate-200 dark:border-slate-700 shadow-lg p-1.5 z-20 ${isMine ? 'self-end' : 'self-start'}`}>
                            <div className="flex items-center gap-1 pb-1.5 mb-1 border-b border-slate-100 dark:border-slate-800">
                              {QUICK_EMOJIS.map((em) => (
                                <button
                                  key={em}
                                  onClick={() => {
                                    toggleUserMessageReaction(
                                      activeConv.conversationId,
                                      msg.messageId,
                                      me.uid,
                                      em,
                                      myReactionEmoji
                                    );
                                    setActiveMsgMenuId(null);
                                  }}
                                  className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-sm"
                                >
                                  {em}
                                </button>
                              ))}
                            </div>
                            <div className="flex items-center gap-1 flex-wrap">
                              <button
                                onClick={() => { setReplyTo(msg); setEditingMsg(null); setActiveMsgMenuId(null); }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                <Reply className="w-3 h-3" /> Reply
                              </button>
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(body);
                                  onToast('Message copied', 'info');
                                  setActiveMsgMenuId(null);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                <Copy className="w-3 h-3" /> Copy
                              </button>
                              <button
                                onClick={() => { setForwardMsg(msg); setActiveMsgMenuId(null); }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                <Forward className="w-3 h-3" /> Forward
                              </button>
                              {(activeConv.type === 'direct' || isGroupAdmin) && (
                                <button
                                  onClick={() => {
                                    togglePinMessage(activeConv.conversationId, msg);
                                    setActiveMsgMenuId(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                >
                                  <Pin className="w-3 h-3" /> {msg.pinned ? 'Unpin' : 'Pin'}
                                </button>
                              )}
                              {isMine && msg.type === 'text' && (
                                <button
                                  onClick={() => {
                                    setEditingMsg(msg);
                                    setReplyTo(null);
                                    setComposer(body);
                                    setActiveMsgMenuId(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                >
                                  <Edit3 className="w-3 h-3" /> Edit
                                </button>
                              )}
                              {isMine && (
                                <button
                                  onClick={() => {
                                    editOrDeleteMessage({
                                      conversation: activeConv,
                                      msg,
                                      senderUid: me.uid,
                                      softDelete: true,
                                    });
                                    setActiveMsgMenuId(null);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] hover:bg-red-500/10 text-red-600 dark:text-red-400"
                                >
                                  <Trash2 className="w-3 h-3" /> Delete
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>
              </div>
            </div>

            {/* Composer */}
            <footer className="bg-white dark:bg-[#0B1528] border-t border-slate-200 dark:border-slate-800/80 p-3 shrink-0 relative z-20">
              {(replyTo || editingMsg) && (
                <div className="mb-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      {editingMsg ? 'Editing message' : `Replying to ${replyTo?.senderDisplayName}`}
                    </span>
                    <p className="text-slate-500 dark:text-slate-400 truncate">
                      {editingMsg
                        ? decryptedMap[editingMsg.messageId] || editingMsg.plaintextBody
                        : replyTo
                        ? decryptedMap[replyTo.messageId] || replyTo.plaintextBody
                        : ''}
                    </p>
                  </div>
                  <button
                    onClick={() => { setReplyTo(null); setEditingMsg(null); setComposer(''); }}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {showEmojiPicker && (
                <div className="absolute bottom-20 left-3 w-72 rounded-2xl bg-white dark:bg-[#0F1E36] border border-slate-200 dark:border-slate-700/80 shadow-xl p-3 z-30">
                  <div className="grid grid-cols-8 gap-1 mb-2">
                    {EMOJI_PALETTE.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => handleComposerChange(composer + em)}
                        className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-base flex items-center justify-center"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <p className="text-[10px] font-medium text-slate-400 mb-1.5">Stickers</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {STICKERS.map((s) => (
                        <button
                          key={s.code}
                          type="button"
                          onClick={() => handleSendSticker(s.code)}
                          className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-[#172846] hover:bg-blue-500/20 text-[11px] font-display font-bold text-slate-800 dark:text-blue-200"
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <form onSubmit={handleSend} className="flex items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker((s) => !s)}
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Emoji & stickers"
                    aria-label="Emoji and stickers"
                  >
                    <Smile className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                    title="Attach image or file"
                    aria-label="Attach file"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleShareLocation}
                    className="hidden sm:flex w-9 h-9 rounded-lg items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Share location"
                    aria-label="Share location"
                  >
                    <MapPin className="w-4 h-4" />
                  </button>
                </div>

                <textarea
                  rows={1}
                  value={composer}
                  onChange={(e) => handleComposerChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder={
                    recording
                      ? `Recording voice message (${recordSeconds}s)…`
                      : activeConv.type === 'direct' && activeConv.isEncrypted
                      ? 'Write an encrypted message…'
                      : 'Write a message…'
                  }
                  className="flex-1 resize-none max-h-28 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-transparent focus:border-[#2F7CF6] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                />

                {composer.trim() ? (
                  <button
                    type="submit"
                    disabled={sending}
                    className="w-10 h-10 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#2F7CF6] dark:hover:bg-[#4B8FFF] text-white flex items-center justify-center shrink-0 transition-colors disabled:opacity-50"
                    aria-label="Send message"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleToggleVoiceRecord}
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                      recording
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-100 dark:bg-[#111F38] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                    }`}
                    title={recording ? 'Stop & send voice note' : 'Record voice message'}
                    aria-label={recording ? 'Stop recording' : 'Record voice message'}
                  >
                    {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                )}
              </form>
            </footer>
          </>
        )}
      </section>

      {/* New Direct Chat Modal */}
      {showNewDirect && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 ktx-animate-in">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                New Encrypted Chat
              </h3>
              <button onClick={() => setShowNewDirect(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleLookupDirect} className="flex gap-2 mb-4">
              <input
                type="text"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="KTX-8F29A61C or @username"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#2F7CF6]"
              />
              <button
                type="submit"
                disabled={lookupBusy}
                className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
              >
                Find
              </button>
            </form>
            {lookupError && <p className="text-xs text-red-500 mb-3">{lookupError}</p>}
            {lookupResult && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700/80 mb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={lookupResult.displayName} src={lookupResult.photoUrl} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{lookupResult.displayName}</p>
                    <p className="text-xs font-mono text-slate-500">{lookupResult.kentexId}</p>
                  </div>
                </div>
                <button
                  onClick={() => handleStartDirect(lookupResult)}
                  className="px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold shrink-0"
                >
                  Chat
                </button>
              </div>
            )}

            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">Saved contacts</p>
            <div className="max-h-56 overflow-y-auto space-y-1">
              {contacts.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">No saved contacts yet. Search above by KenTex ID.</p>
              ) : (
                contacts.map((c) => (
                  <button
                    key={c.contactUid}
                    onClick={async () => {
                      const pSnap = await getDoc(doc(db, 'profiles', c.contactUid));
                      if (pSnap.exists()) handleStartDirect(pSnap.data() as Profile);
                    }}
                    className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-[#111F38] text-left"
                  >
                    <Avatar name={c.displayName} src={c.photoUrl} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{c.displayName}</p>
                      <p className="text-[11px] font-mono text-slate-400">{c.kentexId}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Group Modal */}
      {showNewGroup && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleCreateGroup} className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 ktx-animate-in space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">Create Group</h3>
              <button type="button" onClick={() => setShowNewGroup(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Group name</label>
              <input
                type="text"
                required
                maxLength={100}
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder="Core Engineering Team"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#2F7CF6]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Description (optional)</label>
              <input
                type="text"
                maxLength={300}
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Private project discussion"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#2F7CF6]"
              />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">Select members</p>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {contacts.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">You can create the group now and invite members by KenTex ID anytime.</p>
                ) : (
                  contacts.map((c) => {
                    const checked = groupMembers.includes(c.contactUid);
                    return (
                      <button
                        key={c.contactUid}
                        type="button"
                        onClick={() =>
                          setGroupMembers((prev) =>
                            checked ? prev.filter((id) => id !== c.contactUid) : [...prev, c.contactUid]
                          )
                        }
                        className={`w-full flex items-center justify-between p-2 rounded-xl text-left ${
                          checked ? 'bg-blue-500/15' : 'hover:bg-slate-100 dark:hover:bg-[#111F38]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <Avatar name={c.displayName} src={c.photoUrl} size="xs" />
                          <span className="text-sm text-slate-900 dark:text-white">{c.displayName}</span>
                        </div>
                        {checked && <Check className="w-4 h-4 text-blue-500" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold"
            >
              Create Group
            </button>
          </form>
        </div>
      )}

      {/* Safety Number Verification Modal */}
      {showSafetyModal && activePeer && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 ktx-animate-in">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-blue-500" />
                Verify Safety Number
              </h3>
              <button onClick={() => setShowSafetyModal(false)} className="text-slate-400 hover:text-slate-200">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mb-4">
              Compare this shared safety code with <strong>{activePeer.displayName}</strong> out-of-band to confirm your ECDH P-256 keys match with no interception.
            </p>
            <div className="p-4 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 font-mono text-sm tracking-widest text-center text-slate-900 dark:text-blue-200 mb-4">
              {safetyPairCode}
            </div>
            <div className="text-[11px] text-slate-500 space-y-1 font-mono mb-4">
              <p>Peer ID: {activePeer.kentexId}</p>
              <p className="truncate">Peer FP: {safetyPeerFp}</p>
            </div>
            <button
              onClick={() => setShowSafetyModal(false)}
              className="w-full py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardMsg && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 ktx-animate-in">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Forward Message</h3>
              <button onClick={() => setForwardMsg(null)} className="text-slate-400"><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-1">
              {conversations.map((c) => (
                <button
                  key={c.conversationId}
                  onClick={async () => {
                    try {
                      const peer = getConvPeer(c);
                      const body = decryptedMap[forwardMsg.messageId] || forwardMsg.plaintextBody;
                      const preserveMedia =
                        Boolean(forwardMsg.mediaUrl && isSafeMediaUrl(forwardMsg.mediaUrl)) &&
                        (forwardMsg.type === 'image' ||
                          forwardMsg.type === 'video' ||
                          forwardMsg.type === 'audio' ||
                          forwardMsg.type === 'file');
                      const isLocation =
                        forwardMsg.type === 'location' &&
                        forwardMsg.locationLat !== undefined &&
                        forwardMsg.locationLng !== undefined;
                      await sendChatMessage({
                        conversation: c,
                        sender: me,
                        type: preserveMedia
                          ? forwardMsg.type
                          : isLocation
                          ? 'location'
                          : forwardMsg.type === 'sticker'
                          ? 'sticker'
                          : 'text',
                        body,
                        peerUid: peer?.uid,
                        forwardedFrom: forwardMsg.senderDisplayName,
                        ...(preserveMedia
                          ? {
                              mediaUrl: forwardMsg.mediaUrl,
                              mediaName: forwardMsg.mediaName,
                              mediaMime: forwardMsg.mediaMime,
                              mediaSize: forwardMsg.mediaSize,
                            }
                          : {}),
                        ...(isLocation
                          ? {
                              locationLat: forwardMsg.locationLat,
                              locationLng: forwardMsg.locationLng,
                              locationLabel: forwardMsg.locationLabel,
                            }
                          : {}),
                      });
                      setForwardMsg(null);
                      onToast(`Forwarded to ${getConvTitle(c)}`, 'success');
                    } catch (err) {
                      onToast(err instanceof Error ? err.message : 'Failed to forward message', 'error');
                    }
                  }}
                  className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-[#111F38] text-left"
                >
                  <Avatar name={getConvTitle(c)} size="xs" />
                  <span className="text-sm text-slate-900 dark:text-white truncate">{getConvTitle(c)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Group Info & Admin Modal */}
      {showGroupInfo && activeConv && activeConv.type === 'group' && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 ktx-animate-in space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">Group Settings</h3>
              <button onClick={() => setShowGroupInfo(false)} className="text-slate-400"><X className="w-5 h-5" /></button>
            </div>
            {isGroupAdmin ? (
              <div className="space-y-3">
                <input
                  type="text"
                  value={groupEditTitle}
                  onChange={(e) => setGroupEditTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] text-sm text-slate-900 dark:text-white"
                  placeholder="Group title"
                />
                <input
                  type="text"
                  value={groupEditDesc}
                  onChange={(e) => setGroupEditDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] text-sm text-slate-900 dark:text-white"
                  placeholder="Group description"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={addMemberId}
                    onChange={(e) => setAddMemberId(e.target.value)}
                    placeholder="Add member by KTX-… ID"
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    onClick={async () => {
                      const p = await lookupUserByIdentifier(addMemberId);
                      if (!p) { onToast('User not found', 'error'); return; }
                      if (!activeConv.participantUids.includes(p.uid)) {
                        const nextParticipants = [...activeConv.participantUids, p.uid];
                        const res = await rotateGroupKeyEpoch(activeConv, me.uid, nextParticipants);
                        onToast(
                          res.encrypted
                            ? `Added ${p.displayName} & rotated group key to Epoch ${res.epoch}`
                            : `Added ${p.displayName} (TLS only — missing member encryption key)`,
                          'success'
                        );
                      }
                      setAddMemberId('');
                    }}
                    className="px-3 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <UserPlus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
                <button
                  onClick={async () => {
                    const res = await rotateGroupKeyEpoch(activeConv, me.uid, activeConv.participantUids);
                    onToast(
                      res.encrypted
                        ? `Group key rotated to Epoch ${res.epoch}`
                        : 'Could not enable group encryption — one or more members lack key bundles.',
                      res.encrypted ? 'success' : 'error'
                    );
                  }}
                  className="w-full py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Rotate Group Key (Epoch {(activeConv.currentKeyEpoch || 0) + 1})
                </button>
                <button
                  onClick={async () => {
                    await updateGroupDetails(activeConv.conversationId, {
                      title: groupEditTitle.trim(),
                      description: groupEditDesc.trim(),
                    });
                    setShowGroupInfo(false);
                    onToast('Group updated', 'success');
                  }}
                  className="w-full py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                >
                  Save Group Details
                </button>
              </div>
            ) : (
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{activeConv.title}</p>
                <p className="text-xs text-slate-500 mt-1">{activeConv.description || 'No description provided.'}</p>
              </div>
            )}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
              <p className="text-xs text-slate-400">
                {activeConv.participantUids.length} members · {activeConv.adminUids.length} admin(s)
              </p>
              <p className="text-[11px] text-slate-500">
                {activeConv.isEncrypted && (activeConv.currentKeyEpoch || 0) >= 1
                  ? `Encryption: Device-wrapped AES-256-GCM group key (Epoch ${activeConv.currentKeyEpoch}).`
                  : 'Encryption: Standard transport (TLS only — not end-to-end encrypted).'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {showReportModal && activeConv && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (reportReason.trim().length < 3) return;
              await submitReport(
                me.uid,
                activeConv.type === 'group' ? 'group' : 'user',
                activeConv.type === 'group' ? activeConv.conversationId : activePeer?.uid || activeConv.conversationId,
                reportReason
              );
              setReportReason('');
              setShowReportModal(false);
              onToast('Report submitted for moderation review.', 'success');
            }}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 ktx-animate-in space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">Submit Report</h3>
              <button type="button" onClick={() => setShowReportModal(false)} className="text-slate-400"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Reports never include decrypted E2EE message contents. Moderators review account identifiers and your submitted description only.
            </p>
            <textarea
              rows={3}
              required
              minLength={3}
              maxLength={500}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Describe the issue…"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#2F7CF6]"
            />
            <button type="submit" className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold">
              Submit Report
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
