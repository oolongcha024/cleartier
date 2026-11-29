function Assert-WindowsHost {
    if (-not $IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture -ne 'X64') {
        throw 'Native builds require Windows x64. Use the manual GitHub Actions Windows build from Linux.'
    }
}

function Get-CanonicalDirectory([IO.DirectoryInfo]$Directory) {
    if ($Directory.Parent) {
        $parent = Get-CanonicalDirectory $Directory.Parent
        $Directory = [IO.DirectoryInfo]::new((Join-Path $parent $Directory.Name))
    }
    if ($Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        $target = (Get-Item -LiteralPath $Directory.FullName -Force).Target
        if ($target) {
            if (-not [IO.Path]::IsPathRooted($target)) { $target = Join-Path $Directory.Parent.FullName $target }
            return Get-CanonicalDirectory ([IO.DirectoryInfo]::new($target))
        }
    }
    $Directory.FullName
}

function Get-WindowsRoot {
    Get-CanonicalDirectory ([IO.DirectoryInfo]::new((Join-Path $PSScriptRoot '../../..')))
}

function Get-WindowsContract([string]$Root) {
    (Get-Content -LiteralPath (Join-Path $Root 'scripts/release/contract.json') -Raw | ConvertFrom-Json).windows
}

function Get-AppVersion([string]$Root) {
    (Get-Content -LiteralPath (Join-Path $Root 'package.json') -Raw | ConvertFrom-Json).version
}

function Get-WindowsBundleResources([string]$Root) {
    (Get-Content -LiteralPath (Join-Path $Root 'src-tauri/tauri.windows.conf.json') -Raw | ConvertFrom-Json -AsHashtable).bundle.resources
}

function Invoke-BuildTool([string]$Command, [string[]]$Arguments) {
    $PSNativeCommandUseErrorActionPreference = $false
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed (exit $LASTEXITCODE)." }
}

function Get-Sha256([string]$Path) {
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Assert-BuildDirectory([string]$Root, [string]$Path) {
    $directory = [IO.Path]::GetFullPath($Root)
    $relative = [IO.Path]::GetRelativePath($directory, $Path)
    if ($relative -eq '.') { return }
    if ([IO.Path]::IsPathRooted($relative) -or $relative -eq '..' -or $relative.StartsWith('..\', [StringComparison]::Ordinal)) {
        throw "Build directory is outside its root: $Path"
    }
    # The caller chooses the root. Check generated directories beneath it before following them.
    foreach ($segment in $relative.Split([IO.Path]::DirectorySeparatorChar)) {
        $directory = Join-Path $directory $segment
        $item = Get-Item -LiteralPath $directory -Force -ErrorAction SilentlyContinue
        if ($item -and (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
            throw "Unexpected build directory: $directory"
        }
    }
}

function Remove-GeneratedPath([string]$Root, [string]$Path) {
    $fullPath = [IO.Path]::GetFullPath($Path)
    Assert-BuildDirectory $Root ([IO.Path]::GetDirectoryName($fullPath))
    $item = Get-Item -LiteralPath $fullPath -Force -ErrorAction SilentlyContinue
    if (-not $item) { return }
    if ($item.PSIsContainer -and -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $fullPath -Recurse -Force
    } else {
        Remove-Item -LiteralPath $fullPath -Force
    }
}

function Open-WindowsLock([string]$Root, [string]$Name) {
    $directory = Join-Path $Root '.cache/windows-build-tools'
    Assert-BuildDirectory $Root $directory
    [IO.Directory]::CreateDirectory($directory) | Out-Null
    $path = Join-Path $directory "$Name.lock"
    $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
        throw "Unexpected lock path: $path"
    }
    [IO.File]::Open($path, 'OpenOrCreate', 'ReadWrite', 'None')
}

$compileInfoName = 'cleartier-compile-info.json'
$windowsRuntimeFiles = @('wintun.dll', 'Packet.dll', 'WinDivert64.sys')
