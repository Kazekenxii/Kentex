import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import { generateSafeId } from './crypto';
import type { CallRecord, Profile } from './types';

function buildIceConfig(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const turnUrl = (import.meta.env.VITE_TURN_URL || '').trim();
  const turnUsername = (import.meta.env.VITE_TURN_USERNAME || '').trim();
  const turnCredential = (import.meta.env.VITE_TURN_CREDENTIAL || '').trim();

  if (turnUrl) {
    const urls = turnUrl
      .split(',')
      .map((u: string) => u.trim())
      .filter((u: string) => /^turns?:\/\/[^\s]+$/i.test(u));
    if (urls.length > 0) {
      iceServers.push({
        urls,
        ...(turnUsername ? { username: turnUsername } : {}),
        ...(turnCredential ? { credential: turnCredential } : {}),
      });
    }
  }

  return { iceServers };
}

export function hasTurnServerConfigured(): boolean {
  const turnUrl = (import.meta.env.VITE_TURN_URL || '').trim();
  return /^turns?:\/\//i.test(turnUrl);
}

function isValidSdpPayload(raw: string): boolean {
  if (!raw || raw.length > 24000) return false;
  try {
    const parsed = JSON.parse(raw) as { type?: unknown; sdp?: unknown };
    return (
      (parsed.type === 'offer' || parsed.type === 'answer') &&
      typeof parsed.sdp === 'string' &&
      parsed.sdp.length > 10
    );
  } catch {
    return false;
  }
}

export interface WebRTCSession {
  callId: string;
  pc: RTCPeerConnection;
  localStream: MediaStream;
  unsubscribe: Unsubscribe[];
  stop: () => void;
}

function attachConnectionRecovery(
  pc: RTCPeerConnection,
  onStatusChange: (status: CallRecord['status']) => void,
  onError: (msg: string) => void
) {
  pc.oniceconnectionstatechange = () => {
    const state = pc.iceConnectionState;
    if (state === 'connected' || state === 'completed') {
      onStatusChange('active');
    } else if (state === 'failed') {
      onError(
        hasTurnServerConfigured()
          ? 'Call connection failed. Please try calling again.'
          : 'Call could not traverse this network. Configure a TURN relay for cross-network reliability.'
      );
    }
  };
}

export async function startOutgoingCall(params: {
  caller: Profile;
  callee: Profile;
  type: 'voice' | 'video';
  onRemoteStream: (stream: MediaStream) => void;
  onStatusChange: (status: CallRecord['status']) => void;
  onError: (msg: string) => void;
}): Promise<WebRTCSession> {
  const { caller, callee, type, onRemoteStream, onStatusChange, onError } = params;
  const callId = generateSafeId('call');
  const pc = new RTCPeerConnection(buildIceConfig());
  const unsubscribe: Unsubscribe[] = [];
  const pendingCandidates: RTCIceCandidateInit[] = [];
  let remoteDescReady = false;

  attachConnectionRecovery(pc, onStatusChange, onError);

  let localStream: MediaStream;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: type === 'video',
    });
  } catch {
    onError(`Could not access ${type === 'video' ? 'camera/microphone' : 'microphone'}. Check browser permissions.`);
    pc.close();
    throw new Error('Media permission denied');
  }

  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

  const remoteStream = new MediaStream();
  pc.ontrack = (event) => {
    event.streams[0]?.getTracks().forEach((track) => remoteStream.addTrack(track));
    onRemoteStream(remoteStream);
  };

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const cid = generateSafeId('ice');
      setDoc(doc(db, 'calls', callId, 'candidates', cid), {
        senderUid: caller.uid,
        candidateJson: JSON.stringify(event.candidate.toJSON()),
        createdAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  await setDoc(doc(db, 'calls', callId), {
    callId,
    callerUid: caller.uid,
    calleeUid: callee.uid,
    participantUids: [caller.uid, callee.uid],
    callerName: caller.displayName,
    calleeName: callee.displayName,
    callerKentexId: caller.kentexId,
    calleeKentexId: callee.kentexId,
    type,
    status: 'ringing',
    offerSdp: JSON.stringify(offer),
    answerSdp: '',
    durationSeconds: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const flushCandidates = async () => {
    while (pendingCandidates.length > 0) {
      const cand = pendingCandidates.shift();
      if (!cand) continue;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale candidate race
      }
    }
  };

  // Listen for callee answer & call status
  const unsubCall = onSnapshot(doc(db, 'calls', callId), async (snap) => {
    if (!snap.exists()) return;
    const data = snap.data() as CallRecord;
    onStatusChange(data.status);
    if (data.answerSdp && !pc.currentRemoteDescription && isValidSdpPayload(data.answerSdp)) {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(data.answerSdp)));
        remoteDescReady = true;
        await flushCandidates();
      } catch {
        // Ignore duplicate answer race
      }
    }
  });
  unsubscribe.push(unsubCall);

  // Listen for remote ICE candidates (buffered until remote SDP is set)
  const unsubIce = onSnapshot(collection(db, 'calls', callId, 'candidates'), (snap) => {
    snap.docChanges().forEach(async (change) => {
      if (change.type !== 'added') return;
      const d = change.doc.data() as { senderUid: string; candidateJson: string };
      if (d.senderUid === caller.uid) return;
      try {
        const parsed = JSON.parse(d.candidateJson) as RTCIceCandidateInit;
        if (!remoteDescReady) {
          pendingCandidates.push(parsed);
        } else {
          await pc.addIceCandidate(new RTCIceCandidate(parsed));
        }
      } catch {
        // Ignore malformed or racing ICE candidate
      }
    });
  });
  unsubscribe.push(unsubIce);

  const stop = () => {
    unsubscribe.forEach((u) => u());
    localStream.getTracks().forEach((t) => t.stop());
    pc.close();
  };

  return { callId, pc, localStream, unsubscribe, stop };
}

