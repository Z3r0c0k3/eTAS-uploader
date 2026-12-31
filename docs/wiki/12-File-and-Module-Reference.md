# 소스 코드 안내

경로는 [공개 저장소](https://github.com/Z3r0c0k3/eTAS-uploader) 루트를 기준으로 합니다.

## 모바일 앱

| 확인할 동작 | 파일 |
|---|---|
| 앱 로그인, 동의, USB 이벤트와 화면 전환 | `app/src/App.tsx` |
| 파일 후보 검증, 중복 처리, ZIP 생성과 재시도 | `app/src/files.ts`, `app/src/upload.ts` |
| 기기 백업, USB 정리와 오류 전송 화면 | `app/src/backup.ts`, `app/src/UploadActions.tsx` |
| 서버 요청과 네이티브 통신 | `app/src/api.ts`, `app/src/native-itr-folder.ts` |
| 세션 저장과 설정 | `app/src/secure-token.ts`, `app/src/storage.ts` |
| Android 업데이트 안내 | `app/src/AppUpdate.tsx` |

Android의 `UsbFolderAccess.java`가 연결과 권한을 확인하고 `ItrFolderPickerPlugin.java`가 파일을 임시 저장합니다. `RecordZip.java`는 ZIP을 만들고 `RecordBackups.java`는 월별 백업을 관리합니다. `UsbCleanup.java`가 접수한 원본을 대조한 뒤 삭제하고 안전 제거를 요청합니다. 업데이트는 `GitHubRelease.java`와 `AppUpdatePlugin.java`, `UpdateApk.java`에서 처리합니다. iOS 폴더 선택과 토큰 저장은 `app/ios`의 Swift 플러그인을 확인하세요.

## 서버

| 확인할 동작 | 파일 |
|---|---|
| 설정, 서버 시작과 라우팅 | `server/src/config.ts`, `index.ts`, `app.ts` |
| ZIP 검증과 전송용 압축 | `server/src/record-zip.ts`, `itr-archive.ts` |
| 오류 보고 접수와 Telegram 전송 | `server/src/upload-report.ts`, `telegram.ts` |
| DB, 재시도와 gRPC 호출 | `server/src/database.ts`, `worker.ts`, `agent-client.ts` |
| 암호화, 사용자·관리자 인증과 접근 제어 | `server/src/crypto.ts`, `app-auth.ts`, `admin-auth.ts`, `network.ts` |
| 안내 페이지와 관리자 화면 | `server/src/public-ui.ts`, `privacy-pages.ts`, `admin-ui.ts` |

## Windows 에이전트

`agent/proto/etas_agent.proto`가 공통 계약입니다. 구현은 `agent/etas_agent`에 있습니다.

| 확인할 동작 | 파일 |
|---|---|
| gRPC 서비스, 파일 수신과 경로 검사 | `grpc_server.py`, `file_receiver.py`, `paths.py` |
| 작업 순서와 상태 저장 | `pipeline.py`, `job_store.py`, `models.py` |
| 장치별 입력 처리 | `dtr2txt.py`, `itr_archive.py`, `gnc.py` |
| 공단 프로그램 제어와 결과 판독 | `etas_client.py`, `ui.py` |

[테스트와 문제 해결](13-Testing-Troubleshooting-and-History.md) · [목차](Home.md)
