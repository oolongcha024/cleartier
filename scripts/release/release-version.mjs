const versionPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

// Keep this dependency-free so the publish step can validate versions without pnpm install.
export function releaseType(version) {
  // The update index compares versions with node-semver.
  if (typeof version !== 'string' || version.length > 256) return null;
  const match = versionPattern.exec(version);
  if (!match) return null;
  const [, major, minor, patch, prerelease] = match;
  if (![major, minor, patch].every((part) => Number.isSafeInteger(Number(part)))) return null;
  if (
    prerelease
      ?.split('.')
      .some(
        (part) => /^\d+$/.test(part) && (/^0\d/.test(part) || !Number.isSafeInteger(Number(part))),
      )
  ) {
    return null;
  }
  return prerelease ? 'prerelease' : 'stable';
}
