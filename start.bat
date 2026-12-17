@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动题海·吾将上下而求索...
echo 浏览器打开：http://127.0.0.1:8766
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -m uvicorn app:app --host 127.0.0.1 --port 8766
) else (
  python -m uvicorn app:app --host 127.0.0.1 --port 8766
)
pause
