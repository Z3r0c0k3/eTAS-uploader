# 시스템 아키텍처

```mermaid
flowchart LR
    A["Android · iOS · 웹"] -->|HTTPS| B["Fastify 중계 서버"]
    B --> C["SQLite 작업 큐"]
    B --> D["임시 파일 저장소"]
    B -->|"gRPC + mTLS"| E["Windows 에이전트"]
    E --> F["장치별 변환 또는 압축 해제"]
    F --> G["공식 eTASClient"]
    G --> H["공단 eTAS"]
```

앱은 파일을 준비하고 서버 접수 응답을 기다립니다. 서버는 접수 기록과 입력 파일을 저장하며 이후 작업을 담당합니다. Windows 에이전트는 한 번에 한 작업만 처리합니다. 로그인 창과 파일 선택 창을 여러 작업이 동시에 조작하면 계정과 파일이 섞일 수 있기 때문입니다.

## 작업 상태

| 상태 | 의미 |
|---|---|
| `RECEIVED` | 서버가 요청을 저장했습니다. |
| `FORWARDING` · `RETRY_WAIT` | 에이전트에 전달 중이거나 재시도 시각을 기다립니다. |
| `QUEUED` | 에이전트가 작업을 접수했습니다. |
| `CONVERTING` · `VALIDATING` | 입력을 준비한 뒤 공단 프로그램에서 검사합니다. |
| `READY_TO_TRANSMIT` | 검사 전용 작업이 끝났습니다. |
| `TRANSMITTING` · `SUCCESS` | 실제 전송 중이거나 성공 기준을 충족했습니다. |
| `FAILED` · `STALLED` | 처리 오류가 발생했거나 실행 중 에이전트가 재시작됐습니다. |

에이전트가 접수한 작업의 상태 조회가 실패하면 서버는 같은 작업 ID로 다시 조회합니다. 응답이 늦을 때는 접수 기록을 먼저 확인하세요. 처리 중단 시 실제 전송이 어디까지 진행됐는지 확인해야 중복 제출을 피할 수 있습니다.

[중계 서버](05-Backend-Server.md) · [Windows 에이전트](06-Windows-Agent.md) · [목차](Home.md)
