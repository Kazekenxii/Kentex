import React from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('KenTex boundary caught error:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F7FB] dark:bg-[#060D1A] p-6">
        <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-white mb-2">
            Something interrupted KenTex
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 break-words">
            {this.state.message.length > 180
              ? this.state.message.slice(0, 180) + '…'
              : this.state.message}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Reload KenTex
          </button>
        </div>
      </div>
    );
  }
}
