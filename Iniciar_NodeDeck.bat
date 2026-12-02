@echo off
chcp 65001 >nul
setlocal EnableExtensions

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
cd /d "%ROOT_DIR%"

set "START_IN_TRAY="
if /I "%~1"=="--tray" set "START_IN_TRAY=--tray"
if /I "%~1"=="--start-in-tray" set "START_IN_TRAY=--tray"

set "PORT=8765"

REM --- 0. Fast path: if NodeDeck is already running on 127.0.0.1:8765, wake window and exit ---
powershell.exe -NoProfile -NonInteractive -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { if ('%START_IN_TRAY%' -eq '') { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:%PORT%/api/window/focus' -TimeoutSec 2 | Out-Null }; exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
    exit /b 0
)

REM --- 1. Verify Node.js and Python are installed ---
where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js no esta instalado o no se encuentra en PATH.
    echo Descarga Node.js LTS desde https://nodejs.org y vuelve a ejecutar este lanzador.
    pause
    exit /b 1
)

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python 3.11+ no esta instalado o no se encuentra en PATH.
    echo Instala Python desde https://python.org marcando "Add Python to PATH".
    pause
    exit /b 1
)

REM --- 2. Auto-create .env files from .env.example if missing ---
if not exist "%ROOT_DIR%\.env" (
    if exist "%ROOT_DIR%\.env.example" (
        copy /Y "%ROOT_DIR%\.env.example" "%ROOT_DIR%\.env" >nul
    )
)
if not exist "%ROOT_DIR%\backend\.env" (
    if exist "%ROOT_DIR%\backend\.env.example" (
        copy /Y "%ROOT_DIR%\backend\.env.example" "%ROOT_DIR%\backend\.env" >nul
    )
)

REM --- 3. Deterministic SHA-256 hash check for Node dependencies & dist/index.html ---
set "CURRENT_NODE_HASH="
for /f "usebackq delims=" %%H in (`node -e "const fs=require('fs'),c=require('crypto'),h=c.createHash('sha256');for(const f of ['package.json','package-lock.json']){if(fs.existsSync(f))h.update(fs.readFileSync(f));}console.log(h.digest('hex'));"`) do set "CURRENT_NODE_HASH=%%H"

set "LAST_NODE_HASH="
if exist "%ROOT_DIR%\.last_build_hash" (
    set /p LAST_NODE_HASH=<"%ROOT_DIR%\.last_build_hash"
)

set "NEED_NODE_BUILD=0"
if not exist "%ROOT_DIR%\node_modules" set "NEED_NODE_BUILD=1"
if not exist "%ROOT_DIR%\dist\index.html" set "NEED_NODE_BUILD=1"
if /I not "%CURRENT_NODE_HASH%"=="%LAST_NODE_HASH%" set "NEED_NODE_BUILD=1"

if "%NEED_NODE_BUILD%"=="1" (
    echo [NodeDeck] Instalando dependencias de frontend y compilando dist/...
    call npm install || call npm install --legacy-peer-deps
    if errorlevel 1 (
        echo [ERROR] Fallo npm install.
        pause
        exit /b 1
    )
    call npm run build
    if errorlevel 1 (
        echo [ERROR] Fallo npm run build.
        pause
        exit /b 1
    )
    >"%ROOT_DIR%\.last_build_hash" echo %CURRENT_NODE_HASH%
)

REM --- 4. Deterministic SHA-256 hash check for backend\.venv and backend\requirements.txt ---
set "VENV_DIR=%ROOT_DIR%\backend\.venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"
set "VENV_PYW=%VENV_DIR%\Scripts\pythonw.exe"

set "CURRENT_PY_HASH="
for /f "usebackq delims=" %%H in (`node -e "const fs=require('fs'),c=require('crypto'),h=c.createHash('sha256');if(fs.existsSync('backend/requirements.txt'))h.update(fs.readFileSync('backend/requirements.txt'));console.log(h.digest('hex'));"`) do set "CURRENT_PY_HASH=%%H"

set "LAST_PY_HASH="
if exist "%ROOT_DIR%\.last_py_hash" (
    set /p LAST_PY_HASH=<"%ROOT_DIR%\.last_py_hash"
)

set "NEED_PY_INSTALL=0"
if not exist "%VENV_PY%" set "NEED_PY_INSTALL=1"
if /I not "%CURRENT_PY_HASH%"=="%LAST_PY_HASH%" set "NEED_PY_INSTALL=1"

if "%NEED_PY_INSTALL%"=="1" (
    echo [NodeDeck] Preparando entorno Python en backend\.venv...
    if not exist "%VENV_PY%" (
        python -m venv "%VENV_DIR%"
        if errorlevel 1 (
            echo [ERROR] No se pudo crear el entorno virtual backend\.venv.
            pause
            exit /b 1
        )
    )
    "%VENV_PY%" -m pip install --upgrade pip >nul 2>&1
    "%VENV_PY%" -m pip install -r "%ROOT_DIR%\backend\requirements.txt"
    if errorlevel 1 (
        echo [ERROR] Fallo pip install -r backend\requirements.txt.
        pause
        exit /b 1
    )
    >"%ROOT_DIR%\.last_py_hash" echo %CURRENT_PY_HASH%
)

REM --- 5. Compile native NodeDeck.exe if missing (instant double-click app) ---
if not exist "%ROOT_DIR%\NodeDeck.exe" (
    if exist "%ROOT_DIR%\scripts\install_desktop_app.ps1" (
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT_DIR%\scripts\install_desktop_app.ps1" -NoStartup >nul 2>&1
    )
)

REM --- 6. Free stale listener on target port if not a healthy NodeDeck ---
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
    if not "%%P"=="0" (
        taskkill /PID %%P /F >nul 2>&1
    )
)

REM --- 7. Launch NodeDeck desktop app cleanly (single-writer to launcher_debug.log inside run_desktop.py) ---
if exist "%VENV_PYW%" (
    start "" /D "%ROOT_DIR%" "%VENV_PYW%" -u "%ROOT_DIR%\backend\run_desktop.py" %START_IN_TRAY%
) else (
    start "" /B /D "%ROOT_DIR%" "%VENV_PY%" -u "%ROOT_DIR%\backend\run_desktop.py" %START_IN_TRAY%
)

REM --- 8. Poll /api/health up to 25 seconds so startup is verified ---
for /L %%I in (1,1,25) do (
    powershell.exe -NoProfile -NonInteractive -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
    if not errorlevel 1 (
        goto :health_ready
    )
    timeout /t 1 /nobreak >nul
)

echo [AVISO] NodeDeck tardo mas de 25s en responder en http://127.0.0.1:%PORT%/api/health.
echo Revisa launcher_debug.log en "%ROOT_DIR%\launcher_debug.log".
pause
exit /b 1

:health_ready
endlocal
exit /b 0
