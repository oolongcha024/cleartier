#requires -Version 7.0
$ErrorActionPreference = 'Stop'

function Prepare-CoreResources([string]$Root) {
    $metadata = & cargo metadata --locked --format-version 1 --filter-platform x86_64-pc-windows-msvc --manifest-path (Join-Path $Root 'src-tauri/Cargo.toml')
    if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the locked Windows dependencies.' }

    $packages = ($metadata | ConvertFrom-Json).packages
    $core = $packages | Where-Object name -CEQ 'easytier' | Select-Object -First 1
    $bindings = $packages | Where-Object name -CEQ 'windivert-sys' | Select-Object -First 1
    if (-not $core -or -not $bindings) {
        throw 'The locked Windows dependencies must include easytier and windivert-sys.'
    }
    $coreDirectory = Split-Path -LiteralPath $core.manifest_path
    $bindingsDirectory = Split-Path -LiteralPath $bindings.manifest_path

    # Rebuild only this workspace's generated directory. Reject links along the path.
    $output = $Root
    foreach ($name in @('src-tauri', 'resources', 'windows')) {
        $output = Join-Path $output $name
        $item = Get-Item -LiteralPath $output -Force -ErrorAction SilentlyContinue
        if ($item -and (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
            throw "Unexpected Windows resource path: $output"
        }
    }
    if ($item) {
        $resolved = (Resolve-Path -LiteralPath $output).ProviderPath
        if ($resolved -ne $output) { throw "Unexpected Windows resource path: $resolved" }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
    $licenses = Join-Path $output 'licenses'
    New-Item -ItemType Directory -Force $licenses | Out-Null

    $runtimeFiles = @('wintun.dll', 'Packet.dll', 'WinDivert64.sys')
    foreach ($file in ($runtimeFiles + 'Packet.lib')) {
        Copy-Item -LiteralPath (Join-Path $coreDirectory "third_party/x86_64/$file") -Destination $output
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
            foreach ($file in $runtimeFiles) {
                $hash = Get-FileHash -LiteralPath (Join-Path $output $file) -Algorithm SHA256
                [ordered]@{ path = $file; sha256 = $hash.Hash.ToLowerInvariant() }
            }
        )
    }
    $manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $output 'core-resources.json') -Encoding utf8NoBOM
    Write-Host "Prepared Windows resources from EasyTier $($core.version)."
}

if (-not $IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64') {
    throw 'pnpm prepare:windows requires Windows x64 and PowerShell 7.'
}

$clangLocations = if ($env:LIBCLANG_PATH) {
    $env:LIBCLANG_PATH
} else {
    $env:PATH -split ';'
    Join-Path $env:ProgramFiles 'LLVM/bin'
}
$libclang = $clangLocations | Where-Object {
    $_ -and ((Test-Path -LiteralPath (Join-Path $_ 'libclang.dll') -PathType Leaf) -or
        ((Split-Path $_ -Leaf) -ieq 'libclang.dll' -and (Test-Path -LiteralPath $_ -PathType Leaf)))
} | Select-Object -First 1
if (-not $libclang) {
    throw 'libclang.dll was not found. Install LLVM (for example, scoop install llvm), then open a new terminal or set LIBCLANG_PATH to the LLVM bin directory.'
}

$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).ProviderPath
$tools = Join-Path $root '.cache/windows-build-tools'
$cargoDirectory = Join-Path $root '.cargo'
$config = Join-Path $cargoDirectory 'config.toml'
$cargoEnv = @'
[env]
PROTOC = { value = '.cache/windows-build-tools/protoc/bin/protoc.exe', relative = true }
PROTOC_INCLUDE = { value = '.cache/windows-build-tools/protoc/include', relative = true }
'@

$originalOutputEncoding = [Console]::OutputEncoding
New-Item -ItemType Directory -Force $tools | Out-Null
$lock = [IO.File]::Open((Join-Path $tools 'setup.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
Push-Location -LiteralPath $root
try {
    # Cargo emits UTF-8 even when the console uses a different code page.
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

    if (Test-Path -LiteralPath (Join-Path $cargoDirectory 'config')) {
        throw 'Cargo gives .cargo/config precedence. Rename it to .cargo/config.toml before running prepare.'
    }
    $createConfig = -not (Test-Path -LiteralPath $config)
    if (-not $createConfig) {
        $envTable = [regex]::Match([IO.File]::ReadAllText($config), '(?ms)^[ \t]*\[[ \t]*env[ \t]*\][^\r\n]*\r?\n(.*?)(?=^[ \t]*\[|\z)')
        $entries = $envTable.Groups[1].Value -split '\r?\n' | ForEach-Object { $_.Trim() }
        foreach ($entry in ($cargoEnv -split '\r?\n' | Select-Object -Skip 1)) {
            if ($entry -cnotin $entries) {
                throw "Use these entries in the [env] table in $config, then rerun prepare:$([Environment]::NewLine)$cargoEnv"
            }
        }
    }

    # Pin the official Protobuf release and mark the cache only after extraction.
    $version = '21.12'
    $archiveName = "protoc-$version-win64.zip"
    $expectedHash = '71852a30cf62975358edfcbbff93086e8857a079c8e4d6904881aa968d65c7f9'
    $archive = Join-Path $tools $archiveName
    $protoc = Join-Path $tools 'protoc'
    $stamp = Join-Path $tools 'protoc.sha256'
    if ((Test-Path -LiteralPath $stamp -PathType Leaf) -and
        [IO.File]::ReadAllText($stamp) -eq $expectedHash -and
        (Test-Path -LiteralPath (Join-Path $protoc 'bin/protoc.exe') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $protoc 'include/google/protobuf/timestamp.proto') -PathType Leaf)) {
        Write-Host 'Using cached protoc.'
    } else {
        if (-not (Test-Path -LiteralPath $archive -PathType Leaf) -or
            (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
            $download = "$archive.$([Guid]::NewGuid().ToString('N')).download"
            try {
                Write-Host "Downloading $archiveName."
                Invoke-WebRequest -Uri "https://github.com/protocolbuffers/protobuf/releases/download/v$version/$archiveName" -OutFile $download -TimeoutSec 120 -MaximumRetryCount 3
                if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $expectedHash) {
                    throw 'The protoc archive failed SHA-256 verification.'
                }
                [IO.File]::Move($download, $archive, $true)
            } finally {
                [IO.File]::Delete($download)
            }
        }
        [IO.File]::Delete($stamp)
        Expand-Archive -LiteralPath $archive -DestinationPath $protoc -Force
        [IO.File]::WriteAllText($stamp, $expectedHash)
        Write-Host "Prepared $archiveName."
    }

    Prepare-CoreResources $root

    if ($createConfig) {
        New-Item -ItemType Directory -Force $cargoDirectory | Out-Null
        $pending = Join-Path $tools 'cargo-config.toml'
        [IO.File]::WriteAllText($pending, $cargoEnv + [Environment]::NewLine)
        [IO.File]::Move($pending, $config)
    }
    Write-Host 'Windows workspace ready.'
} finally {
    Pop-Location
    $lock.Dispose()
    [Console]::OutputEncoding = $originalOutputEncoding
}
