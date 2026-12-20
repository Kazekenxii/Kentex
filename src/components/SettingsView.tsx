import React, { useEffect, useState } from 'react';
import { collection, doc, getDoc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import {
  User,
  Shield,
  Lock,
  Bell,
  Palette,
  Laptop,
  HelpCircle,
  LogOut,
  Copy,
  Check,
  Sun,
  Moon,
  Trash2,
  ShieldAlert,
  Ban,
  KeyRound,
  MailCheck,
  Database,
  Globe,
} from 'lucide-react';
import { ADMIN_EMAIL, auth, db } from '../lib/firebase';
import {
  changeAccountPassword,
  claimUsername,
  deleteCurrentAccount,
  fetchAllProfilesAdmin,
  fetchAllReportsAdmin,
  revokeDevice,
  sendVerificationEmail,
  toggleSuspendUserAdmin,
  unblockUser,
  updatePrivacySettings,
  updatePrivateAccount,
  updateReportStatusAdmin,
  updateUserProfile,
} from '../lib/services';
import { isPushConfigured, registerWebPushToken } from '../lib/messaging';
import { hasTurnServerConfigured } from '../lib/webrtc';
import type {
  BlockedUser,
  DeviceSession,
  PrivacySettings,
  PrivateAccount,
  Profile,
  ReportItem,
  VisibilityScope,
} from '../lib/types';
import { Avatar } from './Avatar';

type SectionKey =
  | 'account'
  | 'privacy'
  | 'security'
  | 'devices'
  | 'notifications'
  | 'appearance'
  | 'storage'
  | 'about'
  | 'admin';

interface SettingsViewProps {
  me: Profile;
  blocked: BlockedUser[];
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onProfileUpdated: (next: Partial<Profile>) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  me,
  blocked,
  theme,
  onToggleTheme,
  onProfileUpdated,
  onToast,
}) => {
  const isAdmin = Boolean(auth.currentUser?.emailVerified && auth.currentUser?.email === ADMIN_EMAIL);
  const [section, setSection] = useState<SectionKey>('account');

  // Account state
  const [displayName, setDisplayName] = useState(me.displayName);
  const [bio, setBio] = useState(me.bio);
  const [photoUrl, setPhotoUrl] = useState(me.photoUrl);
  const [usernameInput, setUsernameInput] = useState(me.username);
  const [newPassword, setNewPassword] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Private & privacy state
  const [privAccount, setPrivAccount] = useState<PrivateAccount | null>(null);
  const [privacy, setPrivacy] = useState<PrivacySettings | null>(null);
  const [devices, setDevices] = useState<DeviceSession[]>([]);

  // Admin state
  const [adminReports, setAdminReports] = useState<ReportItem[]>([]);
  const [adminProfiles, setAdminProfiles] = useState<Profile[]>([]);

  useEffect(() => {
    setDisplayName(me.displayName);
    setBio(me.bio);
    setPhotoUrl(me.photoUrl);
    setUsernameInput(me.username);
  }, [me]);

  useEffect(() => {
    getDoc(doc(db, 'users_private', me.uid))
      .then((s) => s.exists() && setPrivAccount(s.data() as PrivateAccount))
      .catch(() => {});
    getDoc(doc(db, 'privacy_settings', me.uid))
      .then((s) => s.exists() && setPrivacy(s.data() as PrivacySettings))
      .catch(() => {});
    const unsubDev = onSnapshot(
      query(collection(db, 'devices'), where('uid', '==', me.uid), limit(20)),
      (snap) => setDevices(snap.docs.map((d) => d.data() as DeviceSession))
    );
    return unsubDev;
  }, [me.uid]);

  useEffect(() => {
    if (section === 'admin' && isAdmin) {
      fetchAllReportsAdmin().then(setAdminReports).catch(() => {});
      fetchAllProfilesAdmin().then(setAdminProfiles).catch(() => {});
    }
  }, [section, isAdmin]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateUserProfile(me.uid, { displayName, bio, photoUrl });
      onProfileUpdated({ displayName, bio, photoUrl });
      onToast('Profile updated', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update profile', 'error');
    }
  };

  const handleClaimUsername = async () => {
    try {
      const saved = await claimUsername(me.uid, me.username, usernameInput);
      onProfileUpdated({ username: saved });
      onToast(`Username @${saved} saved`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update username', 'error');
    }
  };

  const handlePrivacyChange = async (field: keyof PrivacySettings, value: VisibilityScope | boolean | number) => {
    if (!privacy) return;
    const next = { ...privacy, [field]: value };
    setPrivacy(next);
    try {
      await updatePrivacySettings(me.uid, { [field]: value } as Partial<PrivacySettings>);
      onToast('Privacy setting updated', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save privacy setting', 'error');
    }
  };

  const NAV_ITEMS: { id: SectionKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'account', label: 'Account', icon: User },
    { id: 'privacy', label: 'Privacy Center', icon: Shield },
    { id: 'security', label: 'Encryption & Keys', icon: Lock },
    { id: 'devices', label: 'Devices', icon: Laptop },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'storage', label: 'Data & Storage', icon: Database },
    { id: 'about', label: 'Help & About', icon: HelpCircle },
    ...(isAdmin ? [{ id: 'admin' as SectionKey, label: 'Admin Moderation', icon: ShieldAlert }] : []),
  ];

  return (
    <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden bg-[#F4F7FB] dark:bg-[#060D1A]">
      {/* Settings Sidebar */}
      <aside className="w-full md:w-64 shrink-0 bg-white dark:bg-[#0B1528] border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800/80 p-3 overflow-x-auto md:overflow-y-auto">
        <h1 className="hidden md:block font-display text-lg font-bold text-slate-900 dark:text-white px-3 pt-2 pb-3">
          Settings
        </h1>
        <nav className="flex md:flex-col gap-1">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                section === item.id
                  ? 'bg-blue-50 dark:bg-[#132440] text-[#2563EB] dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <item.icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          ))}
          <button
            onClick={() => signOut(auth)}
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 md:mt-4 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
        </nav>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-2xl mx-auto space-y-6">
          {section === 'account' && (
            <>
              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
                <div className="flex items-center gap-4">
                  <Avatar name={me.displayName} src={me.photoUrl} size="lg" online />
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">{me.displayName}</h2>
                    <button
                      onClick={() => { navigator.clipboard.writeText(me.kentexId); onToast(`Copied ${me.kentexId}`, 'success'); }}
                      className="inline-flex items-center gap-1.5 font-mono text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <span>{me.kentexId}</span>
                      <Copy className="w-3 h-3" />
                    </button>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {auth.currentUser?.email || 'No email linked'} · {auth.currentUser?.emailVerified ? 'Verified' : 'Unverified'}
                    </p>
                  </div>
                </div>

                {!auth.currentUser?.emailVerified && auth.currentUser?.email && (
                  <button
                    onClick={async () => {
                      await sendVerificationEmail().catch(() => {});
                      onToast('Verification email sent', 'info');
                    }}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-semibold"
                  >
                    <MailCheck className="w-4 h-4" />
                    Resend email verification
                  </button>
                )}

                <form onSubmit={handleSaveProfile} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Display name</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Bio</label>
                    <textarea
                      rows={2}
                      maxLength={280}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Profile photo URL (optional)</label>
                    <input
                      type="url"
                      value={photoUrl}
                      onChange={(e) => setPhotoUrl(e.target.value)}
                      placeholder="https://…"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold">
                    Save Profile
                  </button>
                </form>
              </div>

              {/* Unique Username */}
              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">Public Username</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Optional unique handle. Changing your username never affects your permanent KenTex ID (<span className="font-mono">{me.kentexId}</span>).
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                    placeholder="your_username"
                    maxLength={32}
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white"
                  />
                  <button onClick={handleClaimUsername} className="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">
                    Claim
                  </button>
                </div>
              </div>

              {/* Change Password */}
              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-3">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-500" /> Password
                </h3>
                <div className="flex gap-2">
                  <input
                    type="password"
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (min 6 chars)"
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                  />
                  <button
                    onClick={async () => {
                      if (newPassword.length < 6) { onToast('Use at least 6 characters', 'error'); return; }
                      try {
                        await changeAccountPassword(newPassword);
                        setNewPassword('');
                        onToast('Password updated', 'success');
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : 'Could not change password', 'error');
                      }
                    }}
                    className="px-4 py-2.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-white text-xs font-semibold"
                  >
                    Update
                  </button>
                </div>
              </div>

              {/* Account Deletion */}
              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-red-500/25 p-6 space-y-3">
                <h3 className="font-display text-sm font-bold text-red-600 dark:text-red-400">Delete Account</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Permanently removes your KenTex profile, private settings, and encryption key bundle.
                </p>
                {!confirmDelete ? (
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 text-xs font-semibold"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete my account
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        try {
                          await deleteCurrentAccount(me.uid);
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : 'Re-authenticate to delete account', 'error');
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
                    >
                      Confirm permanent delete
                    </button>
                    <button onClick={() => setConfirmDelete(false)} className="px-3 py-2 text-xs text-slate-500">
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {section === 'privacy' && privacy && (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Privacy Center</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Default settings minimize unnecessary exposure of your account metadata.
                </p>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {([
                  ['profilePhoto', 'Profile picture'],
                  ['phoneNumber', 'Phone number'],
                  ['lastSeen', 'Last seen'],
                  ['onlineStatus', 'Online status'],
                  ['whoCanContact', 'Who can contact me'],
                  ['whoCanAddGroups', 'Who can add me to groups'],
                  ['whoCanCall', 'Who can call me'],
                  ['whoCanViewStories', 'Who can view my stories'],
                ] as const).map(([key, label]) => (
                  <div key={key} className="py-3 flex items-center justify-between gap-4">
                    <span className="text-sm text-slate-800 dark:text-slate-200">{label}</span>
                    <select
                      value={privacy[key]}
                      onChange={(e) => handlePrivacyChange(key, e.target.value as VisibilityScope)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white"
                    >
                      <option value="everyone">Everyone</option>
                      <option value="contacts">Contacts</option>
                      <option value="nobody">Nobody</option>
                    </select>
                  </div>
                ))}

                <div className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm text-slate-800 dark:text-slate-200">Read receipts</p>
                    <p className="text-xs text-slate-500">Show double-check read status to peers.</p>
                  </div>
                  <button
                    onClick={() => handlePrivacyChange('readReceipts', !privacy.readReceipts)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 ${privacy.readReceipts ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'}`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white transition-transform ${privacy.readReceipts ? 'translate-x-5' : ''}`} />
                  </button>
                </div>

                <div className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm text-slate-800 dark:text-slate-200">Typing indicators</p>
                    <p className="text-xs text-slate-500">Let peers see when you are composing.</p>
                  </div>
                  <button
                    onClick={() => handlePrivacyChange('typingIndicators', !privacy.typingIndicators)}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 ${privacy.typingIndicators ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'}`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white transition-transform ${privacy.typingIndicators ? 'translate-x-5' : ''}`} />
                  </button>
                </div>

                <div className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm text-slate-800 dark:text-slate-200">Two-factor preference</p>
                    <p className="text-xs text-slate-500">Require extra sign-in verification flag on account.</p>
                  </div>
                  <button
                    onClick={async () => {
                      const nextVal = !(privAccount?.twoFactorEnabled);
                      await updatePrivateAccount(me.uid, { twoFactorEnabled: nextVal });
                      setPrivAccount((p) => (p ? { ...p, twoFactorEnabled: nextVal } : p));
                      onToast(`Two-factor preference ${nextVal ? 'enabled' : 'disabled'}`, 'info');
                    }}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 ${privAccount?.twoFactorEnabled ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'}`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white transition-transform ${privAccount?.twoFactorEnabled ? 'translate-x-5' : ''}`} />
                  </button>
                </div>
              </div>

              {blocked.length > 0 && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2 flex items-center gap-1.5">
                    <Ban className="w-3.5 h-3.5" /> Blocked & Restricted ({blocked.length})
                  </h3>
                  <div className="space-y-2">
                    {blocked.map((b) => (
                      <div key={b.blockedUid} className="flex items-center justify-between text-xs py-1">
                        <span className="text-slate-800 dark:text-slate-200">
                          {b.blockedDisplayName} <span className="font-mono text-slate-400">({b.blockedKentexId})</span>
                        </span>
                        <button
                          onClick={async () => {
                            await unblockUser(me.uid, b.blockedUid);
                            onToast('User unblocked', 'info');
                          }}
                          className="text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Unblock
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {section === 'security' && (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Encryption & Keys</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Direct one-to-one messages are encrypted on your device using Web Crypto API primitives before leaving the browser.
                </p>
              </div>
              <div className="p-4 rounded-xl bg-slate-100 dark:bg-[#111F38] border border-slate-200 dark:border-slate-700">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">Your Safety Number</p>
                <p className="font-mono text-sm tracking-widest text-slate-900 dark:text-blue-200 leading-relaxed break-words">
                  {me.safetyNumber}
                </p>
              </div>
              <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                <p><strong>Direct 1:1 Chats:</strong> ECDH P-256 key agreement → HKDF-SHA256 → AES-256-GCM (random 96-bit IV). Plaintext is never written to Firestore.</p>
                <p><strong>Private Key Storage:</strong> Stored locally in browser IndexedDB and wiped on account deletion.</p>
                <p><strong>Voice & Video Calls:</strong> Peer-to-peer WebRTC encrypted via DTLS-SRTP ({hasTurnServerConfigured() ? 'STUN + TURN relay configured' : 'STUN only — TURN relay recommended for strict NATs'}).</p>
                <p><strong>Group Chats:</strong> Groups with member key bundles use per-epoch AES-256-GCM keys wrapped via ECDH P-256 (with key rotation on membership changes). Legacy or incomplete groups are labeled TLS only. An independent cryptography audit is recommended before production use.</p>
              </div>
            </div>
          )}

          {section === 'devices' && (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Active Devices</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Revoke access from browsers or devices you no longer recognize.
                </p>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {devices.map((d) => (
                  <div key={d.deviceId} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                        <span>{d.deviceName}</span>
                        {d.revoked && <span className="text-[11px] text-red-500 font-medium">Revoked</span>}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 truncate">FP: {d.publicKeyFingerprint}</p>
                    </div>
                    {!d.revoked && (
                      <button
                        onClick={async () => {
                          await revokeDevice(d.deviceId);
                          onToast('Device session revoked', 'info');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 text-xs font-semibold shrink-0"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === 'notifications' && (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Notifications</h2>
              <div className="flex items-center justify-between py-2">
                <div>
                  <p className="text-sm text-slate-800 dark:text-slate-200">In-app notifications</p>
                  <p className="text-xs text-slate-500">Alert on messages, calls, and contact requests.</p>
                </div>
                <button
                  onClick={async () => {
                    const nextVal = !(privAccount?.notificationsEnabled ?? true);
                    await updatePrivateAccount(me.uid, { notificationsEnabled: nextVal });
                    setPrivAccount((p) => (p ? { ...p, notificationsEnabled: nextVal } : p));
                  }}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 ${(privAccount?.notificationsEnabled ?? true) ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'}`}
                >
                  <div className={`w-5 h-5 rounded-full bg-white transition-transform ${(privAccount?.notificationsEnabled ?? true) ? 'translate-x-5' : ''}`} />
                </button>
              </div>
              <div className="flex items-center justify-between py-2">
                <div>
                  <p className="text-sm text-slate-800 dark:text-slate-200">Hide message previews</p>
                  <p className="text-xs text-slate-500">Keep notification banners private by default.</p>
                </div>
                <button
                  onClick={async () => {
                    const nextVal = !(privAccount?.notificationPreviewHidden ?? true);
                    await updatePrivateAccount(me.uid, { notificationPreviewHidden: nextVal });
                    setPrivAccount((p) => (p ? { ...p, notificationPreviewHidden: nextVal } : p));
                  }}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 ${(privAccount?.notificationPreviewHidden ?? true) ? 'bg-[#2563EB]' : 'bg-slate-300 dark:bg-slate-700'}`}
                >
                  <div className={`w-5 h-5 rounded-full bg-white transition-transform ${(privAccount?.notificationPreviewHidden ?? true) ? 'translate-x-5' : ''}`} />
                </button>
              </div>
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">Web Push Notifications (FCM)</p>
                <p className="text-[11px] text-slate-500">
                  {isPushConfigured()
                    ? 'Register this browser to receive message, missed call, and security alerts without exposing private previews.'
                    : 'External setup required: set VITE_FIREBASE_VAPID_KEY and configure a server-side FCM sender trigger (see docs/INFRASTRUCTURE_SETUP.md).'}
                </p>
                <button
                  onClick={async () => {
                    const res = await registerWebPushToken(me.uid, privAccount?.notificationPreviewHidden ?? true);
                    if (res.status === 'registered') onToast('Push notifications enabled for this browser.', 'success');
                    else if (res.status === 'unconfigured') onToast('Push key (VITE_FIREBASE_VAPID_KEY) is not configured yet.', 'info');
                    else if (res.status === 'denied') onToast('Browser notification permission was denied.', 'error');
                    else onToast('Push notifications are not supported in this browser.', 'info');
                  }}
                  className="px-3.5 py-2 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-semibold"
                >
                  Enable Browser Push
                </button>
              </div>
            </div>
          )}

          {section === 'appearance' && (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Appearance</h2>
              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={() => theme !== 'dark' && onToggleTheme()}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    theme === 'dark' ? 'border-[#2563EB] bg-blue-500/10' : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Moon className="w-5 h-5 text-blue-500 mb-2" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Dark Navy</p>
                  <p className="text-xs text-slate-500">Signature KenTex look</p>
                </button>
                <button
                  onClick={() => theme !== 'light' && onToggleTheme()}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    theme === 'light' ? 'border-[#2563EB] bg-blue-500/10' : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <Sun className="w-5 h-5 text-blue-500 mb-2" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">Light Slate</p>
                  <p className="text-xs text-slate-500">Crisp daylight contrast</p>
                </button>
              </div>
            </div>
          )}

          {section === 'storage' && (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">Data & Storage</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Inline attachments (images, voice notes, files) are limited to 450 KB per message for fast synced delivery. Local encryption keys reside inside your browser IndexedDB (<span className="font-mono">kentex_keystore_v1</span>).
              </p>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Globe className="w-4 h-4" />
                <span>Language: English (default)</span>
              </div>
            </div>
          )}

          {section === 'about' && (
            <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6 space-y-3">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">About KenTex</h2>
              <p className="text-sm text-slate-700 dark:text-slate-200">
                Private Communication. Seamless Connection.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                KenTex combines permanent unique user IDs, device-side end-to-end encrypted direct messaging, real-time WebRTC calling, group conversations, 24-hour expiring stories, and comprehensive privacy controls in a fast, modern interface.
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Infrastructure notes: Direct WebRTC calls use STUN servers (adding a dedicated TURN relay is recommended for restrictive corporate/mobile NATs). Email/Password sign-in requires enabling the provider in Firebase Console Authentication settings.
              </p>
            </div>
          )}

          {section === 'admin' && isAdmin && (
            <div className="space-y-5">
              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-1">
                  Moderation Reports ({adminReports.length})
                </h2>
                <p className="text-xs text-slate-500 mb-4">
                  Admins cannot view decrypted E2EE message contents.
                </p>
                {adminReports.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4">No reports submitted.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {adminReports.map((r) => (
                      <div key={r.reportId} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white capitalize">
                            {r.targetType} · <span className="font-mono">{r.targetId}</span>
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">{r.reason}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={async () => {
                              await updateReportStatusAdmin(r.reportId, 'resolved');
                              setAdminReports((prev) => prev.map((x) => (x.reportId === r.reportId ? { ...x, status: 'resolved' } : x)));
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 text-[11px] font-semibold"
                          >
                            <Check className="w-3 h-3" /> Resolve
                          </button>
                          <button
                            onClick={async () => {
                              await updateReportStatusAdmin(r.reportId, 'dismissed');
                              setAdminReports((prev) => prev.map((x) => (x.reportId === r.reportId ? { ...x, status: 'dismissed' } : x)));
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-6">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-3">
                  Registered Accounts ({adminProfiles.length})
                </h2>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                  {adminProfiles.map((p) => (
                    <div key={p.uid} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{p.displayName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{p.kentexId} {p.suspended ? '· Suspended' : ''}</p>
                      </div>
                      {p.uid !== me.uid && (
                        <button
                          onClick={async () => {
                            await toggleSuspendUserAdmin(p.uid, !p.suspended);
                            setAdminProfiles((prev) => prev.map((x) => (x.uid === p.uid ? { ...x, suspended: !p.suspended } : x)));
                          }}
                          className="px-3 py-1 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 text-xs font-semibold shrink-0"
                        >
                          {p.suspended ? 'Unsuspend' : 'Suspend'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
