import React, { useEffect, useRef, useState } from 'react';
import {
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Video,
  Mic,
  MicOff,
  VideoOff,
  Volume2,
  VolumeX,
  PhoneOff,
  ShieldCheck,
} from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { CallRecord, ContactEntry, Profile } from '../lib/types';
import { Avatar } from './Avatar';

interface CallsViewProps {
  me: Profile;
  calls: CallRecord[];
  contacts: ContactEntry[];
  onStartCall: (peer: Profile, type: 'voice' | 'video') => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const CallsView: React.FC<CallsViewProps> = ({ me, calls, contacts, onStartCall }) => {
  const handleCallContact = async (uid: string, type: 'voice' | 'video') => {
    const snap = await getDoc(doc(db, 'profiles', uid)).catch(() => null);
    if (snap && snap.exists()) {
      onStartCall(snap.data() as Profile, type);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F4F7FB] dark:bg-[#060D1A] p-4 sm:p-6 lg:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">Calls</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Peer-to-peer WebRTC voice & video encrypted with DTLS-SRTP.
            </p>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-blue-500" />
            <span>STUN signaling active</span>
          </div>
        </div>

        {/* Quick Dial Contacts */}
        {contacts.length > 0 && (
          <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white mb-3">
              Start a call
            </h2>
            <div className="flex items-center gap-4 overflow-x-auto ktx-no-scrollbar pb-1">
              {contacts.map((c) => (
                <div key={c.contactUid} className="flex flex-col items-center gap-2 shrink-0 w-20">
                  <Avatar name={c.displayName} src={c.photoUrl} size="md" />
                  <span className="text-xs text-slate-700 dark:text-slate-300 truncate max-w-full">
                    {c.displayName.split(' ')[0]}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleCallContact(c.contactUid, 'voice')}
                      className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#111F38] hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center"
                      title={`Voice call ${c.displayName}`}
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleCallContact(c.contactUid, 'video')}
                      className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#111F38] hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center"
                      title={`Video call ${c.displayName}`}
                    >
                      <Video className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Call History */}
        <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">Recent history</h2>
          </div>

          {calls.length === 0 ? (
            <div className="p-10 text-center">
              <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center mx-auto mb-3">
                <Phone className="w-5 h-5" />
              </div>
              <p className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-1">
                No call history yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                Start a voice or video call from any direct conversation or saved contact.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {calls.map((c) => {
                const isOutgoing = c.callerUid === me.uid;
                const peerUid = isOutgoing ? c.calleeUid : c.callerUid;
                const peerName = isOutgoing ? c.calleeName : c.callerName;
                const peerId = isOutgoing ? c.calleeKentexId : c.callerKentexId;
                const missed = c.status === 'missed' || c.status === 'declined';
                return (
                  <div key={c.callId} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={peerName} size="md" />
                      <div className="min-w-0">
                        <p className={`font-display text-sm font-semibold truncate ${missed ? 'text-red-500' : 'text-slate-900 dark:text-white'}`}>
                          {peerName}
                        </p>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          {missed ? (
                            <PhoneMissed className="w-3.5 h-3.5 text-red-500" />
                          ) : isOutgoing ? (
                            <PhoneOutgoing className="w-3.5 h-3.5 text-blue-500" />
                          ) : (
                            <PhoneIncoming className="w-3.5 h-3.5 text-emerald-500" />
                          )}
                          <span className="capitalize">{c.status}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{peerId}</span>
                          {c.durationSeconds > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{formatDuration(c.durationSeconds)}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleCallContact(peerUid, c.type)}
                        className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-blue-600 dark:text-blue-400"
                        title={`Call back (${c.type})`}
                      >
                        {c.type === 'video' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface ActiveCallOverlayProps {
  callPeerName: string;
  callPeerKentexId: string;
  type: 'voice' | 'video';
  status: string;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onEnd: (durationSec: number) => void;
}

export const ActiveCallOverlay: React.FC<ActiveCallOverlayProps> = ({
  callPeerName,
  callPeerKentexId,
  type,
  status,
  localStream,
  remoteStream,
  onEnd,
}) => {
  const localRef = useRef<HTMLVideoElement>(null);
  const remoteRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(type === 'voice');
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (localRef.current && localStream) localRef.current.srcObject = localStream;
  }, [localStream]);

  useEffect(() => {
    if (remoteRef.current && remoteStream) remoteRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    if (status !== 'active') return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [status]);

  const toggleMic = () => {
    const next = !muted;
    localStream?.getAudioTracks().forEach((tr) => { tr.enabled = !next; });
    setMuted(next);
  };

  const toggleCam = () => {
    const next = !camOff;
    localStream?.getVideoTracks().forEach((tr) => { tr.enabled = !next; });
    setCamOff(next);
  };

  return (
    <div className="fixed inset-0 z-[100] bg-[#040914] flex flex-col items-center justify-between p-6 text-white">
      <div className="w-full max-w-4xl flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-blue-300">
          <ShieldCheck className="w-4 h-4" />
          <span>WebRTC DTLS-SRTP Encrypted</span>
        </div>
        <span className="font-mono text-sm text-slate-300">
          {status === 'active' ? formatDuration(seconds) : status === 'ringing' ? 'Calling…' : status}
        </span>
      </div>

      <div className="relative flex-1 w-full max-w-4xl my-6 rounded-3xl overflow-hidden bg-[#0B1528] border border-white/10 flex items-center justify-center">
        {type === 'video' && remoteStream ? (
          <video
            ref={remoteRef}
            autoPlay
            playsInline
            muted={speakerMuted}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-4 text-center px-6">
            <Avatar name={callPeerName} size="xl" />
            <div>
              <h2 className="font-display text-2xl font-bold text-white">{callPeerName}</h2>
              <p className="font-mono text-xs text-slate-400 mt-1">{callPeerKentexId}</p>
              <p className="text-sm text-blue-300 mt-2 capitalize">
                {status === 'ringing' ? 'Waiting for answer…' : status === 'active' ? 'Connected' : status}
              </p>
            </div>
            {remoteStream && (
              <audio ref={remoteRef as unknown as React.RefObject<HTMLAudioElement>} autoPlay muted={speakerMuted} />
            )}
          </div>
        )}

        {type === 'video' && localStream && !camOff && (
          <video
            ref={localRef}
            autoPlay
            playsInline
            muted
            className="absolute bottom-4 right-4 w-32 sm:w-44 aspect-video rounded-xl object-cover border border-white/20 bg-black"
          />
        )}
      </div>

      <div className="flex items-center gap-4">
        <button
          onClick={toggleMic}
          className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
            muted ? 'bg-red-600/80 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
          }`}
          aria-label={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
        </button>

        {type === 'video' && (
          <button
            onClick={toggleCam}
            className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
              camOff ? 'bg-red-600/80 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
            aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
          >
            {camOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
          </button>
        )}

        <button
          onClick={() => setSpeakerMuted((s) => !s)}
          className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
            speakerMuted ? 'bg-slate-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
          }`}
          aria-label="Toggle speaker"
        >
          {speakerMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>

        <button
          onClick={() => onEnd(seconds)}
          className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center transition-colors"
          aria-label="End call"
        >
          <PhoneOff className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
};

interface IncomingCallModalProps {
  call: CallRecord;
  onAccept: () => void;
  onDecline: () => void;
}

export const IncomingCallModal: React.FC<IncomingCallModalProps> = ({ call, onAccept, onDecline }) => {
  return (
    <div className="fixed inset-x-0 top-5 z-[110] flex justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#0B1528] border border-blue-500/40 shadow-2xl p-4 flex items-center justify-between gap-4 text-white ktx-animate-in">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar name={call.callerName} size="md" />
          <div className="min-w-0">
            <p className="font-display text-sm font-bold truncate">{call.callerName}</p>
            <p className="text-xs text-blue-300">
              Incoming {call.type} call · <span className="font-mono">{call.callerKentexId}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onDecline}
            className="w-10 h-10 rounded-full bg-red-600 hover:bg-red-700 flex items-center justify-center"
            aria-label="Decline call"
          >
            <PhoneOff className="w-4 h-4" />
          </button>
          <button
            onClick={onAccept}
            className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-700 flex items-center justify-center"
            aria-label="Accept call"
          >
            {call.type === 'video' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
};
