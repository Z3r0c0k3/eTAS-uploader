"""Pass through standard GNC TXT exports or convert D20 files with GreenCore 1.0.35."""
from __future__ import annotations

import ctypes
import re
import shutil
import subprocess
import time
from ctypes import wintypes
from pathlib import Path

from .config import AgentConfig
from .itr_archive import ItrArchivePreparer
from .models import ConversionResult, OutputFile
from .paths import validate_job_id
from .ui import UiAutomationError


OUTPUT_DIR = "교통안전공단표준배열출력"


class GncConverter:
    def __init__(self, config: AgentConfig) -> None:
        self.config = config

    def convert(self, job_id: str, source: Path, original_name: str) -> ConversionResult:
        is_archive = source.name.casefold().endswith(".tar.gz")
        if is_archive:
            prepared = ItrArchivePreparer(self.config, gnc=True).prepare(job_id, source)
            if prepared.files[0].name.casefold().endswith(".txt"):
                return prepared

        executable = self.config.gnc_executable
        if not executable.is_file():
            raise UiAutomationError("GNC_NOT_INSTALLED", "GNC-2000 변환 프로그램 경로를 확인해주세요")
        work = self.config.state_dir / "work" / validate_job_id(job_id)
        inputs = work / "gnc-input"
        if not is_archive:
            ItrArchivePreparer.validate_file_name(original_name, ".d20")
            inputs.mkdir(parents=True, exist_ok=False)
            shutil.copyfile(source, inputs / original_name)

        # Neither the original program's settings, backups nor previous outputs belong to this job.
        program = work / "gnc"
        program.mkdir(exist_ok=False)
        for name in (executable.name, "msvbvm60.dll", "VB6KO.DLL", "CMDLGKO.DLL", "MSCMCKO.DLL"):
            component = executable.with_name(name)
            if component.is_file():
                shutil.copyfile(component, program / name)
        vehicle = self._vehicle(executable.parent / "setconv.inf")
        folder = str(inputs.resolve()) + "\\"
        if ";" in folder:
            raise ValueError("GNC 작업 폴더에는 세미콜론을 사용할 수 없습니다")
        (program / "setconv.inf").write_bytes(
            f"PATH={folder};CARGU={vehicle};PATH2=".encode("cp949")
        )
        self._run(program / executable.name, folder, vehicle)
        output = program / OUTPUT_DIR
        files = sorted(output.glob("*.txt")) if output.is_dir() else []
        if not files:
            raise UiAutomationError("GNC_NO_TXT", "GNC 변환 후 생성된 TXT가 없습니다. D20 원본을 확인해주세요")
        staged = work / "converted"
        staged.mkdir(exist_ok=False)
        results: list[OutputFile] = []
        for file in files:
            if file.is_symlink() or not file.is_file() or file.stat().st_size == 0:
                raise UiAutomationError("GNC_INVALID_TXT", "GNC 변환 결과가 비어 있거나 올바르지 않습니다")
            target = staged / file.name
            shutil.copyfile(file, target)
            results.append(OutputFile(file.name, str(file), str(target), target.stat().st_size))
        return ConversionResult(source, tuple(results))

    @staticmethod
    def _vehicle(template: Path) -> str:
        if template.is_file():
            match = re.search(r"(?:^|;)CARGU=([^;\r\n]+)", template.read_text(encoding="cp949"))
            if match and match[1].strip():
                return match[1].strip()
        return "일반화물자동차"

    def _run(self, executable: Path, folder: str, vehicle: str) -> None:
        controls = _Controls()
        with subprocess.Popen([str(executable.resolve())], cwd=executable.parent) as process:
            try:
                deadline = time.monotonic() + self.config.conversion_timeout_seconds
                started = False
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        raise UiAutomationError("GNC_EXITED", "GNC 변환기가 완료 전에 종료되었습니다")
                    for window in controls.windows(process.pid):
                        kind = controls.kind(window)
                        if kind == "#32770":
                            messages = [
                                controls.text(child) for child in controls.windows(process.pid, window)
                                if controls.kind(child) == "Static"
                            ]
                            if started and any(text.strip() == "변환되었습니다." for text in messages):
                                return
                            raise UiAutomationError(
                                "GNC_DIALOG", "GNC 변환 오류입니다. 원본과 VB6 런타임 및 OCX 설치를 확인해주세요"
                            )
                        if not started and kind == "ThunderRT6FormDC" and "그린코어" in controls.text(window):
                            started = controls.start(process.pid, window, folder, vehicle)
                    time.sleep(self.config.ui_poll_seconds)
                raise UiAutomationError("GNC_TIMEOUT", "GNC 변환기 시작 또는 변환 완료 대기 시간이 초과되었습니다")
            finally:
                # This instance may be blocked in a modal dialog. Never close unrelated user programs.
                if process.poll() is None:
                    process.terminate()


