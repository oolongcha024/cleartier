import contract from './contract.json' with { type: 'json' };

export const { windows } = contract;

export function windowsReleasePaths(version) {
  return {
    ...windows.paths,
    installer: windows.paths.installer.replace('{version}', () => version),
  };
}
