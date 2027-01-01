# 테스트와 문제 해결

## 자동 테스트

앱과 서버는 각각 독립된 pnpm 프로젝트입니다. 각 예시는 저장소 루트에서 시작합니다. 프로젝트에서 지정한 pnpm 버전과 호환되는 Node.js를 사용하세요.

```sh
cd server
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

```sh
cd app
pnpm install --frozen-lockfile
pnpm test
pnpm build
```

Windows 에이전트는 PowerShell에서 Python 3.11 이상으로 테스트합니다.

```powershell
Set-Location agent
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Android SDK와 JDK가 준비된 경우 `app` 디렉터리에서 `pnpm android:apk`를 실행해 디버그 APK를 빌드할 수 있습니다. 배포용 업데이트는 설치된 앱과 호환되는 서명 키로 검증해야 합니다.

## 기기 검증

- 앱이 종료된 상태와 실행 중인 상태에서 각각 USB를 연결합니다. 첫 권한 요청, 취소, 재연결, 폴더 권한 해제와 여러 저장장치 연결을 확인합니다.
- 각 기종에서 검사 전용으로 접수하고 서버 기록과 에이전트 상태를 확인합니다. ITR은 중첩 폴더, GNC는 단일 D20, 여러 D20과 [공단 TXT 폴더](03-End-to-End-Workflows.md#gnc-2000)를 각각 시험합니다. GNC 공단 TXT는 하위 폴더의 기록까지 한 건으로 접수되고 제조사 변환기 없이 검사되는지 확인합니다.
- 같은 기록을 다시 연결해 중복 접수 여부를 확인합니다. 이름은 같고 내용이 다른 파일이 한 ZIP에 섞일 때 중단되는지도 확인합니다.
- 합성 자료만 담은 테스트 USB로 원본 유지, 한 번 삭제, 자동 초기화 켜기와 끄기를 시험합니다. 업로드가 중단되면 USB 원본이 남고, 정리 도중 파일이 바뀌면 삭제가 중단되는지 확인합니다.
- 월이 바뀐 뒤 새 백업 저장에 실패하면 이전 백업이 남는지 확인합니다. 오류 보고는 모의 Telegram 응답을 사용하고 전송 동의 전에는 첨부 요청이 없는지 확인합니다.
- 서버 접수 후 Windows 작업 상태와 임시 파일 정리를 확인합니다. 실제 공단 전송은 제출 권한이 있는 자료로만 진행합니다.

## 증상별 점검

| 증상 | 먼저 확인할 사항 |
|---|---|
| USB 연결 후 앱이 열리지 않음 | USB 호스트 지원, 저장장치 인식과 Android 기본 앱 선택을 확인합니다. 직접 선택으로도 시험합니다. |
| 폴더가 비어 있음 | 장치 종류와 확장자, ITR의 DATA 폴더 위치와 저장된 폴더 권한을 확인합니다. |
| USB 초기화 선택이 표시되지 않음 | Android에서 쓰기 권한을 받은 USB 폴더를 선택했는지, 자동 초기화가 켜져 있는지 확인합니다. |
| 안전 제거 확인 실패 | Android 알림이나 저장소 설정에서 마운트 해제를 완료한 뒤 분리합니다. |
| 개발자에게 오류 보내기 실패 | 네트워크와 로그인 상태를 확인합니다. 운영자는 오류 보고 수신처 지정 여부와 봇의 게시 권한을 확인합니다. |
| 서버는 응답하나 로그인 실패 | 발급된 앱 ID와 사용 상태, `/ready` 응답, 동의 버전과 인증서를 확인합니다. 연속 실패 시 잠시 후 재시도합니다. |
| `RETRY_WAIT`가 반복됨 | 서버에서 에이전트로 연결되는 경로, 방화벽과 인증서의 대상 주소를 확인합니다. |
| `GNC_NO_TXT` | 제조사 변환기 설치, 차량 구분과 함께 필요한 D20 파일이 있는지 확인합니다. |
| `VALIDATING`에서 멈춤 | Windows 로그인 세션, 창 포커스, 팝업과 선택 파일 수를 확인합니다. |
| `STALLED` 또는 전송 실패 | 재시작 여부와 실제 공단 성공 건수를 확인한 뒤 재처리를 결정합니다. |
| Android 업데이트 설치 실패 | 버전 코드 증가 여부, 앱 ID, 서명 일치와 설치 권한을 확인합니다. |

[설치와 운영](09-Deployment-and-Operations.md) · [소스 코드 안내](12-File-and-Module-Reference.md) · [목차](Home.md)
