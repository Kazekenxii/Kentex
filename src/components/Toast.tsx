import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import type { ToastMessage } from '../lib/types';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-20 md:bottom-6 right-4 z-[90] flex flex-col gap-2 max-w-sm w-full pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto ktx-animate-in flex items-start gap-2.5 px-4 py-3 rounded-xl border text-sm shadow-lg ${
            toast.tone === 'success'
              ? 'bg-white dark:bg-[#0F1E36] border-emerald-500/30 text-slate-900 dark:text-slate-100'
              : toast.tone === 'error'
              ? 'bg-white dark:bg-[#0F1E36] border-red-500/35 text-slate-900 dark:text-slate-100'
              : 'bg-white dark:bg-[#0F1E36] border-slate-200 dark:border-slate-700/70 text-slate-900 dark:text-slate-100'
          }`}
        >
          {toast.tone === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />}
          {toast.tone === 'error' && <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />}
          {toast.tone === 'info' && <Info className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />}
          <span className="flex-1 leading-snug">{toast.text}</span>
          <button
            onClick={() => onDismiss(toast.id)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
