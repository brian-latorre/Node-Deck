# NodeDeck Self-Update Script (Windows PowerShell)
# Performs: git pull -> conditional dependency sync -> graceful stop -> Vite build -> silent relaunch
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RepoRoot

$LogFile = Join-Path $RepoRoot "launcher_debug.log"
$HashCacheFile = Join-Path $RepoRoot ".nodedeck_update_hashes.json"
$VenvPython = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"
$NativeExe = Join-Path $RepoRoot "NodeDeck.exe"
$SilentVbs = Join-Path $RepoRoot "Iniciar_NodeDeck_Silencioso.vbs"
$LaunchVbs = Join-Path $RepoRoot "scripts\launch_nodedeck.vbs"
$DesktopInstaller = Join-Path $RepoRoot "scripts\install_desktop_app.ps1"

function Write-UpdateLog {
    param([string]$Message)
    $stamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $line = "[$stamp] [update] $Message"
    Write-Host $line
    try {
        Add-Content -Path $LogFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch {
        # Never abort update if launcher_debug.log is temporarily held open by the running instance
    }
}

function Get-FileSha256 {
    param([string]$Path)
    if (Test-Path $Path) {
        return (Get-FileHash -Path $Path -Algorithm SHA256).Hash
    }
    return ""
}

Write-UpdateLog "Iniciando actualizacion de NodeDeck en $RepoRoot"

# Load cached hashes
$prevHashes = @{
    nodeLock = ""
    pyReqs   = ""
}
if (Test-Path $HashCacheFile) {
    try {
        $parsed = Get-Content -Path $HashCacheFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($parsed.nodeLock) { $prevHashes.nodeLock = [string]$parsed.nodeLock }
        if ($parsed.pyReqs)   { $prevHashes.pyReqs   = [string]$parsed.pyReqs }
    } catch {
        Write-UpdateLog "Aviso: cache de hashes invalido, se regenerara."
    }
}

# 1. Pull latest changes (nodedeck.local.json & backend/data/ are Git-ignored and untouched)
Write-UpdateLog "Ejecutando git pull..."
& git pull --ff-only 2>&1 | ForEach-Object { Write-UpdateLog "$_" }
if ($LASTEXITCODE -ne 0) {
    Write-UpdateLog "ERROR: git pull fallo (codigo $LASTEXITCODE). Revisa cambios locales (recuerda usar nodedeck.local.json para ajustes locales)."
    exit $LASTEXITCODE
}

# 2. Conditional Node dependencies install
$nodeHashTarget = Join-Path $RepoRoot "package-lock.json"
if (-not (Test-Path $nodeHashTarget)) {
    $nodeHashTarget = Join-Path $RepoRoot "package.json"
}
$currentNodeHash = Get-FileSha256 $nodeHashTarget
if ($currentNodeHash -ne $prevHashes.nodeLock -or -not (Test-Path (Join-Path $RepoRoot "node_modules"))) {
    Write-UpdateLog "Dependencias Node actualizadas -> ejecutando npm install..."
    & npm install 2>&1 | ForEach-Object { Write-UpdateLog "$_" }
    if ($LASTEXITCODE -ne 0) {
        Write-UpdateLog "ERROR: npm install fallo."
        exit $LASTEXITCODE
    }
} else {
    Write-UpdateLog "Sin cambios en package-lock.json (npm install omitido)."
}

# 3. Conditional Python dependencies install
$pyReqsPath = Join-Path $RepoRoot "backend\requirements.txt"
$currentPyHash = Get-FileSha256 $pyReqsPath
if ((Test-Path $VenvPython) -and ($currentPyHash -ne $prevHashes.pyReqs)) {
    Write-UpdateLog "Dependencias Python actualizadas -> pip install -r backend/requirements.txt..."
    & $VenvPython -m pip install -r $pyReqsPath 2>&1 | ForEach-Object { Write-UpdateLog "$_" }
    if ($LASTEXITCODE -ne 0) {
        Write-UpdateLog "ERROR: pip install fallo."
        exit $LASTEXITCODE
    }
} else {
    Write-UpdateLog "Sin cambios en backend/requirements.txt (pip install omitido)."
}

# Save updated hashes
@{
    nodeLock = $currentNodeHash
    pyReqs   = $currentPyHash
    updatedAt = (Get-Date).ToString("o")
} | ConvertTo-Json | Set-Content -Path $HashCacheFile -Encoding UTF8

# 4. Gracefully stop active NodeDeck desktop process before rebuilding dist/
Write-UpdateLog "Deteniendo instancia activa de NodeDeck (si existe)..."
try {
    $running = Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" |
        Where-Object { $_.CommandLine -and $_.CommandLine -like "*run_desktop.py*" }
    foreach ($proc in $running) {
        Write-UpdateLog "Deteniendo PID $($proc.ProcessId)..."
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
    if ($running) {
        Start-Sleep -Milliseconds 900
    }
} catch {
    Write-UpdateLog "Aviso al cerrar instancia anterior: $($_.Exception.Message)"
}

# 5. Build frontend bundle
Write-UpdateLog "Compilando frontend (npm run build)..."
& npm run build 2>&1 | ForEach-Object { Write-UpdateLog "$_" }
if ($LASTEXITCODE -ne 0) {
    Write-UpdateLog "ERROR: npm run build fallo."
    exit $LASTEXITCODE
}

# 5b. Refresh native NodeDeck.exe if user already installed it
if ((Test-Path $NativeExe) -and (Test-Path $DesktopInstaller)) {
    try {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $DesktopInstaller -NoStartup | Out-Null
    } catch {
        Write-UpdateLog "Aviso al refrescar NodeDeck.exe: $($_.Exception.Message)"
    }
}

# 6. Relaunch NodeDeck silently
if (Test-Path $NativeExe) {
    Write-UpdateLog "Relanzando NodeDeck via NodeDeck.exe..."
    Start-Process -FilePath $NativeExe -WorkingDirectory $RepoRoot
    Write-UpdateLog "Actualizacion completada correctamente."
} elseif (Test-Path $SilentVbs) {
    Write-UpdateLog "Relanzando NodeDeck via Iniciar_NodeDeck_Silencioso.vbs..."
    Start-Process -FilePath "wscript.exe" -ArgumentList "`"$SilentVbs`"" -WorkingDirectory $RepoRoot
    Write-UpdateLog "Actualizacion completada correctamente."
} elseif (Test-Path $LaunchVbs) {
    Write-UpdateLog "Relanzando NodeDeck via scripts\launch_nodedeck.vbs..."
    Start-Process -FilePath "wscript.exe" -ArgumentList "`"$LaunchVbs`"" -WorkingDirectory $RepoRoot
    Write-UpdateLog "Actualizacion completada correctamente."
} else {
    Write-UpdateLog "AVISO: No se encontro lanzador de NodeDeck."
}
