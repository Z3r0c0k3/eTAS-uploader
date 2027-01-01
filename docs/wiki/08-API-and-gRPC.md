# HTTP API와 gRPC

## 로그인과 계정

| 요청 | 동작 |
|---|---|
| `GET /v1/privacy/config` | 동의 문서 버전과 운영 준비 정보 조회 |
| `POST /v1/auth/login` | 관리자가 발급한 아이디·비밀번호와 동의 정보로 로그인 |
| `POST /v1/auth/logout` | 현재 세션 종료 |
| `GET /v1/privacy/status` · `POST /v1/privacy/consents` | 동의 상태 조회와 갱신 |
| `GET /v1/accounts` · `POST /v1/accounts` | 공단 계정 조회와 등록 |
| `PUT /v1/accounts/:id` | 로그인 정보와 장치 종류 변경 |
| `DELETE /v1/devices/me` | 앱 계정과 서버 데이터 삭제 요청 |

로그인 응답의 세션값은 이후 요청의 `Authorization` 헤더에 Bearer 방식으로 전달합니다. 최대 유효기간은 로그인 시점부터 150일입니다. 계정별로 가장 최근의 로그인만 유효합니다.

## 운행기록 접수

앱에서 `multipart/form-data`로 `accountId`, `accountUpdatedAt`, `mode`, `idempotencyKey`와 `file` 한 개를 보냅니다.

| 요청 | 허용 입력 |
|---|---|
| `POST /v1/submissions` | ECO의 DTR 또는 GNC의 단일 D20 |
| `POST /v1/itr-archives` | ITR TXT를 최상위에 모은 ZIP |
| `POST /v1/gnc-archives` | GNC 공단 TXT 또는 D20을 한 형식씩 최상위에 모은 ZIP |

새 작업은 HTTP 202로 응답하고 같은 키와 같은 입력을 다시 접수하면 기존 작업을 반환합니다. `GET /v1/submissions`와 `GET /v1/submissions/:id`에서 작업 정보를 조회할 수 있습니다. 기존 ITR 분할 전송 방식은 `/v1/itr-batches`에 남아 있습니다.

## 업로드 오류 보고

로그인한 사용자가 오류 보고에 별도 동의하면 앱이 `POST /v1/upload-error-reports`로 해당 시도의 백업을 보냅니다. 최신 개인정보·위치정보 동의와 Bearer 세션이 필요합니다. `multipart/form-data`에 `consent=yes`, `deviceType`, `mode`, `errorCode`, `status`, `failedAt`, 선택 항목 `appVersion`을 넣고 마지막에 `file`로 ZIP 한 개를 첨부합니다.

서버는 ZIP을 검증하고 [서버에서 지정한 Telegram 수신처](09-Deployment-and-Operations.md)에 모든 문서를 보낸 뒤 HTTP 201과 보고 ID를 반환합니다. 제출 작업과 공단 전송은 실행하지 않습니다. 요청이 너무 많으면 HTTP 429, 수신처 미설정 시 503, Telegram 전송 실패 시 502를 반환합니다.

## 처리 알림과 내역

- `PUT /v1/notifications/device`에서 현재 로그인에 FCM 토큰을 연결하고 `DELETE`로 해제합니다.
- `GET /v1/submissions/:id/official-result`는 로그인한 사용자에게 본인의 공단 결과만 반환합니다. 세부 상태는 [결과 알림 문서](../10-result-notifications.md)를 참조하세요.

## 관리자

- 관리자는 `POST /admin/login`으로 인증하고 `/admin/api/users`, `/admin/api/database` 하위 경로를 사용합니다. 변경 요청에는 세션과 CSRF 검증이 적용됩니다.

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
