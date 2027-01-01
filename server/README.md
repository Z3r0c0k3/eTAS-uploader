# eTAS 중계 서버

Node.js 22+, TypeScript, Fastify, SQLite로 구현한 백엔드다. Android·iOS 앱에서 DTR·D20 원본 또는 TXT·D20 묶음을 접수하고, 영속 큐가 Windows 에이전트로 전달한 뒤 변환·검증·공단 전송 결과를 SQLite에 반영한다.

## 프레임워크를 이렇게 정한 이유

- Fastify: multipart 대용량 업로드, 요청 처리, 구조화 로그를 한 프로세스에서 가볍게 운영할 수 있다.
- SQLite(`node:sqlite`): 소규모 단일 서버에 적합하고 파일 백업·복원이 단순하다.
- TypeScript: Android 앱 및 기존 gRPC 클라이언트와 타입·상태 모델을 공유하기 쉽다.
- gRPC: DTR·D20과 압축 파일을 스트리밍 전송하며 파일 크기와 SHA-256을 Windows에서 다시 검증한다.

## 현재 구현 범위

- 관리자가 허가한 사용자에게만 앱 ID와 비밀번호 발급. 공개 회원가입과 제품 키 등록은 지원하지 않는다.
- 한 ID에 한 세션만 허용하며 마지막 로그인부터 최대 150일간 유지
- 신규 로그인, 사용자 비활성화, 비밀번호 재설정, 로그아웃 시 이전 세션 무효화
- 사용자별 공단 계정 한 개를 등록·조회·변경
- `/admin` 웹 화면과 비밀번호 + TOTP 2단계 관리자 인증
  - 앱 비밀번호는 scrypt 해시로, 공단 비밀번호는 AES-256-GCM 암호문으로 저장
  - API 응답과 로그에 비밀번호 미노출
- 단일 `.DTR` 또는 `.d20` multipart 접수, 원본 저장, 크기·SHA-256 기록
- GNC-2000의 D20 원본 묶음 또는 장치에서 직접 내보낸 표준 TXT 묶음을 ZIP 한 개로 접수
- ITR-100L `DATA` 폴더의 날짜별 TXT를 모은 ZIP 하나를 접수하고 검증 후 Windows용 `tar.gz`로 전달
- USB 자동 업로드 재시도 시 같은 작업의 중복 접수 방지
- `VALIDATE_ONLY` / `TRANSMIT` 모드 명시
- SQLite 기반 영속 작업 큐, 서버 재시작 복구, 지수 백오프
- Windows 에이전트 업로드·작업 접수·상태 폴링
- 변환 파일, 검증 집계, 최종 전송 성공/실패 집계 조회
- [처리 알림과 공식 결과](../docs/10-result-notifications.md)를 위한 별도 영속 대기열. 단말 푸시와 운영자 Telegram 전송에 실패해도 제출 작업은 재실행하지 않는다.
- 업로드 실패 후 사용자가 별도로 동의한 경우에만 해당 시도의 백업 ZIP과 오류 정보를 개발자에게 Telegram으로 전송
- 서버와 Windows 에이전트 상태 확인
- 모바일·PC 서비스 소개와 개인정보 안내 페이지
- 사용자 계정·허용된 SQLite 테이블을 관리하는 내부망 전용 `/admin`
- Capacitor 앱과 로컬 웹 개발 주소만 허용하는 CORS 설정

## 실행

Node.js 22.13 이상과 pnpm이 필요하다.

```bash
cd server
pnpm install
cp config.example.env .env
```

비밀값은 예를 들어 다음처럼 생성한다.

```bash
openssl rand -hex 32
```

생성한 값을 `ETAS_MASTER_KEY`에 넣는다. 기존 서버는 원래 키를 유지한다. `.env`는 커밋하지 않는다.

