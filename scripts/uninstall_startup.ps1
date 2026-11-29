param(
    [string]$AppName = "NodeDeck"
)

$ErrorActionPreference = "Stop"

$runKeyPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"

if (Test-Path $runKeyPath) {
    $existing = Get-ItemProperty -Path $runKeyPath -Name $AppName -ErrorAction SilentlyContinue
    if ($null -ne $existing) {
        Remove-ItemProperty -Path $runKeyPath -Name $AppName -ErrorAction Stop
        Write-Host "[NodeDeck] Inicio automatico eliminado correctamente ($AppName)." -ForegroundColor Yellow
        exit 0
    }
}

Write-Host "[NodeDeck] No se encontro entrada de inicio automatico para $AppName." -ForegroundColor Cyan
