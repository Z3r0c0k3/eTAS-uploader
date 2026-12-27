#!/usr/bin/env python3
"""열려 있는 DTR2Txt의 기간과 차량유형을 설정한다.

Windows 로그인 데스크톱의 대화형 세션에서 실행해야 한다.
"""

import argparse
from datetime import date

from pywinauto import Desktop


def windows_day_of_week(value: date) -> int:
    """Python Monday=0을 Windows Sunday=0 형식으로 바꾼다."""
    return (value.weekday() + 1) % 7


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("start", type=date.fromisoformat)
    parser.add_argument("end", type=date.fromisoformat)
    parser.add_argument(
        "--vehicle-index",
        type=int,
        default=None,
        help=(
            "차량유형을 강제로 적용할 때 사용할 콤보의 0-based 인덱스 "
            "(9=일반화물자동차). 생략하면 DTR 내부 차량정보를 사용한다."
        ),
    )
    args = parser.parse_args()

    dialog = Desktop(backend="win32").window(title="(주)이노카")
    dialog.wait("exists enabled visible ready", timeout=15)
    wrapper = dialog.wrapper_object()

    vehicle_checkbox = dialog.child_window(control_id=1001, class_name="Button")
    vehicle_combo = dialog.child_window(control_id=1002, class_name="ComboBox")
    if args.vehicle_index is None:
        vehicle_checkbox.uncheck()
    else:
        vehicle_checkbox.check()
        vehicle_combo.select(args.vehicle_index)

    date_pickers = wrapper.children(class_name="SysDateTimePick32")
    if len(date_pickers) != 2:
        raise RuntimeError(f"날짜 선택기 2개를 기대했으나 {len(date_pickers)}개 발견")

    date_pickers[0].set_time(
        year=args.start.year,
        month=args.start.month,
        day_of_week=windows_day_of_week(args.start),
        day=args.start.day,
    )
    date_pickers[1].set_time(
        year=args.end.year,
        month=args.end.month,
        day_of_week=windows_day_of_week(args.end),
        day=args.end.day,
    )

    print(f"period={args.start.isoformat()}..{args.end.isoformat()}")
    print(f"vehicle_override={args.vehicle_index is not None}")
    if args.vehicle_index is not None:
        print(f"vehicle_index={vehicle_combo.selected_index()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
