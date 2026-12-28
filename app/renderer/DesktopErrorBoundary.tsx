import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Desktop-focused React Error Boundary providing graceful recovery if an
 * unexpected rendering or WebGL error occurs without losing local project data.
 */
export class DesktopErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is already contained and surfaced safely in fallback UI.
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="flex h-screen w-screen items-center justify-center bg-[var(--hud-paper-bottom)] p-6 text-[var(--hud-ink)]"
      >
        <div className="hud-paper-sheet w-full max-w-[28rem] rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[var(--hud-red-ink)]" aria-hidden="true" />
            <div>
              <h1 className="font-hud-heading text-[20px] tracking-[0.06em] text-[var(--hud-ink)]">
                BeBoard Needs to Reload
              </h1>
              <p className="mt-1.5 font-hud-data text-sm font-semibold text-[var(--hud-ink-soft)]">
                Your saved projects remain safe on disk. Reload the window to resume cleanly.
              </p>
              <p className="mt-2 rounded-[4px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-surface-recessed)]/50 px-2.5 py-1.5 font-mono text-[11px] text-[var(--hud-ink-soft)]">
                {this.state.message}
              </p>
            </div>
          </div>
          <div className="mt-5 flex justify-end border-t border-dashed border-[var(--hud-paper-border)]/50 pt-4">
            <button
              type="button"
              onClick={this.handleReload}
              className="flex min-h-[38px] items-center gap-1.5 rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-4 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333]"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reload BeBoard</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
