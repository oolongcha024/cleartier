import type { ConfigurationStorage } from '../src/features/networks/persistence.ts';
import {
  runtimeFailure,
  type AutoConnectStatus,
  type NetworkRuntime,
  type RuntimeFailure,
  type RuntimeFrame,
  type RuntimeSnapshot,
} from '../src/features/networks/runtime.ts';

export function stoppedMockNetwork(id: string, revision = 0): RuntimeSnapshot {
  return {
    id,
    revision,
    state: 'stopped',
    runningConfig: null,
    recoveryConfig: null,
    recovery: null,
    telemetry: null,
    deviceName: '',
    virtualIp: null,
    peerCount: 0,
    directPeerCount: 0,
    error: null,
  };
}

type MockRuntime = Omit<NetworkRuntime, 'snapshot' | 'dismissAutoConnectNotice'> & {
  snapshot(): Promise<RuntimeFrame>;
};

function canStart(frame: RuntimeFrame, id: string) {
  const current = frame.networks.find((snapshot) => snapshot.id === id);
  return (
    !current ||
    (!current.runningConfig &&
      !current.recoveryConfig &&
      ['stopped', 'failed'].includes(current.state))
  );
}

// Simulates one application launch across all views of this adapter.
export function withMockAutoConnect(
  runtime: MockRuntime,
  storage: ConfigurationStorage,
): NetworkRuntime {
  let startup: Promise<void> | undefined;
  let autoConnect: AutoConnectStatus = 'idle';
  let manual: Set<string> | undefined = new Set();
  const failures = new Map<string, RuntimeFailure>();

  const connectAtLaunch = async (ids: string[]): Promise<'idle' | 'cancelled'> => {
    for (const id of ids) {
      const document = await storage.load();
      const network = document.networks.find((record) => record.id === id);
      if (!network?.client.autoConnect || manual?.has(id)) continue;

      const frame = await runtime.snapshot();
      if (frame.health !== 'ready') break;
      if (manual?.has(id) || !canStart(frame, id)) continue;

      try {
        await runtime.start(id, network.config);
      } catch (error) {
        const failure = runtimeFailure(error);
        if (!manual?.has(id)) failures.set(id, failure);
        if (failure.code === 'elevation_cancelled') return 'cancelled';
      }
    }
    return 'idle';
  };

  const finishStartup = (status: 'idle' | 'cancelled') => {
    autoConnect = status;
    manual = undefined;
  };
  const prepareStartup = async (frame: RuntimeFrame) => {
    const initial = await storage.load();
    const ids = initial.networks
      .filter(({ id, client }) => client.autoConnect && canStart(frame, id))
      .map(({ id }) => id);
    if (!ids.length) {
      finishStartup('idle');
      return;
    }
    autoConnect = 'connecting';
    void connectAtLaunch(ids).then(finishStartup, () => finishStartup('idle'));
  };

  const recordManualOperation = (id: string) => {
    manual?.add(id);
    failures.delete(id);
  };

  return {
    snapshot: async () => {
      const frame = await runtime.snapshot();
      if (frame.health === 'ready')
        await (startup ??= prepareStartup(frame).catch(() => finishStartup('idle')));
      if (!failures.size) return { ...frame, autoConnect };
      const networks = new Map(frame.networks.map((network) => [network.id, network]));
      for (const [id, failure] of failures) {
        const network = networks.get(id) ?? stoppedMockNetwork(id);
        networks.set(id, { ...network, error: network.error ?? failure });
      }
      return { ...frame, networks: [...networks.values()], autoConnect };
    },
    dismissAutoConnectNotice: async () => {
      if (autoConnect === 'cancelled') autoConnect = 'idle';
    },
    start: (id, config) => {
      recordManualOperation(id);
      return runtime.start(id, config);
    },
    restart: (id, config) => {
      recordManualOperation(id);
      return runtime.restart(id, config);
    },
    stop: (id) => {
      recordManualOperation(id);
      return runtime.stop(id);
    },
    confirmQuiescent: (id) => {
      recordManualOperation(id);
      return runtime.confirmQuiescent(id);
    },
  };
}
