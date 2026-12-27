# eTAS 중계 서버

Node.js 22+, TypeScript, Fastify, SQLite로 구현한 백엔드다. Android·iOS 앱에서 DTR·D20 원본 또는 TXT·D20 묶음을 접수하고, 영속 큐가 Windows 에이전트로 전달한 뒤 변환·검증·공단 전송 결과를 SQLite에 반영한다.

## 프레임워크를 이렇게 정한 이유

- Fastify: multipart 대용량 업로드, 요청 처리, 구조화 로그를 한 프로세스에서 가볍게 운영할 수 있다.
- SQLite(`node:sqlite`): 소규모 단일 서버에 적합하고 파일 백업·복원이 단순하다.
- TypeScript: Android 앱 및 기존 gRPC 클라이언트와 타입·상태 모델을 공유하기 쉽다.
- gRPC: DTR·D20과 압축 파일을 스트리밍 전송하며 파일 크기와 SHA-256을 Windows에서 다시 검증한다.

## 현재 구현 범위

- 관리자의 차량별 제품 키 수동 발급, 이용 중지, 무료 분실 재발급
- 차량번호 뒤 4자리와 제품 키를 매칭한 다중 기기 등록 및 기기별 Bearer 토큰 인증
- 기존 제품 키를 이용한 무료 기기 이전(이전 기기 토큰 즉시 폐기)
- 기기별 공단 계정 1개 등록·조회·변경
- `/admin` 웹 화면과 비밀번호 + TOTP 2단계 관리자 인증
  - 비밀번호 AES-256-GCM 암호화 저장
  - API 응답과 로그에 비밀번호 미노출
- 단일 `.DTR` 또는 `.d20` multipart 접수, 원본 저장, 크기·SHA-256 기록
- GNC-2000의 여러 D20 원본을 ZIP 한 개로 접수해 Windows에서 함께 변환
- ITR-100L `DATA` 폴더의 날짜별 TXT를 모은 ZIP 하나를 접수하고 검증 후 Windows용 `tar.gz`로 전달
- USB 자동 업로드 재시도 시 같은 작업의 중복 접수 방지
- `VALIDATE_ONLY` / `TRANSMIT` 모드 명시
- SQLite 기반 영속 작업 큐, 서버 재시작 복구, 지수 백오프
- Windows 에이전트 업로드·작업 접수·상태 폴링
- 변환 파일, 검증 집계, 최종 전송 성공/실패 집계 조회
- 구버전 호환용 결과 링크 API 유지. 새 앱은 접수 후 결과를 조회하지 않으며 에이전트의 결과 링크 수집 기본값도 꺼져 있다.
- 서버와 Windows 에이전트 상태 확인
- 모바일·PC 반응형 서비스 소개, 무료 제품 키 발급 요청, 문의 페이지
- 전화번호·차량번호 필수 문의, 90일 보관, 관리자 확인·삭제와 Telegram 알림
- 제품 키·문의·SQLite 행 CRUD를 한 화면에서 처리하는 내부망 전용 통합 `/admin`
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
openssl rand -base64 48
```

첫 번째 값을 `ETAS_MASTER_KEY`, 두 번째 값을 `ETAS_BOOTSTRAP_KEY`에 넣는다. `.env`는 커밋하지 않는다.

`ETAS_OPERATOR_NAME`, `ETAS_REPRESENTATIVE_NAME`, `ETAS_OPERATOR_ADDRESS`,
`ETAS_PRIVACY_OFFICER`, `ETAS_PRIVACY_CONTACT`, `ETAS_SERVICE_PHONE`도 실제 운영자 정보로
모두 설정해야 한다. 계약 구조에 맞는 `ETAS_PROCESSING_ROLE`도 설정하고, 위치정보법 대상 여부와
공단 제공 항목을 서면 확인한 뒤에만 `ETAS_LOCATION_LEGAL_REVIEWED=true`,
`ETAS_KOTSA_TRANSFER_CONFIRMED=true`로 바꾼다. 하나라도 비거나 false이거나
`ETAS_AGENT_INSECURE=true`이면 `/ready`가 503을 반환하고 신규 기기 등록이 차단된다.

웹 관리자용 비밀번호와 TOTP 비밀키는 다음 명령으로 생성한다.

```bash
pnpm admin:credentials
```

출력되는 관리자 비밀번호와 TOTP 수동 입력 키는 암호 관리자에 보관하고, 출력 마지막의
`ETAS_ADMIN_PASSWORD_HASH`, `ETAS_ADMIN_TOTP_SECRET` 두 줄을 `.env`에 추가한다.
Google Authenticator, 2FAS, 1Password 같은 인증 앱에는 TOTP 수동 입력 키 또는 출력된
`otpauth://` URI를 등록한다. 두 환경변수 중 하나만 설정하면 서버가 안전하게 시작을 거부한다.

