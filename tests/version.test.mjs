import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareVersions, releaseType } from '../scripts/release/version.mjs';

test('canonical release versions exclude build metadata and unsafe numeric identifiers', () => {
  assert.equal(releaseType('1.2.3'), 'stable');
  assert.equal(releaseType('1.2.3-rc.1'), 'prerelease');
  assert.equal(releaseType('9007199254740991.0.0'), 'stable');
  for (const version of [
    '1.2.3+build.4',
    '01.2.3',
    '1.2.3-rc.01',
    '1.2.3-rc.9007199254740992',
    '9007199254740992.0.0',
    '1.2.3\n',
  ]) {
    assert.equal(releaseType(version), null, version);
  }
});

test('release versions compare numeric and alphanumeric prerelease identifiers by SemVer', () => {
  const ascending = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '1.0.1-alpha',
  ];
  for (const [leftIndex, left] of ascending.entries()) {
    for (const [rightIndex, right] of ascending.entries()) {
      assert.equal(compareVersions(left, right), Math.sign(leftIndex - rightIndex));
    }
  }
});

test('release source preflight accepts the checked-out tag and rejects mismatched or dirty source', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cleartier-release-source-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'scripts', 'release');
  const tauri = join(root, 'src-tauri');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(tauri);
  for (const file of ['version.mjs', 'verify-release-source.mjs']) {
    copyFileSync(new URL('../scripts/release/' + file, import.meta.url), join(scripts, file));
  }
  writeFileSync(join(root, 'package.json'), '{"version":"1.2.3"}');
  writeFileSync(join(tauri, 'tauri.conf.json'), '{"version":"../package.json"}');
  writeFileSync(join(tauri, 'tauri.windows.conf.json'), '{}');

  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'tag.gpgSign=false',
        ...args,
      ],
      { cwd: root, encoding: 'utf8' },
    ).trim();
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'fixture');
  git('tag', '-am', 'release', 'v1.2.3');
  const run = (ref = 'refs/tags/v1.2.3', sha = git('rev-parse', 'HEAD')) =>
    spawnSync(process.execPath, [join(scripts, 'verify-release-source.mjs')], {
      cwd: tmpdir(),
      encoding: 'utf8',
      env: { ...process.env, GITHUB_REF: ref, GITHUB_SHA: sha },
    });

  const verified = run();
  assert.equal(verified.status, 0, verified.stderr);
  assert.match(run('refs/tags/v9.9.9').stderr, /tag must match/i);
  assert.match(run(undefined, 'a'.repeat(40)).stderr, /workflow commit/i);
  git('commit', '--allow-empty', '-qm', 'after tag');
  assert.match(run().stderr, /workflow commit/i);
  git('tag', '-fam', 'release', 'v1.2.3');
  writeFileSync(join(tauri, 'tauri.windows.conf.json'), '{"version":"1.2.3"}');
  assert.match(run().stderr, /Tauri must read/i);
  git('checkout', '--', 'src-tauri/tauri.windows.conf.json');
  writeFileSync(join(root, 'untracked.txt'), 'dirty');
  assert.match(run().stderr, /checkout must be clean/i);
});
