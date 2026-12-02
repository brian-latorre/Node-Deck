param(
    [string]$AppName = "NodeDeck"
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$installer = Join-Path $scriptDir "install_desktop_app.ps1"

if (Test-Path $installer) {
    & $installer -WithStartup
    exit $LASTEXITCODE
}

Write-Error "No se encontro scripts\install_desktop_app.ps1."
exit 1