export async function answerIncomingCall(params: {
  call: CallRecord;
  myUid: string;
  onRemoteStream: (stream: MediaStream) => void;
  onStatusChange: (status: CallRecord['status']) => void;
  onError: (msg: string) => void;
}): Promise<WebRTCSession> {
  const { call, myUid, onRemoteStream, onStatusChange, onError } = params;
  if (!isValidSdpPayload(call.offerSdp)) {
    onError('Invalid call signaling offer received.');
    throw new Error('Invalid SDP offer');
  }

  const pc = new RTCPeerConnection(buildIceConfig());
  const unsubscribe: Unsubscribe[] = [];
  const pendingCandidates: RTCIceCandidateInit[] = [];
  let remoteDescReady = false;

  attachConnectionRecovery(pc, onStatusChange, onError);

  let localStream: MediaStream;
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: call.type === 'video',
    });
  } catch {
    onError(`Could not access ${call.type === 'video' ? 'camera/microphone' : 'microphone'}. Check browser permissions.`);
    pc.close();
    throw new Error('Media permission denied');
  }

  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

  const remoteStream = new MediaStream();
  pc.ontrack = (event) => {
    event.streams[0]?.getTracks().forEach((track) => remoteStream.addTrack(track));
    onRemoteStream(remoteStream);
  };

  pc.onicecandidate = (event) => {
    if (event.candidate) {
      const cid = generateSafeId('ice');
      setDoc(doc(db, 'calls', call.callId, 'candidates', cid), {
        senderUid: myUid,
        candidateJson: JSON.stringify(event.candidate.toJSON()),
        createdAt: serverTimestamp(),
      }).catch(() => {});
    }
  };

  await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(call.offerSdp)));
  remoteDescReady = true;

  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);

  await updateDoc(doc(db, 'calls', call.callId), {
    answerSdp: JSON.stringify(answer),
    status: 'active',
    updatedAt: serverTimestamp(),
  });

  while (pendingCandidates.length > 0) {
    const cand = pendingCandidates.shift();
    if (cand) {
      await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    }
  }

  const unsubCall = onSnapshot(doc(db, 'calls', call.callId), (snap) => {
    if (!snap.exists()) return;
    const data = snap.data() as CallRecord;
    onStatusChange(data.status);
  });
  unsubscribe.push(unsubCall);

  const unsubIce = onSnapshot(collection(db, 'calls', call.callId, 'candidates'), (snap) => {
    snap.docChanges().forEach(async (change) => {
      if (change.type !== 'added') return;
      const d = change.doc.data() as { senderUid: string; candidateJson: string };
      if (d.senderUid === myUid) return;
      try {
        const parsed = JSON.parse(d.candidateJson) as RTCIceCandidateInit;
        if (!remoteDescReady) {
          pendingCandidates.push(parsed);
        } else {
          await pc.addIceCandidate(new RTCIceCandidate(parsed));
        }
      } catch {
        // Ignore ICE race
      }
    });
  });
  unsubscribe.push(unsubIce);

  const stop = () => {
    unsubscribe.forEach((u) => u());
    localStream.getTracks().forEach((t) => t.stop());
    pc.close();
  };

  return { callId: call.callId, pc, localStream, unsubscribe, stop };
}

export async function updateCallStatus(
  callId: string,
  status: 'ended' | 'declined' | 'missed',
  durationSeconds = 0
): Promise<void> {
  await updateDoc(doc(db, 'calls', callId), {
    status,
    durationSeconds: Math.max(0, Math.round(durationSeconds)),
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}
