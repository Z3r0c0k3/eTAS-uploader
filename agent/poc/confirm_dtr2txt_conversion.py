#!/usr/bin/env python3
"""DTR2Txt의 변환 확인 팝업에서 확인을 누른다."""

from pywinauto import Desktop


def main() -> int:
    popup = Desktop(backend="win32").window(title="DTR2Txt", class_name="#32770")
    popup.wait("exists enabled visible ready", timeout=15)
    popup.set_focus()
    popup.type_keys("{ENTER}")
    print("confirmed=True")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
