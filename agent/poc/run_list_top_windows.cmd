@echo off
setlocal
cd /d "%~dp0"
python list_top_windows.py > list-top-windows.txt 2>&1
