# eTAS 운행기록 자동 업로더

Android에서 운행기록 USB를 연결하면 앱이 열리고 허용한 폴더의 기록을 중계 서버로 보낸다. Windows 에이전트가 장치별 파일을 준비해 공식 eTASClient로 검사하거나 공단에 전송한다.

| 장치 | 앱에서 수집하는 기록 | Windows에서 처리하는 방식 |
|---|---|---|
| ECO DTG-1000 | DTR 원본을 파일별로 접수 | DTR2Txt로 변환 |
| ITR-100L | `DATA` 하위 폴더 전체의 TXT를 한 디렉터리에 모은 `DATA.zip` | 검증한 TXT 일괄 선택 |
| GNC-2000 | 공단 TXT를 모은 `GNC.zip`, 단일 D20 또는 여러 D20의 `GNC.zip` | 공단 TXT는 바로 검사하고 D20은 그린코어 1.0.35로 변환 |

GNC-2000에서 공단 TXT를 추출했다면 **USB 폴더 선택해 보내기**로 최상위 폴더를 선택한다. 앱이 그 폴더와 `성공`, `오류` 등 하위 폴더의 공단 TXT를 기기에서 압축한다. 엑셀 파일은 제외한다. D20은 별도로 선택한다.

처음에는 앱에 로그인해 공단 계정과 장치 종류를 설정하고 Android에서 USB 폴더 접근을 허용한다. iOS와 웹에서는 파일이나 폴더를 직접 선택한다. 실제 공단 제출은 **공단 전송 사용**을 켜야 한다. 서버 접수 후 최종 결과는 별도 알림과 **업로드 내역**에서 확인한다.

## 백업과 USB 안전 제거

- 업로드 직전에 선택한 원본 전체를 기기에 임시 백업한다. 다음 달 이후 처음 새 백업을 저장하면 이전 달의 백업을 삭제한다.
- Android에서는 모든 파일이 서버에 접수된 뒤 해당 USB 원본을 삭제하고 안전 제거할지 선택할 수 있다. **검사 전용에서도 적용**되므로 실제 제출에 원본이 더 필요하면 **USB 그대로 두기**를 선택한다. 앱이나 Android에서 마운트 해제를 확인한 뒤 USB를 뺀다.
- 업로드에 실패하면 USB 원본을 유지한다. 사용자가 별도로 동의하면 **개발자에게 오류 보내기**로 이번 백업 ZIP과 오류 정보를 지정된 Telegram 수신처에 보낸다. [백업 사본 저장과 자동 초기화 설정](app/README.md)을 확인한다.

## 허용한 사용자만 이용하기

관리자가 `/admin`에서 앱 아이디와 비밀번호를 발급한다. 공개 회원가입은 없으며, APK를 설치해도 허용된 계정으로 로그인해야 운행기록을 올릴 수 있다. 앱 계정과 공단 계정은 별도로 관리한다.

로그인은 한 기기에서 최대 **150일** 동안 유지된다. 다른 기기에서 로그인하면 기존 세션이 종료된다. 관리자 화면에서 계정 사용을 중지하거나 비밀번호를 재설정해도 기존 세션이 종료된다.

기존 서버는 SQLite를 백업하고 서버와 앱을 함께 업데이트한다. 이전 제품 키와 기기 토큰은 더 이상 사용할 수 없다. [기존 기기 자료를 사용자 계정에 연결하는 방법](docs/wiki/11-User-Accounts.md)을 확인한다.

## 운영과 개발

- [사용자 및 운영자 가이드](docs/wiki/Home.md)
- [Android 처리 알림, 공단 결과 및 운영자 Telegram 설정](docs/10-result-notifications.md)
- [앱 설정과 APK 빌드](app/README.md)
- [GitHub Actions와 Releases를 이용한 Android 앱 업데이트](docs/09-android-updates.md)
- [중계 서버와 API](server/README.md)
- [Windows 에이전트 설치](agent/README.md)
- [GNC-2000 정적·동적 분석과 실차 검증 절차](docs/08-gnc-2000-analysis.md)

배포 소스는 [Z3r0c0k3/eTAS-uploader](https://github.com/Z3r0c0k3/eTAS-uploader) 공개 저장소의 `main`이다. 서버 데이터와 설정을 백업한 뒤 [설치와 운영](docs/wiki/09-Deployment-and-Operations.md)에 따라 `git pull --ff-only origin main`으로 업데이트한다. Windows 에이전트 → 서버 → 앱 순으로 적용한다. 기존 사용자도 새 동의 안내를 확인해야 한다. 처음에는 검사 전용 모드에서 USB 원본을 유지하고 대상 파일과 변환 결과를 확인한다.

### 공개 저장소에 기여할 때

오류를 재현할 때는 가상 데이터만 사용한다. USB 원본과 변환된 TXT에는 차량번호, 차대번호, 운전자 정보와 위치가 들어갈 수 있다. 데이터 파일과 압축본, 계정 정보, 서명 키, 실행 로그 및 개인정보가 보이는 화면은 커밋하거나 이슈에 첨부하지 않는다. 설정 예시는 각 구성 요소의 README에서 확인할 수 있다.

## 초기 설계 및 PoC 기록

| 문서 | 내용 |
|---|---|
| [00-project-brief.md](docs/00-project-brief.md) | 문제 정의, 목표/비목표, 용어집, 확인 필요 항목 |
| [01-user-flow.md](docs/01-user-flow.md) | 사용자 시나리오, 화면 흐름, UX 원칙 |
| [02-architecture.md](docs/02-architecture.md) | 시스템 아키텍처, 상태 머신, 보안, 장애 시나리오 |
| [03-file-formats.md](docs/03-file-formats.md) | 표준 파일 포맷, 검증 규칙 테이블, 에러코드 매핑 |
| [04-poc-checklist.md](docs/04-poc-checklist.md) | 구현 전 검증 항목 (M1), 변환 전략 결정 트리 |
| [05-roadmap.md](docs/05-roadmap.md) | 마일스톤 M0~M5, 완료 기준 |
| [06-dtr2txt-analysis.md](docs/06-dtr2txt-analysis.md) | ECO DTG-1000 변환기 검증 결과와 자동화 방식 선정 근거 |
| [07-poc1-ui-automation-runbook.md](docs/07-poc1-ui-automation-runbook.md) | PoC-1/2 실행 런북 (VM에서 eTASClient·DTR2Txt UI 조사) |
