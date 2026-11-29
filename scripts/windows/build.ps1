#requires -Version 7.0
$ErrorActionPreference = 'Stop'

$usage = @'
Usage: pnpm build:windows [exe|nsis|all]
Native Windows x64 build; exe exports a complete portable ZIP. Default: all.
'@
$modes = @($args | Where-Object { $_ -cne '--' })
if ($modes.Count -eq 1 -and $modes[0] -cin @('--help', '-h')) {
    Write-Output $usage
    return
}
$mode = if ($modes.Count -eq 0) { 'all' } else { $modes[0] }
if ($modes.Count -gt 1 -or $mode -cnotin @('exe', 'nsis', 'all')) { throw $usage }

& "$PSScriptRoot/steps/verify-build-env.ps1" $mode
$release = & "$PSScriptRoot/steps/compile.ps1" $mode
& "$PSScriptRoot/steps/package-artifacts.ps1" $mode -ReleaseDirectory $release
