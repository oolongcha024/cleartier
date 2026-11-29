#requires -Version 7.0
$ErrorActionPreference = 'Stop'

& "$PSScriptRoot/steps/setup-toolchain.ps1"
& "$PSScriptRoot/steps/sync-core-resources.ps1"
