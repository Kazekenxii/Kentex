import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  MessageSquare,
  Users,
  Phone,
  CircleDot,
  Settings,
  Sun,
  Moon,
  Loader2,
} from 'lucide-react';
import { auth, db, isOfflineOrUnavailableError, testConnection } from './lib/firebase';
import { provisionUserIdentity } from './lib/services';
import {
  answerIncomingCall,
  startOutgoingCall,
  updateCallStatus,
  type WebRTCSession,
} from './lib/webrtc';
import type {
  BlockedUser,
  CallRecord,
  ContactEntry,
  ContactRequest,
  NavTab,
  Profile,
  Story,
  ToastMessage,
} from './lib/types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandLogo } from './components/BrandLogo';
import { Avatar } from './components/Avatar';
import { AuthScreen } from './components/AuthScreen';
import { ChatWorkspace } from './components/ChatWorkspace';
import { ContactsView } from './components/ContactsView';
import { ActiveCallOverlay, CallsView, IncomingCallModal } from './components/CallsView';
import { StoriesView, StoryViewerModal } from './components/StoriesView';
import { SettingsView } from './components/SettingsView';
import { ToastStack } from './components/Toast';

function KenTexApp() {
  const [authReady, setAuthReady] = useState(false);
  const [me, setMe] = useState<Profile | null>(null);
  const [provisioning, setProvisioning] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('kentex_theme');
    return saved === 'light' ? 'light' : 'dark';
  });

  const [tab, setTab] = useState<NavTab>('chats');
  const [pendingConvId, setPendingConvId] = useState<string | null>(null);
  const [openStoryComposer, setOpenStoryComposer] = useState(false);
  const [activeStory, setActiveStory] = useState<Story | null>(null);

  // Live synced state
  const [contacts, setContacts] = useState<ContactEntry[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<ContactRequest[]>([]);
  const [blocked, setBlocked] = useState<BlockedUser[]>([]);
  const [publicStories, setPublicStories] = useState<Story[]>([]);
  const [myStoriesList, setMyStoriesList] = useState<Story[]>([]);
  const [audienceStories, setAudienceStories] = useState<Story[]>([]);
  const [calls, setCalls] = useState<CallRecord[]>([]);

  const stories = useMemo(() => {
    const nowMs = Date.now();
    const merged = new Map<string, Story>();
    [...publicStories, ...audienceStories, ...myStoriesList].forEach((s) => {
      if (s.expiresAtMs > nowMs && (s.authorUid === me?.uid || !s.hiddenFromUids.includes(me?.uid || ''))) {
        merged.set(s.storyId, s);
      }
    });
    return Array.from(merged.values()).sort((a, b) => b.expiresAtMs - a.expiresAtMs);
  }, [publicStories, audienceStories, myStoriesList, me?.uid]);

  // WebRTC call state
  const sessionRef = useRef<WebRTCSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<CallRecord | null>(null);
  const [activeCallUI, setActiveCallUI] = useState<{
    callId: string;
    peerName: string;
    peerKentexId: string;
    type: 'voice' | 'video';
    status: string;
  } | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  }, []);

  // Theme sync to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('kentex_theme', theme);
  }, [theme]);

  // Firestore connectivity check on boot
  useEffect(() => {
    testConnection();
  }, []);

  // Auth listener & automatic unique KenTex ID provisioning
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setMe(null);
        setAuthReady(true);
        setProvisioning(false);
        return;
      }
      setProvisioning(true);
      try {
        const profile = await provisionUserIdentity(user);
        setMe(profile);
      } catch (err) {
        console.error('Identity provisioning failed:', err);
        const offline = isOfflineOrUnavailableError(err);
        pushToast(
          offline
            ? 'Cannot reach KenTex servers right now. Check your connection and reload.'
            : 'Could not load your KenTex profile. Please reload.',
          'error'
        );
      } finally {
        setProvisioning(false);
        setAuthReady(true);
      }
    });
    return unsub;
  }, [pushToast]);

  // Real-time listeners for signed-in user
  useEffect(() => {
    if (!me?.uid) return;
    const uid = me.uid;

    const unsubContacts = onSnapshot(
      query(collection(db, 'contacts', uid, 'list'), limit(100)),
      (snap) => setContacts(snap.docs.map((d) => d.data() as ContactEntry)),
      () => {}
    );

    const unsubReqs = onSnapshot(
      query(
        collection(db, 'contact_requests'),
        where('toUid', '==', uid),
        where('status', '==', 'pending'),
        limit(50)
      ),
      (snap) => setIncomingRequests(snap.docs.map((d) => d.data() as ContactRequest)),
      () => {}
    );

    const unsubBlocked = onSnapshot(
      query(collection(db, 'blocked_users', uid, 'list'), limit(100)),
      (snap) => setBlocked(snap.docs.map((d) => d.data() as BlockedUser)),
      () => {}
    );

    const unsubPublicStories = onSnapshot(
      query(
        collection(db, 'stories'),
        where('visibility', '==', 'everyone'),
        where('hiddenFromUids', '==', []),
        limit(30)
      ),
      (snap) => {
        setPublicStories(snap.docs.map((d) => d.data() as Story));
      },
      () => {}
    );

    const unsubMyStories = onSnapshot(
      query(collection(db, 'stories'), where('authorUid', '==', uid), limit(20)),
      (snap) => {
        setMyStoriesList(snap.docs.map((d) => d.data() as Story));
      },
      () => {}
    );

    const unsubAudienceStories = onSnapshot(
      query(collection(db, 'stories'), where('audienceUids', 'array-contains', uid), limit(30)),
      (snap) => {
        setAudienceStories(snap.docs.map((d) => d.data() as Story));
      },
      () => {}
    );

    const unsubCalls = onSnapshot(
      query(collection(db, 'calls'), where('participantUids', 'array-contains', uid), limit(40)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CallRecord)
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        setCalls(list);
        const ringing = list.find(
          (c) => c.calleeUid === uid && c.status === 'ringing' && !sessionRef.current
        );
        setIncomingCall(ringing || null);
      },
      () => {}
    );

    return () => {
      unsubContacts();
      unsubReqs();
      unsubBlocked();
      unsubPublicStories();
      unsubMyStories();
      unsubAudienceStories();
      unsubCalls();
    };
  }, [me?.uid]);

  const cleanupCall = () => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setActiveCallUI(null);
  };

  const handleStartCall = async (peer: Profile, type: 'voice' | 'video') => {
    if (!me) return;
    try {
      setActiveCallUI({
        callId: 'pending',
        peerName: peer.displayName,
        peerKentexId: peer.kentexId,
        type,
        status: 'ringing',
      });
      const session = await startOutgoingCall({
        caller: me,
        callee: peer,
        type,
        onRemoteStream: (stream) => setRemoteStream(stream),
        onStatusChange: (status) => {
          setActiveCallUI((prev) => (prev ? { ...prev, status } : prev));
          if (status === 'ended' || status === 'declined' || status === 'missed') {
            cleanupCall();
            pushToast(`Call ${status}`, 'info');
          }
        },
        onError: (msg) => {
          pushToast(msg, 'error');
          cleanupCall();
        },
      });
      sessionRef.current = session;
      setLocalStream(session.localStream);
      setActiveCallUI((prev) => (prev ? { ...prev, callId: session.callId } : prev));
    } catch {
      cleanupCall();
    }
  };

  const handleAcceptCall = async () => {
    if (!incomingCall || !me) return;
    const call = incomingCall;
    setIncomingCall(null);
    try {
      setActiveCallUI({
        callId: call.callId,
        peerName: call.callerName,
        peerKentexId: call.callerKentexId,
        type: call.type,
        status: 'active',
      });
      const session = await answerIncomingCall({
        call,
        myUid: me.uid,
        onRemoteStream: (stream) => setRemoteStream(stream),
        onStatusChange: (status) => {
          setActiveCallUI((prev) => (prev ? { ...prev, status } : prev));
          if (status === 'ended' || status === 'declined') {
            cleanupCall();
            pushToast(`Call ${status}`, 'info');
          }
        },
        onError: (msg) => {
          pushToast(msg, 'error');
          cleanupCall();
        },
      });
      sessionRef.current = session;
      setLocalStream(session.localStream);
    } catch {
      cleanupCall();
    }
  };

  const handleDeclineCall = async () => {
    if (!incomingCall) return;
    await updateCallStatus(incomingCall.callId, 'declined', 0);
    setIncomingCall(null);
  };

  const handleEndCall = async (durationSec: number) => {
    const callId = sessionRef.current?.callId || activeCallUI?.callId;
    if (callId && callId !== 'pending') {
      await updateCallStatus(callId, 'ended', durationSec);
    }
    cleanupCall();
  };

  if (!authReady || provisioning) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F4F7FB] dark:bg-[#060D1A] gap-4">
        <BrandLogo size={48} />
        <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
          <span>{provisioning ? 'Securing your KenTex keys…' : 'Loading KenTex…'}</span>
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <>
        <AuthScreen
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        />
        <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const NAV_ITEMS: { id: NavTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { id: 'chats', label: 'Chats', icon: MessageSquare },
    { id: 'contacts', label: 'Contacts', icon: Users, badge: incomingRequests.length || undefined },
    { id: 'calls', label: 'Calls', icon: Phone },
    { id: 'stories', label: 'Stories', icon: CircleDot },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="h-screen w-screen flex flex-col md:flex-row overflow-hidden bg-[#F4F7FB] dark:bg-[#060D1A]">
      {/* Desktop Navigation Rail */}
      <aside className="hidden md:flex flex-col items-center justify-between w-[72px] shrink-0 bg-white dark:bg-[#081120] border-r border-slate-200 dark:border-slate-800/80 py-4 z-30">
        <div className="flex flex-col items-center gap-6">
          <button
            onClick={() => setTab('chats')}
            className="focus:outline-none"
            title="KenTex"
            aria-label="KenTex home"
          >
            <BrandLogo size={36} />
          </button>

          <nav className="flex flex-col items-center gap-2">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`relative w-12 h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active
                      ? 'bg-[#2563EB]/12 dark:bg-[#2F7CF6]/18 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title={item.label}
                  aria-label={item.label}
                >
                  <item.icon className="w-5 h-5" />
                  <span className="text-[9px] font-medium leading-none">{item.label}</span>
                  {item.badge && (
                    <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-mono font-bold flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-3">
          <button
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
            title="Toggle theme"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setTab('settings')}
            className="focus:outline-none"
            title={`${me.displayName} (${me.kentexId})`}
          >
            <Avatar name={me.displayName} src={me.photoUrl} size="sm" online />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {tab === 'chats' && (
          <ChatWorkspace
            me={me}
            contacts={contacts}
            stories={stories}
            initialConversationId={pendingConvId}
            onClearInitialConversation={() => setPendingConvId(null)}
            onStartCall={handleStartCall}
            onOpenStory={(s) => setActiveStory(s)}
            onNewStory={() => {
              setTab('stories');
              setOpenStoryComposer(true);
            }}
            onToast={pushToast}
            theme={theme}
          />
        )}
        {tab === 'contacts' && (
          <ContactsView
            me={me}
            contacts={contacts}
            incomingRequests={incomingRequests}
            blocked={blocked}
            onOpenChat={(convId) => {
              setPendingConvId(convId);
              setTab('chats');
            }}
            onStartCall={handleStartCall}
            onToast={pushToast}
          />
        )}
        {tab === 'calls' && (
          <CallsView
            me={me}
            calls={calls}
            contacts={contacts}
            onStartCall={handleStartCall}
          />
        )}
        {tab === 'stories' && (
          <StoriesView
            me={me}
            stories={stories}
            contacts={contacts}
            openComposerInitial={openStoryComposer}
            onComposerClosed={() => setOpenStoryComposer(false)}
            onOpenStory={(s) => setActiveStory(s)}
            onToast={pushToast}
          />
        )}
        {tab === 'settings' && (
          <SettingsView
            me={me}
            blocked={blocked}
            theme={theme}
            onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onProfileUpdated={(partial) => setMe((prev) => (prev ? { ...prev, ...partial } : prev))}
            onToast={pushToast}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden h-16 shrink-0 bg-white dark:bg-[#081120] border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-around px-1 z-30">
        {NAV_ITEMS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`relative flex-1 h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 ${
                active ? 'text-[#2563EB] dark:text-[#60A5FA]' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <item.icon className="w-5 h-5" />
              <span className="text-[10px] font-medium">{item.label}</span>
              {item.badge && (
                <span className="absolute top-1 right-4 min-w-[15px] h-[15px] px-1 rounded-full bg-red-500 text-white text-[9px] font-mono font-bold flex items-center justify-center">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Overlays */}
      {activeStory && (
        <StoryViewerModal
          story={activeStory}
          me={me}
          onClose={() => setActiveStory(null)}
          onOpenReplyChat={(convId) => {
            setPendingConvId(convId);
            setTab('chats');
          }}
          onToast={pushToast}
        />
      )}

      {incomingCall && !activeCallUI && (
        <IncomingCallModal
          call={incomingCall}
          onAccept={handleAcceptCall}
          onDecline={handleDeclineCall}
        />
      )}

      {activeCallUI && (
        <ActiveCallOverlay
          callPeerName={activeCallUI.peerName}
          callPeerKentexId={activeCallUI.peerKentexId}
          type={activeCallUI.type}
          status={activeCallUI.status}
          localStream={localStream}
          remoteStream={remoteStream}
          onEnd={handleEndCall}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <KenTexApp />
    </ErrorBoundary>
  );
}
