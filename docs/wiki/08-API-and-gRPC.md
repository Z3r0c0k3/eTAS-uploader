# HTTP API와 gRPC

## 등록과 계정

| 요청 | 동작 |
|---|---|
| `GET /v1/privacy/config` | 동의 문서 버전과 운영 준비 정보 조회 |
| `POST /v1/devices/register` | 차량번호 뒤 네 자리, 제품 키와 동의 정보로 기기 등록 |
| `GET /v1/privacy/status` · `POST /v1/privacy/consents` | 동의 상태 조회와 갱신 |
| `GET /v1/accounts` · `POST /v1/accounts` | 공단 계정 조회와 등록 |
| `PUT /v1/accounts/:id` | 로그인 정보와 장치 종류 변경 |
| `DELETE /v1/devices/me` | 해당 기기의 서버 데이터 삭제 요청 |

기기 등록 응답의 토큰은 이후 인증이 필요한 요청의 `Authorization` 헤더에 Bearer 방식으로 전달합니다.

## 운행기록 접수

앱에서 `multipart/form-data`로 `accountId`, `accountUpdatedAt`, `mode`, `idempotencyKey`와 `file` 한 개를 보냅니다.

| 요청 | 허용 입력 |
|---|---|
| `POST /v1/submissions` | ECO의 DTR 또는 GNC의 단일 D20 |
| `POST /v1/itr-archives` | ITR TXT를 최상위에 모은 ZIP |
| `POST /v1/gnc-archives` | GNC D20을 최상위에 모은 ZIP |

새 작업은 HTTP 202로 응답하고 같은 키와 같은 입력을 다시 접수하면 기존 작업을 반환합니다. `GET /v1/submissions`와 `GET /v1/submissions/:id`에서 작업 정보를 조회할 수 있습니다. 기존 ITR 분할 전송 방식은 `/v1/itr-batches`에 남아 있습니다.

## 관리자와 문의

- `POST /v1/public/inquiries`에서 문의와 제품 키 발급 요청을 받습니다.
- 관리자는 `POST /admin/login`으로 인증하고 `/admin/api/product-keys`, `/admin/api/inquiries`, `/admin/api/database` 하위 경로를 사용합니다. 변경 요청에는 세션과 CSRF 검증이 적용됩니다.

## 에이전트 계약

`agent/proto/etas_agent.proto`의 `EtasAgent` 서비스를 기준으로 서버와 에이전트를 함께 업데이트합니다.

| RPC | 동작 |
|---|---|
| `Health` | 에이전트 응답 확인 |
| `UploadDtr` | 단일 DTR 또는 D20 스트리밍 |
| `UploadItrArchive` | 서버가 만든 ITR 또는 GNC 압축 파일 스트리밍 |
| `SubmitJob` | 작업 ID, 장치 종류, 입력 정보, 공단 로그인 정보와 모드 전달 |
| `GetJob` | 상태, 출력 파일, 검사·전송 집계와 오류 조회 |

파일 스트림의 첫 메시지는 파일명, 예상 크기와 SHA-256입니다. 이후 메시지에는 바이너리 청크를 담습니다.

[중계 서버](05-Backend-Server.md) · [목차](Home.md)