제품 키는 무료로 운영하며 웹사이트의 발급 요청을 관리자가 확인한 뒤 `/admin`에서 수동 발급한다.
원문 제품 키는 발급·재발급 응답에서만 반환되고 DB에는 단방향 해시만 저장되므로 발급 직후 반드시
안전한 채널로 사용자에게 전달한다.

문의 알림용 Telegram bot을 `@BotFather`에서 만든 뒤 사용자가 bot에 먼저 메시지를 보낸다.
`getUpdates` 응답의 `message.chat.id`를 확인해 두 값을 함께 `.env`에 넣는다. 둘 중 하나만 설정하면
서버가 시작을 거부하며, 둘 다 비우면 문의는 DB에만 저장된다.

```dotenv
ETAS_TELEGRAM_BOT_TOKEN=
ETAS_TELEGRAM_CHAT_ID=
```

Bot API 연결 확인은 Telegram 공식 `getMe` 메서드로 할 수 있다. 토큰이 포함된 명령은 공유 셸 기록이나
로그에 남기지 않는다. Telegram 전송 실패가 문의 접수 자체를 유실시키지는 않으며, 서버 로그에 문의
ID와 실패 사실을 남겨 `/admin`에서 직접 확인할 수 있다.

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
openssl rand -base64 48  # 출력값을 .env의 ETAS_BOOTSTRAP_KEY에 입력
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

- 차량번호 뒤 4자리별 제품 키 수동 발급 및 즉시 복사
- 제품 키 사용 여부와 휴대폰 연결 상태 확인
- 차량 이용 중지·재개
- 제품 키 분실 시 무료 재발급 및 기존 토큰 폐기
- 허용된 운영 DB 테이블의 행 조회·추가·수정·삭제

로그인에는 생성된 관리자 비밀번호와 인증 앱의 TOTP 6자리가 모두 필요하다. 로그인 세션은
8시간 동안 유지되며 `HttpOnly`, `SameSite=Strict` 쿠키와 CSRF 토큰을 사용한다. Caddy HTTPS
접속에는 `Secure`도 자동 적용하고, 허용된 내부 IP에서 백엔드 포트로 직접 HTTP 접속할 때만
`Secure` 속성을 제외한다.
TOTP 코드는 같은 30초 구간에서 재사용할 수 없고, 로그인 실패가 반복되면 5분 동안 제한된다.
관리자 비밀번호 해시나 TOTP 키를 교체하고 서버를 재시작하면 기존 관리자 세션도 무효화된다.

관리자 화면이 설정되지 않은 상태에서는 내부망의 `/admin`이 HTTP 503과 설정 안내만 반환한다.
외부 IP의 `/admin`, `/admin/api/*`, `/v1/admin/*` 요청은 인증 화면을 보여주지 않고 HTTP 404로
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
웹 관리자 인증이 설정되면 `x-bootstrap-key`만 사용하는 기존 `/v1/admin/*` API는 2단계 인증
우회를 막기 위해 자동 비활성화된다.

## 통합 DB CRUD

