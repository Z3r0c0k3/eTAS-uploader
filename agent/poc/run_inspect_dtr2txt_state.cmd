@echo off
cd /d "%~dp0"
python inspect_dtr2txt_state.py > inspect-dtr2txt-state.txt 2>&1
