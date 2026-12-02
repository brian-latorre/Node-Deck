from __future__ import annotations

import logging
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger("nodedeck.desktop.windows_integration")

CREATE_NO_WINDOW = 0x08000000
STARTUP_RUN_REG_KEY = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
STARTUP_REG_VALUE = "NodeDeck"


def get_repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def ensure_icon_file(repo_root: Optional[Path] = None) -> Path:
    root = (repo_root or get_repo_root()).resolve()
    ico_path = root / "assets" / "nodedeck.ico"
    if not ico_path.is_file():
        try:
            from app.desktop.tray import generate_nodedeck_ico

            generate_nodedeck_ico(ico_path)
        except Exception as exc:
            logger.debug("No se pudo generar nodedeck.ico: %s", exc)
    return ico_path


def find_csc_compiler() -> Optional[Path]:
    """Finds built-in Windows .NET Framework C# compiler (zero external dependencies)."""
    if os.name != "nt":
        return None
    windir = Path(os.environ.get("WINDIR", r"C:\Windows"))
    candidates = [
        windir / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe",
        windir / "Microsoft.NET" / "Framework" / "v4.0.30319" / "csc.exe",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def compile_native_launcher_exe(repo_root: Optional[Path] = None) -> Optional[Path]:
    """
    Compiles scripts/nodedeck_launcher_stub.cs into a tiny (~8 KB) native Win32 GUI
    executable (<repo_root>/NodeDeck.exe) with embedded NodeDeck icon.
    """
    if os.name != "nt":
        return None

    root = (repo_root or get_repo_root()).resolve()
    cs_source = root / "scripts" / "nodedeck_launcher_stub.cs"
    out_exe = root / "NodeDeck.exe"
    if not cs_source.is_file():
        return out_exe if out_exe.is_file() else None

    csc = find_csc_compiler()
    if csc is None:
        return out_exe if out_exe.is_file() else None

    ico_path = ensure_icon_file(root)
    cmd = [
        str(csc),
        "/nologo",
        "/target:winexe",
        "/optimize+",
        f"/out:{out_exe}",
    ]
    if ico_path.is_file():
        cmd.append(f"/win32icon:{ico_path}")
    cmd.append(str(cs_source))

    try:
        res = subprocess.run(
            cmd,
            cwd=str(root),
            capture_output=True,
            text=True,
            timeout=25.0,
            check=False,
            creationflags=CREATE_NO_WINDOW,
        )
        if res.returncode == 0 and out_exe.is_file():
            return out_exe
        logger.warning("Compilación de NodeDeck.exe falló: %s", (res.stdout or res.stderr).strip())
    except (OSError, subprocess.SubprocessError) as exc:
        logger.warning("No se pudo ejecutar csc.exe: %s", exc)

    return out_exe if out_exe.is_file() else None


def resolve_shortcut_target(
    repo_root: Optional[Path] = None,
    *,
    start_in_tray: bool = False,
) -> tuple[str, str]:
    """
    Returns (target_executable, arguments) for Windows shortcuts.
    Prefers compiled NodeDeck.exe (native double-click + Taskbar pinning), falling back
    directly to backend\\.venv\\Scripts\\pythonw.exe (never .vbs, which VS Code/WSH can hijack).
    """
    root = (repo_root or get_repo_root()).resolve()
    tray_arg = "--tray" if start_in_tray else ""

    native_exe = root / "NodeDeck.exe"
    if native_exe.is_file():
        return str(native_exe), tray_arg

    venv_pythonw = root / "backend" / ".venv" / "Scripts" / "pythonw.exe"
    run_desktop = root / "backend" / "run_desktop.py"
    if venv_pythonw.is_file() and run_desktop.is_file():
        args = f'-u "{run_desktop}"'
        if tray_arg:
            args = f"{args} {tray_arg}"
        return str(venv_pythonw), args

    # Final fallback to self-bootstrapping batch launcher
    bat_launcher = root / "Iniciar_NodeDeck.bat"
    if bat_launcher.is_file():
        return str(bat_launcher), tray_arg

    return str(run_desktop), tray_arg


def _resolve_special_folder_win32(folder_name: str, fallback: Path) -> Path:
    """Resolves real Windows Desktop/StartMenu/Startup folder (handles OneDrive redirection)."""
    if os.name != "nt":
        return fallback
    pwsh = shutil.which("powershell.exe") or shutil.which("powershell")
    if not pwsh:
        return fallback
    allowed = {"Desktop", "Programs", "Startup"}
    if folder_name not in allowed:
        return fallback
    try:
        res = subprocess.run(
            [
                pwsh,
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                f"[Environment]::GetFolderPath('{folder_name}')",
            ],
            capture_output=True,
            text=True,
            timeout=5.0,
            check=False,
            creationflags=CREATE_NO_WINDOW,
        )
        out = res.stdout.strip()
        if res.returncode == 0 and out:
            return Path(out)
    except (OSError, subprocess.SubprocessError):
        pass
    return fallback


def get_windows_folders() -> dict[str, Path]:
    home = Path.home()
    appdata = Path(os.environ.get("APPDATA", str(home / "AppData" / "Roaming")))
    desktop_fallback = home / "Desktop"
    programs_fallback = appdata / "Microsoft" / "Windows" / "Start Menu" / "Programs"
    startup_fallback = programs_fallback / "Startup"
    return {
        "desktop": _resolve_special_folder_win32("Desktop", desktop_fallback),
        "programs": _resolve_special_folder_win32("Programs", programs_fallback),
        "startup": _resolve_special_folder_win32("Startup", startup_fallback),
    }


def _create_windows_shortcut(
    *,
    lnk_path: Path,
    target_path: str,
    arguments: str,
    working_dir: str,
    icon_path: Optional[Path],
    description: str,
) -> bool:
    """Creates a Windows .lnk shortcut using env-passed parameters (safe against spaces/injection)."""
    if os.name != "nt":
        return False

    pwsh = shutil.which("powershell.exe") or shutil.which("powershell") or "powershell.exe"
    lnk_path.parent.mkdir(parents=True, exist_ok=True)

    ps_script = (
        "$ws = New-Object -ComObject WScript.Shell; "
        "$sc = $ws.CreateShortcut($env:ND_LNK_PATH); "
        "$sc.TargetPath = $env:ND_TARGET_PATH; "
        "$sc.Arguments = $env:ND_ARGUMENTS; "
        "$sc.WorkingDirectory = $env:ND_WORKDIR; "
        "$sc.Description = $env:ND_DESC; "
        "if ($env:ND_ICON_PATH -and (Test-Path -LiteralPath $env:ND_ICON_PATH)) { "
        "  $sc.IconLocation = ($env:ND_ICON_PATH + ',0') "
        "}; "
        "$sc.Save()"
    )
    env = os.environ.copy()
    env["ND_LNK_PATH"] = str(lnk_path)
    env["ND_TARGET_PATH"] = str(target_path)
    env["ND_ARGUMENTS"] = str(arguments)
    env["ND_WORKDIR"] = str(working_dir)
    env["ND_DESC"] = str(description)
    env["ND_ICON_PATH"] = str(icon_path) if (icon_path and icon_path.is_file()) else ""

    try:
        res = subprocess.run(
            [pwsh, "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=10.0,
            check=False,
            env=env,
            creationflags=CREATE_NO_WINDOW,
        )
        return res.returncode == 0 and lnk_path.is_file()
    except (OSError, subprocess.SubprocessError) as exc:
        logger.warning("Error creando acceso directo %s: %s", lnk_path, exc)
        return False


def _has_legacy_run_registry_entry() -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            0,
            winreg.KEY_READ,
        ) as key:
            winreg.QueryValueEx(key, STARTUP_REG_VALUE)
            return True
    except OSError:
        return False


def _remove_legacy_run_registry_entry() -> None:
    if os.name != "nt":
        return
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            0,
            winreg.KEY_SET_VALUE,
        ) as key:
            winreg.DeleteValue(key, STARTUP_REG_VALUE)
    except OSError:
        pass


