import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Icon } from '../../components/ui';
import { readDiagnostics } from '../../platform/desktop';
import { summarizeDiagnostics, type DiagnosticSummary } from './diagnostics';

const summaryIcons = {
  healthy: 'check_circle',
  issues: 'error',
  incomplete: 'help',
  idle: 'info',
  pending: 'schedule',
  checking: 'progress_activity',
  failed: 'assignment_late',
};
type DiagnosticCheckState = DiagnosticSummary | { summary: 'checking' | 'failed' };

export function DiagnosticSettings() {
  const { t } = useTranslation();
  const [checkState, setCheckState] = useState<DiagnosticCheckState>({ summary: 'checking' });
  const { summary } = checkState;
  const checking = summary === 'checking';
  const issues = summary === 'issues' ? checkState.issues : [];
  const incomplete = summary === 'incomplete' ? checkState.check : null;
  const summaryTitle = incomplete
    ? t(`desktop.diagnosticIncomplete.${incomplete}`)
    : t(`desktop.diagnosticSummary.${summary}`, { count: issues.length });

  useEffect(() => {
    if (!checking) return;
    let disposed = false;
    void readDiagnostics()
      .then((report) => {
        if (!disposed) setCheckState(summarizeDiagnostics(report));
      })
      .catch(() => {
        if (!disposed) setCheckState({ summary: 'failed' });
      });
    return () => {
      disposed = true;
    };
  }, [checking]);

  return (
    <section className="card settings-card diagnostic-card">
      <div className="diagnostic-heading">
        <h2>{t('desktop.diagnostics')}</h2>
        <Button
          variant="text"
          icon="refresh"
          disabled={checking}
          onClick={() => setCheckState({ summary: 'checking' })}
        >
          {t(summary === 'failed' ? 'desktop.retryDiagnostics' : 'desktop.recheck')}
        </Button>
      </div>
      <div className="diagnostic-summary" data-state={summary} role="status" aria-atomic="true">
        <span className="diagnostic-summary-mark">
          <Icon
            name={summaryIcons[summary]}
            className={summary === 'checking' ? 'is-spinning' : ''}
          />
        </span>
        <p className="diagnostic-summary-title">{summaryTitle}</p>
      </div>
      {issues.length > 0 && (
        <ul className="diagnostic-problems" role="list">
          {issues.map(({ id, errorCode }) => {
            const fallback = t(`desktop.diagnosticAdvice.${id}.error`);
            return (
              <li key={id}>
                <p className="diagnostic-problem-title">{t(`desktop.diagnosticLabels.${id}`)}</p>
                <p className="diagnostic-detail">
                  {errorCode
                    ? t(`connection.errors.${errorCode}`, { defaultValue: fallback })
                    : fallback}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
