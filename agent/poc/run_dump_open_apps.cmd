@echo off
setlocal
cd /d "%~dp0"
python dump_open_apps.py > ui-dump-run.txt 2>&1