별도 SQLite Web 컨테이너와 8080 포트는 사용하지 않는다. 기존 `/admin`의 비밀번호+TOTP 로그인 후
`데이터베이스 관리`에서 허용된 테이블을 50행 단위로 조회하고 JSON 객체로 행을 추가·수정하거나
삭제할 수 있다. 쓰기 요청은 기존 CSRF 검증을 거치며 테이블·열 이름은 서버의 허용 목록과 실제
스키마로 검증한다.

DB 직접 수정은 제품 키, 기기, 계정, 제출의 참조 관계나 암호화 데이터를 망가뜨릴 수 있다. 제품 키와
문의는 같은 화면의 전용 메뉴를 우선 사용하고, DB 행을 직접 변경하기 전에는 Docker 볼륨을 백업한다.
접근 주소는 https://etas.example.org/admin이며, ETAS_ADMIN_ALLOWED_CIDRS에
허용된 내부망에서만 응답한다.

`devices.token_hash`, 제품 키 해시, `accounts.password_cipher`를 임의 수정하면 앱 인증이나 공단 계정
복호화가 깨질 수 있다. 직접 CRUD는 장애 복구나 정밀 점검에만 사용한다.

## API 흐름

### 1. 차량별 제품 키 관리

아래 API는 웹 관리자 인증을 아직 설정하지 않은 초기 복구 환경에서만 사용할 수 있다.
운영 환경에서는 `/admin`을 사용한다. `ETAS_BOOTSTRAP_KEY`는 앱이나 기사에게 전달하지 않는다.
원문 제품 키는 생성·재발급 응답에서만 반환되며 DB에는 해시만 저장한다.

```bash
curl -X POST http://127.0.0.1:3000/v1/admin/product-keys \
  -H 'content-type: application/json' \
  -H 'x-bootstrap-key: 관리자키' \
  -d '{"vehicleNumber":"1234"}'
```

발급 현황 조회, 이용 중지·재개, 분실 재발급은 다음과 같다.

```bash
curl -H 'x-bootstrap-key: 관리자키' \
  http://127.0.0.1:3000/v1/admin/product-keys

curl -X PATCH http://127.0.0.1:3000/v1/admin/product-keys/제품키ID \
  -H 'content-type: application/json' \
  -H 'x-bootstrap-key: 관리자키' \
  -d '{"active":false}'

curl -X POST http://127.0.0.1:3000/v1/admin/product-keys/제품키ID/reissue \
  -H 'x-bootstrap-key: 관리자키'
```

재발급하면 기존 휴대폰 토큰은 즉시 폐기된다. 새 휴대폰이 새 제품 키로 연결되면 기존 계정과 제출
이력은 같은 차량에 그대로 이어진다. 이 기능은 제품 키를 분실했을 때만 사용한다. 휴대폰만 교체한
경우에는 기존 제품 키로 무료 이전한다.

### 2. 앱 기기 등록

```bash
curl -X POST http://127.0.0.1:3000/v1/devices/register \
  -H 'content-type: application/json' \
  -d '{
    "vehicleNumber":"1234",
    "productKey":"ETAS-발급값",
    "privacyAccepted":true,
    "locationAccepted":true,
    "privacyVersion":"2026-12-14",
    "locationTermsVersion":"2026-12-14"
  }'
```

차량별 제품 키는 새 휴대폰에서 다시 사용할 수 있다. 재사용하면 같은 차량의 공단 계정과 제출
이력은 유지되고 이전 휴대폰의 인증 토큰은 즉시 폐기된다. 응답의 `token`은 해당 앱의 보안 저장소에
보관하며 서버 요청 인증에 사용한다. 구버전 호환을 위해 `registrationKey` 입력과
`/registration-keys` 관리 경로도 당분간 유지한다.

최신 개인정보·개인위치정보 동의가 없는 기존 기기는 계정과 제출 API가 HTTP 428을 반환한다.
앱에서 두 문서를 확인하고 재동의하면 다시 사용할 수 있다. 앱의 `내 정보 및 서버 연결 삭제`는
서버 계정·제출 이력·남은 원본과 기기 연결을 삭제하고 제품 키를 중지한다. 이미 공단으로 전송된
자료는 한국교통안전공단의 권리행사 절차를 이용해야 한다.

