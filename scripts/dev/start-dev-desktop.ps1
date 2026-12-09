<#
.SYNOPSIS
  Opens the OneSoft ERP development copy as a desktop (Electron) window with
  live reload. Starts, only when not already running:
    1. A dedicated dev PostgreSQL instance (C:\OneSoftDev\pgdata, port 5440).
    2. server-app (port 3000), rebuilt from source at each launch, against
       the dev database only.
    3. client-app Vite dev server (port 5000, localhost only).
    4. The Electron window pointed at the Vite dev server (ONESOFT_DEV_URL).

  Customer databases and C:\ProgramData\OneSoft are never used: the server is
  pointed at a separate config path and data directory under C:\OneSoftDev.
#>
param([string]$Database = 'onesoft_dev')
$ErrorActionPreference = 'Stop'

# Only one launcher at a time (double-clicks would otherwise start duplicates).
$launcherMutex = New-Object System.Threading.Mutex($false, 'Local\OneSoftERP-DevLauncher')
if (-not $launcherMutex.WaitOne(0)) { exit 0 }

$RepoRoot  = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$DevRoot   = 'C:\OneSoftDev'
$PgBin     = 'C:\Program Files\PostgreSQL\18\bin'
$PgData    = Join-Path $DevRoot 'pgdata'
$PgPort    = 5440
$LogDir    = Join-Path $DevRoot 'logs'
$ServerUrl = 'http://127.0.0.1:3000/api/health'
$UiUrl     = 'http://localhost:5000'

foreach ($d in @($LogDir, (Join-Path $DevRoot 'data'), (Join-Path $DevRoot 'uploads'), (Join-Path $DevRoot 'backups'))) {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
}

function Write-Step([string]$Message) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $Message
  Write-Host $line
  Add-Content -Path (Join-Path $LogDir 'launcher.log') -Value $line
}

function Test-Port([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Wait-Url([string]$Url, [int]$TimeoutSeconds, [string]$Name) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
      if ($r.StatusCode -lt 500) { return }
    } catch {}
    Start-Sleep -Seconds 2
  }
  throw "$Name did not respond at $Url within $TimeoutSeconds seconds. See $LogDir"
}

try {
  # 1. Dedicated dev PostgreSQL
  if (-not (Test-Port $PgPort)) {
    Write-Step "Starting dev PostgreSQL on port $PgPort"
    Start-Process -FilePath (Join-Path $PgBin 'pg_ctl.exe') -WindowStyle Hidden `
      -ArgumentList @('-D', "`"$PgData`"", '-l', "`"$(Join-Path $LogDir 'postgres.log')`"", 'start')
    $deadline = (Get-Date).AddSeconds(30)
    while (-not (Test-Port $PgPort) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
    if (-not (Test-Port $PgPort)) { throw "Dev PostgreSQL did not start. See $LogDir\postgres.log" }
  }

  # Environment shared by the dev server — dev database and dev folders only.
  $env:NODE_ENV         = 'development'
  $env:PORT             = '3000'
  $env:DATABASE_URL     = "postgresql://onesoft_dev@127.0.0.1:$PgPort/$Database"
  $env:ONESOFT_CONFIG   = Join-Path $DevRoot 'config\onesoft.config.json'
  $env:ONESOFT_DATA_DIR = Join-Path $DevRoot 'data'
  $env:UPLOADS_DIR      = Join-Path $DevRoot 'uploads'
  $env:BACKUP_DIR       = Join-Path $DevRoot 'backups'
  $env:LOG_DIR          = $LogDir

  # 2. server-app — rebuilt from source on every launch, then run from the
  #    bundle (the same way it runs for customers). `tsx watch` is not used
  #    because Node 24 cannot link some CommonJS named exports from installer/core.
  if (-not (Test-Port 3000)) {
    Write-Step 'Building and starting server-app on port 3000'
    Start-Process -FilePath 'cmd.exe' -WindowStyle Hidden -WorkingDirectory (Join-Path $RepoRoot 'server-app') `
      -ArgumentList @('/c', "node build.mjs --dev > `"$(Join-Path $LogDir 'server-build.log')`" 2>&1 && node dist/index.mjs > `"$(Join-Path $LogDir 'server.log')`" 2>&1")
  }

  # 3. client-app (Vite dev server, localhost only)
  if (-not (Test-Port 5000)) {
    Write-Step 'Starting client-app (Vite) on port 5000'
    Start-Process -FilePath 'cmd.exe' -WindowStyle Hidden -WorkingDirectory (Join-Path $RepoRoot 'client-app') `
      -ArgumentList @('/c', "node node_modules/vite/bin/vite.js --host 127.0.0.1 >`"$(Join-Path $LogDir 'client.log')`" 2>&1")
  }

  Wait-Url $ServerUrl 180 'server-app'
  Write-Step 'server-app is up'
  Wait-Url $UiUrl 120 'client-app'
  Write-Step 'client-app is up'

  # 4. Electron window on the live UI
  $env:ONESOFT_DEV_URL = $UiUrl
  $electronExe = Join-Path $RepoRoot 'electron\node_modules\electron\dist\electron.exe'
  if (-not (Test-Path $electronExe)) { throw "Electron is not installed: $electronExe (run npm install in electron\)" }
  Write-Step 'Opening the OneSoft ERP dev window'
  Start-Process -FilePath $electronExe -WorkingDirectory (Join-Path $RepoRoot 'electron') -ArgumentList '.'
} catch {
  Write-Step "FAILED: $($_.Exception.Message)"
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($_.Exception.Message, 'OneSoft ERP - Dev') | Out-Null
  exit 1
}
