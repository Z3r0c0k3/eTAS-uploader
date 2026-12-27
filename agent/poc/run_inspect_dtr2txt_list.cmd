@echo off
setlocal
cd /d "%~dp0"
python inspect_dtr2txt_list.py > inspect-dtr2txt-list.txt 2>&1
