import { Component, Suspense, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import './DeferredView.css';

interface BoundaryProps {
  children: ReactNode;
  fallback: ReactNode;
}

class ViewErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function DeferredView({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  const { t } = useTranslation();

  return (
    <ViewErrorBoundary
      fallback={
        <section className="deferred-view">
          <p role="alert">{t('popup.viewLoadError')}</p>
          <button type="button" className="scan-button" onClick={onBack}>
            {t('settings.back')}
          </button>
        </section>
      }
    >
      <Suspense
        fallback={
          <section className="deferred-view" role="status" aria-busy="true">
            {t('popup.loadingView')}
          </section>
        }
      >
        {children}
      </Suspense>
    </ViewErrorBoundary>
  );
}
