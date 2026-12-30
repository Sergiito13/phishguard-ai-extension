import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { runProtectionLab } from '../../../lib/diagnostics/protectionLab';
import './ProtectionCenter.css';

export function ProtectionLab({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const running = useRef<AbortController | null>(null);
  const [state, setState] = useState<
    Awaited<ReturnType<typeof runProtectionLab>> | 'running' | 'failed'
  >();
  const busy = state === 'running';
  const result = typeof state === 'object' ? state : undefined;
  useEffect(() => () => running.current?.abort(), []);
  async function run() {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setState('running');
    try {
      const checks = await runProtectionLab(controller.signal);
      if (!controller.signal.aborted) setState(checks);
    } catch {
      if (!controller.signal.aborted) setState('failed');
    } finally {
      running.current = null;
    }
  }
  return (
    <section className="protection" aria-label={t('lab.title')}>
      <div className="protection__heading">
        <button type="button" className="protection__button" onClick={onBack}>
          {t('settings.back')}
        </button>
        <button
          type="button"
          className="protection__button"
          disabled={busy}
          onClick={() => void run()}
        >
          {t(busy ? 'diagnostic.checking' : 'lab.run')}
        </button>
      </div>
      <h2>{t('lab.title')}</h2>
      <p className="protection__muted">{t('lab.description')}</p>
      <article className="protection__card" role="status" aria-live="polite">
        {state === 'failed' && <p>{t('lab.failed')}</p>}
        <dl className="diagnostic-rows">
          {(['permission', 'exclusion', 'private', 'link', 'service'] as const).map((id) => (
            <div key={id}>
              <dt>{t('lab.' + id)}</dt>
              <dd>
                {t(
                  result ? (result[id] ? 'lab.pass' : 'lab.failed') : 'diagnostic.model.notChecked',
                )}
              </dd>
            </div>
          ))}
        </dl>
      </article>
      <p className="protection__muted">{t('lab.note')}</p>
    </section>
  );
}
