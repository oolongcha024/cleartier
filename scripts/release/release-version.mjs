export const prereleaseStages = Object.freeze(['alpha', 'beta', 'rc']);

const coreComponent = '(0|[1-9]\\d*)';
const versionPattern = new RegExp(
  `^${coreComponent}\\.${coreComponent}\\.${coreComponent}(?:-(${prereleaseStages.join('|')})\\.([1-9]\\d*))?$`,
);

// Keep this dependency-free so the publish step can validate versions without pnpm install.
export function releaseStage(version) {
  const match = typeof version === 'string' ? versionPattern.exec(version) : null;
  if (!match) return null;
  const [, major, minor, patch, stage, sequence] = match;
  if (![major, minor, patch].every((part) => Number.isSafeInteger(Number(part)))) return null;
  // node-semver treats prerelease numbers at this limit as strings.
  if (sequence && Number(sequence) >= Number.MAX_SAFE_INTEGER) return null;
  return stage ?? 'stable';
}
