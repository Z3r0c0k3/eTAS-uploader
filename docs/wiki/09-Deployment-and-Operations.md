# 설치와 운영

서버와 Windows 에이전트를 먼저 준비한 뒤 모바일 앱을 연결하세요. 이 문서의 `192.0.2.0/24` 대역과 `example.org` 주소는 문서용 예시입니다. 실제로 연결 가능한 주소로 바꾸세요.

## 1. 서버 설정

저장소 루트에서 시작합니다. 이미 운영 설정이 있다면 기존 파일을 보존하세요.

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

서버 호스트의 `server` 디렉터리에서 실행합니다.

```sh
docker compose -f compose.yaml -f compose.tls.yaml config --quiet
docker compose -f compose.yaml -f compose.tls.yaml up -d --build
docker compose -f compose.yaml -f compose.tls.yaml ps
```

HTTPS 프록시를 설정하고 `/health`와 `/ready`를 확인합니다. 허용한 관리망에서 `/admin`에 접속해 [사용자 계정을 발급](11-User-Accounts.md)합니다. 처음에는 검사 전용 모드로 접수하고 Windows 결과를 확인하세요.

## 5. Android 배포

`app/package.json`의 버전과 Android 버전 코드를 올립니다. `v1.2.1` 형식의 태그가 릴리스 워크플로를 실행하므로 서명 키, 대상 저장소와 자동 테스트를 먼저 확인하세요. 업데이트에는 서명된 `eTAS-uploader.apk`와 `android-update.json`이 함께 필요합니다.

[보안과 개인정보](10-Security-and-Privacy.md) · [테스트와 문제 해결](13-Testing-Troubleshooting-and-History.md) · [목차](Home.md)
