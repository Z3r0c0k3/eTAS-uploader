# 07. PoC-1/2 실행 런북 — eTASClient · DTR2Txt UI 자동화 (윈도우 VM)

> 전략 A 확정([06 `7.2](06-dtr2txt-analysis.md)): 변환·업로드를 **실제 프로그램을 UI 자동화**로 수행.
> 이 런북은 그 자동화의 실현성(PoC-1)과 무인 동작(PoC-2)을 **윈도우 VM에서** 검증하는 절차다.
> 스크립트: [`agent/poc/inspect_ui.py`](../agent/poc/inspect_ui.py). 판정 기준: [04 PoC-1/2](04-poc-checklist.md).

Windows 대화형 세션에서 실행한다. UI 트리에는 계정과 파일명 등이 포함될 수 있으므로 로컬에서만 확인한다.

## 0. 준비물
- Windows VM 스냅샷, eTASClient 설치본, `DTR2Txt.exe`, 테스트에 사용할 수 있는 공단 계정
- 검증용 DTR과 제조사 프로그램으로 같은 파일을 변환한 결과
- Python 3.x + `python -m pip install pywinauto`.
- ⚠ **검증모드 우선**: 실제 전송은 제출해도 되는 데이터로 최소 횟수만. UI 트리 조사만으로는 전송이 일어나지 않음.

## 1. 스모크 테스트
```
python agent\poc\inspect_ui.py --list
```
→ 최상위 창 목록(제목/클래스/PID)이 uia·win32 두 백엔드로 출력되면 정상.

## 2. PoC-1a — eTASClient 컨트롤 조사
eTASClient를 실행하고, **화면 전환마다** 아래를 실행해 트리를 저장한다(제목 정규식은 `--list` 결과로 조정).
```
python agent\poc\inspect_ui.py --title "eTAS"  --backend uia   --out etas_1_login.txt      # 로그인 화면
python agent\poc\inspect_ui.py --title "eTAS"  --backend win32 --out etas_1_login_w32.txt
# 로그인 후:
python agent\poc\inspect_ui.py --title "eTAS"  --backend uia   --out etas_2_main.txt       # 메인(파일추가 전)
# 파일 1개 추가 후:
python agent\poc\inspect_ui.py --title "eTAS"  --backend uia   --out etas_3_added.txt       # 목록/진행단계 표시
# 전송시작 눌러 팝업 뜬 상태(사업자 불일치/완료 등):
python agent\poc\inspect_ui.py --title ".*"    --backend uia   --out etas_4_popup.txt       # 팝업 창
```
확인 포인트: 로그인 **ID/PW 입력창**, **로그인 버튼**, **파일추가 버튼**, **파일 목록 그리드**,
**전송시작 버튼**, **팝업의 [계속진행]/[확인] 버튼**이 트리에 `edit/button/…`으로 식별되는가.

## 3. PoC-1b — DTR2Txt.exe 컨트롤 조사
`DTR2Txt.exe`(이노카 변환기) 실행 후:
```
python agent\poc\inspect_ui.py --title "DTR2Txt" --backend uia   --out dtr_1_main.txt        # 메인 대화상자
python agent\poc\inspect_ui.py --title "DTR2Txt" --backend win32 --out dtr_1_main_w32.txt
```
확인 포인트: **파일선택 버튼**, **진행률 게이지**, **완료 팝업**이 식별되는가.
기간과 차량유형 컨트롤은 자동화하지 않는다. 변환 결과는 `C:\eTAS`에 생성된다.

## 4. PoC-2 — 무인(headless) 세션 동작
UI 자동화는 화면 세션이 살아 있어야 동작한다. 아래를 확인:
1. VM에 **자동 로그온** 설정 + 콘솔 세션 유지(잠금 방지).
2. **RDP를 끊은 상태**(또는 접속 안 한 상태)에서 `1의 `--list`가 창을 여전히 잡는지 확인.
   - 잡히면 통과. 안 잡히면: 콘솔 세션 유지 설정(잠금화면 방지, 가상 디스플레이) 필요.
3. VM 콘솔로 화면이 유지되는지 병행 확인.

## 5. 로컬에서 확인할 자료
- `--list` 출력 1개.
- eTASClient 트리 4~5개(`etas_*`), DTR2Txt 트리 1~2개(`dtr_*`) — uia 우선, 가능하면 win32도.
- PoC-2 결과(RDP 끊김 상태에서 `--list`가 창을 잡았는지 O/X).
UI 트리, 로그와 스크린샷은 공개 저장소와 이슈에 첨부하지 않는다.

## 6. 판정
- ID/PW·버튼·목록·팝업이 uia(또는 win32)로 식별되고 무인 세션에서 창이 잡히면 **PoC-1/2 통과 → M2(에이전트 구현) 진입**.
- 커스텀 렌더링으로 트리에 안 잡히면 → 좌표+이미지매칭(대안) 검토, 그래도 불안정하면 아키텍처 절충([04](04-poc-checklist.md)).
