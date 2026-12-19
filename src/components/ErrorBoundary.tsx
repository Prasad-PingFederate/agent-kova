import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
  resetKey?: string | number;
  compact?: boolean;
  viewLabel?: string;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected application error occurred.',
    };
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Kova ErrorBoundary caught:', error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      const heading = this.props.viewLabel
        ? `${this.props.viewLabel} Interrupted`
        : 'Workspace Interrupted';

      return (
        <div
          role="alert"
          className={
            this.props.compact
              ? 'h-full w-full flex items-center justify-center bg-[#FAFAFA] dark:bg-[#111114] p-6'
              : 'min-h-screen flex items-center justify-center bg-[#FAFAFA] dark:bg-[#111114] p-6'
          }
        >
          <div className="max-w-lg w-full bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-8">
            <div className="flex items-center gap-3 mb-4 text-red-600 dark:text-red-400">
              <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                {heading}
              </h1>
            </div>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6 leading-relaxed break-words">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              {this.props.compact ? 'Retry View' : 'Reload Workspace'}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
