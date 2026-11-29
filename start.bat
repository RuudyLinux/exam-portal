@echo off
rem Starts the Exam Portal for development: PostgreSQL (if stopped), the API and the web app.
rem API: http://localhost:4000   Web: http://localhost:5173
rem Stop everything with stop.bat.
setlocal
cd /d "%~dp0"

rem --- PostgreSQL -------------------------------------------------------------
sc query postgresql-x64-18 | find "RUNNING" >nul
if errorlevel 1 (
  echo Starting PostgreSQL...
  net start postgresql-x64-18 >nul 2>&1
  if errorlevel 1 (
    echo.
    echo Could not start PostgreSQL. Run this file as Administrator once,
    echo or start the "postgresql-x64-18" service yourself, then run it again.
    pause
    exit /b 1
  )
) else (
  echo PostgreSQL is already running.
)

rem --- Already running? -------------------------------------------------------
netstat -ano | findstr /R /C:":4000 .*LISTENING" >nul
if not errorlevel 1 (
  echo Something is already listening on port 4000. Run stop.bat first.
  pause
  exit /b 1
)

rem --- API and web, each in its own titled window -----------------------------
echo Starting API...
start "ExamPortal-API" cmd /k "cd /d %~dp0 && pnpm dev:api"
echo Starting web app...
start "ExamPortal-Web" cmd /k "cd /d %~dp0 && pnpm dev:web"

echo Waiting for the web app to come up...
set /a tries=0
:wait
timeout /t 2 /nobreak >nul
netstat -ano | findstr /R /C:":5173 .*LISTENING" >nul
if not errorlevel 1 goto ready
set /a tries+=1
if %tries% lss 30 goto wait
echo The web app did not start within a minute. Check the ExamPortal-Web window.
pause
exit /b 1

:ready
start "" http://localhost:5173
echo.
echo Running. Close the two windows, or run stop.bat, to stop.
endlocal
