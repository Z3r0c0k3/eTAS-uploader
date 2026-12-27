#!/usr/bin/env python3
"""PoC-1: 윈도우 GUI(eTASClient / DTR2Txt.exe)의 UI 컨트롤 트리 조사.

목적: 각 프로그램의 컨트롤이 UI Automation(UIA)으로 접근·식별 가능한지 확인하고,
자동화 스크립트를 작성할 컨트롤 식별자(control_type/auto_id/title/class)를 수집한다.

윈도우 VM에서 실행 (관리자 권장). 사전 준비:
    python -m pip install pywinauto

사용법:
    # 1) 현재 떠 있는 최상위 창 목록 (제목/클래스/PID) — uia와 win32 둘 다
    python inspect_ui.py --list

    # 2) 특정 창의 컨트롤 트리 덤프 (제목 정규식으로 지정)
    python inspect_ui.py --title "eTAS" --backend uia  --out etas_login.txt
    python inspect_ui.py --title "eTAS" --backend win32 --out etas_login_win32.txt
    python inspect_ui.py --title "DTR2Txt" --backend uia --out dtr2txt_main.txt

    # 3) PID로 지정
    python inspect_ui.py --pid 1234 --backend uia --out win.txt

권장: 각 "화면"마다 따로 덤프 (로그인 / 메인 / 파일추가후 / 전송팝업 / 완료).
uia와 win32 백엔드 결과가 다르면 둘 다 저장해 보내주세요.
"""
import argparse
import contextlib
import io
import sys


def _p(*a):
    print(*a, flush=True)


def list_windows():
    try:
        from pywinauto import Desktop
    except ImportError:
        _p("pywinauto 미설치: python -m pip install pywinauto")
        return 2
    for backend in ("uia", "win32"):
        _p(f"\n===== 최상위 창 목록 (backend={backend}) =====")
        try:
            for w in Desktop(backend=backend).windows():
                try:
                    _p(f"  pid={w.process_id():>6}  class={w.class_name()!r:28}  title={w.window_text()!r}")
                except Exception as e:  # noqa: BLE001
                    _p(f"  <창 정보 오류: {e}>")
        except Exception as e:  # noqa: BLE001
            _p(f"  <백엔드 오류: {e}>")
    return 0


def dump(title, pid, backend, out, depth):
    try:
        from pywinauto import Desktop
    except ImportError:
        _p("pywinauto 미설치: python -m pip install pywinauto")
        return 2
    dt = Desktop(backend=backend)
    try:
        if pid:
            win = dt.window(process=pid)
        else:
            win = dt.window(title_re=title)
        win.wait("exists", timeout=15)
    except Exception as e:  # noqa: BLE001
        _p(f"창을 찾지 못함 (title_re={title!r} pid={pid} backend={backend}): {e}")
        _p("→ --list 로 실제 제목/PID를 먼저 확인하세요.")
        return 1

    buf = io.StringIO()
    header = [
        f"# backend={backend}",
        f"# title={win.window_text()!r} class={win.class_name()!r} pid={win.process_id()}",
        f"# rectangle={win.rectangle()}",
        "# --- control identifiers (자동화용 식별자) ---",
    ]
    with contextlib.redirect_stdout(buf):
        try:
            win.print_control_identifiers(depth=depth)
        except Exception as e:  # noqa: BLE001
            print(f"<덤프 오류: {e}>")
    text = "\n".join(header) + "\n" + buf.getvalue()

    if out:
        with open(out, "w", encoding="utf-8") as f:
            f.write(text)
        _p(f"저장 완료: {out}  ({len(text)} chars)")
    else:
        _p(text)
    return 0


def main():
    ap = argparse.ArgumentParser(description="eTASClient/DTR2Txt UI 컨트롤 조사")
    ap.add_argument("--list", action="store_true", help="최상위 창 목록만 출력")
    ap.add_argument("--title", default=".*", help="대상 창 제목 정규식")
    ap.add_argument("--pid", type=int, default=0, help="대상 프로세스 PID")
    ap.add_argument("--backend", choices=["uia", "win32"], default="uia")
    ap.add_argument("--out", default="", help="덤프 저장 파일 경로")
    ap.add_argument("--depth", type=int, default=None, help="트리 깊이 제한(기본 전체)")
    args = ap.parse_args()

    if args.list:
        return list_windows()
    return dump(args.title, args.pid, args.backend, args.out, args.depth)


if __name__ == "__main__":
    sys.exit(main())
