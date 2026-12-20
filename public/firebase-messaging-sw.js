/**
 * KenTex Firebase Cloud Messaging Service Worker
 *
 * EXTERNAL SETUP REQUIRED BEFORE BACKGROUND PUSH WORKS:
 * 1. Generate a Web Push VAPID certificate in Firebase Console:
 *    Project Settings -> Cloud Messaging -> Web Push certificates.
 * 2. Set VITE_FIREBASE_VAPID_KEY in your environment variables.
 * 3. Deploy a trusted server-side sender (e.g., Firebase Cloud Function or backend using
 *    firebase-admin) that sends FCM data messages without plaintext E2EE message bodies.
 */

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json().data || {} : {};
  } catch {
    data = {};
  }

  const previewHidden = data.previewHidden !== 'false';
  const type = data.type || 'message';

  let title = 'KenTex';
  let body = 'New encrypted message';

  if (type === 'missed_call') {
    title = 'Missed Call';
    body = previewHidden ? 'You have a missed KenTex call.' : data.summary || 'Missed call on KenTex.';
  } else if (type === 'security') {
    title = 'KenTex Security Alert';
    body = data.summary || 'Review recent security activity in Settings.';
  } else if (type === 'contact_request') {
    title = 'New Contact Request';
    body = previewHidden ? 'Someone wants to connect on KenTex.' : data.summary || 'New contact request.';
  } else if (!previewHidden && data.summary) {
    body = data.summary;
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: `kentex-${type}`,
      renotify: false,
      data: { targetId: data.targetId || '' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients.length > 0) {
        return clients[0].focus();
      }
      return self.clients.openWindow('/');
    })
  );
});
