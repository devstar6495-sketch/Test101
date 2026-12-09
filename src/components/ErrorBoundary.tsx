import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  detail: string | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      detail: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = 'An unexpected application error occurred while rendering this view.';
    let detail: string | null = error.message || null;

    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string | null;
      };
      if (parsed && typeof parsed.error === 'string' && parsed.operationType) {
        if (parsed.error.toLowerCase().includes('permission')) {
          message =
            'You do not have permission to complete this cloud workspace operation. Please verify you are signed in with the owning account.';
        } else {
          message = 'Unable to synchronise with the cloud assurance database.';
        }
        detail = `${parsed.operationType.toUpperCase()} ${parsed.path ?? ''}`.trim();
      }
    } catch {
      // Plain error string
    }

    return { hasError: true, message, detail };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('ErrorBoundary caught error:', error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '', detail: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f3f2f1] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-[#E2E6EC] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#d4351c] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h1 className="text-base font-bold text-[#0b0c0c]">
                  Workspace Recovery Required
                </h1>
                <p className="mt-1.5 text-sm text-[#475569] leading-relaxed">
                  {this.state.message}
                </p>
                {this.state.detail && (
                  <p className="mt-2 font-mono text-xs text-[#64748B] bg-[#f3f2f1] border border-[#E2E6EC] px-2.5 py-1.5 break-all">
                    {this.state.detail}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E6EC]">
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1d70b8] hover:bg-[#003078] transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Return to Portal
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
