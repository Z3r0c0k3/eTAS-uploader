#!/usr/bin/env python3
"""현재 대화형 세션의 표시된 최상위 창을 간단히 기록한다."""

from pywinauto import Desktop


def main() -> int:
    for window in Desktop(backend="win32").windows(visible_only=True):
        print(
            f"handle={window.handle} pid={window.process_id()} "
            f"class={window.class_name()!r} title={window.window_text()!r} "
            f"enabled={window.is_enabled()} rect={window.rectangle()}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