`ETAS_OPERATOR_NAME`, `ETAS_REPRESENTATIVE_NAME`, `ETAS_OPERATOR_ADDRESS`,
`ETAS_PRIVACY_OFFICER`, `ETAS_PRIVACY_CONTACT`, `ETAS_SERVICE_PHONE`도 실제 운영자 정보로
모두 설정해야 한다. 계약 구조에 맞는 `ETAS_PROCESSING_ROLE`도 설정하고, 위치정보법 대상 여부와
공단 제공 항목을 서면 확인한 뒤에만 `ETAS_LOCATION_LEGAL_REVIEWED=true`,
`ETAS_KOTSA_TRANSFER_CONFIRMED=true`로 바꾼다. 하나라도 비거나 false이거나
`ETAS_AGENT_INSECURE=true`이면 `/ready`가 503을 반환하고 앱 로그인이 차단된다.

웹 관리자용 비밀번호와 TOTP 비밀키는 다음 명령으로 생성한다.

```bash
pnpm admin:credentials
```

출력되는 관리자 비밀번호와 TOTP 수동 입력 키는 암호 관리자에 보관하고, 출력 마지막의
`ETAS_ADMIN_PASSWORD_HASH`, `ETAS_ADMIN_TOTP_SECRET` 두 줄을 `.env`에 추가한다.
Google Authenticator, 2FAS, 1Password 같은 인증 앱에는 TOTP 수동 입력 키 또는 출력된
`otpauth://` URI를 등록한다. 두 환경변수 중 하나만 설정하면 서버가 안전하게 시작을 거부한다.

허용된 관리망에서 `/admin`에 접속해 사용자별 로그인 ID와 비밀번호를 발급한다.
운전자에게 관리자 인증 정보를 공유하지 않는다. [기존 기기 이전 방법](../docs/wiki/11-User-Accounts.md)도 확인한다.

운영자 알림용 Telegram bot을 `@BotFather`에서 만든 뒤 사용자가 bot에 먼저 메시지를 보낸다.
`getUpdates` 응답의 `message.chat.id`를 확인해 `.env`에 설정한다. 봇 토큰과 수신자 ID 한 개 이상을 함께 설정한다.
`ETAS_TELEGRAM_CHAT_ID`가 운영자 개인 대화 ID이면 이 대화에 처리 결과를 보낸다.
`ETAS_TELEGRAM_RESULT_CHAT_ID`는 처리 결과 전용으로 지정하는 운영자의 개인 대화 ID다. 그룹을 결과 수신자로 설정할 수 없다.

업로드 오류 보고는 기본으로 꺼져 있다. 활성화하려면 `ETAS_TELEGRAM_ERROR_CHAT_ID`에 개발자만 접근할 수 있는 비공개 수신처를 지정한다.
기존 운영자 개인 대화에서 오류 보고도 받으려면 `ETAS_TELEGRAM_CHAT_ID`와 같은 값을 직접 넣는다.
비공개 채널을 쓰려면 봇에 게시 권한을 준다. 오류 수신처를 비워 두면 처리 결과 수신처가 설정돼 있어도 백업을 보내지 않는다.
봇 토큰과 수신처는 서버에만 설정한다.

```dotenv
ETAS_TELEGRAM_BOT_TOKEN=
ETAS_TELEGRAM_CHAT_ID=
ETAS_TELEGRAM_RESULT_CHAT_ID=
ETAS_TELEGRAM_ERROR_CHAT_ID=
```

Bot API 연결 확인은 Telegram 공식 `getMe` 메서드로 할 수 있다. 토큰이 포함된 명령은 공유 셸 기록이나
로그에 남기지 않는다. 처리 결과 알림 전송에 실패하면 별도 대기열에서 다시 시도하며 운행기록을 재제출하지 않는다.
오류 보고는 자동 재시도하지 않는다.

```bash
set -a
source .env
set +a
pnpm build
pnpm start
```

개발 검증:

```bash
pnpm typecheck
pnpm build
pnpm test
```

## Docker Compose 배포

Docker Engine과 Compose 플러그인을 설치한 호스트에서 저장소를 받은 뒤 다음 명령을 실행한다. 기본 에이전트 주소는 컨테이너 자신의 루프백이다. 별도 호스트에 연결할 때는 아래 mTLS 설정을 먼저 완료하고 ETAS_AGENT_ADDRESS와 ETAS_PUBLIC_URL에 실제 주소를 설정한다. 본문의 192.0.2.0/24와 example.org는 문서용 예시다.

