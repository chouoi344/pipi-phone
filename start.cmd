@echo off
cd /d "%~dp0"
node -e "const p=require('./package.json');if(require('sharp/package.json').version!==p.dependencies.sharp || require('esbuild/package.json').version!==p.devDependencies.esbuild)process.exit(1);require('sharp')" >nul 2>nul
if errorlevel 1 (
  call npm ci --no-audit --no-fund
  if errorlevel 1 exit /b 1
)
:restart
node server.cjs
set "pipiExit=%errorlevel%"
if "%pipiExit%"=="0" exit /b 0
if "%pipiExit%"=="130" exit /b 0
if "%pipiExit%"=="143" exit /b 0
if "%pipiExit%"=="-1073741510" exit /b 0
echo Pipi Phone exited (%pipiExit%); restarting in 2 seconds.
node -e "setTimeout(function(){},2000)"
goto restart
