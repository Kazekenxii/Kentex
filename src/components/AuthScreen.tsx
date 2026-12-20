import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { Lock, Fingerprint, Shield, Eye, EyeOff, ArrowRight, Loader2, Sun, Moon } from 'lucide-react';
import { auth, formatAuthError, googleProvider } from '../lib/firebase';
import { sendPasswordReset } from '../lib/services';
import { BrandLogo } from './BrandLogo';

interface AuthScreenProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

type AuthMode = 'login' | 'register' | 'reset';

export const AuthScreen: React.FC<AuthScreenProps> = ({ theme, onToggleTheme }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const handleGoogleSignIn = async () => {
    setError('');
    setInfo('');
    setBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (mode === 'reset') {
        await sendPasswordReset(email);
        setInfo('Password reset link sent. Check your inbox and follow the instructions.');
        setMode('login');
      } else if (mode === 'register') {
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters.');
        }
        if (name.trim()) {
          try {
            sessionStorage.setItem('kentex_pending_display_name', name.trim().slice(0, 80));
          } catch {
            // Ignore storage unavailability
          }
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim().slice(0, 80) });
        }
        await sendEmailVerification(cred.user).catch(() => {});
        setInfo('Account created! A verification email has been sent.');
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#F4F7FB] dark:bg-[#060D1A] flex flex-col lg:flex-row">
      {/* Left Brand Showcase */}
      <div className="relative lg:w-[54%] min-h-[300px] lg:min-h-screen overflow-hidden flex flex-col justify-between p-8 lg:p-14 bg-[#071122] text-white">
        <img
          src="/src/assets/images/kentex_auth_backdrop_1797777905568.jpg"
          alt="KenTex architectural dark glass environment"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-65"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#050B16] via-[#071122]/75 to-[#071122]/45" />

        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={36} />
            <span className="font-display text-xl font-bold tracking-tight text-white">KenTex</span>
          </div>
          <button
            onClick={onToggleTheme}
            className="w-10 h-10 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 flex items-center justify-center text-white transition-colors"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="relative z-10 my-10 lg:my-0 max-w-xl">
          <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight leading-[1.1] text-white mb-5 [text-wrap:balance]">
            Private Communication.
            <br />
            Seamless Connection.
          </h1>
          <p className="text-base text-slate-300 leading-relaxed max-w-lg mb-8">
            Every account receives a permanent, cryptographically unique KenTex ID. Communicate across
            end-to-end encrypted direct chats, WebRTC voice and video calls, groups, and 24-hour stories.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-white/15">
            <div>
              <div className="flex items-center gap-2 text-blue-300 mb-1.5">
                <Fingerprint className="w-4 h-4" />
                <span className="font-display text-sm font-semibold text-white">Unique IDs</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Permanent <span className="font-mono text-slate-200">KTX-XXXXXXXX</span> identity without exposing your email.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-blue-300 mb-1.5">
                <Lock className="w-4 h-4" />
                <span className="font-display text-sm font-semibold text-white">Device-Side E2EE</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                ECDH P-256 key agreement with AES-256-GCM encryption on your device.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-blue-300 mb-1.5">
                <Shield className="w-4 h-4" />
                <span className="font-display text-sm font-semibold text-white">Privacy First</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Granular visibility controls, disappearing timers, and session revocation.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-3 text-xs text-slate-400">
          <span>KenTex Messaging Platform</span>
          <span aria-hidden="true">·</span>
          <span>Encrypted Direct Transport</span>
        </div>
      </div>

      {/* Right Auth Form */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md ktx-animate-in">
          <div className="mb-8">
            <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white mb-1.5">
              {mode === 'login'
                ? 'Sign in to KenTex'
                : mode === 'register'
                ? 'Create your KenTex ID'
                : 'Reset your password'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {mode === 'login'
                ? 'Access your encrypted conversations and synced devices.'
                : mode === 'register'
                ? 'A permanent unique KenTex ID is generated automatically upon sign-up.'
                : 'We will email you a secure link to reset your password.'}
            </p>
          </div>

          {error && (
            <div className="mb-5 p-3.5 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-700 dark:text-red-300 leading-relaxed">
              {error}
            </div>
          )}

          {info && (
            <div className="mb-5 p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-700 dark:text-blue-300 leading-relaxed">
              {info}
            </div>
          )}

          {/* Primary Google Sign-In */}
          <button
            type="button"
            disabled={busy}
            onClick={handleGoogleSignIn}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl bg-white dark:bg-[#0D1A30] border border-slate-200 dark:border-slate-700/70 hover:bg-slate-50 dark:hover:bg-[#132440] text-slate-900 dark:text-white font-medium text-sm transition-colors disabled:opacity-60"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
              />
              <path
                fill="#34A853"
                d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
              />
              <path
                fill="#EA4335"
                d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
              />
            </svg>
            Continue with Google
          </button>

          <div className="relative my-6 flex items-center">
            <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
            <span className="px-3 text-xs text-slate-500 dark:text-slate-400">or with email</span>
            <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
          </div>

          {/* Segmented Login / Register Switch */}
          {mode !== 'reset' && (
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800/80 mb-5">
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); setInfo(''); }}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'login'
                    ? 'bg-white dark:bg-[#172846] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setError(''); setInfo(''); }}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#172846] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          <form onSubmit={handleEmailSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Display name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-700/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2F7CF6]/40 focus:border-[#2F7CF6]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Email address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-700/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2F7CF6]/40 focus:border-[#2F7CF6]"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => { setMode('reset'); setError(''); setInfo(''); }}
                      className="text-xs text-[#2563EB] dark:text-blue-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-700/80 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2F7CF6]/40 focus:border-[#2F7CF6]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] dark:bg-[#2F7CF6] dark:hover:bg-[#4B8FFF] text-white font-semibold text-sm transition-colors disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>
                    {mode === 'login'
                      ? 'Sign In'
                      : mode === 'register'
                      ? 'Create Account'
                      : 'Send Reset Link'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full text-center text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 py-1"
              >
                Back to sign in
              </button>
            )}
          </form>

          <p className="mt-6 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Private encryption keys are generated inside your browser and stored in local IndexedDB.
            Public key bundles allow peers to establish encrypted direct sessions.
          </p>
        </div>
      </div>
    </div>
  );
};
