#requires -Version 7.0
param(
    [ValidateSet('exe', 'nsis', 'all')]
    [string]$Mode = 'all'
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../internal/build-common.ps1"

Assert-WindowsHost
$root = Get-WindowsRoot
$contract = Get-WindowsContract $root
$cargoManifest = Join-Path $root 'src-tauri/Cargo.toml'
$lock = Open-WindowsLock $root 'build'
$originalOutputEncoding = [Console]::OutputEncoding
Push-Location -LiteralPath $root
try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $metadata = Invoke-BuildTool 'cargo' @('metadata', '--locked', '--no-deps', '--format-version', '1', '--manifest-path', $cargoManifest) | ConvertFrom-Json
    $targetDirectory = $metadata.target_directory
    $release = Join-Path $targetDirectory $contract.target 'release'
    Assert-BuildDirectory $targetDirectory $release
    $compileInfo = Join-Path $release $compileInfoName
    Remove-GeneratedPath $targetDirectory $compileInfo
    $build = [ordered]@{
        version = Get-AppVersion $root
        target = $contract.target
        mode = $Mode.ToLowerInvariant()
        source = [ordered]@{
            commit = (Invoke-BuildTool 'git' @('rev-parse', 'HEAD')).Trim()
            ref = $env:GITHUB_REF
        }
    }

    $bundleArgs = if ($Mode -eq 'exe') {
        '--no-bundle'
    } else {
        Remove-GeneratedPath $targetDirectory (Join-Path $release 'bundle/nsis')
        '--bundles', 'nsis'
    }
    Invoke-BuildTool 'pnpm' (@('tauri', 'build', '--ci', '--target', $contract.target) + $bundleArgs + @('--', '--locked')) | Out-Host
    if ($Mode -ne 'exe') {
        Invoke-BuildTool 'cargo' @(
            'build', '--locked', '--release', '--target', $contract.target, '--manifest-path', $cargoManifest,
            '-p', 'cleartier-updates', '--bin', 'update-manifest'
        ) | Out-Host
    }
    if ((Invoke-BuildTool 'git' @('rev-parse', 'HEAD')).Trim() -cne $build.source.commit -or
        (Get-AppVersion $root) -cne $build.version) {
        throw 'The checkout commit or application version changed during compilation.'
    }
    [IO.File]::WriteAllText($compileInfo, (($build | ConvertTo-Json -Depth 3) + [char]10))
    # Keep the release directory as the only value on the success stream.
    $release
} finally {
    Pop-Location
    [Console]::OutputEncoding = $originalOutputEncoding
    $lock.Dispose()
}
