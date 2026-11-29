import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { requireReleaseVersion } from './version.mjs';

try {
  const { GITHUB_REF: ref, GITHUB_SHA: commit } = process.env;
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const { version } = read('../../package.json');
  requireReleaseVersion(version, ref?.startsWith('refs/tags/') ? ref.slice(10) : '');

  const tauri = read('../../src-tauri/tauri.conf.json');
  const windows = read('../../src-tauri/tauri.windows.conf.json');
  if (tauri.version !== '../package.json' || Object.hasOwn(windows, 'version')) {
    throw new Error('Tauri must read the application version from package.json.');
  }

  const git = (...args) =>
    execFileSync('git', args, {
      cwd: new URL('../../', import.meta.url),
      encoding: 'utf8',
    }).trim();
  if (
    git('rev-parse', 'HEAD') !== commit ||
    git('rev-parse', '--verify', ref + '^{commit}') !== commit
  ) {
    throw new Error('Release tag and checkout must point to the workflow commit.');
  }
  if (git('status', '--porcelain', '--untracked-files=normal')) {
    throw new Error('Release checkout must be clean.');
  }
  console.log('Verified source for v' + version + '.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
