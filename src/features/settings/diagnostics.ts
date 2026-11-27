import type { DiagnosticReport } from '../../platform/contracts.ts';

interface DiagnosticIssue {
  id: 'config' | 'core' | 'networks' | 'tun';
  errorCode: string | null;
}

type IncompleteCheck = 'networks' | 'tun' | 'logs';

export type DiagnosticSummary =
  | { summary: 'issues'; issues: DiagnosticIssue[] }
  | { summary: 'incomplete'; check: IncompleteCheck | null }
  | { summary: 'pending' | 'healthy' | 'idle' };

// Interpret only local facts. Historical errors and running processes do not
// establish current peer reachability.
export function summarizeDiagnostics(report: DiagnosticReport): DiagnosticSummary {
  const nonTransitioning = report.networks.filter(
    (network) => network.state !== 'starting' && network.state !== 'stopping',
  );
  const transitioning = nonTransitioning.length !== report.networks.length;
  const running = report.networks.filter((network) => network.state === 'running');
  const coreStarting = report.coreState === 'starting';
  const issues: DiagnosticIssue[] = [];

  if (!report.configurationReadable || !report.preferencesReadable) {
    issues.push({ id: 'config', errorCode: null });
  }
  if (!coreStarting && (report.coreState === 'failed' || report.coreError)) {
    issues.push({ id: 'core', errorCode: report.coreError });
  }
  if (!report.snapshotError) {
    const networkFailures = nonTransitioning.filter(
      (network) => network.state === 'failed' || network.error,
    );
    if (networkFailures.length > 0) {
      issues.push({
        id: 'networks',
        errorCode: networkFailures.find((network) => network.error)?.error ?? null,
      });
    }
    if (
      running.some(
        (network) => network.interfaceExpected === true && network.interfacePresent === false,
      )
    ) {
      issues.push({ id: 'tun', errorCode: null });
    }
  }
  if (issues.length > 0) return { summary: 'issues', issues };

  // An unavailable snapshot leaves both the network and interface checks unresolved.
  if (report.snapshotError) return { summary: 'incomplete', check: null };

  const incomplete: IncompleteCheck[] = [];
  if (
    !transitioning &&
    nonTransitioning.some((network) => network.state !== 'running' && network.state !== 'stopped')
  ) {
    incomplete.push('networks');
  }
  if (
    running.some(
      (network) =>
        network.interfaceExpected === null ||
        (network.interfaceExpected === true && network.interfacePresent === null),
    )
  ) {
    incomplete.push('tun');
  }
  if (!report.processLogsReadable) incomplete.push('logs');
  if (incomplete.length > 0) {
    return { summary: 'incomplete', check: incomplete.length === 1 ? incomplete[0] : null };
  }

  if (coreStarting || transitioning) return { summary: 'pending' };
  return { summary: running.length ? 'healthy' : 'idle' };
}
