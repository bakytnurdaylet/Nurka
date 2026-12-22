@echo off
cd /d "%~dp0"
py -m pip install -q -r requirements.txt || goto :err
py app.py || goto :err
exit /b 0
:err
pause
