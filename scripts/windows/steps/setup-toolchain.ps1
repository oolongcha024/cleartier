#requires -Version 7.0
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../internal/build-common.ps1"

Assert-WindowsHost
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

$root = Get-WindowsRoot
$tools = Join-Path $root '.cache/windows-build-tools'
$cargoDirectory = Join-Path $root '.cargo'
Assert-BuildDirectory $root $cargoDirectory
$config = Join-Path $cargoDirectory 'config.toml'
$cargoEnv = @'
[env]
PROTOC = { value = '.cache/windows-build-tools/protoc/bin/protoc.exe', relative = true }
PROTOC_INCLUDE = { value = '.cache/windows-build-tools/protoc/include', relative = true }
'@

$lock = Open-WindowsLock $root 'setup'
try {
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
    Assert-BuildDirectory $root $protoc
    $stamp = Join-Path $tools 'protoc.sha256'
    if ((Test-Path -LiteralPath $stamp -PathType Leaf) -and
        [IO.File]::ReadAllText($stamp) -eq $expectedHash -and
        (Test-Path -LiteralPath (Join-Path $protoc 'bin/protoc.exe') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $protoc 'include/google/protobuf/timestamp.proto') -PathType Leaf)) {
        Write-Host 'Using cached protoc.'
    } else {
        if (-not (Test-Path -LiteralPath $archive -PathType Leaf) -or
            (Get-Sha256 $archive) -cne $expectedHash) {
            $download = "$archive.$([Guid]::NewGuid().ToString('N')).download"
            try {
                Write-Host "Downloading $archiveName."
                Invoke-WebRequest -Uri "https://github.com/protocolbuffers/protobuf/releases/download/v$version/$archiveName" -OutFile $download -TimeoutSec 120 -MaximumRetryCount 3
                if ((Get-Sha256 $download) -cne $expectedHash) {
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

    if ($createConfig) {
        New-Item -ItemType Directory -Force $cargoDirectory | Out-Null
        $pending = Join-Path $tools 'cargo-config.toml'
        [IO.File]::WriteAllText($pending, $cargoEnv + [Environment]::NewLine)
        [IO.File]::Move($pending, $config)
    }
    Write-Host 'Windows toolchain ready.'
} finally {
    $lock.Dispose()
}
