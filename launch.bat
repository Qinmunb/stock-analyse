@echo off
setlocal
title StockDashboard

rem ============================================================
rem  Stock dashboard launcher
rem  Path-independent: it always uses this script's OWN folder,
rem  so renaming or moving the project folder will NOT break it.
rem  (The old version hard-coded "PythonProject6" and died when
rem   the folder was renamed to "????".)
rem ============================================================

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "BACKEND=%ROOT%\backend"
set "FRONTEND=%ROOT%\frontend"
set "PY=C:\Users\dell\AppData\Local\Programs\Python\Python310\python.exe"

echo.
echo =============================================
echo   Pre-Market News Dashboard
echo =============================================
echo   Project : %ROOT%
echo =============================================
echo.

if not exist "%BACKEND%\main.py" (
    echo [ERROR] "%BACKEND%\main.py" not found.
    echo         Keep this launcher inside the project folder.
    pause
    exit /b 1
)
if not exist "%FRONTEND%\package.json" (
    echo [ERROR] "%FRONTEND%\package.json" not found.
    pause
    exit /b 1
)

if not exist "%FRONTEND%\node_modules" (
    echo [WARN] frontend\node_modules is missing - running "npm install" first...
    pushd "%FRONTEND%"
    call npm install
    popd
)

echo [Cleanup] Freeing ports 3000 / 8000 only (other apps are left alone)...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /i "LISTENING" ^| findstr /r /c:":3000 " /c:":8000 "') do (
    echo   killing PID %%a
    taskkill /f /pid %%a >nul 2>nul
)
timeout /t 2 /nobreak >nul

echo [Check] Python 3.10:
"%PY%" --version
if errorlevel 1 (
    echo [ERROR] Python 3.10 not found at "%PY%"
    pause
    exit /b 1
)

echo.
echo [1/2] Starting backend  (port 8000)...
start "StockDashboard Backend" /d "%BACKEND%" cmd /k %PY% -m uvicorn main:app --host 127.0.0.1 --port 8000

echo [2/2] Starting frontend (port 3000)...
start "StockDashboard Frontend" /d "%FRONTEND%" cmd /k npm run dev

echo.
echo Waiting 12s for the servers to start...
timeout /t 12 /nobreak >nul

echo Opening browser...
start "" http://localhost:3000

echo.
echo =============================================
echo   App      : http://localhost:3000
echo   API docs : http://127.0.0.1:8000/docs
echo   Close the two server windows to stop.
echo =============================================
pause
endlocal