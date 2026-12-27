#!/usr/bin/env python3
"""열려 있는 DTR2Txt에서 지정한 DTR 파일을 선택해 변환을 시작한다."""

import sys
import time
from pathlib import Path

from pywinauto import Desktop


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit("usage: run_dtr2txt_conversion.py <dtr-path>")

    dtr_path = Path(sys.argv[1])
    if not dtr_path.is_file():
        raise FileNotFoundError(dtr_path)

    desktop = Desktop(backend="win32")
    main_window = desktop.window(title="(주)이노카")
    main_window.wait("exists enabled visible ready", timeout=15)
    main_window.child_window(control_id=1000, class_name="Button").click()

    deadline = time.time() + 15
    file_dialog = None
    while time.time() < deadline:
        for window in desktop.windows(class_name="#32770"):
            if window.handle != main_window.handle and window.is_visible():
                try:
                    if window.child_window(control_id=1148, class_name="Edit").exists():
                        file_dialog = window
                        break
                except Exception:
                    continue
        if file_dialog is not None:
            break
        time.sleep(0.25)

    if file_dialog is None:
        raise RuntimeError("DTR 파일 선택 대화상자를 찾지 못했습니다")

    filename = file_dialog.child_window(control_id=1148, class_name="Edit")
    filename.set_edit_text(str(dtr_path))
    file_dialog.child_window(control_id=1, class_name="Button").click()
    print(f"selected={dtr_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
