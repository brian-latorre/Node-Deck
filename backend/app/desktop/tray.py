from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Callable, Optional

logger = logging.getLogger("nodedeck.desktop.tray")


def build_tray_icon_image(icon_path: Optional[Path] = None, size: int = 256):
    """Load custom .ico if present, else render crisp NodeDeck 4-node matte plum-rose icon via Pillow."""
    from PIL import Image, ImageDraw

    if icon_path is not None and icon_path.exists():
        try:
            return Image.open(icon_path)
        except Exception:
            pass

    s = max(32, int(size))
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = max(2, s // 32)
    outer_radius = max(8, int(s * 0.22))
    border_w = max(2, s // 32)

    # Matte plum-obsidian outer tile
    draw.rounded_rectangle(
        [pad, pad, s - pad - 1, s - pad - 1],
        radius=outer_radius,
        fill=(20, 16, 25, 255),
        outline=(82, 57, 86, 255),
        width=border_w,
    )

    # 2x2 geometric NodeDeck mark in matte plum-rose palette
    cell_margin = int(s * 0.19)
    cell_gap = max(3, int(s * 0.08))
    cell_size = (s - (cell_margin * 2) - cell_gap) // 2
    cell_radius = max(3, int(cell_size * 0.24))
    stroke_w = max(2, int(cell_size * 0.16))

    x0 = cell_margin
    y0 = cell_margin
    x1 = x0 + cell_size + cell_gap
    y1 = y0 + cell_size + cell_gap

    # Top-left: primary rose accent
    draw.rounded_rectangle(
        [x0, y0, x0 + cell_size, y0 + cell_size],
        radius=cell_radius,
        fill=(224, 108, 159, 255),
    )
    # Top-right: soft blush highlight
    draw.rounded_rectangle(
        [x1, y0, x1 + cell_size, y0 + cell_size],
        radius=cell_radius,
        fill=(242, 162, 194, 240),
    )
    # Bottom-left: muted plum node
    draw.rounded_rectangle(
        [x0, y1, x0 + cell_size, y1 + cell_size],
        radius=cell_radius,
        fill=(124, 88, 132, 225),
    )
    # Bottom-right: outlined active node
    draw.rounded_rectangle(
        [x1, y1, x1 + cell_size, y1 + cell_size],
        radius=cell_radius,
        outline=(224, 108, 159, 255),
        width=stroke_w,
    )
    return img


def generate_nodedeck_ico(output_path: Path) -> Path:
    """Generates a crisp multi-resolution Windows .ico file for NodeDeck.exe and shortcuts."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    img = build_tray_icon_image(icon_path=None, size=256)
    img.save(
        output_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    return output_path


class NodeDeckTray:
    """Background pystray system tray controller with intuitive open/hide/redock Spanish menu actions."""

    def __init__(
        self,
        *,
        on_toggle_visibility: Callable[[], None],
        on_redock: Callable[[], None],
        on_exit: Callable[[], None],
        on_show_and_focus: Optional[Callable[[], None]] = None,
        on_hide_to_tray: Optional[Callable[[], None]] = None,
        icon_path: Optional[Path] = None,
    ) -> None:
        self._on_toggle_visibility = on_toggle_visibility
        self._on_show_and_focus = on_show_and_focus or on_toggle_visibility
        self._on_hide_to_tray = on_hide_to_tray or on_toggle_visibility
        self._on_redock = on_redock
        self._on_exit = on_exit
        self._icon_path = icon_path
        self._icon = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> bool:
        try:
            import pystray

            image = build_tray_icon_image(self._icon_path, size=64)
            menu = pystray.Menu(
                pystray.MenuItem(
                    "Abrir NodeDeck (Alt+Q)",
                    lambda _icon, _item: self._on_show_and_focus(),
                    default=True,
                ),
                pystray.MenuItem(
                    "Alternar ventana (Alt+Q)",
                    lambda _icon, _item: self._on_toggle_visibility(),
                ),
                pystray.MenuItem(
                    "Ocultar en bandeja",
                    lambda _icon, _item: self._on_hide_to_tray(),
                ),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem(
                    "Anclar en monitor vertical",
                    lambda _icon, _item: self._on_redock(),
                ),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem(
                    "Estado: Local WS + MCP",
                    None,
                    enabled=False,
                ),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem(
                    "Salir de NodeDeck",
                    lambda _icon, _item: self._on_exit(),
                ),
            )
            self._icon = pystray.Icon("NodeDeck", image, "NodeDeck — Clic para abrir", menu)
            self._thread = threading.Thread(
                target=self._icon.run,
                name="NodeDeckTrayThread",
                daemon=True,
            )
            self._thread.start()
            logger.info("Icono de bandeja del sistema iniciado.")
            return True
        except Exception as exc:
            logger.warning("No se pudo iniciar el icono de bandeja del sistema: %s", exc)
            return False

    def stop(self) -> None:
        if self._icon is not None:
            try:
                self._icon.stop()
            except Exception:
                pass
            self._icon = None
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None
