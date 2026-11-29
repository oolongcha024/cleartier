const versionPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const isNumeric = (part) => /^\d+$/.test(part);

function parseVersion(version) {
  if (typeof version !== 'string' || version.length > 256) return null;
  const match = versionPattern.exec(version);
  if (!match || match[0] !== version) return null;

  const [, major, minor, patch, suffix] = match;
  const core = [major, minor, patch].map(Number);
  if (!core.every(Number.isSafeInteger)) return null;
  const prerelease = suffix?.split('.') ?? [];
  if (
    prerelease.some(
      (part) => isNumeric(part) && (/^0\d/.test(part) || !Number.isSafeInteger(Number(part))),
    )
  ) {
    return null;
  }
  return { core, prerelease };
}

export function releaseType(version) {
  const parsed = parseVersion(version);
  if (!parsed) return null;
  return parsed.prerelease.length ? 'prerelease' : 'stable';
}

export function requireReleaseVersion(version, tag) {
  const type = releaseType(version);
  if (!type) throw new Error('Invalid application version in package.json.');
  if (tag !== 'v' + version) throw new Error('Release tag must match package.json version.');
  return type;
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) throw new Error('Expected canonical release versions.');
  for (let i = 0; i < a.core.length; i++) {
    if (a.core[i] !== b.core[i]) return Math.sign(a.core[i] - b.core[i]);
  }

  if (!a.prerelease.length || !b.prerelease.length) {
    return Math.sign(b.prerelease.length - a.prerelease.length);
  }
  for (let i = 0; i < Math.min(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === y) continue;
    const xNumeric = isNumeric(x);
    const yNumeric = isNumeric(y);
    if (xNumeric && yNumeric) return Math.sign(Number(x) - Number(y));
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return Math.sign(a.prerelease.length - b.prerelease.length);
}
