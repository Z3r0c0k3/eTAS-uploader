# 공단 처리 결과와 알림 설정

**운행기록이 업로드 되었어요.**는 중계 서버가 파일을 받았다는 뜻입니다. [USB 정리](wiki/04-Mobile-App.md)를 진행 중이라면 완료를 기다리세요. 앱 또는 Android에서 마운트 해제를 확인한 뒤 USB를 빼세요. 공단 전송이 끝나면 Android 알림을 누르거나 **업로드 내역**에서 해당 건을 선택하세요.

| 최종 처리 상태 | Android 알림 | 운영자 Telegram |
|---|---|---|
| 공단 전송 성공 | ✅ 공단 제출 완료 | 전송 성공·실패 건수와 검사 집계 |
| 공단 전송 실패 | ❌ 공단 제출 실패 | 오류 코드, 처리한 건수와 확인할 사항 |
| 전송 작업 중단 | ❌ 공단 제출 실패 | 중단 안내와 중복 제출 주의 |
| 검사 전용 성공·실패 | 공단 제출 알림 없음 | 검사 결과와 전송 가능·제외 건수 |
| 대기·변환·전송 또는 일시적 재시도 | 최종 상태까지 대기 | 최종 상태까지 대기 |

기존 Windows 에이전트의 성공 판정은 **전송 성공 10건 이상**입니다. 일부 제외된 파일이 있을 수 있습니다. 반대로 일부가 전송됐더라도 10건 미만이면 실패로 표시됩니다. 작업 중단이나 일부 실패 시에는 재제출 전에 공단 전송 건수를 먼저 확인하세요.

## 1. Windows에서 공단 결과 가져오기

1. 기존 설정과 서버 SQLite를 백업하세요. Windows 에이전트, 중계 서버, Android 앱 순으로 업데이트합니다.
2. 에이전트의 `config.toml`에서 `[ui]` 아래 `capture_result_link = true`를 확인하고 에이전트를 다시 시작합니다. 구버전이 남긴 `false`는 자동으로 변경되지 않습니다.
3. eTASClient가 제출 후 여는 결과 화면에서 새로 만든 폼만 읽습니다. 브라우저가 열릴 수 있으므로 전용 Windows 세션을 사용하세요. 폼은 Windows 작업 이력 파일에 넣지 않으며 에이전트 실행 중 최대 15분간 전달할 수 있습니다.
4. 중계 서버는 공단의 지정된 HTTPS 페이지로 폼을 전송하고 응답에서 **해당 업로드와 시각 및 건수가 일치하는 한 건**만 선택합니다. HTML 원문이나 로그인용 값은 앱에 보내지 않습니다. 암호화된 조회 폼과 공단 요약의 서버 보관 기간은 최대 7일입니다. 제출 이력과 eTASClient 집계는 90일간 유지됩니다.

