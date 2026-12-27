#!/usr/bin/env python3
"""열려 있는 DTR2Txt의 현재 설정값과 차종 콤보 항목을 출력한다.

Windows 로그인 데스크톱의 대화형 세션에서 실행해야 한다.
"""

from pywinauto import Desktop


def main():
    dialog = Desktop(backend="win32").window(title="(주)이노카")
    dialog.wait("exists enabled visible ready", timeout=15)
    wrapper = dialog.wrapper_object()

    vehicle_checkbox = dialog.child_window(control_id=1001, class_name="Button")
    vehicle_combo = dialog.child_window(control_id=1002, class_name="ComboBox")

    print(f"checkbox_checked={vehicle_checkbox.get_check_state()}")
    try:
        print(f"selected_index={vehicle_combo.selected_index()}")
    except Exception as exc:  # noqa: BLE001
        print(f"selected_index_error={exc!r}")
    print(f"combo_text={vehicle_combo.window_text()!r}")

    try:
        for index, text in enumerate(vehicle_combo.item_texts()):
            print(f"item[{index}]={text!r}")
    except Exception as exc:  # noqa: BLE001
        print(f"item_texts_error={exc!r}")

    date_pickers = wrapper.children(class_name="SysDateTimePick32")
    for index, picker in enumerate(date_pickers):
        print(f"date[{index}]={picker.window_text()!r}")

    output_edit = dialog.child_window(control_id=1009, class_name="Edit")
    print(f"output_edit={output_edit.window_text()!r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
