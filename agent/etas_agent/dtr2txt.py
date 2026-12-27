from __future__ import annotations

import shutil
import time
from dataclasses import dataclass
from pathlib import Path

from .config import AgentConfig
from .models import ConversionResult, OutputFile
from .ui import UiAutomationError, launch_shortcut, terminate_processes, wait_for


@dataclass(frozen=True, slots=True)
class FileFingerprint:
    size: int
    modified_ns: int


def snapshot_txt_files(directory: Path) -> dict[str, FileFingerprint]:
    result: dict[str, FileFingerprint] = {}
    for path in directory.iterdir():
        if path.is_file() and path.suffix.casefold() == ".txt":
            stat = path.stat()
            result[path.name] = FileFingerprint(stat.st_size, stat.st_mtime_ns)
    return result


class Dtr2TxtConverter:
    MAIN_TITLE = "(주)이노카"
    MAIN_CLASS = "#32770"
    FILE_SELECT_ID = 1000
    FILE_NAME_EDIT_ID = 1148
    DIALOG_OK_ID = 1

    def __init__(self, config: AgentConfig) -> None:
        self.config = config

    def convert(self, job_id: str, dtr_path: Path) -> ConversionResult:
        before = snapshot_txt_files(self.config.converted_dir)
        main = self._get_or_launch_main_window()
        process_id = main.process_id()
        self._verify_executable_path(process_id)

        main.set_focus()
        main.child_window(control_id=self.FILE_SELECT_ID, class_name="Button").click_input()
        file_dialog = self._wait_file_dialog(process_id, main.handle)
        file_name = file_dialog.child_window(
            control_id=self.FILE_NAME_EDIT_ID,
            class_name="Edit",
        )
        file_name.set_edit_text(str(dtr_path))
        file_dialog.child_window(control_id=self.DIALOG_OK_ID, class_name="Button").click_input()

        confirmation = self._wait_message_dialog(process_id, "변환하시겠습니까?", 30)
        confirmation.set_focus()
        confirmation.type_keys("{ENTER}")

        completion = self._wait_for_completion(process_id)
        completion.set_focus()
        completion.type_keys("{ENTER}")

        after = snapshot_txt_files(self.config.converted_dir)
        changed_names = sorted(
            name for name, fingerprint in after.items() if before.get(name) != fingerprint
        )
        if not changed_names:
            raise UiAutomationError("NO_CONVERTED_FILES", "C:\\eTAS에 새 변환 파일이 없습니다")

        source_files = [self.config.converted_dir / name for name in changed_names]
        empty_files = [path.name for path in source_files if path.stat().st_size == 0]
        if empty_files:
            raise UiAutomationError(
                "EMPTY_CONVERTED_FILE",
                f"0바이트 변환 파일이 생성되었습니다: {', '.join(empty_files[:5])}",
            )

        stage_dir = self.config.state_dir / "work" / job_id / "converted"
        stage_dir.mkdir(parents=True, exist_ok=False)
        outputs: list[OutputFile] = []
        for source in source_files:
            staged = stage_dir / source.name
            shutil.copy2(source, staged)
            outputs.append(
                OutputFile(
                    name=source.name,
                    source_path=str(source),
                    staged_path=str(staged),
                    size=staged.stat().st_size,
                )
            )
        return ConversionResult(source=dtr_path, files=tuple(outputs))

    def close(self) -> None:
        terminate_processes(
            names={self.config.dtr_executable.name},
            executable_paths={self.config.dtr_executable},
        )

    def clear_converted_files(self) -> None:
        """Remove completed conversion files without touching the input DTR directory."""
        failures: list[str] = []
        for path in self.config.converted_dir.iterdir():
            try:
                if path.is_file() or path.is_symlink():
                    path.unlink(missing_ok=True)
            except OSError as error:
                failures.append(f"{path.name}: {error}")
        if failures:
            raise OSError("C:\\eTAS 변환파일 일부를 삭제하지 못했습니다: " + "; ".join(failures))

    def _get_or_launch_main_window(self):
        from pywinauto import Desktop

        desktop = Desktop(backend="win32")

        def find_existing():
            window = desktop.window(title=self.MAIN_TITLE, class_name=self.MAIN_CLASS)
            return window if window.exists() else None

        existing = find_existing()
        if existing is not None:
            return existing

        launch_shortcut(self.config.dtr_shortcut)
        return wait_for(
            find_existing,
            timeout=30,
            interval=self.config.ui_poll_seconds,
            code="DTR2TXT_START_TIMEOUT",
            message="DTR2Txt 창이 열리지 않았습니다",
        )

    def _verify_executable_path(self, process_id: int) -> None:
        import psutil

        actual = Path(psutil.Process(process_id).exe()).resolve()
        expected = self.config.dtr_executable.resolve()
        if str(actual).casefold() != str(expected).casefold():
            raise UiAutomationError(
                "UNSAFE_DTR2TXT_PATH",
                f"DTR2Txt가 안전한 짧은 경로에서 실행되지 않았습니다: {actual}",
            )

    def _wait_file_dialog(self, process_id: int, main_handle: int):
        from pywinauto import Desktop

        desktop = Desktop(backend="win32")

        def find_dialog():
            for candidate in desktop.windows(class_name="#32770", visible_only=True):
                if candidate.handle == main_handle or candidate.process_id() != process_id:
                    continue
                spec = desktop.window(handle=candidate.handle)
                edit = spec.child_window(control_id=self.FILE_NAME_EDIT_ID, class_name="Edit")
                if edit.exists():
                    return spec
            return None

        return wait_for(
            find_dialog,
            timeout=30,
            interval=self.config.ui_poll_seconds,
            code="DTR_FILE_DIALOG_TIMEOUT",
            message="DTR 파일 선택창을 찾지 못했습니다",
        )

    def _wait_message_dialog(self, process_id: int, expected_text: str, timeout: float):
        from pywinauto import Desktop

        desktop = Desktop(backend="win32")

        def find_dialog():
            for candidate in desktop.windows(class_name="#32770", visible_only=True):
                if candidate.process_id() != process_id:
                    continue
                texts = [child.window_text() for child in candidate.children()]
                if expected_text in texts:
                    return candidate
            return None

        return wait_for(
            find_dialog,
            timeout=timeout,
            interval=self.config.ui_poll_seconds,
            code="DTR_DIALOG_TIMEOUT",
            message=f"DTR2Txt 메시지 창을 기다리다 시간 초과: {expected_text}",
        )

    def _wait_for_completion(self, process_id: int):
        from pywinauto import Desktop

        desktop = Desktop(backend="win32")
        deadline = time.monotonic() + self.config.conversion_timeout_seconds
        while time.monotonic() < deadline:
            for candidate in desktop.windows(class_name="#32770", visible_only=True):
                if candidate.process_id() != process_id:
                    continue
                texts = [child.window_text() for child in candidate.children()]
                if "완료" in texts:
                    return candidate
            if not any(window.process_id() == process_id for window in desktop.windows()):
                raise UiAutomationError("DTR2TXT_CRASHED", "변환 중 DTR2Txt가 종료되었습니다")
            time.sleep(self.config.ui_poll_seconds)
        raise UiAutomationError("DTR_CONVERSION_TIMEOUT", "DTR 변환 완료를 기다리다 시간 초과했습니다")