## 개인정보·개인위치정보 운영

- 공개 방침: `/privacy`, `/location-terms`
- 서버/Windows 원본: 작업 종료 즉시 삭제, 장애 재시도 원본 최대 7일
- 제출 이력과 Windows 작업 기록·실패 화면: 90일
- 공단 결과 인증 링크: 7일
- 제품 키·서비스 문의: 전화번호·차량번호 뒤 4자리·문의 내용, 서버 DB 90일
- 문의 알림: 같은 내용을 Telegram Bot API로 전송하므로 처리방침과 동의문에 외부 전송 사실 표시

정식 공개 전에는 [개인정보·개인위치정보 출시 검토서](../docs/privacy-legal-review.md)의 출시 차단
항목을 전부 완료해야 한다. 특히 운수회사/운전자 사이의 적법한 처리 근거와 위치정보사업·
위치기반서비스사업 등록·신고 대상 여부는 코드만으로 확정할 수 없다.

### 3. 공단 계정 등록·변경

```bash
curl -X POST http://127.0.0.1:3000/v1/accounts \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer 기기토큰' \
  -d '{
    "alias":"테스트 차량",
    "etasUser":"공단아이디",
    "etasPassword":"공단비밀번호",
    "deviceType":"ECO_DTG_1000"
  }'
```

지원 장치 유형은 `ECO_DTG_1000`, `ITR_100L`, `GNC_2000`이다.
각 기기는 공단 계정을 정확히 하나만 등록할 수 있으며 다른 기기의 계정은 조회하거나 제출에 사용할 수 없다.

기존 계정 변경은 전체 자격증명을 다시 입력하는 `PUT` 요청으로 처리한다. 비밀번호만 선택적으로 남겨두는 동작은 지원하지 않는다.

```bash
curl -X PUT http://127.0.0.1:3000/v1/accounts/계정ID \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer 기기토큰' \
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
  -H 'authorization: Bearer 기기토큰' \
  -F 'accountId=계정ID' \
  -F 'mode=VALIDATE_ONLY' \
  -F 'file=@sample.DTR'
```

`VALIDATE_ONLY`는 변환·분석까지만 하고, `TRANSMIT`은 eTASClient의 전송시작까지 진행한다. 실수로 전송되는 것을 막기 위해 `mode`를 생략할 수 없다. 정상 접수는 HTTP 202와 `RECEIVED` 상태를 반환한다.

USB 자동 업로드는 `/v1/submissions`, `/v1/itr-archives`, `/v1/gnc-archives`에 선택 필드 `idempotencyKey`를 함께 보낸다. 영문, 숫자와 `._:-` 조합으로 1~128자를 사용한다. 동일 기기·계정·장치 유형·모드에서 같은 키와 같은 내용의 재요청은 이력을 보관하는 동안 기존 작업을 HTTP 200으로 반환한다. 같은 키로 다른 내용을 보내면 HTTP 409를 반환한다. 키가 없으면 요청마다 새 작업을 만든다.

새 앱은 USB 폴더를 허용한 계정의 `updatedAt`을 `accountUpdatedAt` 필드로 보낸다. 접수 직전에 계정이 변경된 경우 서버는 HTTP 409로 중단한다. Windows로 전달 대기 중인 작업이 있으면 다른 공단 아이디로 바꿀 수 없다. 같은 아이디의 비밀번호는 변경할 수 있다.

#### GNC-2000 D20 묶음

`MASTER.D20`과 `CASPOM*.d20` 등 함께 변환할 D20 파일은 원래 파일명을 유지하고 ZIP 루트에 한데 모은다. 서버는 GNC-2000 계정에서만 이 ZIP을 접수한다.

