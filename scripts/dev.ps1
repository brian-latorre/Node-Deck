#Requires -Version 5.1
<#
.SYNOPSIS
    Launches NodeDeck Phase 3 local dev stack (FastAPI + WebSocket + FastMCP + Vite React).
.DESCRIPTION
    Starts uvicorn on http://127.0.0.1:8765 (--reload) and Vite on http://127.0.0.1:5173
    concurrently, and cleanly terminates both process trees on Ctrl+C.
#>

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RepoRoot "backend"
$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"

if (-not (Test-Path $VenvPython)) {
    Write-Host "[NodeDeck] No se encontro el entorno virtual en: $VenvPython" -ForegroundColor Yellow
    Write-Host "[NodeDeck] Ejecuta primero:" -ForegroundColor Cyan
    Write-Host "  cd backend"
    Write-Host "  python -m venv .venv"
    Write-Host "  .\.venv\Scripts\pip install -r requirements.txt"
    exit 1
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "[NodeDeck] npm no esta disponible en PATH. Instala Node.js 20+." -ForegroundColor Red
    exit 1
}

function Stop-ProcessTree {
    param([System.Diagnostics.Process]$Proc, [string]$Label)
    if ($null -eq $Proc) { return }
    try {
        if (-not $Proc.HasExited) {
            Write-Host "[NodeDeck] Deteniendo $Label (PID $($Proc.Id))..." -ForegroundColor DarkGray
            & taskkill /PID $Proc.Id /T /F 2>$null | Out-Null
        }
    } catch {
        try { $Proc.Kill() } catch {}
    }
}

$BackendProc = $null
$FrontendProc = $null

try {
    Write-Host "[NodeDeck] Iniciando Backend FastAPI + WS + MCP en http://127.0.0.1:8765 ..." -ForegroundColor Cyan
    $BackendProc = Start-Process `
        -FilePath $VenvPython `
        -ArgumentList @("-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8765", "--reload") `
        -WorkingDirectory $BackendDir `
        -NoNewWindow `
        -PassThru

    Start-Sleep -Milliseconds 600

    Write-Host "[NodeDeck] Iniciando Frontend Vite React en http://127.0.0.1:5173 ..." -ForegroundColor Cyan
    $NpmCmd = (Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $NpmCmd) { $NpmCmd = "npm" }

    $FrontendProc = Start-Process `
        -FilePath $NpmCmd `
        -ArgumentList @("run", "dev", "--", "--host", "127.0.0.1", "--port", "5173") `
        -WorkingDirectory $RepoRoot `
        -NoNewWindow `
        -PassThru

    Write-Host ""
    Write-Host "[NodeDeck] Listo:" -ForegroundColor Green
    Write-Host "  Frontend : http://127.0.0.1:5173"
    Write-Host "  API / WS : http://127.0.0.1:8765  (ws://127.0.0.1:8765/ws)"
    Write-Host "  FastMCP  : http://127.0.0.1:8765/mcp"
    Write-Host "  Presiona Ctrl+C para detener ambos procesos." -ForegroundColor DarkGray
    Write-Host ""

    while ($true) {
        if ($BackendProc.HasExited) {
            Write-Host "[NodeDeck] El proceso backend termino con codigo $($BackendProc.ExitCode)." -ForegroundColor Yellow
            break
        }
        if ($FrontendProc.HasExited) {
            Write-Host "[NodeDeck] El proceso frontend termino con codigo $($FrontendProc.ExitCode)." -ForegroundColor Yellow
            break
        }
        Start-Sleep -Milliseconds 400
    }
} finally {
    Write-Host ""
    Write-Host "[NodeDeck] Cerrando stack local..." -ForegroundColor Cyan
    Stop-ProcessTree -Proc $FrontendProc -Label "Frontend Vite"
    Stop-ProcessTree -Proc $BackendProc -Label "Backend FastAPI"
    Write-Host "[NodeDeck] Stack detenido limpiamente." -ForegroundColor Green
}
