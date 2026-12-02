import { Component, type ReactNode } from 'react';
import { FallbackWidget } from './FallbackWidget';

interface Props {
  widgetId: string;
  children: ReactNode;
}

/**
 * Second safety net. Validation stops bad DATA; this stops a BUG in a widget from blanking the
 * whole page (React unmounts the entire tree on an uncaught render error).
 * Error boundaries must be class components: React has no hook for getDerivedStateFromError.
 */
export class WidgetErrorBoundary extends Component<Props, { error: string | null }> {
  override state = { error: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: unknown) {
    console.error(`widget ${this.props.widgetId} crashed`, error);
  }

  override render() {
    if (this.state.error !== null) {
      return <FallbackWidget title={`${this.props.widgetId}: crashed`} detail={this.state.error} />;
    }
    return this.props.children;
  }
}
