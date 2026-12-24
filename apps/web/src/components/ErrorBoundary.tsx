import { Component, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Last-resort guard so a render crash never leaves a blank/stuck panel. */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-full flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-red-500/30 bg-[#0C1018] p-5 space-y-3">
            <h2 className="font-display text-base font-semibold text-white">
              Something went wrong
            </h2>
            <p className="text-xs text-slate-400">
              The VYNTHERYX interface hit an unexpected error. Your data and the
              automation are unaffected.
            </p>
            <p className="text-[11px] font-mono text-red-300 break-words">
              {this.state.error.message}
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl border border-slate-700 text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Reload page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
