@echo off
rem Stops the Exam Portal API and web app. PostgreSQL is left running because
rem other projects may use it; run "stop.bat db" to stop it too (needs Administrator).
setlocal

echo Stopping API and web app...
taskkill /FI "WINDOWTITLE eq ExamPortal-API*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq ExamPortal-Web*" /T /F >nul 2>&1

rem Anything still holding the ports (for example a server started by hand).
for %%P in (4000 5173) do (
  for /f "tokens=5" %%I in ('netstat -ano ^| findstr /R /C:":%%P .*LISTENING"') do (
    echo Freeing port %%P ^(process %%I^)
    taskkill /PID %%I /T /F >nul 2>&1
  )
)

if /I "%~1"=="db" (
  echo Stopping PostgreSQL...
  net stop postgresql-x64-18
)

echo Done.
endlocal
