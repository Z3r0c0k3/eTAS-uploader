param(
    [string]$Python = "python",
    [switch]$OpenFirewall,
    [string]$AllowedSubnet,
    [switch]$AlwaysOn
)

$ErrorActionPreference = "Stop"
if ($OpenFirewall -and [string]::IsNullOrWhiteSpace($AllowedSubnet)) {
    throw "Specify the backend IP or CIDR with -AllowedSubnet when using -OpenFirewall."
}
$AgentRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Venv = Join-Path $AgentRoot ".venv"
$Config = Join-Path $AgentRoot "config.toml"

& $Python -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)"
if ($LASTEXITCODE -ne 0) {
    throw "Python 3.11 이상이 필요합니다."
}

if (-not (Test-Path "C:\DTR2Txt.exe")) {
    throw "C:\DTR2Txt.exe가 없습니다. 긴 경로에서는 프로그램이 충돌합니다."
}

$Shell = New-Object -ComObject WScript.Shell
foreach ($Name in @("DTR2Txt.lnk", "ETASClient.lnk")) {
    $ShortcutPath = Join-Path ([Environment]::GetFolderPath("Desktop")) $Name
    if (-not (Test-Path $ShortcutPath)) {
        throw "바탕화면 바로가기가 없습니다: $ShortcutPath"
    }
}

$DtrShortcutPath = Join-Path ([Environment]::GetFolderPath("Desktop")) "DTR2Txt.lnk"
$DtrShortcut = $Shell.CreateShortcut($DtrShortcutPath)
if ($DtrShortcut.TargetPath -ne "C:\DTR2Txt.exe") {
    throw "DTR2Txt 바로가기 대상은 반드시 C:\DTR2Txt.exe여야 합니다: $($DtrShortcut.TargetPath)"
}
if ($DtrShortcut.WorkingDirectory -ne "C:\") {
    $DtrShortcut.WorkingDirectory = "C:\"
    $DtrShortcut.Save()
}

New-Item -ItemType Directory -Force -Path "C:\DTR_file", "C:\ITR_file", "C:\eTAS" | Out-Null

if (-not (Test-Path $Venv)) {
    & $Python -m venv $Venv
}
$VenvPython = Join-Path $Venv "Scripts\python.exe"
& $VenvPython -m pip install --upgrade pip
& $VenvPython -m pip install -r (Join-Path $AgentRoot "requirements.txt")

if (-not (Test-Path $Config)) {
    Copy-Item (Join-Path $AgentRoot "config.example.toml") $Config
}

Push-Location $AgentRoot
try {
    & $VenvPython -c "from etas_agent.grpc_server import ensure_generated_modules; ensure_generated_modules()"
}
finally {
    Pop-Location
}

$Action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$(Join-Path $AgentRoot 'run_agent.ps1')`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Principal = New-ScheduledTaskPrincipal `
    -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive `
    -RunLevel Highest
$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Days 3650)
Register-ScheduledTask `
    -TaskName "eTAS-Uploader-Agent" `
    -Action $Action `
    -Trigger $Trigger `
    -Principal $Principal `
    -Settings $Settings `
    -Force | Out-Null

if ($OpenFirewall) {
    Get-NetFirewallRule -DisplayName "eTAS Agent gRPC" -ErrorAction SilentlyContinue |
        Remove-NetFirewallRule -ErrorAction SilentlyContinue
    New-NetFirewallRule `
        -DisplayName "eTAS Agent gRPC" `
        -Direction Inbound `
        -Protocol TCP `
        -LocalPort 50051 `
        -RemoteAddress $AllowedSubnet `
        -Action Allow `
        -Profile Private `
        -Enabled True | Out-Null
}

if ($AlwaysOn) {
    & powercfg.exe /change standby-timeout-ac 0
    if ($LASTEXITCODE -ne 0) {
        throw "AC 전원 절전 비활성화에 실패했습니다."
    }
    & powercfg.exe /change hibernate-timeout-ac 0
    if ($LASTEXITCODE -ne 0) {
        throw "AC 전원 최대 절전 비활성화에 실패했습니다."
    }
    Set-ItemProperty `
        -Path "HKCU:\Control Panel\Desktop" `
        -Name ScreenSaveActive `
        -Value "0"
}

Write-Host "설치 완료. 운영 전 config.toml의 mTLS 설정을 적용하세요."
Write-Host "로그온 상태에서 다음 명령으로 시작: Start-ScheduledTask -TaskName eTAS-Uploader-Agent"
Write-Host "재부팅 점검: powershell -ExecutionPolicy Bypass -File .\verify_startup.ps1"
