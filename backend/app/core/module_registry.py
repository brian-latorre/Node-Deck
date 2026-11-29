from __future__ import annotations

import asyncio
import inspect
import logging
from typing import Any, Awaitable, Callable, Optional, Protocol, runtime_checkable

logger = logging.getLogger("nodedeck.registry")


@runtime_checkable
class BaseModule(Protocol):
    """Extensible lifecycle & snapshot contract for NodeDeck backend modules."""

    module_id: str

    async def startup(self) -> None: ...

    async def shutdown(self) -> None: ...

    async def get_snapshot_slice(self) -> dict[str, Any]: ...


class FunctionModuleAdapter:
    """Adapts an existing module object to the BaseModule protocol cleanly."""

    def __init__(
        self,
        module_id: str,
        *,
        on_startup: Optional[Callable[[], Any]] = None,
        on_shutdown: Optional[Callable[[], Any]] = None,
        snapshot_fn: Optional[Callable[[], Any]] = None,
    ) -> None:
        self.module_id = module_id
        self._on_startup = on_startup
        self._on_shutdown = on_shutdown
        self._snapshot_fn = snapshot_fn

    @staticmethod
    async def _call_maybe_async(fn: Optional[Callable[[], Any]]) -> Any:
        if fn is None:
            return None
        result = fn()
        if inspect.isawaitable(result):
            return await result
        return result

    async def startup(self) -> None:
        await self._call_maybe_async(self._on_startup)

    async def shutdown(self) -> None:
        await self._call_maybe_async(self._on_shutdown)

    async def get_snapshot_slice(self) -> dict[str, Any]:
        result = await self._call_maybe_async(self._snapshot_fn)
        return dict(result) if isinstance(result, dict) else {}


class ModuleRegistry:
    """Ordered registry managing module startup, shutdown, and snapshot assembly."""

    def __init__(self) -> None:
        self._modules: list[BaseModule] = []

    def register(self, module: BaseModule) -> None:
        if any(m.module_id == module.module_id for m in self._modules):
            raise ValueError(f"Módulo ya registrado: {module.module_id}")
        self._modules.append(module)

    @property
    def module_ids(self) -> list[str]:
        return [m.module_id for m in self._modules]

    async def startup_all(self) -> None:
        for mod in self._modules:
            logger.debug("Starting module: %s", mod.module_id)
            await mod.startup()

    async def shutdown_all(self, *, timeout_per_module: float = 5.0) -> None:
        for mod in reversed(self._modules):
            try:
                await asyncio.wait_for(mod.shutdown(), timeout=timeout_per_module)
            except asyncio.TimeoutError:
                logger.warning(
                    "Timed out shutting down module '%s' after %.1fs",
                    mod.module_id,
                    timeout_per_module,
                )
            except Exception:
                logger.exception("Error shutting down module '%s'", mod.module_id)

    async def collect_snapshot(self) -> dict[str, Any]:
        merged: dict[str, Any] = {}
        for mod in self._modules:
            slice_data = await mod.get_snapshot_slice()
            merged.update(slice_data)
        return merged
