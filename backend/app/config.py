from __future__ import annotations

from pathlib import Path
from typing import List, Optional

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


DEFAULT_SCAN_ROOTS: List[str] = [
    r"C:\Dev\Development",
    r"C:\Dev\Desarrollo con Inteligencia Artificial",
    r"C:\Dev\Tools\MCPs",
]


class Settings(BaseSettings):
    """Runtime settings for the NodeDeck local backend."""

    model_config = SettingsConfigDict(
        env_prefix="NODEDECK_",
        env_file="backend/.env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    host: str = Field(default="127.0.0.1")
    port: int = Field(default=8765)
    version: str = Field(default="0.5.0")

    scan_roots: List[str] = Field(default_factory=lambda: list(DEFAULT_SCAN_ROOTS))
    scan_depth: int = Field(default=2)
    db_path: Path = Field(default=Path("backend/data/nodedeck.db"))
    transcript_path: Optional[Path] = Field(default=None)
    obsidian_daily_dir: Optional[Path] = Field(default=None)
    mcp_config_path: Path = Field(default=Path("backend/data/mcp_config.json"))
    mcp_directory: Optional[Path] = Field(default=None)
    mcp_switch_script: Optional[Path] = Field(default=None)
    mcp_client_config_path: Optional[Path] = Field(default=None)
    mcp_client_config_paths: List[str] = Field(default_factory=list)
    scripts_dir: Optional[Path] = Field(default=None)
    dist_dir: Optional[Path] = Field(default=None)

    extra_services: List[dict] = Field(default_factory=list)
    extra_mcp_servers: dict = Field(default_factory=dict)
    agent_process_patterns: List[str] = Field(default_factory=list)

    approval_timeout_seconds: float = Field(default=30.0)
    shutdown_dry_run: bool = Field(default=True)
    idle_guard_timeout_seconds: int = Field(default=60)
    daily_soft_token_target: int = Field(default=500_000)

    cors_origins: List[str] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://127.0.0.1:8765",
            "http://localhost:8765",
        ]
    )

    @field_validator("scan_roots", mode="before")
    @classmethod
    def _parse_scan_roots(cls, value: object) -> List[str]:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        return list(DEFAULT_SCAN_ROOTS)

    @field_validator(
        "transcript_path",
        "obsidian_daily_dir",
        "dist_dir",
        "mcp_directory",
        "mcp_switch_script",
        "mcp_client_config_path",
        "scripts_dir",
        mode="before",
    )
    @classmethod
    def _empty_str_to_none(cls, value: object) -> Optional[Path]:
        if value is None:
            return None
        text = str(value).strip()
        return Path(text) if text else None

    def resolve_dist_dir(self) -> Path:
        """Returns explicit dist_dir or default <repo_root>/dist path."""
        if self.dist_dir is not None:
            return self.dist_dir.resolve()
        repo_root = Path(__file__).resolve().parents[2]
        return (repo_root / "dist").resolve()

    def resolved_scan_roots(self) -> List[Path]:
        roots: List[Path] = []
        for raw in self.scan_roots:
            try:
                roots.append(Path(raw).resolve())
            except OSError:
                continue
        return roots

    def is_path_within_scan_roots(self, candidate: str | Path) -> bool:
        try:
            target = Path(candidate).resolve()
        except OSError:
            return False
        allowed_roots = list(self.resolved_scan_roots())
        if self.mcp_directory is not None:
            try:
                allowed_roots.append(self.mcp_directory.resolve())
            except OSError:
                pass
        for root in allowed_roots:
            try:
                if target == root or target.is_relative_to(root):
                    return True
            except ValueError:
                continue
        return False
