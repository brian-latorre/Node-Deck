from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Callable, Optional

logger = logging.getLogger("nodedeck.desktop.tray")


def build_tray_icon_image(icon_path: Optional[Path] = None):
    """Load custom .ico if present, else generate minimalist NodeDeck 4-node icon via Pillow."""
    from PIL import Image, ImageDraw

    if icon_path is not None and icon_path.exists():
        try:
            return Image.open(icon_path)
        except Exception:
            pass

    size = 64
    img = Image.new("RGBA", (size, size), (11, 14, 20, 255))
    draw = ImageDraw.Draw(img)

    # Outer subtle border
    draw.rounded_rectangle(
        [2, 2, size - 3, size - 3],
        radius=12,
        fill=(18, 22, 31, 255),
        outline=(50, 62, 84, 255),
        width=2,
    )
    # Minimalist 2x2 geometric grid matching NodeDeck SVG brand mark
    draw.rounded_rectangle([12, 12, 29, 29], radius=4, fill=(59, 130, 246, 255))
    draw.rounded_rectangle([35, 12, 52, 29], radius=4, fill=(56, 189, 248, 230))
    draw.rounded_rectangle([12, 35, 29, 52], radius=4, fill=(102, 117, 143, 180))
    draw.rounded_rectangle(
        [35, 35, 52, 52],
        radius=4,
        outline=(59, 130, 246, 255),
        width=3,
    )
    return img


class NodeDeckTray:
    """Background pystray system tray controller with concise Spanish menu actions."""

    def __init__(
        self,
        *,
        on_toggle_visibility: Callable[[], None],
        on_redock: Callable[[], None],
        on_exit: Callable[[], None],
        icon_path: Optional[Path] = None,
    ) -> None:
        self._on_toggle_visibility = on_toggle_visibility
        self._on_redock = on_redock
        self._on_exit = on_exit
        self._icon_path = icon_path
        self._icon = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        import pystray

        image = build_tray_icon_image(self._icon_path)
        menu = pystray.Menu(
            pystray.MenuItem(
                "Mostrar / Ocultar (Alt+Q)",
                lambda _icon, _item: self._on_toggle_visibility(),
                default=True,
            ),
            pystray.MenuItem(
                "Reanclar en monitor vertical",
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
        self._icon = pystray.Icon("NodeDeck", image, "NodeDeck", menu)
        self._thread = threading.Thread(
            target=self._icon.run,
            name="NodeDeckTrayThread",
            daemon=True,
        )
        self._thread.start()
        logger.info("Icono de bandeja del sistema iniciado.")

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
