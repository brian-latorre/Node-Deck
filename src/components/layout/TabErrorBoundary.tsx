import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface TabErrorBoundaryProps {
  moduleName: string;
  children: ReactNode;
}

interface TabErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class TabErrorBoundary extends Component<
  TabErrorBoundaryProps,
  TabErrorBoundaryState
> {
  constructor(props: TabErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): TabErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Error inesperado de renderizado.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      `[NodeDeck] Error en módulo "${this.props.moduleName}":`,
      error,
      info.componentStack
    );
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="rounded-xl border border-[var(--nd-border-strong)] bg-[var(--nd-surface)] p-6 flex flex-col items-start gap-3 max-w-lg"
      >
        <div className="flex items-center gap-2 text-[var(--nd-err)]">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <h3 className="text-sm font-semibold text-[var(--nd-fg)]">
            Error en este módulo ({this.props.moduleName})
          </h3>
        </div>
        <p className="text-xs font-mono text-[var(--nd-fg-muted)] break-words w-full">
          {this.state.errorMessage}
        </p>
        <button
          type="button"
          onClick={this.handleRetry}
          className="h-8 px-3 rounded-lg border border-[var(--nd-border-strong)] bg-[var(--nd-bg)] text-xs font-semibold text-[var(--nd-fg)] hover:bg-[var(--nd-surface-muted)] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reintentar</span>
        </button>
      </div>
    );
  }
}