def get_desktop_integration_status(repo_root: Optional[Path] = None) -> dict[str, Any]:
    root = (repo_root or get_repo_root()).resolve()
    exe_path = root / "NodeDeck.exe"
    ico_path = root / "assets" / "nodedeck.ico"

    if os.name != "nt":
        return {
            "supported": False,
            "platform": os.name,
            "hasNativeExe": exe_path.is_file(),
            "exePath": str(exe_path),
            "iconPath": str(ico_path),
            "desktopShortcutExists": False,
            "desktopShortcutPath": "",
            "startMenuShortcutExists": False,
            "startMenuShortcutPath": "",
            "startupEnabled": False,
            "startupMethod": "none",
            "startupPath": "",
        }

    folders = get_windows_folders()
    desktop_lnk = folders["desktop"] / "NodeDeck.lnk"
    start_menu_lnk = folders["programs"] / "NodeDeck.lnk"
    startup_lnk = folders["startup"] / "NodeDeck.lnk"
    has_reg_run = _has_legacy_run_registry_entry()
    startup_enabled = startup_lnk.is_file() or has_reg_run

    return {
        "supported": True,
        "platform": "win32",
        "hasNativeExe": exe_path.is_file(),
        "exePath": str(exe_path),
        "iconPath": str(ico_path),
        "desktopShortcutExists": desktop_lnk.is_file(),
        "desktopShortcutPath": str(desktop_lnk),
        "startMenuShortcutExists": start_menu_lnk.is_file(),
        "startMenuShortcutPath": str(start_menu_lnk),
        "startupEnabled": startup_enabled,
        "startupMethod": (
            "startup-folder" if startup_lnk.is_file() else ("registry" if has_reg_run else "none")
        ),
        "startupPath": str(startup_lnk),
    }