공단에서 추가 로그인이나 자바스크립트 실행을 요구하거나, 같은 시각의 여러 기록을 구별할 수 없으면 상세 결과를 표시하지 않습니다. 이때도 전송 프로그램이 반환한 집계는 볼 수 있습니다. 공단 조회가 늦어지거나 분석 중이면 서버가 최대 5회까지 조회합니다. 최종 상태를 확인하지 못하면 마지막으로 일치한 결과와 조회 시각을 표시합니다. 확인할 수 없는 경우 [공단 eTAS](https://etas.kotsa.or.kr)에서 직접 확인하세요. 공단 조회 오류가 제출 작업을 재실행하지는 않습니다.

## 2. 운영자 Telegram 설정

[BotFather](https://t.me/BotFather)에서 만든 봇과 운영자의 **개인 대화**에서 먼저 `/start`를 보내세요. 운영 서버의 `server/.env`에 봇 토큰과 해당 개인 대화 ID를 설정합니다. 토큰이나 계정 키를 이슈, 채팅 또는 Git에 올리지 마세요.

```dotenv
ETAS_TELEGRAM_BOT_TOKEN=
ETAS_TELEGRAM_RESULT_CHAT_ID=
```

- 기존 `ETAS_TELEGRAM_CHAT_ID`가 운영자의 개인 대화 ID라면 그대로 사용합니다. 두 대화 ID가 모두 있으면 `ETAS_TELEGRAM_RESULT_CHAT_ID`를 우선합니다. 그룹·채널에는 처리 결과를 보내지 않습니다.
- 새 설정을 적용한 뒤 중계 서버를 다시 시작하고 시작 로그의 **처리 결과 알림 설정**에서 `telegram`을 확인하세요. 이 값은 설정 여부를 나타냅니다. 실제 수신 확인에는 검사 전용 제출을 사용하세요.
- 처리 결과에는 접수 ID, 한국 시각, 장치 종류, 파일 수, 검사·전송 집계, 오류 코드가 포함됩니다. 차량번호, 계정, 원본 파일명과 공단 인증 링크는 포함하지 않습니다. [bot API 안내](https://core.telegram.org/bots/api#sendmessage)를 참고하세요.

### 사용자가 요청한 업로드 오류 보고

오류 보고를 사용하려면 기존 봇에 개발자 전용 비공개 채널의 게시 권한을 주고 서버 `.env`에 `ETAS_TELEGRAM_ERROR_CHAT_ID`를 지정하세요. 지정하지 않으면 오류 보고가 꺼집니다. 처리 결과 수신처도 오류 보고를 받으려면 해당 ID를 직접 지정해야 합니다.

앱에서 업로드에 실패한 사용자가 [별도 전송에 동의](wiki/04-Mobile-App.md)할 때만 중계 서버가 해당 시도의 원본 ZIP과 오류 정보를 보냅니다. 일부 파일만 실패하더라도 ZIP에는 이번에 선택한 원본 전체가 포함됩니다. 공단 처리 실패 알림에는 원본이 첨부되지 않습니다.

## 3. Android 결과 알림

설정에서 **공단 전송 사용**을 처음 켤 때 알림을 허용합니다. 전송을 이미 켜 두었다면 앱 업데이트 후 첫 실행 시 한 번 요청합니다. 거부했다면 **결과 알림 허용**을 누르거나 Android의 앱 알림 설정에서 **공단 제출 결과** 채널을 켜세요.

Firebase를 설정하지 않은 APK도 [Android WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent)로 접수한 전송 건을 확인합니다. 네트워크, 절전 모드, 제조사 정책에 따라 늦어질 수 있습니다. 최근 앱에서 닫는 것과 시스템 설정에서 강제 중지하는 것은 다릅니다. 강제 중지했다면 앱을 다시 열어야 합니다.

### Firebase Cloud Messaging으로 빠르게 알리기

1. [Firebase Android 설정](https://firebase.google.com/docs/android/setup)에 따라 패키지명 `kr.zerocoke.etasuploader`로 앱을 등록합니다. 로컬 빌드에는 `app/android/app/google-services.json`을 배치합니다.
2. GitHub Actions에서는 같은 Android 설정 파일을 Base64로 변환해 `ANDROID_GOOGLE_SERVICES_JSON_BASE64` Secret에 등록합니다. Android 설정 파일과 서버 서비스 계정 개인 키는 서로 다릅니다. APK나 GitHub의 앱 빌드 단계에 서비스 계정 키를 넣지 마세요.

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path 'app/android/app/google-services.json').Path)) | gh secret set ANDROID_GOOGLE_SERVICES_JSON_BASE64
```

3. 서버에 같은 프로젝트의 `ETAS_FCM_PROJECT_ID`를 설정합니다. [FCM HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api) 사용 권한을 가진 서버 자격 증명을 Google Application Default Credentials로 제공합니다. 서버 자체 실행 시 `GOOGLE_APPLICATION_CREDENTIALS`에는 저장소 밖 서비스 계정 파일의 절대 경로를 지정할 수 있습니다.
4. Docker Compose에서 파일을 쓸 때는 `server/.env`에서 `ETAS_FCM_CREDENTIALS_FILE`에 호스트의 절대 경로를 지정하고 컨테이너의 node 사용자에게 읽기 권한만 부여합니다. 아래 명령은 `server`에서 실행합니다. 기존 TLS 설정은 유지하세요.

```sh
docker compose -f compose.yaml -f compose.tls.yaml -f compose.fcm.yaml config --quiet
docker compose -f compose.yaml -f compose.tls.yaml -f compose.fcm.yaml up -d --build
```

5. Android 앱을 다시 빌드하고 설치합니다. 로그인과 동의가 끝나면 앱이 현재 세션에만 알림 토큰을 연결합니다. 푸시에는 접수 ID와 성공·실패 구분만 넣습니다. 앱은 로그인 상태와 해당 건의 실제 서버 상태를 확인한 후 알림을 표시합니다. 로그아웃·계정 변경 시 연결을 해제합니다.

## 4. 운영 점검

- 운영 서버의 새 개인정보 안내와 외부 처리 범위를 확인하세요. 기존 사용자는 앱에서 새 버전의 안내를 확인해야 합니다.
- 먼저 검사 전용으로 한 건 접수해 운영자에게만 검사 결과가 도착하는지 확인하세요. 실제 공단 전송이 필요한 건에서만 전송 모드를 켜세요.
- 알림을 누르면 **업로드 내역**의 해당 건으로 연결됩니다. 로그인 만료나 동의 갱신이 필요하면 앱에서 먼저 처리하세요.
- `GET /v1/submissions/:id/official-result`는 `pending`, `available`, `expired`, `unavailable` 중 하나를 반환합니다. `available`일 때만 공단 표의 항목별 값이 포함됩니다.
- 서버는 제출 상태 변경과 동시에 SQLite에 처리 대상을 기록합니다. 푸시, Telegram 처리 결과 알림, 공단 조회를 각각 재시도합니다. 외부 응답 직후 서버가 중단된 경우 Telegram 알림이 중복될 수 있으므로 접수 ID로 구분하세요. 알림이 늦어져도 운행기록을 다시 올릴 필요는 없습니다.