class _Controls:
    """VB6 window classes and IDs observed in GreenCore 1.0.35, scoped to the child PID."""

    def __init__(self) -> None:
        self.user = ctypes.WinDLL("user32", use_last_error=True)
        self.callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        self.user.EnumWindows.argtypes = [self.callback, wintypes.LPARAM]
        self.user.EnumChildWindows.argtypes = [wintypes.HWND, self.callback, wintypes.LPARAM]
        self.user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        self.user.IsWindowVisible.argtypes = [wintypes.HWND]
        self.user.IsWindowEnabled.argtypes = [wintypes.HWND]
        self.user.GetDlgCtrlID.argtypes = [wintypes.HWND]
        self.user.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        self.user.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        self.user.SendMessageTimeoutW.argtypes = [
            wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
            wintypes.UINT, wintypes.UINT, ctypes.POINTER(ctypes.c_size_t),
        ]

    def windows(self, pid: int, parent: int | None = None) -> list[int]:
        result = []

        @self.callback
        def collect(handle, _):
            owner = wintypes.DWORD()
            self.user.GetWindowThreadProcessId(handle, ctypes.byref(owner))
            if owner.value == pid and self.user.IsWindowVisible(handle):
                result.append(handle)
            return True

        if parent is None:
            self.user.EnumWindows(collect, 0)
        else:
            self.user.EnumChildWindows(parent, collect, 0)
        return result

    def kind(self, handle: int) -> str:
        buf = ctypes.create_unicode_buffer(128)
        self.user.GetClassNameW(handle, buf, len(buf))
        return buf.value

    def text(self, handle: int) -> str:
        buf = ctypes.create_unicode_buffer(1024)
        count = ctypes.c_size_t()
        # WM_GETTEXT with SMTO_ABORTIFHUNG also reads out-of-process VB6 controls.
        if not self.user.SendMessageTimeoutW(
            handle, 0x000D, len(buf), ctypes.addressof(buf), 2, 1500, ctypes.byref(count)
        ):
            return ""
        return buf.value

    def start(self, pid: int, window: int, folder: str, vehicle: str) -> bool:
        children = {
            (self.kind(child), self.user.GetDlgCtrlID(child)): child
            for child in self.windows(pid, window)
        }
        button = children.get(("ThunderRT6CommandButton", 6))
        combo = children.get(("ThunderRT6ComboBox", 7))
        path = children.get(("ThunderRT6TextBox", 8))
        if not button or not combo or not path or not self.user.IsWindowEnabled(button):
            return False
        if self.text(button) != "변환하기" or not self.text(path) or not self.text(combo):
            return False
        if Path(self.text(path)) != Path(folder) or self.text(combo) != vehicle:
            raise UiAutomationError("GNC_SETTINGS_MISMATCH", "GNC 작업 폴더 또는 차량 구분이 일치하지 않습니다")
        # BM_CLICK is asynchronous because the handler displays a modal completion message.
        return bool(self.user.PostMessageW(button, 0x00F5, 0, 0))
