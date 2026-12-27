from __future__ import annotations

import os
import time
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar


T = TypeVar("T")


def terminate_processes(*, names: set[str], executable_paths: set[Path] | None = None) -> None:
    """Terminate only the explicitly named desktop programs after a GUI job."""
    import psutil

    normalized_names = {name.casefold() for name in names}
    normalized_paths = {
        str(path.resolve()).casefold() for path in (executable_paths or set())
    }
    targets = []
    for process in psutil.process_iter(["name", "exe"]):
        try:
            name = (process.info["name"] or "").casefold()
            if name not in normalized_names:
                continue
            if normalized_paths:
                executable = process.info["exe"]
                if not executable or str(Path(executable).resolve()).casefold() not in normalized_paths:
                    continue
            process.terminate()
            targets.append(process)
        except (psutil.Error, OSError):
            continue

    _, alive = psutil.wait_procs(targets, timeout=5)
    for process in alive:
        try:
            process.kill()
        except psutil.Error:
            pass


class UiAutomationError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def wait_for(
    callback: Callable[[], T | None],
    *,
    timeout: float,
    interval: float,
    code: str,
    message: str,
) -> T:
    deadline = time.monotonic() + timeout
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            result = callback()
            if result is not None:
                return result
        except Exception as error:  # UI가 전환되는 짧은 순간의 stale handle은 재시도한다.
            last_error = error
        time.sleep(interval)
    detail = f" ({last_error})" if last_error else ""
    raise UiAutomationError(code, f"{message}{detail}")


def launch_shortcut(shortcut: Path) -> None:
    if os.name != "nt":
        raise OSError("Windows에서만 바로가기를 실행할 수 있습니다")
    os.startfile(str(shortcut))  # type: ignore[attr-defined]


def save_desktop_screenshot(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        from PIL import ImageGrab

        ImageGrab.grab(all_screens=True).save(path)
    except Exception:
        # 스크린샷 실패가 원래 작업 오류를 덮어쓰면 안 된다.
        pass
