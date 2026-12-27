#!/usr/bin/env python3
"""DTR2Txt 재구현 검증 하니스 — 실제 DTR2Txt.exe 출력(정답)과 필드별로 대조.

사용법:
    python validate.py <정답_디렉터리> <후보_디렉터리>

- <정답_디렉터리>: Windows에서 실제 DTR2Txt.exe로 변환한 .TXT들이 있는 폴더 (진짜 정답).
- <후보_디렉터리>: dtr2txt.py(재구현)로 변환한 .TXT들이 있는 폴더.

파일명 규칙이 서로 달라도(정답은 `20YY-..-S-..TXT`, 재구현은 `차량번호_YYMMDD.txt`)
헤더의 차량번호 + 첫 바디 레코드의 날짜로 매칭한다.
바디 68자를 12개 필드로 쪼개 필드별 일치율과 첫 불일치 예시를 출력한다.

⚠ 중요: 재구현끼리 비교하면 항상 100%가 나온다(순환 검증). 반드시 <정답_디렉터리>에는
실제 exe 출력을 넣을 것. (기존 eTAS/ 폴더는 이전 재구현 출력이라 정답이 아님)
"""
import sys
import os

# 바디 68자 고정폭 필드 (start, end) — docs/03-file-formats.md / 06 §7.1 참조
FIELDS = [
    ("daily", 0, 4), ("total", 4, 11), ("time", 11, 25), ("speed", 25, 28),
    ("rpm", 28, 32), ("ign", 32, 33), ("gpsY", 33, 42), ("gpsX", 42, 51),
    ("dir", 51, 54), ("accY", 54, 60), ("accX", 60, 66), ("brake", 66, 68),
]


def load(dirpath):
    """디렉터리의 .txt를 content-key로 색인. key=(차량번호, YYMMDD)."""
    out = {}
    for fn in os.listdir(dirpath):
        if not fn.lower().endswith(".txt"):
            continue
        lines = open(os.path.join(dirpath, fn), encoding="utf-8", errors="replace").read().split("\n")
        if len(lines) < 7:
            continue
        car = lines[3].strip() if len(lines) > 3 else fn
        body = [l for l in lines[6:] if len(l) == 68]
        if not body:
            continue
        yymmdd = body[0][11:17]  # time 필드 앞 6자 = YYMMDD
        out[(car, yymmdd)] = (fn, lines[:6], body)
    return out


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        return 1
    ref, cand = load(sys.argv[1]), load(sys.argv[2])
    ref_keys, cand_keys = set(ref), set(cand)

    print(f"정답 파일 {len(ref)}개, 후보 파일 {len(cand)}개")
    only_ref, only_cand = ref_keys - cand_keys, cand_keys - ref_keys
    if only_ref:
        print(f"⚠ 정답에만 있음: {sorted(only_ref)}")
    if only_cand:
        print(f"⚠ 후보에만 있음: {sorted(only_cand)}")

    field_ok = {n: 0 for n, _, _ in FIELDS}
    field_total = {n: 0 for n, _, _ in FIELDS}
    field_example = {}
    header_mismatch = []
    line_count_mismatch = []

    for key in sorted(ref_keys & cand_keys):
        _, rhead, rbody = ref[key]
        _, chead, cbody = cand[key]
        if rhead != chead:
            header_mismatch.append((key, rhead, chead))
        if len(rbody) != len(cbody):
            line_count_mismatch.append((key, len(rbody), len(cbody)))
        for rl, cl in zip(rbody, cbody):
            for name, a, b in FIELDS:
                field_total[name] += 1
                if rl[a:b] == cl[a:b]:
                    field_ok[name] += 1
                elif name not in field_example:
                    field_example[name] = (key, rl[a:b], cl[a:b])

    print("\n=== 필드별 일치율 (정답 대비) ===")
    for name, _, _ in FIELDS:
        tot = field_total[name]
        pct = 100 * field_ok[name] / tot if tot else 0
        mark = "OK " if pct == 100 else "XX "
        ex = ""
        if name in field_example:
            k, rv, cv = field_example[name]
            ex = f"   예: ref={rv!r} vs cand={cv!r} @{k}"
        print(f"  {mark}{name:6s} {pct:6.2f}%{ex}")

    print("\n=== 요약 ===")
    print(f"  헤더 불일치 파일: {len(header_mismatch)}")
    for key, rh, ch in header_mismatch[:3]:
        for i in range(6):
            if rh[i] != ch[i]:
                print(f"    {key} L{i}: ref={rh[i]!r} cand={ch[i]!r}")
    print(f"  라인수 불일치 파일: {len(line_count_mismatch)}")
    for key, rn, cn in line_count_mismatch[:5]:
        print(f"    {key}: ref={rn} cand={cn}")

    all_ok = all(field_ok[n] == field_total[n] for n, _, _ in FIELDS) \
        and not header_mismatch and not line_count_mismatch \
        and not only_ref and not only_cand
    print("\n" + ("✅ 완전 일치 — 재구현이 공식 도구와 바이트 동일" if all_ok
                   else "❌ 불일치 존재 — 위 필드/파일 확인"))
    return 0 if all_ok else 2


if __name__ == "__main__":
    sys.exit(main())
