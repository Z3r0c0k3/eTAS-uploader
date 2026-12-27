# eTAS 운행기록 업로더

휴대폰에서 운행기록을 접수하면 중계 서버가 Windows 에이전트에 작업을 전달합니다. 에이전트가 장치에 맞게 파일을 준비하고 공식 eTASClient를 조작해 검사하거나 공단에 제출합니다.

**휴대폰의 접수 완료 안내는 서버가 파일을 받았다는 뜻입니다.** 실제 공단 전송 여부는 제출 모드와 Windows 처리 결과에 따라 달라집니다.

## 시작하기

- 운전자는 [모바일 앱](04-Mobile-App.md)에서 처음 로그인하는 방법과 USB 폴더 권한을 확인하세요.
- 직접 운영하려면 [설치와 운영](09-Deployment-and-Operations.md)에서 필요한 프로그램과 인증서를 확인하세요.
- 개발자는 [소스 저장소](https://github.com/Z3r0c0k3/eTAS-uploader)와 [테스트 안내](13-Testing-Troubleshooting-and-History.md)를 참고하세요.

- [처리 알림과 공단 결과 확인](../10-result-notifications.md)

## 목차

1. [프로젝트 개요](01-Project-Overview.md)
2. [시스템 아키텍처](02-System-Architecture.md)
3. [장치별 처리 흐름](03-End-to-End-Workflows.md)
4. [모바일 앱](04-Mobile-App.md)
5. [중계 서버](05-Backend-Server.md)
6. [Windows 에이전트](06-Windows-Agent.md)
7. [데이터 보관과 삭제](07-Database-and-Data-Lifecycle.md)
8. [HTTP API와 gRPC](08-API-and-gRPC.md)
9. [설치와 운영](09-Deployment-and-Operations.md)
10. [보안과 개인정보](10-Security-and-Privacy.md)
11. [사용자 계정 관리](11-User-Accounts.md)
12. [소스 코드 안내](12-File-and-Module-Reference.md)
13. [테스트와 문제 해결](13-Testing-Troubleshooting-and-History.md)
