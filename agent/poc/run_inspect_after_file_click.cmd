@echo off
setlocal
cd /d "%~dp0"
python inspect_after_file_click.py > inspect-after-file-click.txt 2>&1
