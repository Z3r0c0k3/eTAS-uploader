@echo off
setlocal
if "%~1"=="" (
    echo Usage: %~nx0 path-to-file.DTR
    exit /b 2
)
set "INPUT_FILE=%~f1"
cd /d "%~dp0"
python run_dtr2txt_conversion.py "%INPUT_FILE%" > run-dtr2txt-conversion.txt 2>&1
