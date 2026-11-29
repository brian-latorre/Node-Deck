param(
    [string]$AppName = "NodeDeck"
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbsPath = (Resolve-Path (Join-Path $scriptDir "launch_nodedeck.vbs")).Path
$runKeyPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$command = "wscript.exe `"$vbsPath`""

if (-not (Test-Path $runKeyPath)) {
    New-Item -Path $runKeyPath -Force | Out-Null
}

Set-ItemProperty -Path $runKeyPath -Name $AppName -Value $command

Write-Host "[NodeDeck] Inicio automatico registrado en HKCU Run." -ForegroundColor Green
Write-Host "  Clave : $runKeyPath\$AppName"
Write-Host "  Valor : $command"