def set_windows_startup(enabled: bool, repo_root: Optional[Path] = None) -> dict[str, Any]:
    """Enables or disables automatic Windows startup (quietly in system tray via --tray)."""
    root = (repo_root or get_repo_root()).resolve()
    if os.name != "nt":
        return {
            "ok": False,
            "message": "El inicio con Windows solo está disponible en Windows 11.",
            "status": get_desktop_integration_status(root),
        }

    folders = get_windows_folders()
    startup_lnk = folders["startup"] / "NodeDeck.lnk"
    # Always remove legacy HKCU\...\Run entry to guarantee zero duplicate launches
    _remove_legacy_run_registry_entry()

    if enabled:
        ico_path = ensure_icon_file(root)
        compile_native_launcher_exe(root)
        target, args = resolve_shortcut_target(root, start_in_tray=True)
        created = _create_windows_shortcut(
            lnk_path=startup_lnk,
            target_path=target,
            arguments=args,
            working_dir=str(root),
            icon_path=ico_path,
            description="NodeDeck — Iniciar en bandeja del sistema con Windows",
        )
        return {
            "ok": created,
            "message": (
                "Inicio con Windows activado (arranca silencioso en bandeja)."
                if created
                else "No se pudo crear el acceso directo en la carpeta Inicio."
            ),
            "status": get_desktop_integration_status(root),
        }

    if startup_lnk.is_file():
        try:
            startup_lnk.unlink()
        except OSError as exc:
            return {
                "ok": False,
                "message": f"No se pudo quitar del inicio: {exc}",
                "status": get_desktop_integration_status(root),
            }

    return {
        "ok": True,
        "message": "Inicio automático con Windows desactivado.",
        "status": get_desktop_integration_status(root),
    }


def install_desktop_shortcuts(
    *,
    include_startup: Optional[bool] = None,
    repo_root: Optional[Path] = None,
) -> dict[str, Any]:
    """Builds NodeDeck.exe + icon and installs Desktop & Start Menu shortcuts (plus optional Startup)."""
    root = (repo_root or get_repo_root()).resolve()
    if os.name != "nt":
        return {
            "ok": False,
            "message": "Los accesos directos de escritorio solo están disponibles en Windows.",
            "status": get_desktop_integration_status(root),
        }

    ico_path = ensure_icon_file(root)
    compile_native_launcher_exe(root)
    target, args = resolve_shortcut_target(root, start_in_tray=False)
    folders = get_windows_folders()

    desktop_ok = _create_windows_shortcut(
        lnk_path=folders["desktop"] / "NodeDeck.lnk",
        target_path=target,
        arguments=args,
        working_dir=str(root),
        icon_path=ico_path,
        description="NodeDeck — Centro de control local",
    )
    start_menu_ok = _create_windows_shortcut(
        lnk_path=folders["programs"] / "NodeDeck.lnk",
        target_path=target,
        arguments=args,
        working_dir=str(root),
        icon_path=ico_path,
        description="NodeDeck — Centro de control local",
    )

    if include_startup is not None:
        set_windows_startup(bool(include_startup), repo_root=root)

    status = get_desktop_integration_status(root)
    ok = desktop_ok or start_menu_ok
    return {
        "ok": ok,
        "message": (
            "Acceso directo creado en Escritorio y Menú Inicio."
            if (desktop_ok and start_menu_ok)
            else ("Acceso directo instalado parcialmente." if ok else "No se pudieron crear los accesos directos.")
        ),
        "status": status,
    }
