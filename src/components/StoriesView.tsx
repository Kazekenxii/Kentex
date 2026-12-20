import React, { useEffect, useRef, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import {
  Plus,
  Image as ImageIcon,
  X,
  Eye,
  Trash2,
  Send,
  Clock,
  Globe,
  Users,
  Lock,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  createStory,
  deleteStory,
  getOrCreateDirectConversation,
  isSafeMediaUrl,
  recordStoryView,
  sendChatMessage,
} from '../lib/services';
import { doc, getDoc } from 'firebase/firestore';
import type { ContactEntry, Profile, Story, StoryView } from '../lib/types';
import { Avatar } from './Avatar';

const GRADIENTS = [
  { id: 'navy', label: 'Midnight', css: 'from-[#0A1628] via-[#12264A] to-[#1D4ED8]' },
  { id: 'ocean', label: 'Electric Blue', css: 'from-[#0F172A] via-[#1E3A8A] to-[#2563EB]' },
  { id: 'slate', label: 'Deep Slate', css: 'from-[#0B1120] via-[#1E293B] to-[#334155]' },
  { id: 'indigo', label: 'Indigo Dusk', css: 'from-[#1E1B4B] via-[#312E81] to-[#1D4ED8]' },
];

const REACTION_EMOJIS = ['❤️', '🔥', '👏', '😮', '💙'];

interface StoriesViewProps {
  me: Profile;
  stories: Story[];
  contacts: ContactEntry[];
  openComposerInitial?: boolean;
  onComposerClosed?: () => void;
  onOpenStory: (story: Story) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export const StoriesView: React.FC<StoriesViewProps> = ({
  me,
  stories,
  contacts,
  openComposerInitial,
  onComposerClosed,
  onOpenStory,
  onToast,
}) => {
  const [showComposer, setShowComposer] = useState(false);
  const [mediaType, setMediaType] = useState<'text' | 'image'>('text');
  const [caption, setCaption] = useState('');
  const [bgGradient, setBgGradient] = useState(GRADIENTS[0].css);
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [visibility, setVisibility] = useState<'everyone' | 'contacts' | 'custom'>('everyone');
  const [hiddenUids, setHiddenUids] = useState<string[]>([]);
  const [posting, setPosting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (openComposerInitial) {
      setShowComposer(true);
      onComposerClosed?.();
    }
  }, [openComposerInitial, onComposerClosed]);

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 450 * 1024) {
      onToast('Story images must be under 450 KB.', 'error');
      return;
    }
    const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      onToast('Only PNG, JPEG, WebP, or GIF images are allowed for stories.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      if (!isSafeMediaUrl(result)) {
        onToast('Image failed safety validation.', 'error');
        return;
      }
      setImageDataUrl(result);
      setMediaType('image');
    };
    reader.readAsDataURL(file);
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mediaType === 'text' && !caption.trim()) return;
    if (mediaType === 'image' && !imageDataUrl) return;
    setPosting(true);
    try {
      const effectiveHidden = visibility === 'custom' ? hiddenUids : [];
      const audienceUids =
        visibility === 'contacts' || visibility === 'custom'
          ? contacts.map((c) => c.contactUid).filter((id) => !effectiveHidden.includes(id))
          : [];
      await createStory({
        author: me,
        mediaType,
        mediaUrl: mediaType === 'image' ? imageDataUrl : undefined,
        caption,
        bgGradient,
        visibility,
        audienceUids,
        hiddenFromUids: effectiveHidden,
      });
      setCaption('');
      setImageDataUrl('');
      setMediaType('text');
      setHiddenUids([]);
      setShowComposer(false);
      onToast('Story published (expires in 24 hours)', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to post story', 'error');
    } finally {
      setPosting(false);
    }
  };

  const myStories = stories.filter((s) => s.authorUid === me.uid);
  const otherStories = stories.filter((s) => s.authorUid !== me.uid);

  return (
    <div className="flex-1 overflow-y-auto bg-[#F4F7FB] dark:bg-[#060D1A] p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Stories</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Temporary updates that automatically expire after 24 hours.
            </p>
          </div>
          <button
            onClick={() => setShowComposer(true)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Story
          </button>
        </div>

        {/* My Stories */}
        <section>
          <h2 className="font-display text-sm font-bold text-slate-800 dark:text-slate-200 mb-3">
            Your active stories ({myStories.length})
          </h2>
          {myStories.length === 0 ? (
            <button
              onClick={() => setShowComposer(true)}
              className="w-full sm:w-52 h-44 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-[#2F7CF6] bg-white dark:bg-[#0B1528] flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 transition-colors"
            >
              <div className="w-10 h-10 rounded-full bg-blue-500/10 text-blue-500 flex items-center justify-center">
                <Plus className="w-5 h-5" />
              </div>
              <span className="text-xs font-medium">Share a 24h update</span>
            </button>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {myStories.map((story) => (
                <div
                  key={story.storyId}
                  onClick={() => onOpenStory(story)}
                  className="cursor-pointer group relative aspect-[3/4] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800"
                >
                  {story.mediaType === 'image' && story.mediaUrl && isSafeMediaUrl(story.mediaUrl) ? (
                    <img src={story.mediaUrl} alt={story.caption} className="w-full h-full object-cover" />
                  ) : (
                    <div className={`w-full h-full bg-gradient-to-br ${story.bgGradient} flex items-center justify-center p-4 text-center`}>
                      <p className="font-display font-bold text-white text-sm leading-snug line-clamp-5">{story.caption}</p>
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/80 via-black/30 to-transparent text-white">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="capitalize flex items-center gap-1">
                        {story.visibility === 'everyone' ? <Globe className="w-3 h-3" /> : <Users className="w-3 h-3" />}
                        {story.visibility}
                      </span>
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          await deleteStory(story.storyId);
                          onToast('Story deleted', 'info');
                        }}
                        className="p-1 rounded-md hover:bg-white/20 text-white/90"
                        aria-label="Delete story"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Contact & Public Stories */}
        <section>
          <h2 className="font-display text-sm font-bold text-slate-800 dark:text-slate-200 mb-3">
            Recent updates
          </h2>
          {otherStories.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-10 text-center">
              <Clock className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No active stories from other users right now.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {otherStories.map((story) => (
                <button
                  key={story.storyId}
                  onClick={() => onOpenStory(story)}
                  className="text-left relative aspect-[3/4] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 hover:border-[#2F7CF6] transition-colors"
                >
                  {story.mediaType === 'image' && story.mediaUrl && isSafeMediaUrl(story.mediaUrl) ? (
                    <img src={story.mediaUrl} alt={story.caption} className="w-full h-full object-cover" />
                  ) : (
                    <div className={`w-full h-full bg-gradient-to-br ${story.bgGradient} flex items-center justify-center p-4 text-center`}>
                      <p className="font-display font-bold text-white text-sm leading-snug line-clamp-5">{story.caption}</p>
                    </div>
                  )}
                  <div className="absolute inset-x-0 top-0 p-3 bg-gradient-to-b from-black/70 to-transparent flex items-center gap-2">
                    <Avatar name={story.authorName} src={story.authorPhoto} size="xs" />
                    <span className="text-xs font-semibold text-white truncate">{story.authorName}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Story Composer Modal */}
      {showComposer && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form onSubmit={handlePublish} className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden ktx-animate-in">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">Create 24h Story</h3>
              <button type="button" onClick={() => setShowComposer(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Preview */}
              <div className={`relative h-56 rounded-2xl overflow-hidden bg-gradient-to-br ${bgGradient} flex items-center justify-center p-6 text-center`}>
                {mediaType === 'image' && imageDataUrl ? (
                  <img src={imageDataUrl} alt="Story preview" className="absolute inset-0 w-full h-full object-cover" />
                ) : null}
                <textarea
                  rows={3}
                  maxLength={400}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder={mediaType === 'image' ? 'Add a caption…' : 'Share a quick update…'}
                  className="relative z-10 w-full bg-transparent text-white placeholder:text-white/60 text-center font-display font-bold text-lg resize-none focus:outline-none drop-shadow"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {GRADIENTS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => { setBgGradient(g.css); setMediaType('text'); setImageDataUrl(''); }}
                      className={`w-7 h-7 rounded-full bg-gradient-to-br ${g.css} border-2 ${
                        bgGradient === g.css && mediaType === 'text' ? 'border-white ring-2 ring-blue-500' : 'border-transparent'
                      }`}
                      title={g.label}
                    />
                  ))}
                </div>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={handleImagePick} className="hidden" />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#111F38] text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <ImageIcon className="w-3.5 h-3.5" /> Photo
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Who can view</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { id: 'everyone', label: 'Everyone', icon: Globe },
                    { id: 'contacts', label: 'Contacts', icon: Users },
                    { id: 'custom', label: 'Hide from…', icon: Lock },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setVisibility(opt.id)}
                      className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                        visibility === opt.id
                          ? 'bg-blue-500/15 border-blue-500 text-blue-600 dark:text-blue-300'
                          : 'bg-slate-50 dark:bg-[#111F38] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <opt.icon className="w-3.5 h-3.5" />
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {visibility === 'custom' && (
                <div className="max-h-36 overflow-y-auto space-y-1 border border-slate-200 dark:border-slate-800 rounded-xl p-2">
                  <p className="text-[10px] text-slate-500 px-1 mb-1">
                    Explicit audience list: excluded contacts cannot query or access this story.
                  </p>
                  {contacts.length === 0 ? (
                    <p className="text-[11px] text-slate-400 px-1 py-1">No contacts yet — this story will be visible only to you.</p>
                  ) : (
                    contacts.map((c) => {
                      const hid = hiddenUids.includes(c.contactUid);
                      return (
                        <button
                          key={c.contactUid}
                          type="button"
                          onClick={() =>
                            setHiddenUids((prev) =>
                              hid ? prev.filter((id) => id !== c.contactUid) : [...prev, c.contactUid]
                            )
                          }
                          className={`w-full flex items-center justify-between px-2 py-1 rounded-lg text-xs ${
                            hid ? 'bg-red-500/10 text-red-500' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span>{c.displayName}</span>
                          <span>{hid ? 'Hidden' : 'Visible'}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={posting || (mediaType === 'text' && !caption.trim()) || (mediaType === 'image' && !imageDataUrl)}
                className="w-full py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold disabled:opacity-50"
              >
                {posting ? 'Publishing…' : 'Publish Story'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

interface StoryViewerModalProps {
  story: Story;
  me: Profile;
  onClose: () => void;
  onOpenReplyChat: (conversationId: string) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export const StoryViewerModal: React.FC<StoryViewerModalProps> = ({
  story,
  me,
  onClose,
  onOpenReplyChat,
  onToast,
}) => {
  const [reply, setReply] = useState('');
  const [views, setViews] = useState<StoryView[]>([]);
  const isOwner = story.authorUid === me.uid;

  useEffect(() => {
    if (!isOwner) {
      recordStoryView(story, me);
    } else {
      getDocs(query(collection(db, 'stories', story.storyId, 'views'), limit(50)))
        .then((snap) => setViews(snap.docs.map((d) => d.data() as StoryView)))
        .catch(() => {});
    }
  }, [story, me, isOwner]);

  const handleReact = async (emoji: string) => {
    await recordStoryView(story, me, emoji);
    onToast(`Reacted ${emoji}`, 'success');
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim() || isOwner) return;
    try {
      const pSnap = await getDoc(doc(db, 'profiles', story.authorUid)).catch(() => null);
      if (!pSnap || !pSnap.exists()) {
        onToast('Could not load story author profile.', 'error');
        return;
      }
      const authorProfile = pSnap.data() as Profile;
      const conv = await getOrCreateDirectConversation(me, authorProfile);
      await sendChatMessage({
        conversation: conv,
        sender: me,
        type: 'text',
        body: `Replied to story: "${reply.trim()}"`,
        peerUid: authorProfile.uid,
      });
      setReply('');
      onToast('Private reply sent', 'success');
      onOpenReplyChat(conv.conversationId);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send reply', 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-[105] bg-black/95 flex items-center justify-center p-4">
      <div className="relative w-full max-w-sm h-[80vh] max-h-[680px] rounded-3xl overflow-hidden flex flex-col justify-between bg-[#0B1528] border border-white/15">
        {story.mediaType === 'image' && story.mediaUrl && isSafeMediaUrl(story.mediaUrl) ? (
          <img src={story.mediaUrl} alt={story.caption} className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <div className={`absolute inset-0 bg-gradient-to-br ${story.bgGradient}`} />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/80 pointer-events-none" />

        {/* Top Progress + Author */}
        <div className="relative z-10 p-4 space-y-3">
          <div className="h-0.5 w-full bg-white/25 rounded-full overflow-hidden">
            <div className="h-full w-full bg-white ktx-story-progress" />
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Avatar name={story.authorName} src={story.authorPhoto} size="sm" />
              <div>
                <p className="text-sm font-semibold text-white">{story.authorName}</p>
                <p className="font-mono text-[10px] text-white/70">{story.authorKentexId}</p>
              </div>
            </div>
            <button onClick={onClose} className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center Text */}
        <div className="relative z-10 px-6 text-center">
          {story.caption && (
            <p className="font-display text-xl font-bold text-white drop-shadow leading-snug">
              {story.caption}
            </p>
          )}
        </div>

        {/* Bottom Controls */}
        <div className="relative z-10 p-4 space-y-3">
          {isOwner ? (
            <div className="rounded-xl bg-black/50 backdrop-blur p-3 text-white">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5" /> {views.length} viewer{views.length === 1 ? '' : 's'}
                </span>
                <button
                  onClick={async () => {
                    await deleteStory(story.storyId);
                    onClose();
                    onToast('Story deleted', 'info');
                  }}
                  className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>
              {views.length > 0 && (
                <div className="max-h-24 overflow-y-auto space-y-1 text-xs">
                  {views.map((v) => (
                    <div key={v.viewerUid} className="flex items-center justify-between text-white/85">
                      <span>{v.viewerName}</span>
                      <span>{v.reaction}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-center gap-2">
                {REACTION_EMOJIS.map((em) => (
                  <button
                    key={em}
                    onClick={() => handleReact(em)}
                    className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-lg flex items-center justify-center transition-transform hover:scale-110"
                  >
                    {em}
                  </button>
                ))}
              </div>
              <form onSubmit={handleReply} className="flex gap-2">
                <input
                  type="text"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Reply privately…"
                  className="flex-1 px-4 py-2.5 rounded-full bg-white/15 border border-white/20 text-sm text-white placeholder:text-white/60 focus:outline-none focus:border-blue-400"
                />
                <button
                  type="submit"
                  className="w-10 h-10 rounded-full bg-[#2563EB] text-white flex items-center justify-center shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
