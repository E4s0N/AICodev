@echo off
setlocal
pushd "%~dp0" || exit /b 1
call ".\node_modules\.bin\vp.cmd" run dev:mobile %*
set "result=%errorlevel%"
popd
if not "%result%"=="0" pause
exit /b %result%
