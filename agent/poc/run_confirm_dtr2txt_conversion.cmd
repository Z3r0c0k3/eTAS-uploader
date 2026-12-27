@echo off
setlocal
cd /d "%~dp0"
python confirm_dtr2txt_conversion.py > confirm-dtr2txt-conversion.txt 2>&1
