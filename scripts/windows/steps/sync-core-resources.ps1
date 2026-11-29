#requires -Version 7.0
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../internal/build-common.ps1"

Assert-WindowsHost
$root = Get-WindowsRoot
$contract = Get-WindowsContract $root
$output = Join-Path $root 'src-tauri/resources/windows'
Assert-BuildDirectory $root $output
$stage = Join-Path (Split-Path -LiteralPath $output) ".windows-$([Guid]::NewGuid().ToString('N'))"
$lock = Open-WindowsLock $root 'build'
$originalOutputEncoding = [Console]::OutputEncoding
Push-Location -LiteralPath $root
try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $cargoManifest = Join-Path $root 'src-tauri/Cargo.toml'
    $metadata = Invoke-BuildTool 'cargo' @('metadata', '--locked', '--format-version', '1', '--filter-platform', $contract.target, '--manifest-path', $cargoManifest) | ConvertFrom-Json
    $core = $metadata.packages | Where-Object name -CEQ 'easytier' | Select-Object -First 1
    $bindings = $metadata.packages | Where-Object name -CEQ 'windivert-sys' | Select-Object -First 1
    if (-not $core -or -not $bindings) {
        throw 'The locked Windows dependencies must include easytier and windivert-sys.'
    }
    $coreDirectory = Split-Path -LiteralPath $core.manifest_path
    $bindingsDirectory = Split-Path -LiteralPath $bindings.manifest_path

    $licenses = Join-Path $stage 'licenses'
    [IO.Directory]::CreateDirectory($licenses) | Out-Null

    foreach ($file in ($windowsRuntimeFiles + 'Packet.lib')) {
        Copy-Item -LiteralPath (Join-Path $coreDirectory "third_party/x86_64/$file") -Destination $stage
    }
    Copy-Item -LiteralPath (Join-Path $coreDirectory 'LICENSE') -Destination (Join-Path $licenses 'EasyTier.txt')
    Copy-Item -LiteralPath (Join-Path $bindingsDirectory '../LICENSE') -Destination (Join-Path $licenses 'windivert-rust.txt')
    Copy-Item -LiteralPath (Join-Path $bindingsDirectory 'vendor/LICENSE') -Destination (Join-Path $licenses 'WinDivert.txt')

    $sources = @(
        "EasyTier $($core.version): $($core.source)"
        'The DLL and driver files are copied unchanged from this revision, as in the official GUI.'
        'wintun.dll: https://www.wintun.net/'
        'Packet.dll: https://www.winpcap.org/'
        'WinDivert64.sys: https://github.com/basil00/WinDivert'
        "WinDivert Rust bindings: $($bindings.source)"
        ''
    )
    [IO.File]::WriteAllText((Join-Path $licenses 'SOURCES.txt'), ($sources -join [char]10))
    $manifest = [ordered]@{
        version = $core.version
        source = $core.source
        bindingsSource = $bindings.source
        files = @(
            foreach ($file in $windowsRuntimeFiles) {
                [ordered]@{ path = $file; sha256 = Get-Sha256 (Join-Path $stage $file) }
            }
        )
    }
    $manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $stage 'core-resources.json') -Encoding utf8NoBOM
    Remove-GeneratedPath $root $output
    [IO.Directory]::Move($stage, $output)
    Write-Host "Prepared Windows resources from EasyTier $($core.version)."
} finally {
    try {
        Remove-GeneratedPath $root $stage
    } finally {
        Pop-Location
        [Console]::OutputEncoding = $originalOutputEncoding
        $lock.Dispose()
    }
}
