import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseType } from '../release/release-version.mjs';
import {
  windowsBuildInfo,
  windowsReleasePaths,
  windowsTarget,
} from '../release/windows-artifacts.mjs';

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const output = join(root, 'artifacts/windows-x64');
const checks = join(output, 'checks');
const resources = join(root, 'src-tauri/resources/windows');
const usage =
  'Usage: pnpm build:windows [exe|nsis|all]\nNative Windows x64 build; exe exports a complete portable ZIP. Default: all.';

function run(command, args, env = process.env) {
  // pnpm is a Windows command script. All its arguments here are fixed by this
  // program; paths and other data go directly to executables without a shell.
  const executable = command === 'pnpm' ? process.env.ComSpec || 'cmd.exe' : command;
  const parameters = command === 'pnpm' ? ['/d', '/s', '/c', 'pnpm', ...args] : args;
  const result = spawnSync(executable, parameters, { cwd: root, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} failed (exit ${result.status ?? 'unknown'}).`);
}

function capture(command, args, cwd = root) {
  return execFileSync(command, args, { cwd, encoding: 'utf8' }).trim();
}

export function readBuildVersion(cwd, releaseTag) {
  const { version } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  if (!releaseType(version)) throw new Error('Invalid application version in package.json.');
  const config = JSON.parse(readFileSync(join(cwd, 'src-tauri/tauri.conf.json'), 'utf8'));
  if (config.version !== '../package.json')
    throw new Error('tauri.conf.json version must reference ../package.json.');
  if (releaseTag) {
    if (releaseTag !== `v${version}`)
      throw new Error(`Release tag must be v${version}, received ${releaseTag}.`);
    if (
      capture('git', ['rev-parse', '--verify', `refs/tags/${releaseTag}^{commit}`], cwd) !==
      capture('git', ['rev-parse', 'HEAD'], cwd)
    ) {
      throw new Error('Release tag must point to HEAD.');
    }
    if (capture('git', ['status', '--porcelain'], cwd))
      throw new Error('Release builds require a clean worktree, including untracked files.');
  }
  return version;
}

function checksum(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function bundleResources() {
  const config = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.windows.conf.json'), 'utf8'));
  return Object.entries(config.bundle.resources).map(([source, targetPath]) => [
    resolve(root, 'src-tauri', source),
    targetPath,
  ]);
}

// ZIP and NSIS share one resource whitelist, owned by the bundle configuration.
function stageProgram(executable, destination) {
  removeGeneratedPath(destination);
  mkdirSync(destination, { recursive: true });
  copyFileSync(executable, join(destination, 'cleartier.exe'));
  for (const [source, targetPath] of bundleResources()) {
    cpSync(source, join(destination, targetPath), { recursive: true });
  }
}

function verifyBundleResources() {
  const manifest = JSON.parse(readFileSync(join(resources, 'core-resources.json'), 'utf8'));
  const bundled = bundleResources();
  for (const file of manifest.files) {
    const source = bundled.find(([, destination]) => destination === file.path)?.[0];
    if (!source) throw new Error(`Missing bundle resource: ${file.path}`);
    if (checksum(source) !== file.sha256) throw new Error(`Resource hash mismatch: ${file.path}`);
  }
}

function checkedDirectory(directory) {
  const actual = realpathSync(directory);
  if (actual !== directory) throw new Error(`Unexpected build directory: ${actual}`);
  return actual;
}

function removeGeneratedPath(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return;
  if (entry.isDirectory()) {
    rmSync(checkedDirectory(path), { recursive: true, force: true });
  } else {
    rmSync(path, { force: true });
  }
}

function exportPortable(release, portable) {
  const work = mkdtempSync(join(checkedDirectory(output), '.portable-'));
  const stage = join(work, 'ClearTier');
  const zip = join(work, basename(portable));
  try {
    stageProgram(join(release, 'cleartier.exe'), stage);
    // Use the same PowerShell edition as prepare:windows for module loading.
    run(
      'pwsh.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; " +
          'Compress-Archive -LiteralPath $env:CLEARTIER_ZIP_SOURCE ' +
          '-DestinationPath $env:CLEARTIER_ZIP_DESTINATION -CompressionLevel Optimal',
      ],
      { ...process.env, CLEARTIER_ZIP_SOURCE: stage, CLEARTIER_ZIP_DESTINATION: zip },
    );
    renameSync(checkedDirectory(stage), join(checkedDirectory(output), 'exe'));
    renameSync(zip, join(output, portable));
  } finally {
    removeGeneratedPath(work);
  }
}

function exportOutputs(mode, release, version, paths) {
  const files = [];
  if (mode !== 'nsis') {
    exportPortable(release, paths.portable);
    files.push(paths.portable);
  }
  if (mode !== 'exe') {
    const directory = join(release, 'bundle/nsis');
    const installers = readdirSync(directory).filter((name) => name.endsWith('-setup.exe'));
    const installer = basename(paths.installer);
    if (installers.length !== 1 || installers[0] !== installer)
      throw new Error(`Expected one new NSIS installer named ${installer}.`);
    const destination = join(output, dirname(paths.installer));
    mkdirSync(destination, { recursive: true });
    copyFileSync(join(directory, installer), join(destination, installer));
    copyFileSync(join(directory, `${installer}.sig`), join(destination, `${installer}.sig`));
    files.push(paths.installer);
    run('cargo', [
      'run',
      '--locked',
      '--manifest-path',
      join(root, 'src-tauri/Cargo.toml'),
      '-p',
      'cleartier-updates',
      '--bin',
      'update-manifest',
      '--',
      join(root, 'src-tauri/tauri.conf.json'),
      join(destination, installer),
      version,
      join(output, paths.updateManifest),
    ]);
    files.push(paths.updateManifest);
  }
  const manifest = {
    version,
    target: windowsTarget,
    mode,
    source: { commit: capture('git', ['rev-parse', 'HEAD']), ref: process.env.GITHUB_REF ?? null },
    files: files.map((path) => {
      const file = join(output, path);
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size === 0)
        throw new Error(`Invalid package size or type: ${path}`);
      return { path, size: stat.size, sha256: checksum(file) };
    }),
  };
  writeFileSync(join(output, windowsBuildInfo), JSON.stringify(manifest, null, 2) + '\n');
  for (const file of manifest.files) console.log(`Exported ${file.path} (${file.size} bytes)`);
}

function main(args = process.argv.slice(2).filter((arg) => arg !== '--')) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return;
  }
  const mode = args[0] ?? 'all';
  if (args.length > 1 || !['exe', 'nsis', 'all'].includes(mode)) throw new Error(usage);
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error(
      'Native builds require Windows x64. Use the manual GitHub Actions Windows build from Linux.',
    );
  }
  const releaseTag = process.env.GITHUB_REF?.startsWith('refs/tags/')
    ? process.env.GITHUB_REF.slice(10)
    : undefined;
  const version = readBuildVersion(root, releaseTag);
  const paths = windowsReleasePaths(version);
  if (mode !== 'exe' && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
    throw new Error(
      'NSIS update signing requires TAURI_SIGNING_PRIVATE_KEY (key content or path). Configure the repository secret or local environment.',
    );
  }
  mkdirSync(checks, { recursive: true });
  checkedDirectory(checks);
  for (const name of readdirSync(checks)) {
    removeGeneratedPath(join(checks, name));
  }
  // No stale successful package may be uploaded if a rebuild or check fails.
  for (const name of [windowsBuildInfo, paths.portable, paths.updateManifest])
    rmSync(join(output, name), { force: true });
  removeGeneratedPath(join(output, dirname(paths.installer)));
  removeGeneratedPath(join(output, 'exe'));
  verifyBundleResources();
  const metadata = JSON.parse(
    capture('cargo', [
      'metadata',
      '--locked',
      '--no-deps',
      '--format-version',
      '1',
      '--manifest-path',
      join(root, 'src-tauri/Cargo.toml'),
    ]),
  );
  const release = join(metadata.target_directory, windowsTarget, 'release');
  if (mode !== 'exe') removeGeneratedPath(join(release, 'bundle/nsis'));
  run('pnpm', [
    'tauri',
    'build',
    '--ci',
    '--target',
    windowsTarget,
    ...(mode === 'exe' ? ['--no-bundle'] : ['--bundles', 'nsis']),
    '--',
    '--locked',
  ]);
  if (readBuildVersion(root, releaseTag) !== version)
    throw new Error('Application version changed during the build. Rebuild with a fixed version.');
  exportOutputs(mode, release, version, paths);
}

function runCli() {
  try {
    main();
  } catch (error) {
    console.error(error.stack ?? error.message);
    if (process.platform === 'win32') {
      mkdirSync(checks, { recursive: true });
      writeFileSync(join(checks, 'build-error.txt'), `${error.stack ?? error.message}\n`);
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
