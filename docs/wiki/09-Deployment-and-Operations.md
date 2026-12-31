# 설치와 운영

서버, Windows 에이전트와 앱은 모두 [Z3r0c0k3/eTAS-uploader](https://github.com/Z3r0c0k3/eTAS-uploader)의 `main`을 기준으로 배포합니다. 처음에는 각 빌드 환경에서 공개 저장소를 복제하세요.

```sh
git clone --branch main https://github.com/Z3r0c0k3/eTAS-uploader.git
cd eTAS-uploader
```

기존 설치를 업데이트할 때는 먼저 [서버 데이터와 설정을 백업](07-Database-and-Data-Lifecycle.md)하세요. 저장소 루트에서 `origin`이 위 공개 저장소를 가리키고 현재 브랜치가 `main`인지 확인한 뒤 실행합니다.

```sh
git pull --ff-only origin main
```

업데이트는 Windows 에이전트, 중계 서버, 앱 순으로 적용합니다. 이 문서의 `192.0.2.0/24` 대역과 `example.org` 주소는 문서용 예시입니다.

## 1. 서버 설정

신규 설치 시 저장소 루트에서 시작합니다. 이미 운영 중이면 기존 `.env`, 인증서, 관리자 인증 정보와 키를 유지하세요.

```sh
cd server
test -f .env || cp config.example.env .env
pnpm install --frozen-lockfile
pnpm admin:credentials
```

- `ETAS_MASTER_KEY`에는 독립적으로 생성한 32바이트 키를 설정합니다. 기존 서버는 원래 키를 유지합니다. 관리자 비밀번호와 TOTP 등록 정보는 안전한 저장소에서 관리합니다.
- `ETAS_PUBLIC_URL`에는 사용자가 접속할 HTTPS 주소를 입력합니다. 예시는 `https://uploader.example.org`입니다.
- 서비스 운영자, 개인정보 담당자, 처리 역할과 동의 관련 항목은 실제 운영 조건을 확인한 뒤 입력합니다.
- `ETAS_AGENT_ADDRESS`에는 에이전트 주소를 지정합니다. 아래 예시는 `192.0.2.20:50051`입니다. Compose에서 최종 적용할 주소도 확인하세요.

### 알림과 오류 보고

- 공단 처리 집계는 운영자의 개인 대화로 보냅니다. `ETAS_TELEGRAM_BOT_TOKEN`과 `ETAS_TELEGRAM_RESULT_CHAT_ID`를 설정하세요.
- 사용자가 동의한 오류 보고에는 원본 운행기록이 포함됩니다. 같은 봇에 개발자 전용 비공개 채널의 게시 권한을 주고 **`ETAS_TELEGRAM_ERROR_CHAT_ID`를 명시적으로 설정**하세요. 이 값을 비우면 오류 보고는 꺼집니다. 처리 결과 수신처나 기존 `ETAS_TELEGRAM_CHAT_ID`를 자동으로 사용하지 않습니다.
- Android 즉시 알림을 사용하려면 [Firebase 설정](../10-result-notifications.md)에 따라 `ETAS_FCM_PROJECT_ID`와 호스트의 서비스 계정 파일 경로인 `ETAS_FCM_CREDENTIALS_FILE`을 설정하세요. 컨테이너가 해당 파일을 읽을 수 있어야 합니다. 봇 토큰과 서비스 계정 키는 서버에서만 관리하세요.

## 2. 양방향 TLS

기존 인증서가 있다면 해당 인증서를 사용합니다. 새 인증서가 필요한 경우 `server` 디렉터리에서 실제 에이전트 IP로 발급합니다.

```sh
./scripts/generate-mtls.sh 192.0.2.20 tls
```

`tls/windows`의 에이전트용 파일만 Windows에 안전하게 전달합니다. CA 개인키는 발급 환경에서 별도 보관합니다. `ETAS_AGENT_INSECURE=false`로 설정하고 서버의 인증서 경로를 `compose.tls.yaml`의 컨테이너 마운트 위치와 맞춥니다.

## 3. Windows 에이전트

로그인된 전용 Windows 환경에 Python 3.11 이상, 공식 eTASClient와 필요한 변환기를 설치합니다. [에이전트 준비 항목](06-Windows-Agent.md)을 확인한 뒤 관리자 PowerShell에서 저장소 루트를 기준으로 실행합니다.

```powershell
Set-Location agent
.\install.ps1
```

`config.toml`에서 경로, 수신 주소, 인증서를 지정하고 `grpc.allow_insecure=false`를 확인합니다. 방화벽에는 중계 서버가 접근할 포트만 허용합니다.

```powershell
Start-ScheduledTask -TaskName eTAS-Uploader-Agent
.\verify_startup.ps1
```

## 4. 서버 기동과 확인

서버 호스트의 `server` 디렉터리에서 실행합니다. 아래 예시는 양방향 TLS와 FCM을 함께 사용합니다. FCM을 사용하지 않는 경우에만 세 명령에서 `-f compose.fcm.yaml`을 빼세요. 업데이트할 때도 같은 Compose 구성을 유지합니다.

```sh
docker compose -f compose.yaml -f compose.tls.yaml -f compose.fcm.yaml config --quiet
docker compose -f compose.yaml -f compose.tls.yaml -f compose.fcm.yaml up -d --build
docker compose -f compose.yaml -f compose.tls.yaml -f compose.fcm.yaml ps
```

HTTPS 프록시를 설정하고 `/health`와 `/ready`를 확인합니다. 허용한 관리망에서 `/admin`에 접속해 [사용자 계정을 발급](11-User-Accounts.md)합니다. 처음에는 검사 전용 모드로 접수하고 Windows 결과를 확인하세요.

## 5. Android 배포

`app/package.json`의 버전과 Android 버전 코드를 올립니다. 기존 서명 키와 자동 테스트를 확인한 뒤 새 버전의 `vX.Y.Z` 태그로 [공개 저장소의 릴리스 워크플로](../09-android-updates.md)를 실행합니다. 업데이트에는 서명된 `eTAS-uploader.apk`와 `android-update.json`이 함께 필요합니다.

[보안과 개인정보](10-Security-and-Privacy.md) · [테스트와 문제 해결](13-Testing-Troubleshooting-and-History.md) · [목차](Home.md)
