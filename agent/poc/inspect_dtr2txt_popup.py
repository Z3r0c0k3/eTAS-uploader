#!/usr/bin/env python3
"""DTR2Txt 모달 팝업의 텍스트와 버튼 상태를 기록한다."""

from pywinauto import Desktop


def main() -> int:
    popup = Desktop(backend="win32").window(title="DTR2Txt", class_name="#32770")
    popup.wait("exists enabled visible ready", timeout=15)
    print(f"title={popup.window_text()!r}")
    for child in popup.children():
        print(
            f"class={child.class_name()!r} id={child.control_id()} "
            f"text={child.window_text()!r} enabled={child.is_enabled()}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
