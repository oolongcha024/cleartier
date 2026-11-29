#requires -Version 7.0
param(
    [ValidateSet('exe', 'nsis', 'all')]
    [string]$Mode = 'all',
    [Parameter(Mandatory)]
    [string]$ReleaseDirectory,
    [switch]$PassThru
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../internal/build-common.ps1"

function Export-Portable([string]$Executable, [string]$Stage, [string]$ZipName, [string]$Root) {
    $portable = Join-Path $Stage 'ClearTier'
    [IO.Directory]::CreateDirectory($portable) | Out-Null
    [IO.File]::Copy($Executable, (Join-Path $portable 'cleartier.exe'))
    # ZIP and NSIS share the resource list from the Tauri bundle configuration.
    foreach ($resource in (Get-WindowsBundleResources $Root).GetEnumerator()) {
        Copy-Item -LiteralPath (Join-Path $Root 'src-tauri' $resource.Key) -Destination (Join-Path $portable $resource.Value) -Recurse
    }
    [IO.Compression.ZipFile]::CreateFromDirectory($portable, (Join-Path $Stage $ZipName), [IO.Compression.CompressionLevel]::Optimal, $true)
    [IO.Directory]::Move($portable, (Join-Path $Stage 'exe'))
}

Assert-WindowsHost
$root = Get-WindowsRoot
$contract = Get-WindowsContract $root
$release = (Resolve-Path -LiteralPath $ReleaseDirectory).ProviderPath
$output = Join-Path $root $contract.artifactDirectory
if (-not (Test-Path -LiteralPath $release -PathType Container)) {
    throw "Expected a native release directory: $release"
}
Assert-BuildDirectory $root $output
$lock = Open-WindowsLock $root 'build'
$stage = Join-Path $output ".package-$([Guid]::NewGuid().ToString('N'))"
Push-Location -LiteralPath $root
try {
    $compileInfo = Join-Path $release $compileInfoName
    if (-not (Test-Path -LiteralPath $compileInfo -PathType Leaf)) {
        throw 'Compile Windows app first. The native output directory has no successful build record.'
    }
    $build = Get-Content -LiteralPath $compileInfo -Raw | ConvertFrom-Json
    if ($build.mode -ne $Mode -or $build.target -cne $contract.target -or
        $build.version -cne (Get-AppVersion $root) -or
        $build.source.commit -cne (Invoke-BuildTool 'git' @('rev-parse', 'HEAD')).Trim()) {
        throw 'Native outputs must match the requested mode, target, version and checkout commit.'
    }

    [IO.Directory]::CreateDirectory($stage) | Out-Null
    $paths = $contract.paths
    $files = [Collections.Generic.List[string]]::new()
    $exports = [Collections.Generic.List[string]]::new()
    $installerDirectory = Split-Path -Path $paths.installer
    if ($Mode -ne 'nsis') {
        Export-Portable (Join-Path $release 'cleartier.exe') $stage $paths.portable $root
        $files.Add($paths.portable)
        $exports.Add('exe')
        $exports.Add($paths.portable)
    }
    if ($Mode -ne 'exe') {
        $nsis = Join-Path $release 'bundle/nsis'
        Assert-BuildDirectory $release $nsis
        $expected = $paths.installer.Replace('{version}', [string]$build.version)
        $installers = @(Get-ChildItem -LiteralPath $nsis -Force -File | Where-Object { $_.Name.EndsWith('-setup.exe', [StringComparison]::Ordinal) })
        if ($installers.Count -ne 1 -or "$($installerDirectory.Replace('\', '/'))/$($installers[0].Name)" -cne $expected) {
            throw "Expected one new NSIS installer at $expected."
        }
        $installer = $installers[0]
        $installerOutput = Join-Path $stage $installerDirectory
        [IO.Directory]::CreateDirectory($installerOutput) | Out-Null
        $installerPath = Join-Path $installerOutput $installer.Name
        [IO.File]::Copy($installer.FullName, $installerPath)
        [IO.File]::Copy("$($installer.FullName).sig", "$installerPath.sig")
        Invoke-BuildTool (Join-Path $release 'update-manifest.exe') @(
            (Join-Path $root 'src-tauri/tauri.conf.json'), $installerPath, $build.version, (Join-Path $stage $paths.updateManifest)
        ) | Out-Host
        $files.Add($expected)
        $files.Add($paths.updateManifest)
        $exports.Add($installerDirectory)
        $exports.Add($paths.updateManifest)
    }

    $evidence = [ordered]@{
        version = $build.version
        target = $build.target
        mode = $build.mode
        source = $build.source
        files = @(
            foreach ($path in $files) {
                $file = Get-Item -LiteralPath (Join-Path $stage $path) -Force
                if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -eq 0) {
                    throw "Invalid package size or type: $path"
                }
                [ordered]@{ path = $path; size = $file.Length; sha256 = Get-Sha256 $file.FullName }
            }
        )
    }
    $json = $evidence | ConvertTo-Json -Depth 5
    [IO.File]::WriteAllText((Join-Path $stage $contract.buildInfo), ($json + [char]10))

    # Replace the previous export only after staging and verification succeed.
    # Publish evidence last so an interrupted replacement cannot look complete.
    foreach ($name in @($contract.buildInfo, $paths.portable, $paths.updateManifest, $installerDirectory, 'exe')) {
        Remove-GeneratedPath $root (Join-Path $output $name)
    }
    foreach ($name in $exports) {
        $source = Join-Path $stage $name
        $destination = Join-Path $output $name
        if ([IO.Directory]::Exists($source)) {
            [IO.Directory]::Move($source, $destination)
        } else {
            [IO.File]::Move($source, $destination)
        }
    }
    [IO.File]::Move((Join-Path $stage $contract.buildInfo), (Join-Path $output $contract.buildInfo))
    foreach ($file in $evidence.files) {
        Write-Host "Exported $($file.path) ($($file.size) bytes)"
    }
    if ($PassThru) {
        foreach ($name in (@($contract.buildInfo) + $files.ToArray())) {
            "$($contract.artifactDirectory)/$name"
        }
    }
} finally {
    try {
        Remove-GeneratedPath $root $stage
    } finally {
        Pop-Location
        $lock.Dispose()
    }
}
