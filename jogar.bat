@echo off
chcp 65001 >nul
title Duelo de Tanks
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto semnode
if not exist node_modules call npm install --omit=dev --no-fund --no-audit
node src\main.js %*
goto fim
:semnode
if exist "dist\duelo-de-tanks.exe" (
  "dist\duelo-de-tanks.exe" %*
  goto fim
)
echo O jogo precisa do Node.js 20.12 ou mais novo: https://nodejs.org
pause
exit /b 1
:fim
if errorlevel 1 pause
