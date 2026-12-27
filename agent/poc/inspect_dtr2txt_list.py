#!/usr/bin/env python3
"""DTR2Txt 파일 목록과 실행 버튼 상태를 기록한다."""

from pywinauto import Desktop


def main() -> int:
    dialog = Desktop(backend="win32").window(title="(주)이노카")
    dialog.wait("exists enabled visible ready", timeout=15)
    list_view = dialog.child_window(control_id=1012, class_name="SysListView32").wrapper_object()
    button = dialog.child_window(control_id=1013, class_name="Button").wrapper_object()
    print(f"item_count={list_view.item_count()}")
    for index in range(list_view.item_count()):
        item = list_view.get_item(index)
        print(f"item[{index}]={item.text()!r}")
    print(f"button_text={button.window_text()!r}")
    print(f"button_enabled={button.is_enabled()}")
    print(f"button_visible={button.is_visible()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
