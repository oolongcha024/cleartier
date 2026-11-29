import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readBuildVersion } from '../scripts/windows/build-packages.mjs';

function git(root, ...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      '-c',
      `core.hooksPath=${join(root, '.git/hooks')}`,
      ...args,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
}
function commit(root) {
  git(root, 'add', '.');
  git(
    root,
    '-c',
    'user.name=Version test',
    '-c',
    'user.email=version@example.invalid',
    'commit',
    '-qm',
    'fixture',
  );
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cleartier-version-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src-tauri'));
  setPackageVersion(root, '0.1.0');
  writeFileSync(
    join(root, 'src-tauri/tauri.conf.json'),
    JSON.stringify({ version: '../package.json' }),
  );
  git(root, 'init', '-q', '-b', 'main');
  commit(root);
  return root;
}

function setPackageVersion(root, version) {
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'cleartier', version }));
}

test('Windows packaging reads the application version from package.json', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'src-tauri/Cargo.toml'), '[package]\nversion = "0.0.0"\n');
  for (const version of ['0.2.0-beta.0', '0.2.0-preview.1', '0.2.0']) {
    setPackageVersion(root, version);
    const before = git(root, 'status', '--porcelain');
    assert.equal(readBuildVersion(root), version);
    assert.equal(git(root, 'status', '--porcelain'), before);
  }
});

test('Windows packaging rejects malformed versions and build metadata', (t) => {
  const root = fixture(t);
  for (const version of ['01.0.0', '0.1.0-beta.01', '0.1.0-rc..1', '0.1.0+build.2']) {
    setPackageVersion(root, version);
    assert.throws(() => readBuildVersion(root), /Invalid application version/);
  }
});

test('Windows packaging requires Tauri to use the same version source', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'src-tauri/tauri.conf.json'), '{"version":"0.1.0"}');
  assert.throws(() => readBuildVersion(root), /tauri\.conf\.json version must reference/);
});

test('release packaging requires an exact tag at HEAD and a clean checkout', (t) => {
  const root = fixture(t);
  const initial = git(root, 'rev-parse', 'HEAD');
  git(root, 'tag', 'v0.1.0');
  assert.equal(readBuildVersion(root, 'v0.1.0'), '0.1.0');
  assert.throws(() => readBuildVersion(root, 'v0.2.0'), /Release tag must be/);
  writeFileSync(join(root, 'untracked.txt'), 'pending');
  assert.throws(() => readBuildVersion(root, 'v0.1.0'), /clean worktree/);
  commit(root);
  assert.throws(() => readBuildVersion(root, 'v0.1.0'), /point to HEAD/);
  git(root, 'checkout', '-q', initial);
  assert.equal(readBuildVersion(root, 'v0.1.0'), '0.1.0');
});
