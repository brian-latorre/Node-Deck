param(
    [string]$AppName = "NodeDeck"
)

$ErrorActionPreference = "Stop"

$removedAny = $false

# 1. Remove Windows Startup folder shortcut (%APPDATA%\...\Startup\NodeDeck.lnk)
$startupDir = [Environment]::GetFolderPath("Startup")
$startupLnk = Join-Path $startupDir "$AppName.lnk"
if (Test-Path $startupLnk) {
    Remove-Item -Path $startupLnk -Force -ErrorAction Stop
    Write-Host "[NodeDeck] Acceso directo de inicio eliminado: $startupLnk" -ForegroundColor Yellow
    $removedAny = $true
}

# 2. Remove legacy HKCU Run registry entry if present
$runKeyPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
if (Test-Path $runKeyPath) {
    $existing = Get-ItemProperty -Path $runKeyPath -Name $AppName -ErrorAction SilentlyContinue
    if ($null -ne $existing) {
        Remove-ItemProperty -Path $runKeyPath -Name $AppName -ErrorAction Stop
        Write-Host "[NodeDeck] Entrada de registro HKCU Run eliminada ($AppName)." -ForegroundColor Yellow
        $removedAny = $true
    }
}

if (-not $removedAny) {
    Write-Host "[NodeDeck] No se encontro configuracion de inicio automatico para $AppName." -ForegroundColor Cyan
}
