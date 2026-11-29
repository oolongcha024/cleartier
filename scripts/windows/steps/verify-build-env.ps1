#requires -Version 7.0
param(
    [ValidateSet('exe', 'nsis', 'all')]
    [string]$Mode = 'all',
    [ValidateSet('Signing', 'Resources', 'All')]
    [string]$Phase = 'All'
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../internal/build-common.ps1"

Assert-WindowsHost
if ($Phase -ne 'Resources' -and $Mode -ne 'exe' -and [string]::IsNullOrWhiteSpace($env:TAURI_SIGNING_PRIVATE_KEY)) {
    throw 'NSIS update signing requires TAURI_SIGNING_PRIVATE_KEY (key content or path). Configure the repository secret or local environment.'
}
if ($Phase -eq 'Signing') { return }

$root = Get-WindowsRoot
$tauri = Join-Path $root 'src-tauri'
$bundleResources = Get-WindowsBundleResources $root
$coreResources = Get-Content -LiteralPath (Join-Path $tauri 'resources/windows/core-resources.json') -Raw | ConvertFrom-Json
if (@($coreResources.files).Count -ne $windowsRuntimeFiles.Count) {
    throw 'Unexpected runtime resource list in core-resources.json.'
}
foreach ($name in $windowsRuntimeFiles) {
    $entry = @($coreResources.files | Where-Object path -CEQ $name)
    $source = @($bundleResources.GetEnumerator() | Where-Object Value -CEQ $name)
    if ($entry.Count -ne 1 -or $source.Count -ne 1) { throw "Missing or duplicated runtime resource: $name" }
    if ((Get-Sha256 (Join-Path $tauri $source[0].Key)) -cne $entry[0].sha256) {
        throw "Resource hash mismatch: $name"
    }
}
