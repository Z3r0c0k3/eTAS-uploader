#!/usr/bin/env python3
"""DTR2Txt 파일 선택 버튼을 누른 직후 전경 창 구조를 기록한다."""

import time

import win32gui
from pywinauto import Desktop


def main() -> int:
    desktop = Desktop(backend="win32")
    main_window = desktop.window(title="(주)이노카")
    main_window.wait("exists enabled visible ready", timeout=15)
    main_window.set_focus()
    main_window.child_window(control_id=1000, class_name="Button").click_input()
    time.sleep(2)

    handle = win32gui.GetForegroundWindow()
    foreground = desktop.window(handle=handle)
    print(f"foreground_handle={handle}")
    print(f"foreground_title={foreground.window_text()!r}")
    print(f"foreground_class={foreground.class_name()!r}")
    foreground.print_control_identifiers(depth=4)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
