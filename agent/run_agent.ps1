$ErrorActionPreference = "Stop"
$AgentRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Python = Join-Path $AgentRoot ".venv\Scripts\python.exe"
$LogDir = "C:\DTR_file\.agent\logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
Set-Location $AgentRoot
# Windows PowerShell 5는 네이티브 프로세스의 stderr를 ErrorRecord로 승격한다.
# 에이전트의 WARNING 로그 때문에 스크립트가 종료되지 않도록 실행 구간만 Continue로 둔다.
$ErrorActionPreference = "Continue"
& $Python -m etas_agent --config (Join-Path $AgentRoot "config.toml") *>> (Join-Path $LogDir "agent.log")
exit $LASTEXITCODE