```bash
curl -X POST http://127.0.0.1:3000/v1/gnc-archives \
  -H 'authorization: Bearer 기기토큰' \
  -F 'accountId=GNC계정ID' \
  -F 'mode=VALIDATE_ONLY' \
  -F 'file=@GNC.zip'
```

아래 ITR ZIP과 같은 개수·크기·무결성 검사를 적용하고 확장자는 대소문자 구분 없이 D20만 허용한다. 원래 파일명은 매니페스트에 기록한다. 에이전트에 `UploadItrArchive`로 `<UUID>.tar.gz`를 보내고 `SubmitJob`의 `device_type`에 `GNC_2000`을 지정해 한 작업으로 처리한다.

### 5. ITR-100L DATA 폴더 접수

앱이 하위 폴더 전체에서 TXT를 수집하고 파일명만 남겨 ZIP 하나를 업로드한다. 같은 이름·내용의 파일은 한 번만 포함하고, 이름이 같으면서 내용이 다르면 업로드를 중단한다.

```bash
curl -X POST http://127.0.0.1:3000/v1/itr-archives \
  -H 'authorization: Bearer 기기토큰' \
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
  -H 'authorization: Bearer 기기토큰' \
  -H 'content-type: application/json' \
  -d '{"accountId":"ITR계정ID","mode":"TRANSMIT"}'

curl -X PUT http://127.0.0.1:3000/v1/itr-batches/배치ID/files \
  -H 'authorization: Bearer 기기토큰' \
  -F 'relativePath=DATA/2026-06-01/sample.TXT' \
  -F 'file=@sample.TXT'

curl -X POST http://127.0.0.1:3000/v1/itr-batches/배치ID/finalize \
  -H 'authorization: Bearer 기기토큰'
```

앱은 네트워크 오류가 난 개별 파일을 재시도하고, 도중에 실패하면 `DELETE /v1/itr-batches/:id`로 열린 배치와 임시 파일을 취소한다.
완료 시 서버는 파일명·크기·SHA-256 매니페스트가 포함된 `tar.gz`를 만들고 Windows 에이전트에 한 작업으로 전달한다.

### 6. 상태와 이력 API

새 앱은 서버 접수까지만 안내한다. 아래 API는 운영 점검과 구버전 앱 호환을 위해 유지한다.

```bash
curl -H 'authorization: Bearer 기기토큰' \
  http://127.0.0.1:3000/v1/submissions/제출ID

curl -H 'authorization: Bearer 기기토큰' \
  'http://127.0.0.1:3000/v1/submissions?limit=50'
```

주요 상태는 `RECEIVED`, `RETRY_WAIT`, `QUEUED`, `CONVERTING`, `VALIDATING`, `READY_TO_TRANSMIT`, `TRANSMITTING`, `SUCCESS`, `FAILED`, `STALLED`다. 최종 응답의 `validation`과 `transmission`에서 분석 및 공단 제출 집계를 확인한다.

공단 전송이 완료되면 `transmission.resultUrl`에 7일간 유효한 결과 링크가 포함된다.
링크의 공단 인증 폼은 `ETAS_MASTER_KEY`로 암호화되어 저장되며 링크 URL에는 공단
`secure_Key`가 직접 포함되지 않는다.

상태 확인:

- `GET /health`: 서버는 동작하지만 에이전트가 꺼졌어도 HTTP 200. `agent.ok`로 구분한다.
- `GET /ready`: 에이전트까지 준비됐을 때만 HTTP 200, 아니면 503.

## 운영 주의사항

- 앱↔서버는 Caddy/Nginx 같은 리버스 프록시를 두고 HTTPS로만 공개한다.
- ETAS_AGENT_INSECURE=true는 로컬 개발에만 사용한다. 운영 전 gRPC mTLS로 전환한다.
- `data/`에는 위치정보가 포함된 원본이 저장되므로 접근 권한, 암호화 백업, 보관 기한 삭제 정책이 필요하다.
- `ETAS_MASTER_KEY`를 잃으면 저장된 공단 비밀번호를 복호화할 수 없다. DB와 별도로 안전하게 백업한다.
