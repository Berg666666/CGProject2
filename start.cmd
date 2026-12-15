@echo off
setlocal
cd /d "%~dp0rubik"

if not exist node_modules (
  echo [CGProject2] Installing dependencies...
  call npm ci
  if errorlevel 1 exit /b 1
)

echo [CGProject2] Starting dev server at http://127.0.0.1:5173 ...
call npm start
