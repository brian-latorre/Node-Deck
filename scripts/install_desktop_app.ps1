param(
    [switch]$WithStartup,
    [switch]$NoStartup,
    [switch]$UninstallStartup
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir "..")).Path
Set-Location $repoRoot

Write-Host "============================================================" -ForegroundColor Magenta
Write-Host "  NodeDeck — Instalador de App de Escritorio Windows 11" -ForegroundColor White
Write-Host "============================================================" -ForegroundColor Magenta

$venvPython = Join-Path $repoRoot "backend\.venv\Scripts\python.exe"
$venvPythonW = Join-Path $repoRoot "backend\.venv\Scripts\pythonw.exe"
$runDesktop = Join-Path $repoRoot "backend\run_desktop.py"
$icoPath = Join-Path $repoRoot "assets\nodedeck.ico"
$csSource = Join-Path $repoRoot "scripts\nodedeck_launcher_stub.cs"
$outExe = Join-Path $repoRoot "NodeDeck.exe"

# 1. Generate multi-res Windows icon (assets\nodedeck.ico) if venv Python is available
if ((Test-Path $venvPython) -and (-not (Test-Path $icoPath))) {
    Write-Host "[1/4] Generando icono assets\nodedeck.ico..." -ForegroundColor Cyan
    & $venvPython -c "import sys; from pathlib import Path; sys.path.insert(0, str(Path(r'$repoRoot') / 'backend')); from app.desktop.tray import generate_nodedeck_ico; generate_nodedeck_ico(Path(r'$icoPath'))"
}

# 2. Compile tiny native Win32 GUI launcher (NodeDeck.exe) using built-in Windows .NET csc.exe
$cscCandidates = @(
    (Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"),
    (Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe")
)
$cscExe = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($cscExe -and (Test-Path $csSource)) {
    Write-Host "[2/4] Compilando lanzador nativo NodeDeck.exe..." -ForegroundColor Cyan
    $cscArgs = @("/nologo", "/target:winexe", "/optimize+", "/out:$outExe")
    if (Test-Path $icoPath) {
        $cscArgs += "/win32icon:$icoPath"
    }
    $cscArgs += $csSource
    & $cscExe @cscArgs
    if ($LASTEXITCODE -eq 0 -and (Test-Path $outExe)) {
        Write-Host "  OK -> $outExe" -ForegroundColor Green
    } else {
        Write-Host "  Aviso: No se pudo compilar NodeDeck.exe; se usara pythonw.exe directo." -ForegroundColor Yellow
    }
} else {
    Write-Host "[2/4] csc.exe no disponible; se usara pythonw.exe directo en el acceso directo." -ForegroundColor Yellow
}

# Resolve best shortcut target (NEVER .vbs, which VS Code / WSH can hijack on Windows 11)
if (Test-Path $outExe) {
    $targetPath = $outExe
    $normalArgs = ""
    $trayArgs = "--tray"
} elseif (Test-Path $venvPythonW) {
    $targetPath = $venvPythonW
    $normalArgs = "-u `"$runDesktop`""
    $trayArgs = "-u `"$runDesktop`" --tray"
} else {
    $targetPath = Join-Path $repoRoot "Iniciar_NodeDeck.bat"
    $normalArgs = ""
    $trayArgs = "--tray"
}

function New-NodeDeckShortcut {
    param(
        [string]$ShortcutPath,
        [string]$Target,
        [string]$Arguments,
        [string]$Description
    )
    $parent = Split-Path -Parent $ShortcutPath
    if (-not (Test-Path $parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    $wsh = New-Object -ComObject WScript.Shell
    $sc = $wsh.CreateShortcut($ShortcutPath)
    $sc.TargetPath = $Target
    $sc.Arguments = $Arguments
    $sc.WorkingDirectory = $repoRoot
    $sc.Description = $Description
    if (Test-Path $icoPath) {
        $sc.IconLocation = "$icoPath,0"
    }
    $sc.Save()
}

$desktopDir = [Environment]::GetFolderPath("Desktop")
$programsDir = [Environment]::GetFolderPath("Programs")
$startupDir = [Environment]::GetFolderPath("Startup")

$desktopLnk = Join-Path $desktopDir "NodeDeck.lnk"
$startMenuLnk = Join-Path $programsDir "NodeDeck.lnk"
$startupLnk = Join-Path $startupDir "NodeDeck.lnk"

# 3. Create Desktop & Start Menu shortcuts (double-click ready & pinnable to Taskbar)
Write-Host "[3/4] Creando accesos directos en Escritorio y Menu Inicio..." -ForegroundColor Cyan
New-NodeDeckShortcut -ShortcutPath $desktopLnk -Target $targetPath -Arguments $normalArgs -Description "NodeDeck — Centro de control local"
New-NodeDeckShortcut -ShortcutPath $startMenuLnk -Target $targetPath -Arguments $normalArgs -Description "NodeDeck — Centro de control local"
Write-Host "  Escritorio : $desktopLnk" -ForegroundColor Green
Write-Host "  Menu Inicio: $startMenuLnk" -ForegroundColor Green

# 4. Configure Windows Startup (shell:startup with --tray, cleaning legacy HKCU Run duplicate)
$runKeyPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
if (Test-Path $runKeyPath) {
    $legacy = Get-ItemProperty -Path $runKeyPath -Name "NodeDeck" -ErrorAction SilentlyContinue
    if ($null -ne $legacy) {
        Remove-ItemProperty -Path $runKeyPath -Name "NodeDeck" -ErrorAction SilentlyContinue
    }
}

$enableStartup = $true
if ($NoStartup -or $UninstallStartup) {
    $enableStartup = $false
} elseif ($WithStartup) {
    $enableStartup = $true
}

if ($enableStartup) {
    Write-Host "[4/4] Configurando inicio automatico con Windows (silencioso en bandeja)..." -ForegroundColor Cyan
    New-NodeDeckShortcut -ShortcutPath $startupLnk -Target $targetPath -Arguments $trayArgs -Description "NodeDeck — Iniciar en bandeja con Windows"
    Write-Host "  Inicio     : $startupLnk (--tray)" -ForegroundColor Green
} else {
    Write-Host "[4/4] Desactivando inicio automatico con Windows..." -ForegroundColor Yellow
    if (Test-Path $startupLnk) {
        Remove-Item -Path $startupLnk -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ""
Write-Host "Listo! Ya puedes:" -ForegroundColor Green
Write-Host "  - Abrir NodeDeck con doble clic desde el Escritorio o NodeDeck.exe" -ForegroundColor White
Write-Host "  - Buscar 'NodeDeck' en el Menu Inicio y anclarlo a la barra de tareas" -ForegroundColor White
Write-Host "  - Usar Alt+Q o clic en el icono de bandeja para abrir/ocultar al instante" -ForegroundColor White
