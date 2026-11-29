$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = (Resolve-Path (Join-Path $scriptDir "..")).Path
$backendDir = Join-Path $repoRoot "backend"
$venvDir = Join-Path $backendDir ".venv"
$venvPython = Join-Path $venvDir "Scripts\python.exe"
$venvPip = Join-Path $venvDir "Scripts\pip.exe"

Write-Host "[1/3] Compilando frontend estatico (dist/)..." -ForegroundColor Cyan
Push-Location $repoRoot
try {
    if (-not (Test-Path (Join-Path $repoRoot "node_modules"))) {
        npm install
    }
    npm run build
} finally {
    Pop-Location
}

if (-not (Test-Path (Join-Path $repoRoot "dist\index.html"))) {
    throw "No se genero dist\index.html tras npm run build."
}

Write-Host "[2/3] Verificando entorno virtual de Python..." -ForegroundColor Cyan
if (-not (Test-Path $venvPython)) {
    python -m venv $venvDir
}

& $venvPip install --upgrade pip | Out-Null
& $venvPip install -r (Join-Path $backendDir "requirements.txt")

Write-Host "[3/3] Verificando compilacion de modulos Python..." -ForegroundColor Cyan
& $venvPython -m compileall -q (Join-Path $backendDir "app") (Join-Path $backendDir "run_desktop.py")

Write-Host ""
Write-Host "[NodeDeck] Compilacion de escritorio completada." -ForegroundColor Green
Write-Host "  Lanzar sin consola : wscript.exe `"$scriptDir\launch_nodedeck.vbs`""
Write-Host "  Lanzar con consola : `"$venvPython`" `"$backendDir\run_desktop.py`""
