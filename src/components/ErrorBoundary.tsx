import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportClientError } from '../services/errorReporter';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    void reportClientError({
      error,
      context: 'React ErrorBoundary',
      source: 'boundary',
      extraStack: info.componentStack,
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4">
          <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              An error occurred
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              Something went wrong while loading this page. The issue has been recorded for review.
              Please reload and try again.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors cursor-pointer"
            >
              Reload QuickClip
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
