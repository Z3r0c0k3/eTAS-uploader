# Windows 에이전트

Python 에이전트는 gRPC로 작업을 받고 로그인된 Windows 바탕화면에서 공식 프로그램을 조작합니다. 화면 잠금, 다른 사용자의 마우스 입력, 예상하지 못한 팝업은 자동화를 중단시킬 수 있습니다. 전용 Windows 환경을 사용하세요.

## 준비할 항목

| 설정 | 용도 |
|---|---|
| `paths.input_dir` · `paths.itr_input_dir` | 단일 원본과 압축 파일의 수신 위치 |
| `paths.state_dir` | 작업 상태, 임시 파일과 실패 화면 저장 |
| `paths.converted_dir` | ECO 변환 결과 전용 폴더 |
| `paths.dtr_executable` · `paths.dtr_shortcut` | DTR2Txt 실행 파일과 바로가기 |
| `paths.gnc_executable` | GNC-2000 D20 처리에 필요한 제조사 변환기 실행 파일 |
| `paths.etas_shortcut` | 공단 eTASClient 바로가기 |
| `grpc` | 수신 주소, 크기 제한과 mTLS 인증서 경로 |

설치 스크립트는 DTR2Txt 실행 파일과 바탕화면의 `DTR2Txt.lnk`, `ETASClient.lnk`를 검사합니다. 현재 스크립트의 경로 조건을 먼저 확인하세요. D20을 처리할 때는 GNC 변환기와 필요한 런타임을 별도로 준비합니다.

## 처리 방식

- 단일 원본은 크기와 SHA-256을 확인합니다. 압축 파일은 내부 경로, 원본 이름, 개수와 파일별 해시도 확인합니다.
- ECO 변환기는 이번 실행에서 달라진 TXT를 모읍니다. 변환 폴더는 작업 후 정리하므로 개인 파일을 두지 마세요.
- GNC D20은 작업별 폴더에서 제조사 변환기를 실행합니다. 기존 설정 파일의 차량 구분을 확인하고, 출력이 없거나 비어 있으면 실패로 처리합니다.
- ITR과 GNC 공단 TXT는 압축을 풀고 검증한 파일을 그대로 사용합니다. GNC 공단 TXT는 모델 헤더도 확인합니다.
- eTASClient에 이번 작업의 파일만 추가하고 검사 결과를 읽습니다. 운영자가 설정한 `ui.capture_result_link`가 켜져 있으면 전송 결과 조회에 필요한 폼 수집도 시도합니다. 기존 설정에서 이 옵션을 확인하세요.

중단된 작업은 재시작 시 `STALLED`로 표시됩니다. 공단 접수 여부를 확인한 뒤 재처리를 결정하세요.

[설치와 운영](09-Deployment-and-Operations.md) · [장치별 처리 흐름](03-End-to-End-Workflows.md) · [목차](Home.md)
