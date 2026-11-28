export const windowsBuildInfo = 'build-info.json';
export const windowsTarget = 'x86_64-pc-windows-msvc';

export function windowsReleasePaths(version) {
  return {
    portable: 'cleartier-windows-x64.zip',
    installer: `nsis/ClearTier_${version}_x64-setup.exe`,
    updateManifest: 'latest.json',
  };
}
