@echo off
setlocal
cd /d "%~dp0"
python inspect_dtr2txt_popup.py > inspect-dtr2txt-popup.txt 2>&1
