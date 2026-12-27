#!/usr/bin/env python3
"""실제 DTR2Txt.exe 출력(.TXT, XOR 인코딩)을 평문으로 디코딩.

실제 제출 포맷은 XOR 인코딩 + 개행 없는 고정폭이다(docs/06 §7.2):
  - 파일마다 XOR 키가 다르나, 첫 평문 바이트가 항상 '#'(0x23)이라 키 = raw[0]^0x23.
  - 디코딩하면 79바이트 헤더(모델20+차대17+유형2+번호12+사업자10+운전자18) + 68바이트 레코드 × N.
  - 개행 문자 없음. 파일 크기 = 79 + 68*N 로 검산됨.

사용법:
  python decode_gt.py <정답_디렉터리> [출력_디렉터리]
    - 출력 지정 시: 각 파일을 평문(개행 삽입)으로 풀어 저장 + 헤더/레코드수 요약.
    - 미지정 시: 요약만 출력.
"""
import os, sys, glob

HDR = [("model", 0, 20), ("vin", 20, 37), ("vtype", 37, 39),
       ("car", 39, 51), ("biz", 51, 61), ("drv", 61, 79)]
REC = 68


def decode(raw: bytes) -> bytes:
    key = raw[0] ^ 0x23  # 첫 평문 바이트는 항상 '#'
    return bytes(b ^ key for b in raw)


def main():
    if len(sys.argv) < 2:
        print(__doc__); return 1
    src = sys.argv[1]
    outdir = sys.argv[2] if len(sys.argv) > 2 else None
    if outdir:
        os.makedirs(outdir, exist_ok=True)
    files = sorted(glob.glob(os.path.join(src, "*.TXT")) + glob.glob(os.path.join(src, "*.txt")))
    ok = bad = total_rec = 0
    for p in files:
        raw = open(p, "rb").read()
        dec = decode(raw)
        if dec[:8] != b"########" or (len(dec) - 79) % REC != 0:
            bad += 1
            print(f"  ⚠ 포맷 불일치: {os.path.basename(p)} head={dec[:8]!r} len={len(dec)}")
            continue
        ok += 1
        n = (len(dec) - 79) // REC
        total_rec += n
        if outdir:
            hdr = dec[:79]
            lines = [hdr[a:b] for _, a, b in HDR]
            body = [dec[79 + i * REC: 79 + (i + 1) * REC] for i in range(n)]
            out = b"\r\n".join(lines + body)
            with open(os.path.join(outdir, os.path.basename(p) + ".plain"), "wb") as f:
                f.write(out)
    print(f"files={len(files)}  decoded_ok={ok}  bad={bad}  total_records={total_rec}")
    if files and ok:
        # 첫 정상 파일 헤더 미리보기
        raw = open(files[0], "rb").read(); dec = decode(raw)
        for name, a, b in HDR:
            seg = dec[a:b]
            try:
                s = seg.decode("cp949")
            except Exception:
                s = repr(seg)
            print(f"  {name:6s} = {s!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
