# Windows eTAS 업로드 에이전트

서버에서 gRPC 스트리밍으로 받은 파일의 크기와 SHA-256을 확인한 뒤 단일 작업 큐에서 순차 처리한다.

- ECO DTG-1000은 `C:\DTR_file`의 DTR을 DTR2Txt로 변환한다. `C:\eTAS`에 새로 생긴 TXT만 작업별 폴더로 복사한다. 이 공용 출력 디렉터리는 ECO 작업 후 루트의 파일을 삭제하므로 전용으로 유지한다.
- ITR-100L은 앱에서 평탄화한 `DATA.zip`을 서버에서 검증 후 매니페스트가 있는 `tar.gz`로 받아 `C:\ITR_file`에 저장한다. 파일명, 크기, SHA-256을 확인하고 TXT만 작업별 폴더에 푼다.
- GNC-2000의 표준 TXT는 한 개여도 묶음으로 `C:\ITR_file`에 받는다. 파일명, 크기, SHA-256과 각 파일의 `############GNC-2000` 헤더를 확인한 뒤 원본 TXT를 eTASClient에 바로 전달한다. D20과 TXT가 섞인 묶음은 거부한다.
- GNC-2000의 D20은 `C:\DTR_file`의 단일 파일 또는 `C:\ITR_file`의 묶음으로 받는다. 원래 이름을 복원하고 전용 프로그램 복사본에서 한 번에 변환한다. 해당 작업의 `교통안전공단표준배열출력`에서 새로 생성된 TXT만 사용한다. [분석 결과와 실차 검증 절차](../docs/08-gnc-2000-analysis.md)를 참고한다.

eTASClient에 로그인하고 작업별 폴더의 TXT 전체를 선택한다. `VALIDATE_ONLY`는 전송 직전까지, `TRANSMIT`은 실제 전송과 결과 집계까지 수행한다. 기존 운영 기준에 따라 전송 성공 건수가 10건 미만이면 에이전트가 실패로 기록한다. 공단 결과 조회에 필요한 폼을 읽으려면 기존 `config.toml`의 `[ui]`에서 `capture_result_link = true`로 설정한다. 새 설정의 기본값은 켜짐이다.

결과 수집 시 eTASClient가 기본 브라우저를 열 수 있다. 에이전트는 다른 Chrome 창을 강제 종료하지 않는다. 결과 조회용 폼은 Windows의 작업 JSON에 기록하지 않으며 서버가 가져갈 수 있도록 최대 15분간 메모리에서 조회를 허용한다. 프로그램 재시작이나 팝업 오류로 폼을 놓쳐도 전송 집계는 유지된다. [공단 결과와 알림 운영 안내](../docs/10-result-notifications.md)를 참고한다.

성공·실패 후에 작업별 폴더를 정리하고 기본 설정에서는 Windows에 수신한 입력 복사본도 삭제한다. 휴대폰에 연결한 USB에는 영향을 주지 않는다.

## 필수 Windows 배치