```bash
cd server
cp config.example.env .env
openssl rand -hex 32     # 출력값을 .env의 ETAS_MASTER_KEY에 입력
pnpm admin:credentials   # 관리자 비밀번호와 인증 앱 등록 정보를 안전하게 보관하고 .env에 설정
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

Compose는 다음을 자동 적용한다.

- API 컨테이너 자동 재시작(`unless-stopped`)
- SQLite와 접수한 운행기록을 `etas-data` Docker 볼륨에 영속 저장
- root가 아닌 `node` 사용자로 실행
- 읽기 전용 루트 파일시스템, Linux capability 제거, 로그 회전
- 환경 파일에 설정한 Windows 에이전트 주소 사용
- `/health` 기반 Docker 헬스체크

기본 포트 바인딩은 127.0.0.1:3000이다. 같은 호스트의 리버스 프록시가 HTTPS를 처리하도록 설정한다. 다음 예시에서 도메인과 주소는 실제 값으로 바꾼다.

```dotenv
ETAS_BIND_ADDRESS=127.0.0.1
ETAS_PUBLISHED_PORT=3000
ETAS_PUBLIC_URL=https://etas.example.org
ETAS_AGENT_ADDRESS=192.0.2.20:50051
```

배포 확인:

```bash
curl http://127.0.0.1:3000/health
curl -i http://127.0.0.1:3000/ready
docker compose logs -f --tail=100 server
```

에이전트 연결이 끊겨도 /health는 HTTP 200을 반환한다. /ready는 서버의 필수 운영 설정과 에이전트 연결이 모두 준비되면 HTTP 200을 반환한다. 서버 호스트에서 다음과 같이 연결을 확인할 수 있다.

```bash
nc -vz 192.0.2.20 50051
```

Windows 방화벽에는 실제 백엔드의 출발지 주소만 허용한다. Docker 브리지 네트워크에서는 Windows에 보이는 출발지 주소가 컨테이너 호스트의 주소일 수 있다.

업데이트와 롤백 전 백업:

```bash
docker compose stop server
mkdir -p backup
docker compose cp server:/data "backup/data-$(date +%Y%m%d-%H%M%S)"
docker compose up -d
```

업데이트:

```bash
git pull
docker compose up -d --build
```

운영 mTLS를 적용한 뒤에는 인증서를 `server/tls`에 두고 TLS override를 함께 사용한다.

Windows 에이전트의 주소를 지정해 백엔드 호스트에서 내부 CA와
Windows 서버/백엔드 클라이언트 인증서를 한 번에 생성한다. 기존 `tls` 디렉터리는 안전을 위해
자동으로 덮어쓰지 않는다.

```bash
cd server
./scripts/generate-mtls.sh 192.0.2.20 tls
```

`tls/windows`의 세 파일만 Windows `C:\DTR_file\.agent\certs`로 복사한다.
`tls/private/ca-key.pem`은 인증서 갱신용 CA 개인키이므로 암호화된 오프라인 백업에 보관하고
Windows나 Docker 컨테이너로 복사하지 않는다.

```bash
chmod 700 tls
sudo chown 1000:1000 tls/ca.pem tls/server-client.pem tls/server-client-key.pem
chmod 644 tls/ca.pem tls/server-client.pem
chmod 600 tls/server-client-key.pem
docker compose -f compose.yaml -f compose.tls.yaml config --quiet
docker compose -f compose.yaml -f compose.tls.yaml up -d --build
```

컨테이너에는 CA 공개 인증서와 백엔드 클라이언트 인증서·개인키만 `/etc/etas/tls`에
읽기 전용으로 마운트된다. CA 개인키와 Windows 에이전트 개인키는 컨테이너에 노출하지 않는다.
`.env`에는 다음 경로를 사용한다.

```dotenv
ETAS_AGENT_INSECURE=false
ETAS_AGENT_CA_PATH=/etc/etas/tls/ca.pem
ETAS_AGENT_CERT_PATH=/etc/etas/tls/server-client.pem
ETAS_AGENT_KEY_PATH=/etc/etas/tls/server-client-key.pem
```

`.env`의 `ETAS_MASTER_KEY`도 데이터 볼륨과 별도의 안전한 위치에 백업해야 한다. 이 키를 변경하거나 잃어버리면 기존 공단 비밀번호를 복호화할 수 없다.

## 웹 관리자

서버 배포 후 내부망에서 `/admin`에 접속하면 다음 작업을 할 수 있다.

- 사용자별 앱 ID 발급과 기존 기기 자료 연결
- 계정 상태 및 마지막 로그인 확인
- 사용 중지 및 다시 활성화
- 비밀번호 재설정과 기존 세션 해제
- 허용된 운영 DB 테이블의 행 조회·추가·수정·삭제

로그인에는 생성된 관리자 비밀번호와 인증 앱의 TOTP 6자리가 모두 필요하다. 로그인 세션은
8시간 동안 유지되며 `HttpOnly`, `SameSite=Strict` 쿠키와 CSRF 토큰을 사용한다. Caddy HTTPS
접속에는 `Secure`도 자동 적용하고, 허용된 내부 IP에서 백엔드 포트로 직접 HTTP 접속할 때만
`Secure` 속성을 제외한다.
TOTP 코드는 같은 30초 구간에서 재사용할 수 없고, 로그인 실패가 반복되면 5분 동안 제한된다.
관리자 비밀번호 해시나 TOTP 키를 교체하고 서버를 재시작하면 기존 관리자 세션도 무효화된다.

관리자 화면이 설정되지 않은 상태에서는 내부망의 `/admin`이 HTTP 503과 설정 안내만 반환한다.
외부 IP의 `/admin`, `/admin/api/*` 요청은 인증 화면을 보여주지 않고 HTTP 404로
처리한다. 리버스 프록시를 사용할 때는 해당 프록시의 실제 IP만 신뢰하도록 지정해야 한다.

```dotenv
ETAS_ADMIN_ALLOWED_CIDRS=127.0.0.1/32,::1/128,192.0.2.30/32
ETAS_TRUST_PROXY_CIDRS=192.0.2.40/32
```

ETAS_TRUST_PROXY_CIDRS에 전체 내부망을 넣지 말고 프록시 주소만 /32로 지정한다. 그러면
프록시가 전달한 원래 접속자 IP를 기준으로 관리자 접근을 판정한다. 내부망에서
직접 관리하려면 허용된 관리 주소에서 백엔드의 /admin 경로에 접속한다.
직접 HTTP 접속은 관리자 비밀번호와 세션이 LAN에서 암호화되지 않으므로 신뢰할 수 있는 관리망에서만
짧게 사용하고, 외부에는 해당 포트를 공개하지 않는다.
이전 `x-bootstrap-key` 관리 API와 기기 등록 API는 제거했다.

## 통합 DB CRUD

별도 SQLite Web 컨테이너와 8080 포트는 사용하지 않는다. 기존 `/admin`의 비밀번호+TOTP 로그인 후
`데이터베이스 관리`에서 허용된 테이블을 50행 단위로 조회하고 JSON 객체로 행을 추가·수정하거나
삭제할 수 있다. 쓰기 요청은 기존 CSRF 검증을 거치며 테이블·열 이름은 서버의 허용 목록과 실제
스키마로 검증한다.

사용자 계정은 전용 메뉴로 관리한다. `app_users`는 DB 관리 메뉴에서 조회하거나 편집할 수 없다.
다른 테이블의 행을 직접 변경하기 전에는 Docker 볼륨을 백업한다.
접근 주소는 https://etas.example.org/admin이며, ETAS_ADMIN_ALLOWED_CIDRS에
허용된 내부망에서만 응답한다.

`accounts.password_cipher`를 직접 수정하면 공단 계정의 비밀번호를 복호화할 수 없게 된다.
직접 CRUD는 장애 복구나 정밀 점검에만 사용한다.

## API 흐름

### 1. 관리자 계정 발급 절차

`/admin`의 **사용자 계정 발급**에서 ID와 비밀번호를 지정한다. ID는 영문 또는 숫자로 시작하는 3~32자이며 점, 밑줄, 하이픈을 허용하고 소문자로 저장한다. 비밀번호는 10~128자이며 앞뒤 공백도 구분한다.

| 경로 | 용도 |
|---|---|
| `GET /admin/api/users` | 허용 계정과 아직 연결하지 않은 구형 기기 조회 |
| `POST /admin/api/users` | `username`, `password`와 필요할 때만 `legacyDeviceId`로 사용자 발급 |
| `PATCH /admin/api/users/:id` | `active` 또는 `password` 하나를 변경 |

관리자 로그인 세션을 사용하고 변경 시 `x-csrf-token`이 필요하다. 비밀번호는 응답에 포함하지 않는다.

### 2. 앱 로그인과 로그아웃

1. `GET /v1/privacy/config`로 안내 문서 버전과 서버 준비 여부를 확인한다.
2. 사용자가 두 안내를 확인하고 동의하면 `POST /v1/auth/login`에 `username`, `password`, `privacyAccepted`, `locationAccepted`, `privacyVersion`, `locationTermsVersion`을 보낸다. 성공 시 HTTP 200과 `device`, `token`을 받는다.
3. 이후 앱은 `Authorization: Bearer <세션값>`으로 인증한다. 비밀번호는 저장하지 않는다. 세션은 로그인 후 150일이 지나면 만료되며 API 사용으로 연장되지 않는다. 계정별 한 개의 세션만 유효하다.
4. `POST /v1/auth/logout`은 현재 세션을 폐기한다. 세션이 만료되거나 중지되면 인증 API가 HTTP 401을 반환하므로 저장된 정보를 지우고 다시 로그인한다.

로그인 실패는 15분 동안 같은 ID에 8회, 같은 IP에 20회까지 허용한다. 한도를 넘으면 HTTP 429로 응답한다. 비밀번호 재설정과 사용자 중지는 기존 세션을 해제한다. 이미 서버가 접수한 작업은 취소하지 않는다.

기존 세션에 최신 동의가 없으면 공단 계정과 제출 API가 HTTP 428을 반환한다.
앱에서 두 문서를 확인하고 재동의하면 다시 사용할 수 있다. **앱 계정과 내 정보 삭제**를 선택하면
앱 로그인 계정, 공단 계정 연결, 제출 이력과 남은 원본을 삭제한다. 이미 공단으로 전송된
자료는 한국교통안전공단의 권리행사 절차를 이용해야 한다.

## 개인정보·개인위치정보 운영

- 공개 방침: `/privacy`, `/location-terms`
- 서버/Windows 원본: 작업 종료 즉시 삭제, 장애 재시도 원본 최대 7일
- 제출 이력과 Windows 작업 기록·실패 화면: 90일
- 공단 결과 인증 링크: 7일
- 문의 접수는 종료했다. 구버전에서 접수한 문의는 기존 정책대로 접수일부터 90일이 지나면 삭제한다.
- Telegram 처리 알림에는 접수 ID, 시각, 장치, 건수, 상태와 오류 코드만 전달한다.
- 기기 임시 백업은 업로드 직전에 생성한다. 기기 현지 날짜 기준으로 같은 달의 백업을 유지하고 다음 달 이후 새 백업이 저장되면 이전 달의 백업을 지운다. 앱에서 로그아웃하거나 계정을 삭제할 때 기기의 임시 백업도 지운다. 사용자가 내보낸 사본은 직접 관리한다.
- 사용자가 별도로 요청한 오류 보고에는 차량·운전자 식별정보와 위치가 포함될 수 있다. Telegram 수신처와 내려받은 파일의 접근을 제한하고 진단을 마치면 삭제한다. 앱 계정이나 기기 백업을 삭제해도 Telegram 사본은 남는다.

정식 공개 전에는 [개인정보·개인위치정보 출시 검토서](../docs/privacy-legal-review.md)의 출시 차단
항목을 전부 완료해야 한다. 특히 운수회사/운전자 사이의 적법한 처리 근거와 위치정보사업·
위치기반서비스사업 등록·신고 대상 여부는 코드만으로 확정할 수 없다.

### 3. 공단 계정 등록·변경

```bash
curl -X POST http://127.0.0.1:3000/v1/accounts \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer 로그인세션값' \
  -d '{
    "alias":"테스트 차량",
    "etasUser":"공단아이디",
    "etasPassword":"공단비밀번호",
    "deviceType":"ECO_DTG_1000"
  }'
```

지원 장치 유형은 `ECO_DTG_1000`, `ITR_100L`, `GNC_2000`이다.
각 앱 ID는 공단 계정을 하나만 연결할 수 있다. 다른 사용자의 계정은 조회하거나 제출에 사용할 수 없다.

기존 계정 변경은 전체 자격증명을 다시 입력하는 `PUT` 요청으로 처리한다. 비밀번호만 선택적으로 남겨두는 동작은 지원하지 않는다.

```bash
curl -X PUT http://127.0.0.1:3000/v1/accounts/계정ID \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer 로그인세션값' \
  -d '{
    "alias":"변경 계정",
    "etasUser":"새공단아이디",
    "etasPassword":"새공단비밀번호",
    "deviceType":"ECO_DTG_1000"
  }'
```

### 4. DTR·D20 접수

서버는 ECO DTG-1000 계정의 DTR 또는 GNC-2000 계정의 D20 원본 한 개를 하나의 제출 건으로 만든다. DTR 여러 개는 파일별로 반복 호출하고 Windows 작업 큐가 순차 처리한다. Windows에는 UUID와 확장자로 구성한 파일명을 사용하고, 변환에 필요한 원래 파일명은 `SubmitJob.original_file_name`으로 전달한다. 한 작업에서 변환 TXT가 여러 개 생성되면 eTASClient 파일 선택창에는 해당 작업의 파일을 한 번에 추가한다.

```bash
curl -X POST http://127.0.0.1:3000/v1/submissions \
  -H 'authorization: Bearer 로그인세션값' \
  -F 'accountId=계정ID' \
  -F 'mode=VALIDATE_ONLY' \
  -F 'file=@sample.DTR'
```

`VALIDATE_ONLY`는 변환·분석까지만 하고, `TRANSMIT`은 eTASClient의 전송시작까지 진행한다. 실수로 전송되는 것을 막기 위해 `mode`를 생략할 수 없다. 정상 접수는 HTTP 202와 `RECEIVED` 상태를 반환한다.

USB 자동 업로드는 `/v1/submissions`, `/v1/itr-archives`, `/v1/gnc-archives`에 선택 필드 `idempotencyKey`를 함께 보낸다. 영문, 숫자와 `._:-` 조합으로 1~128자를 사용한다. 동일 기기·계정·장치 유형·모드에서 같은 키와 같은 내용의 재요청은 이력을 보관하는 동안 기존 작업을 HTTP 200으로 반환한다. 같은 키로 다른 내용을 보내면 HTTP 409를 반환한다. 키가 없으면 요청마다 새 작업을 만든다.

새 앱은 USB 폴더를 허용한 계정의 `updatedAt`을 `accountUpdatedAt` 필드로 보낸다. 접수 직전에 계정이 변경된 경우 서버는 HTTP 409로 중단한다. Windows로 전달 대기 중인 작업이 있으면 다른 공단 아이디로 바꿀 수 없다. 같은 아이디의 비밀번호는 변경할 수 있다.

#### GNC-2000 D20 또는 표준 TXT 묶음

앱이 같은 형식의 기록만 원래 파일명으로 ZIP 루트에 모아 보낸다. 서버는 GNC-2000 계정에서만 이 ZIP을 접수하며 D20과 TXT가 섞인 ZIP은 거절한다.

- `MASTER.D20`과 `CASPOM*.d20` 등 D20 원본은 Windows에서 함께 변환한다.
- 장치에서 직접 내보낸 표준 TXT는 한 개여도 압축한다. 서버는 `YYYYMMDD-차량번호-S-두자리숫자-일곱자리숫자.txt` 형식의 이름과 파일 시작 부분의 `############GNC-2000`을 확인한다. Windows 에이전트는 제조사 변환 단계를 건너뛰고 eTASClient에서 TXT를 검사한다.

```bash
curl -X POST http://127.0.0.1:3000/v1/gnc-archives \
  -H 'authorization: Bearer 로그인세션값' \
  -F 'accountId=GNC계정ID' \
  -F 'mode=VALIDATE_ONLY' \
  -F 'file=@GNC.zip'
```

아래 ITR ZIP과 같은 개수·크기·무결성 검사를 적용한다. 매니페스트에 원래 파일명을 기록하고 내부 파일에는 형식에 따라 `.d20` 또는 `.txt` 확장자를 붙인다. 에이전트에 `UploadItrArchive`로 `<UUID>.tar.gz`를 보내고 `SubmitJob`의 `device_type`에 `GNC_2000`을 지정해 한 작업으로 처리한다.

### 5. ITR-100L DATA 폴더 접수

앱이 하위 폴더 전체에서 TXT를 수집하고 파일명만 남겨 ZIP 하나를 업로드한다. 같은 이름·내용의 파일은 한 번만 포함하고, 이름이 같으면서 내용이 다르면 업로드를 중단한다.

```bash
curl -X POST http://127.0.0.1:3000/v1/itr-archives \
  -H 'authorization: Bearer 로그인세션값' \
  -F 'accountId=ITR계정ID' \
  -F 'mode=VALIDATE_ONLY' \
  -F 'file=@DATA.zip'
```

서버는 ZIP 루트의 비어 있지 않은 일반 TXT 파일만 허용한다. 최대 2,000개이며 압축 전 파일 합계와 업로드 크기 각각에 `ETAS_UPLOAD_MAX_BYTES`를 적용한다. 파일명·크기·중복·CRC를 확인하고 파일별 SHA-256을 포함한 매니페스트와 함께 `tar.gz`로 묶어 Windows에 보낸다. ZIP과 임시 TXT는 접수 과정에서 지운다.

#### 구버전 앱 호환용 배치 API

기존 앱은 하나의 배치를 만들고 날짜별 하위 폴더의 TXT를 파일별로 올린 다음 한 번만 완료한다.
`relativePath`는 감사와 중복 확인에 보존하지만 Windows에는 파일명만 평탄화해 전달한다. 날짜 폴더가 달라도 같은
파일명이 있으면 내용이 같을 때만 중복으로 허용하며, 내용이 다르면 안전하게 거절한다.

```bash
curl -X POST http://127.0.0.1:3000/v1/itr-batches \
  -H 'authorization: Bearer 로그인세션값' \
  -H 'content-type: application/json' \
  -d '{"accountId":"ITR계정ID","mode":"TRANSMIT"}'

curl -X PUT http://127.0.0.1:3000/v1/itr-batches/배치ID/files \
  -H 'authorization: Bearer 로그인세션값' \
  -F 'relativePath=DATA/2026-06-01/sample.TXT' \
  -F 'file=@sample.TXT'

curl -X POST http://127.0.0.1:3000/v1/itr-batches/배치ID/finalize \
  -H 'authorization: Bearer 로그인세션값'
```

앱은 네트워크 오류가 난 개별 파일을 재시도하고, 도중에 실패하면 `DELETE /v1/itr-batches/:id`로 열린 배치와 임시 파일을 취소한다.
완료 시 서버는 파일명·크기·SHA-256 매니페스트가 포함된 `tar.gz`를 만들고 Windows 에이전트에 한 작업으로 전달한다.

### 6. 상태와 이력 API

지원하는 Android 앱에서는 전체 파일이 서버에 접수되면 사용자의 선택에 따라 USB에서 백업본과 일치하는 운행기록만 삭제하고 안전 제거를 요청한다.
검사 전용 모드에서도 이 옵션을 사용할 수 있다. 서버 접수와 공단 처리 완료는 구분되며, 이후 Android 결과 알림과 업로드 내역에서 아래 API로 제출 상태와 집계를 확인한다.

```bash
curl -H 'authorization: Bearer 로그인세션값' \
  http://127.0.0.1:3000/v1/submissions/제출ID

curl -H 'authorization: Bearer 로그인세션값' \
  'http://127.0.0.1:3000/v1/submissions?limit=50'
```

주요 상태는 `RECEIVED`, `RETRY_WAIT`, `QUEUED`, `CONVERTING`, `VALIDATING`, `READY_TO_TRANSMIT`, `TRANSMITTING`, `SUCCESS`, `FAILED`, `STALLED`다. 최종 응답의 `validation`과 `transmission`에서 분석 및 공단 제출 집계를 확인한다.

`GET /v1/submissions/:id/official-result`로 로그인한 사용자의 공단 웹 결과를 조회한다.
조회용 폼과 결과는 암호화해 최대 7일 보관한다. 앱의 업로드 내역 API에는 원본 HTML, 인증 폼, Windows 경로와 원시 오류를 반환하지 않는다.

### 7. 개발자에게 오류 보내기

업로드에 실패하고 사용자가 해당 운행기록과 오류 정보의 외부 전송에 별도로 동의한 경우에만
`POST /v1/upload-error-reports`를 호출한다. 유효한 앱 로그인 세션의 Bearer 토큰과 최신 개인정보·위치정보 동의가 필요하다.
요청은 `multipart/form-data`로 보내며 파일은 마지막에 넣는다.

| 항목 | 값 |
|---|---|
| `consent` | `yes` |
| `deviceType`, `mode` | 업로드 당시 장치 종류와 제출 모드 |
| `errorCode`, `status` | 영문 대문자로 시작하는 대문자·숫자·밑줄 코드(최대 64자), HTTP 상태 또는 응답이 없으면 `0` |
| `failedAt`, `appVersion` | UTC 시각(`Date.toISOString()`), 앱 버전(선택) |
| `file` | 해당 업로드에서 선택한 원본 전체의 백업 ZIP 한 개 |

장치에 맞는 일반 DTR, D20 또는 TXT 원본만 1~2,000개 허용한다. GNC-2000은 접수와 같은 형식·파일명·헤더 검사를 적용한다. 중복 이름을 보존하기 위해
`1/trip.dtr`, `2/trip.dtr`처럼 숫자 폴더를 붙일 수 있다. 원본 크기 합계는 `ETAS_UPLOAD_MAX_BYTES` 이내이며
ZIP 컨테이너에 2 MiB를 추가 허용한다. 서버가 파일명, 크기와 CRC를 확인한다.
서버는 요청 동안 `data/report-tmp`에 임시로 저장하고 성공·실패 시 삭제한다. 비정상 종료로 남은
임시 파일은 다음 시작 때 정리한다. 오류 보고는 SQLite나 Windows 작업 큐에 등록하지 않는다.

[Telegram sendDocument](https://core.telegram.org/bots/api#senddocument)의 파일 크기 한도에 맞춰
45 MiB를 넘는 ZIP은 `.zip.001`, `.zip.002` 순으로 나누어 보낸다. 같은 보고 ID의 조각을 모두 받은 뒤
번호순으로 바이너리 결합해 원본 ZIP을 복원한다. 오류 정보는 각 문서의 설명에 담긴다.
봇 전송에 실패해도 앞서 보낸 일부 조각은 수신처에 남을 수 있다.

모든 문서 전송이 확인되면 HTTP 201과 `{ "ok": true, "id": "보고 ID" }`를 반환한다.
기기당 한 시간에 세 번까지 요청할 수 있다. 횟수 초과 시 HTTP 429, 수신처 미설정 시 503, 전송 실패 시 502를 반환한다.

## 운영 주의사항

- 앱↔서버는 Caddy/Nginx 같은 리버스 프록시를 두고 HTTPS로만 공개한다.
- ETAS_AGENT_INSECURE=true는 로컬 개발에만 사용한다. 운영 전 gRPC mTLS로 전환한다.
- `data/`에는 위치정보가 포함된 원본이 저장되므로 접근 권한, 암호화 백업, 보관 기한 삭제 정책이 필요하다.
- `ETAS_MASTER_KEY`를 잃으면 저장된 공단 비밀번호를 복호화할 수 없다. DB와 별도로 안전하게 백업한다.
