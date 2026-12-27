#!/usr/bin/env python3
"""열려 있는 eTASClient와 DTR2Txt의 UI 컨트롤 트리를 덤프한다.

Windows 로그인 데스크톱의 대화형 세션에서 실행해야 한다.
출력은 이 스크립트와 같은 디렉터리에 ui-dump-*.txt로 저장된다.
"""

import contextlib
import io
from pathlib import Path

import psutil
from pywinauto import Desktop


OUTPUT_DIR = Path(__file__).resolve().parent


def discover_targets():
    targets = {}
    for window in Desktop(backend="win32").windows():
        try:
            title = window.window_text()
            class_name = window.class_name()
            pid = window.process_id()
        except Exception:  # noqa: BLE001
            continue

        try:
            executable = Path(psutil.Process(pid).exe()).name.casefold()
        except (psutil.Error, OSError):
            executable = ""

        if executable == "etasclient.exe":
            targets["etasclient"] = pid
        elif "이노카" in title and class_name == "#32770":
            targets["dtr2txt"] = pid
    return targets


def is_target_window(app, window):
    title = window.window_text()
    class_name = window.class_name()
    if app == "etasclient":
        return window.is_visible()
    return "이노카" in title and class_name == "#32770"


def dump_window(app, pid, backend):
    desktop = Desktop(backend=backend)
    matches = []
    for window in desktop.windows():
        try:
            if window.process_id() == pid and is_target_window(app, window):
                matches.append(window)
        except Exception:  # noqa: BLE001
            continue

    output_path = OUTPUT_DIR / f"ui-dump-{app}-{backend}.txt"
    lines = [f"# app={app} backend={backend} pid={pid} matches={len(matches)}"]

    for index, window in enumerate(matches, start=1):
        lines.extend(
            [
                f"# window={index}",
                f"# title={window.window_text()!r}",
                f"# class={window.class_name()!r}",
                f"# rectangle={window.rectangle()}",
                "# --- control identifiers ---",
            ]
        )
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            try:
                desktop.window(handle=window.handle).print_control_identifiers()
            except Exception as exc:  # noqa: BLE001
                print(f"<덤프 오류: {exc}>")
        lines.append(buffer.getvalue())

    output_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"{app}/{backend}: {len(matches)} window(s) -> {output_path.name}")


def main():
    targets = discover_targets()
    if not targets:
        print("대상 창을 찾지 못했습니다.")
        return 1

    for app, pid in sorted(targets.items()):
        for backend in ("uia", "win32"):
            dump_window(app, pid, backend)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
