import { getApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { generateSafeId } from './crypto';

export interface SafeNotificationPayload {
  type: 'message' | 'missed_call' | 'security' | 'contact_request';
  title: string;
  body: string;
}

export function isPushConfigured(): boolean {
  const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
  return Boolean(vapidKey);
}

/**
 * Formats an incoming push notification payload without exposing private
 * message contents when preview hiding is enabled (default: true).
 */
export function formatSafeNotificationPreview(
  data: Record<string, string | undefined>,
  previewHidden = true
): SafeNotificationPayload {
  const rawType = data.type || 'message';
  if (rawType === 'missed_call') {
    return {
      type: 'missed_call',
      title: 'Missed Call',
      body: previewHidden ? 'You have a missed KenTex call.' : data.summary || 'Missed call on KenTex.',
    };
  }
  if (rawType === 'security') {
    return {
      type: 'security',
      title: 'KenTex Security Alert',
      body: data.summary || 'Review recent security activity in Settings.',
    };
  }
  if (rawType === 'contact_request') {
    return {
      type: 'contact_request',
      title: 'New Contact Request',
      body: previewHidden ? 'Someone wants to connect on KenTex.' : data.summary || 'New contact request.',
    };
  }
  return {
    type: 'message',
    title: 'KenTex',
    body: previewHidden ? 'New encrypted message' : data.summary || 'New message on KenTex.',
  };
}

export async function registerWebPushToken(
  uid: string,
  previewHidden = true
): Promise<{ status: 'registered' | 'unconfigured' | 'unsupported' | 'denied'; tokenId?: string }> {
  if (!isPushConfigured()) {
    return { status: 'unconfigured' };
  }
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !(await isSupported().catch(() => false))
  ) {
    return { status: 'unsupported' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { status: 'denied' };
  }

  const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  const messaging = getMessaging(getApp());
  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });

  if (!token) {
    return { status: 'unsupported' };
  }

  const tokenId = generateSafeId('fcm');
  await setDoc(doc(db, 'fcm_tokens', uid, 'tokens', tokenId), {
    tokenId,
    uid,
    token,
    platform: 'web',
    previewHidden,
    updatedAt: serverTimestamp(),
  });

  return { status: 'registered', tokenId };
}

export async function subscribeForegroundPush(
  onNotify: (payload: SafeNotificationPayload) => void,
  previewHidden = true
): Promise<() => void> {
  if (!isPushConfigured()) return () => {};
  const supported = await isSupported().catch(() => false);
  if (!supported) return () => {};

  const messaging = getMessaging(getApp());
  const unsub = onMessage(messaging, (payload) => {
    const safe = formatSafeNotificationPreview(
      (payload.data || {}) as Record<string, string | undefined>,
      previewHidden
    );
    onNotify(safe);
  });
  return unsub;
}
