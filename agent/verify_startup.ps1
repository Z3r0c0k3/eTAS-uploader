param(
    [int]$TimeoutSeconds = 90
)

$ErrorActionPreference = "Stop"
$Deadline = (Get-Date).AddSeconds($TimeoutSeconds)

if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) {
    throw "대화형 Windows 바탕화면 세션이 없습니다. 자동 로그인을 확인하세요."
}

$Task = Get-ScheduledTask -TaskName "eTAS-Uploader-Agent" -ErrorAction Stop
if ($Task.State -eq "Disabled") {
    throw "eTAS-Uploader-Agent 예약 작업이 비활성화되어 있습니다."
}

do {
    $Listener = Get-NetTCPConnection `
        -State Listen `
        -LocalPort 50051 `
        -ErrorAction SilentlyContinue
    if ($Listener) {
        $Info = Get-ScheduledTaskInfo -TaskName "eTAS-Uploader-Agent"
        Write-Host "정상: 대화형 바탕화면과 eTAS Agent TCP 50051 리스너가 준비됐습니다."
        Write-Host "예약 작업 상태: $($Task.State), 마지막 결과: $($Info.LastTaskResult)"
        exit 0
    }
    Start-Sleep -Seconds 2
} while ((Get-Date) -lt $Deadline)

$LogPath = "C:\DTR_file\.agent\logs\agent.log"
throw "${TimeoutSeconds}초 안에 TCP 50051이 열리지 않았습니다. 로그를 확인하세요: $LogPath"
