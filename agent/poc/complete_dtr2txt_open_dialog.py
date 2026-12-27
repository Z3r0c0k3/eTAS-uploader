#!/usr/bin/env python3
"""현재 열린 Windows 파일 선택창에 DTR 경로를 입력하고 확인한다."""

import sys
from pathlib import Path

from pywinauto import Desktop


def main() -> int:
    if len(sys.argv) != 2:
        raise SystemExit("usage: complete_dtr2txt_open_dialog.py <dtr-path>")

    dtr_path = Path(sys.argv[1])
    if not dtr_path.is_file():
        raise FileNotFoundError(dtr_path)

    desktop = Desktop(backend="win32")
    dialog = None
    for candidate in desktop.windows(class_name="#32770"):
        candidate_spec = desktop.window(handle=candidate.handle)
        filename_candidate = candidate_spec.child_window(control_id=1148, class_name="Edit")
        if candidate.is_visible() and filename_candidate.exists():
            dialog = candidate_spec
            break
    if dialog is None:
        raise RuntimeError("열린 파일 대화상자를 찾지 못했습니다")

    filename = dialog.child_window(control_id=1148, class_name="Edit")
    filename.wait("exists enabled visible ready", timeout=10)
    filename.set_edit_text(str(dtr_path))
    dialog.child_window(control_id=1, class_name="Button").click_input()
    print(f"selected={dtr_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