- 입력: `C:\DTR_file`
- ITR·GNC 묶음 입력: `C:\ITR_file`
- 변환 결과: `C:\eTAS`
- GNC-2000 D20 변환에만 `[paths] gnc_executable`과 제조사 VB6 런타임·OCX 설치가 필요하다. 기본값은 [config.example.toml](config.example.toml)에 있다.
- ECO 변환기: **`C:\DTR2Txt.exe`**
- 바탕화면: `DTR2Txt.lnk`, `ETASClient.lnk`
- DTR2Txt 바로가기의 `시작 위치`는 `C:\`
- Python 3.11 이상
- Windows 사용자가 로그인된 대화형 콘솔 세션 유지

`DTR2Txt.exe`는 긴 실행 경로에서 차량정보 손상과 `0xc0000409` 충돌이 재현되므로 에이전트가 실제 프로세스 경로를 검사한다.

## 설치

저장소 루트에서 관리자 PowerShell을 열고 다음을 실행한다.

```powershell
Set-Location .\agent
Set-ExecutionPolicy -Scope Process Bypass
.\install.ps1
notepad config.toml
Start-ScheduledTask -TaskName eTAS-Uploader-Agent
```

기본 설정은 로컬 연결만 받는다. 서버가 다른 호스트에 있다면 먼저 `config.toml`의 bind를 Windows 호스트 주소로 설정하고 mTLS를 적용한다. 방화벽을 열 때는 아래 문서용 192.0.2.10을 실제 서버의 주소로 교체한다. 재부팅 후 자동 실행은 -AlwaysOn으로 설정한다.

```powershell
.\install.ps1 -OpenFirewall -AllowedSubnet "192.0.2.10/32" -AlwaysOn
```

이 설정은 다음을 적용한다.

- 현재 Windows 사용자 로그온 시 `eTAS-Uploader-Agent` 자동 실행
- 에이전트 비정상 종료 시 1분 간격으로 최대 999회 재시작
- 에이전트 중복 실행 방지
- AC 전원 절전·최대 절전과 화면 보호기 비활성화
- 지정한 서버에서 오는 TCP 50051 연결만 허용

`DTR2Txt`와 `ETASClient`는 서비스 세션에서 조작할 수 없으므로 Windows가 반드시 바탕화면까지 자동 로그인되어야 한다. 암호가 없는 전용 로컬 계정을 사용한다면 재부팅 후 자동으로 바탕화면이 열리는지 확인한다. 더 안전한 구성은 암호를 유지하고 Microsoft Sysinternals Autologon으로 자동 로그인을 설정하는 것이다. 동적 잠금과 절전 후 로그인 요구도 꺼야 한다.

재부팅 후 저장소 루트에서 관리자 PowerShell로 자체 점검을 실행한다.

```powershell
Set-Location .\agent
powershell -ExecutionPolicy Bypass -File .\verify_startup.ps1
```

`대화형 바탕화면`과 `TCP 50051 리스너`가 모두 준비되어야 백엔드 `/ready`가 200을 반환한다.

운영에서는 `allow_insecure=false`로 바꾸고 서버·에이전트 mTLS 인증서를 설정한다. 공단 계정 비밀번호는 gRPC 요청 메모리에서만 사용하며 작업 상태 파일과 로그에 기록하지 않는다.

## gRPC 계약

프로토콜: [`proto/etas_agent.proto`](proto/etas_agent.proto)

- `SubmitJob`: 작업 접수. 같은 `job_id`는 재실행하지 않고 기존 상태를 반환한다.
- `UploadDtr`: 첫 청크에 메타데이터, 이후 파일 데이터를 받아 `C:\DTR_file`에 안전하게 저장한다.
- `UploadItrArchive`: 서버가 만든 ITR TXT 또는 GNC TXT·D20 묶음을 `C:\ITR_file`에 안전하게 저장한다.
- `GetJob`: 상태 조회.
- `Health`: 에이전트 생존 확인.

`SubmitMode`:

- `VALIDATE_ONLY`: eTASClient의 `전송가능/전송불가` 판정까지만 수행.
- `TRANSMIT`: 전송가능 파일이 1건 이상이고 전체 판정 수가 일치하면 `전송시작` 실행.

사업자·소속차량 불일치는 항상 안전 중단한다. `전송가능적용` 강제 버튼은 사용하지 않는다.
10분 미만 운행기록처럼 공단이 전송불가로 판정한 파일은 제외하되, 나머지 전송가능 파일은 제출한다.
`GetJob.transmission`에는 공단 완료창에서 읽은 `total`, `succeeded`, `failed`, `raw_status`가 포함된다. 짧은 운행기록은 공단에서 실패 처리될 수 있으므로 성공 건수가 10건 이상이면 작업 상태를 `SUCCESS`로 판단한다. 10건 미만이면 `FAILED`, 오류코드는 `ETAS_TRANSMIT_INSUFFICIENT_SUCCESS`가 된다.

## 상태

```text
QUEUED → CONVERTING → VALIDATING
  ├─ VALIDATE_ONLY → READY_TO_TRANSMIT
  └─ TRANSMIT → TRANSMITTING → SUCCESS
오류 → FAILED
에이전트 재시작으로 중단 → STALLED
```

작업 상태: `C:\DTR_file\.agent\jobs\{jobId}.json`

실패 화면: `C:\DTR_file\.agent\screenshots\{jobId}-failed.png`

## 테스트

```powershell
cd agent
$env:PYTHONPATH = (Get-Location).Path
python -m unittest discover -s tests -v
```

실제 UI 검증은 반드시 `VALIDATE_ONLY`로 먼저 수행한다. `TRANSMIT`은 실제 공단 제출이 승인된 데이터에만 사용한다.
