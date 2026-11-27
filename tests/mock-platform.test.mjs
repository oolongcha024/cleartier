import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMockPlatform } from '../dev/mock-platform.ts';
import { scenarios, scenariosForPage } from '../dev/scenarios/index.ts';
import { createUpdateStore } from '../src/features/updates/update-store.ts';
import { createNetworkStore } from '../src/features/networks/network-store.ts';
import { summarizeDiagnostics } from '../src/features/settings/diagnostics.ts';

test('development scene choices follow the current page', () => {
  const expectedGroups = {
    '/': ['综合', '网络'],
    '/networks': ['综合', '网络'],
    '/settings': ['综合', '诊断', '桌面'],
    '/settings/about': ['综合', '软件更新'],
    '/settings/about/': ['综合', '软件更新'],
  };
  for (const [pathname, groups] of Object.entries(expectedGroups)) {
    const choices = scenariosForPage(pathname);
    assert.ok(
      choices.some((scene) => scene.id === 'default'),
      pathname,
    );
    assert.deepEqual([...new Set(choices.map((scene) => scene.group))], groups, pathname);
  }

  const dashboardIds = scenariosForPage('/').map((scene) => scene.id);
  const networkIds = scenariosForPage('/networks').map((scene) => scene.id);
  assert.ok(dashboardIds.includes('networks.no-peers'));
  assert.ok(networkIds.includes('networks.empty'));
  assert.deepEqual(
    networkIds,
    dashboardIds.filter((id) => id !== 'networks.no-peers'),
  );
});

test('the pending diagnostics scene is selectable and reports a transition', async () => {
  const scene = scenariosForPage('/settings').find((option) => option.id === 'diagnostics.pending');
  assert.ok(scene);
  const environment = await createMockPlatform(scene.id);
  try {
    const report = await environment.platform.desktop.readDiagnostics();
    assert.equal(summarizeDiagnostics(report).summary, 'pending');
  } finally {
    environment.dispose();
  }
});

test('the multiple-issues diagnostics scene reports two confirmed problems', async () => {
  const scene = scenariosForPage('/settings').find(
    (option) => option.id === 'diagnostics.multiple-issues',
  );
  assert.ok(scene);
  const environment = await createMockPlatform(scene.id);
  try {
    const report = await environment.platform.desktop.readDiagnostics();
    const result = summarizeDiagnostics(report);
    assert.equal(result.summary, 'issues');
    assert.equal(result.issues.length, 2);
  } finally {
    environment.dispose();
  }
});

for (const scene of scenarios) {
  test(`development scene ${scene.id} supplies valid contracts`, async () => {
    const environment = await createMockPlatform(scene.id);
    try {
      const { platform } = environment;
      const document = await platform.networks.storage.load();
      const update = await platform.updates.read();
      assert.ok(Number.isFinite(update.revision));
      assert.ok(['installed', 'portable', 'unsupported'].includes(update.distribution));
      assert.equal((await platform.client.readHostEnvironment()).platform, 'windows');
      if (scene.id === 'networks.empty') assert.equal(document.networks.length, 0);
      if (scene.id === 'networks.offline') {
        const store = createNetworkStore(platform.networks.runtime, platform.networks);
        await store.getState().initialize();
        assert.ok(store.getState().networks.every((network) => network.coreState === 'stopped'));
        assert.deepEqual(environment.controls.networks.operations, []);
      }
      if (scene.id === 'updates.indeterminate') assert.equal(update.total, null);
      if (scene.id === 'desktop.close')
        assert.equal((await platform.desktop.read()).pending.kind, 'close');
    } finally {
      environment.dispose();
    }
  });
}

test('mock environments isolate configuration, preferences, failures and subscriptions', async () => {
  const first = await createMockPlatform();
  const second = await createMockPlatform();
  try {
    const document = await first.platform.networks.storage.load();
    document.networks[0].client.alias = 'edited';
    await first.platform.networks.storage.save(document, document.revision);
    assert.notEqual(
      (await second.platform.networks.storage.load()).networks[0].client.alias,
      'edited',
    );
    first.controls.updates.failCheck = true;
    await assert.rejects(first.platform.updates.command({ action: 'check' }));
    assert.equal((await second.platform.updates.read()).error, null);
    let notices = 0;
    const stop = await first.platform.desktop.watch(() => notices++);
    first.controls.desktop.emit();
    stop();
    first.controls.desktop.emit();
    assert.equal(notices, 1);
  } finally {
    first.dispose();
    second.dispose();
  }
});

test('cancelling a held simulated download cannot reopen installation confirmation', async () => {
  const environment = await createMockPlatform('updates.available');
  const store = createUpdateStore(environment.platform.updates);
  const stop = store.getState().start();
  await new Promise(setImmediate);
  environment.controls.updates.hold = true;
  const downloading = store.getState().run({ action: 'update', confirmed: false });
  await new Promise(setImmediate);
  assert.equal(store.getState().snapshot.phase, 'downloading');
  await store.getState().run({ action: 'cancel' });
  assert.equal(await downloading, false);
  assert.equal(store.getState().snapshot.phase, 'available');
  assert.equal(store.getState().error, null);
  assert.equal(environment.controls.updates.installs, 0);
  stop();
  environment.dispose();
});

test('simulated progress reaches the update store only during a download', async () => {
  const environment = await createMockPlatform('updates.indeterminate');
  const store = createUpdateStore(environment.platform.updates);
  const stop = store.getState().start();
  const { setDownloadProgress } = environment.controls.updates;
  try {
    await new Promise(setImmediate);
    const initial = store.getState().snapshot;
    assert.equal(initial.total, null);
    setDownloadProgress(NaN);
    assert.equal(store.getState().snapshot, initial);

    setDownloadProgress(60);
    assert.equal(store.getState().snapshot.downloaded, 60);
    assert.equal(store.getState().snapshot.total, 100);
    assert.ok(store.getState().snapshot.revision > initial.revision);

    setDownloadProgress(120);
    assert.equal(store.getState().snapshot.downloaded, 100);
    await store.getState().run({ action: 'cancel' });
    const cancelled = store.getState().snapshot;
    setDownloadProgress(20);
    assert.equal(store.getState().snapshot, cancelled);
  } finally {
    stop();
    environment.dispose();
  }
});

test('disposing the simulator cancels pending work and removes all update listeners', async () => {
  const environment = await createMockPlatform('updates.available');
  let received = 0;
  await environment.platform.updates.watch(() => received++);
  environment.controls.updates.hold = true;
  const download = environment.platform.updates.command({ action: 'update', confirmed: false });
  assert.equal(received, 1);
  environment.dispose();
  await assert.rejects(download, (error) => error === 'cancelled');
  environment.controls.updates.setDownloadProgress(60);
  assert.equal(received, 1);
  assert.equal((await environment.platform.updates.read()).downloaded, 40);
});
