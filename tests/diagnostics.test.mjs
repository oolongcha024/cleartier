import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeDiagnostics } from '../src/features/settings/diagnostics.ts';

function report() {
  return {
    configurationReadable: true,
    preferencesReadable: true,
    processLogsReadable: true,
    coreState: 'ready',
    coreError: null,
    snapshotError: null,
    networks: [{ state: 'running', error: null, interfaceExpected: true, interfacePresent: true }],
    recentErrors: [{ time: 1, code: 'core_exited' }],
  };
}
test('historical failures and absent peers do not make a healthy local runtime fail', () => {
  const value = report();
  value.networks[0].peerCount = 0;
  assert.deepEqual(summarizeDiagnostics(value), { summary: 'healthy' });
});

test('an intentionally stopped client is idle, including configured but stopped networks', () => {
  const value = report();
  value.coreState = 'stopped';
  value.networks[0] = { state: 'stopped', error: null };
  assert.deepEqual(summarizeDiagnostics(value), { summary: 'idle' });
  value.networks = [];
  assert.equal(summarizeDiagnostics(value).summary, 'idle');
});

test('an unknown interface probe is incomplete, while a missing required interface is an error', () => {
  const value = report();
  value.networks[0].interfacePresent = null;
  assert.deepEqual(summarizeDiagnostics(value), { summary: 'incomplete', check: 'tun' });
  value.networks[0].interfacePresent = false;
  assert.deepEqual(summarizeDiagnostics(value), {
    summary: 'issues',
    issues: [{ id: 'tun', errorCode: null }],
  });
});

test('TUN-disabled networks require no interface; unknown requirements stay unknown', () => {
  const value = report();
  value.networks[0].interfaceExpected = false;
  value.networks[0].interfacePresent = null;
  assert.equal(summarizeDiagnostics(value).summary, 'healthy');
  value.networks[0].interfaceExpected = null;
  assert.deepEqual(summarizeDiagnostics(value), { summary: 'incomplete', check: 'tun' });
});

test('a confirmed missing interface is still actionable when another interface is unknown', () => {
  const value = report();
  value.networks[0].interfacePresent = null;
  value.networks.push({ ...value.networks[0], interfacePresent: false });
  assert.deepEqual(summarizeDiagnostics(value), {
    summary: 'issues',
    issues: [{ id: 'tun', errorCode: null }],
  });
});

test('unavailable snapshots cannot be interpreted as no networks or no required interfaces', () => {
  const value = report();
  value.networks = [];
  value.snapshotError = 'request_timeout';
  assert.deepEqual(summarizeDiagnostics(value), { summary: 'incomplete', check: null });
});

test('starting and stopping are transitional; independent config failures remain actionable', () => {
  for (const state of ['starting', 'stopping']) {
    const value = report();
    value.networks[0] = { state, error: 'core_exited' };
    value.coreState = 'starting';
    assert.deepEqual(summarizeDiagnostics(value), { summary: 'pending' });
    value.configurationReadable = false;
    assert.deepEqual(summarizeDiagnostics(value), {
      summary: 'issues',
      issues: [{ id: 'config', errorCode: null }],
    });
  }
});

test('network advice uses the code from a confirmed failure during another network transition', () => {
  const value = report();
  value.networks = [
    { state: 'starting', error: 'core_exited' },
    { state: 'stopping', error: 'operation_failed' },
    { state: 'failed', error: 'instance_failed' },
  ];
  assert.deepEqual(summarizeDiagnostics(value), {
    summary: 'issues',
    issues: [{ id: 'networks', errorCode: 'instance_failed' }],
  });
});

test('partial logs do not claim the runtime failed; failed states need no error code', () => {
  const value = report();
  value.processLogsReadable = false;
  assert.deepEqual(summarizeDiagnostics(value), { summary: 'incomplete', check: 'logs' });
  value.coreState = 'failed';
  value.networks[0] = { state: 'failed', error: null };
  assert.deepEqual(summarizeDiagnostics(value), {
    summary: 'issues',
    issues: [
      { id: 'core', errorCode: null },
      { id: 'networks', errorCode: null },
    ],
  });
});
