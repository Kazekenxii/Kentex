import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Search,
  Copy,
  Share2,
  UserPlus,
  MessageSquare,
  Phone,
  Video,
  Check,
  X,
  Ban,
  Trash2,
  QrCode,
} from 'lucide-react';
import {
  addDirectContact,
  blockOrRestrictUser,
  getOrCreateDirectConversation,
  lookupUserByIdentifier,
  removeContact,
  respondToContactRequest,
  sendContactRequest,
  unblockUser,
} from '../lib/services';
import type { BlockedUser, ContactEntry, ContactRequest, Profile } from '../lib/types';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Avatar } from './Avatar';

interface ContactsViewProps {
  me: Profile;
  contacts: ContactEntry[];
  incomingRequests: ContactRequest[];
  blocked: BlockedUser[];
  onOpenChat: (conversationId: string) => void;
  onStartCall: (peer: Profile, type: 'voice' | 'video') => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  me,
  contacts,
  incomingRequests,
  blocked,
  onOpenChat,
  onStartCall,
  onToast,
}) => {
  const [queryText, setQueryText] = useState('');
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<Profile | null>(null);
  const [searchError, setSearchError] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [showQrModal, setShowQrModal] = useState(false);
  const [tab, setTab] = useState<'contacts' | 'requests' | 'blocked'>('contacts');

  useEffect(() => {
    const shareValue = `kentex://add/${me.kentexId}`;
    QRCode.toDataURL(shareValue, {
      width: 240,
      margin: 2,
      color: { dark: '#0A1628', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [me.kentexId]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearchError('');
    setResult(null);
    if (!queryText.trim()) return;
    setSearching(true);
    try {
      const found = await lookupUserByIdentifier(queryText);
      if (!found) setSearchError('No account matches that KenTex ID or @username.');
      else if (found.uid === me.uid) setSearchError('You entered your own KenTex ID.');
      else setResult(found);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleCopyId = () => {
    navigator.clipboard.writeText(me.kentexId);
    onToast(`Copied ${me.kentexId}`, 'success');
  };

  const handleShareProfile = async () => {
    const url = `${window.location.origin}?add=${encodeURIComponent(me.kentexId)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Connect on KenTex',
          text: `Add me on KenTex using my permanent ID: ${me.kentexId}`,
          url,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    navigator.clipboard.writeText(url);
    onToast('Profile invite link copied', 'success');
  };

  const openContactProfile = async (uid: string): Promise<Profile | null> => {
    const snap = await getDoc(doc(db, 'profiles', uid)).catch(() => null);
    return snap && snap.exists() ? (snap.data() as Profile) : null;
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F4F7FB] dark:bg-[#060D1A] p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header & Own KenTex ID Card */}
        <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <Avatar name={me.displayName} src={me.photoUrl} size="lg" online />
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-0.5">Your permanent KenTex ID</p>
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="font-mono text-xl sm:text-2xl font-semibold tracking-wider text-slate-900 dark:text-white">
                  {me.kentexId}
                </span>
                {me.username && (
                  <span className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                    @{me.username}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Never duplicated · Permanent across username changes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              onClick={handleCopyId}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] hover:bg-slate-200 dark:hover:bg-[#172846] text-xs font-semibold text-slate-800 dark:text-white transition-colors"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy ID
            </button>
            <button
              onClick={() => setShowQrModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#111F38] hover:bg-slate-200 dark:hover:bg-[#172846] text-xs font-semibold text-slate-800 dark:text-white transition-colors"
            >
              <QrCode className="w-3.5 h-3.5" />
              QR Code
            </button>
            <button
              onClick={handleShareProfile}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
              Invite
            </button>
          </div>
        </div>

        {/* Discovery Lookup */}
        <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 sm:p-6">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white mb-1">
            Find people privately
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            KenTex never scrapes your phone contacts. Search using an exact KenTex ID or @username.
          </p>
          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Enter KTX-8F29A61C or @username"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#2F7CF6]"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {searching ? 'Searching…' : 'Search Directory'}
            </button>
          </form>

          {searchError && <p className="mt-3 text-xs text-red-500">{searchError}</p>}

          {result && (
            <div className="mt-4 p-4 rounded-xl bg-slate-50 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar name={result.displayName} src={result.photoUrl} size="md" />
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {result.displayName}
                  </p>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {result.kentexId}
                    {result.username ? ` · @${result.username}` : ''}
                  </p>
                  {result.bio && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{result.bio}</p>}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  onClick={async () => {
                    await addDirectContact(me.uid, result);
                    onToast(`${result.displayName} saved to contacts`, 'success');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#172846] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Save
                </button>
                <button
                  onClick={async () => {
                    await sendContactRequest(me, result);
                    onToast('Contact request sent', 'success');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                >
                  Request
                </button>
                <button
                  onClick={async () => {
                    const conv = await getOrCreateDirectConversation(me, result);
                    onOpenChat(conv.conversationId);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Message
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="flex items-center border-b border-slate-200 dark:border-slate-800 px-4 pt-2">
            {([
              { key: 'contacts', label: `Contacts (${contacts.length})` },
              { key: 'requests', label: `Requests (${incomingRequests.length})` },
              { key: 'blocked', label: `Blocked (${blocked.length})` },
            ] as const).map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`px-4 py-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  tab === t.key
                    ? 'border-[#2563EB] text-[#2563EB] dark:text-blue-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {tab === 'contacts' && (
              contacts.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No saved contacts yet. Search for a KenTex ID above to connect.
                </div>
              ) : (
                contacts.map((c) => (
                  <div key={c.contactUid} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={c.displayName} src={c.photoUrl} size="md" />
                      <div className="min-w-0">
                        <p className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">{c.displayName}</p>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {c.kentexId}
                          {c.username ? ` · @${c.username}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={async () => {
                          const p = await openContactProfile(c.contactUid);
                          if (p) {
                            const conv = await getOrCreateDirectConversation(me, p);
                            onOpenChat(conv.conversationId);
                          }
                        }}
                        className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-blue-600 dark:text-blue-400"
                        title="Message"
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                      <button
                        onClick={async () => {
                          const p = await openContactProfile(c.contactUid);
                          if (p) onStartCall(p, 'voice');
                        }}
                        className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
                        title="Voice call"
                      >
                        <Phone className="w-4 h-4" />
                      </button>
                      <button
                        onClick={async () => {
                          const p = await openContactProfile(c.contactUid);
                          if (p) onStartCall(p, 'video');
                        }}
                        className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
                        title="Video call"
                      >
                        <Video className="w-4 h-4" />
                      </button>
                      <button
                        onClick={async () => {
                          await blockOrRestrictUser(me.uid, { uid: c.contactUid, kentexId: c.kentexId, displayName: c.displayName }, 'blocked');
                          onToast(`${c.displayName} blocked`, 'info');
                        }}
                        className="w-9 h-9 rounded-lg hover:bg-red-500/10 flex items-center justify-center text-slate-400 hover:text-red-500"
                        title="Block user"
                      >
                        <Ban className="w-4 h-4" />
                      </button>
                      <button
                        onClick={async () => {
                          await removeContact(me.uid, c.contactUid);
                          onToast('Contact removed', 'info');
                        }}
                        className="w-9 h-9 rounded-lg hover:bg-red-500/10 flex items-center justify-center text-slate-400 hover:text-red-500"
                        title="Remove contact"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )
            )}

            {tab === 'requests' && (
              incomingRequests.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No pending contact requests.
                </div>
              ) : (
                incomingRequests.map((r) => (
                  <div key={r.requestId} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={r.fromDisplayName} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{r.fromDisplayName}</p>
                        <p className="font-mono text-xs text-slate-500">{r.fromKentexId}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={async () => {
                          await respondToContactRequest(r, me, 'accepted');
                          onToast(`Accepted ${r.fromDisplayName}`, 'success');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
                      >
                        <Check className="w-3.5 h-3.5" /> Accept
                      </button>
                      <button
                        onClick={async () => {
                          await respondToContactRequest(r, me, 'declined');
                          onToast('Request declined', 'info');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                      >
                        <X className="w-3.5 h-3.5" /> Decline
                      </button>
                    </div>
                  </div>
                ))
              )
            )}

            {tab === 'blocked' && (
              blocked.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No blocked or restricted accounts.
                </div>
              ) : (
                blocked.map((b) => (
                  <div key={b.blockedUid} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{b.blockedDisplayName}</p>
                      <p className="font-mono text-xs text-slate-500">{b.blockedKentexId} · {b.mode}</p>
                    </div>
                    <button
                      onClick={async () => {
                        await unblockUser(me.uid, b.blockedUid);
                        onToast(`${b.blockedDisplayName} unblocked`, 'success');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-white"
                    >
                      Unblock
                    </button>
                  </div>
                ))
              )
            )}
          </div>
        </div>
      </div>

      {/* QR Code Modal */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 text-center ktx-animate-in">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Your QR Code</h3>
              <button onClick={() => setShowQrModal(false)} className="text-slate-400"><X className="w-5 h-5" /></button>
            </div>
            {qrDataUrl && (
              <div className="bg-white p-3 rounded-xl inline-block mb-4 border border-slate-200">
                <img src={qrDataUrl} alt={`QR code for ${me.kentexId}`} className="w-48 h-48" />
              </div>
            )}
            <p className="font-mono text-sm font-semibold text-slate-900 dark:text-white mb-1">{me.kentexId}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Share this code so contacts can add you without knowing your email or phone number.
            </p>
            <button
              onClick={handleCopyId}
              className="w-full py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              Copy KenTex ID
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
