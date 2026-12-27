@echo off
setlocal
cd /d "%~dp0"
python inspect_ui.py --list > ui-list.txt 2>&1
