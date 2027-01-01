<#
.SYNOPSIS
    Syncs GAMESHUB_APP_ID and GAMESHUB_APP_PRIVATE_KEY secrets to all private repos listed in games.yml.

.EXAMPLE
    .\scripts\sync-secrets.ps1 -PrivateKeyPath "C:\Users\me\Downloads\gameshub-publisher.pem"
    Reads AppId from the gitignored .gameshub-app-id file at the repo root when present.

.EXAMPLE
    .\scripts\sync-secrets.ps1 -AppId "1234567" -PrivateKeyPath "C:\Users\me\Downloads\gameshub-publisher.pem"

.EXAMPLE
    .\scripts\sync-secrets.ps1 -PrivateKeyPath "C:\keys\app.pem" -Repos @('Astroon','shooter')
#>

[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$AppId = '',

    [Parameter(Mandatory = $true)]
    [string]$PrivateKeyPath,

    [string]$AppIdPath = '',

    [string]$ConfigPath = '',

    [string[]]$Repos = @()
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot

if ([string]::IsNullOrWhiteSpace($ConfigPath)) {
    $ConfigPath = Join-Path $repoRoot 'games.yml'
}

if ([string]::IsNullOrWhiteSpace($AppIdPath)) {
    $AppIdPath = Join-Path $repoRoot '.gameshub-app-id'
}

if ([string]::IsNullOrWhiteSpace($AppId)) {
    if (Test-Path $AppIdPath) {
        $AppId = (Get-Content -Path $AppIdPath -Raw).Trim()
    }
    if ([string]::IsNullOrWhiteSpace($AppId)) {
        throw "AppId was not supplied and could not be read from '$AppIdPath'. Pass -AppId <id> or store the numeric App ID in $AppIdPath."
    }
}

if (-not (Test-Path $ConfigPath)) {
    throw "Config file not found: $ConfigPath"
}

if (-not (Test-Path $PrivateKeyPath)) {
    throw "Private key file not found: $PrivateKeyPath"
}

if (-not (Get-Command 'gh' -ErrorAction SilentlyContinue)) {
    throw "GitHub CLI ('gh') is required. Install from https://cli.github.com/"
}

& gh auth status *> $null
if ($LASTEXITCODE -ne 0) {
    throw "GitHub CLI is not authenticated. Run 'gh auth login' first."
}

$lines = Get-Content -Path $ConfigPath
$owner = ''
$targets = @()

foreach ($line in $lines) {
    if ($line -match '^\s*owner:\s*([^\s#]+)') {
        $owner = $matches[1].Trim('"', "'")
    } elseif ($line -match '^\s*-\s*repo:\s*([^\s#]+)') {
        $repoEntry = $matches[1].Trim('"', "'")
        $targets += $repoEntry
    }
}

if ($targets.Count -eq 0) {
    throw "No repositories found in $ConfigPath"
}

$fullTargets = $targets | ForEach-Object {
    if ($_ -match '/') { $_ } else { "$owner/$_" }
}

if ($Repos.Count -gt 0) {
    $filterSet = $Repos | ForEach-Object { $_.ToLowerInvariant() }
    $fullTargets = $fullTargets | Where-Object {
        $short = ($_ -split '/')[-1].ToLowerInvariant()
        ($filterSet -contains $short) -or ($filterSet -contains $_.ToLowerInvariant())
    }
}

if (-not $fullTargets -or $fullTargets.Count -eq 0) {
    throw "No matching repositories to update."
}

$privateKey = Get-Content -Path $PrivateKeyPath -Raw

foreach ($fullRepo in $fullTargets) {
    if ($PSCmdlet.ShouldProcess($fullRepo, "Set GAMESHUB_APP_ID and GAMESHUB_APP_PRIVATE_KEY")) {
        Write-Host "==> Syncing secrets to $fullRepo..." -ForegroundColor Cyan

        $AppId.Trim() | & gh secret set GAMESHUB_APP_ID --repo $fullRepo
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to set GAMESHUB_APP_ID on $fullRepo"
        }

        $privateKey | & gh secret set GAMESHUB_APP_PRIVATE_KEY --repo $fullRepo
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to set GAMESHUB_APP_PRIVATE_KEY on $fullRepo"
        }

        Write-Host "    Done." -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "All target repositories updated." -ForegroundColor Green
