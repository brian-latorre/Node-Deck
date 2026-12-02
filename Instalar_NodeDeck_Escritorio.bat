@echo off
chcp 65001 >nul
setlocal EnableExtensions

cd /d "%~dp0"

echo ============================================================
echo   NodeDeck — Instalador de Acceso Directo e Inicio Windows
echo ============================================================
echo.

where powershell.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] PowerShell no esta disponible en PATH.
    pause
    exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install_desktop_app.ps1" -WithStartup
if errorlevel 1 (
    echo.
    echo [ERROR] Hubo un problema durante la instalacion.
    pause
    exit /b 1
)

echo.
echo Instalacion completada. Puedes cerrar esta ventana.
pause
endlocal
