@echo off
rem Deprem motoru: buldugu depremleri GitHub'daki siteye gonderir. Durdurmak icin bu pencereyi kapatin.
cd /d "%~dp0"
title Deprem motoru
chcp 65001 >nul
set DEPREM_GITHUB=berat623/Deprem
:basla
.venv\Scripts\python.exe -X utf8 -m deprem
timeout /t 10 /nobreak >nul
goto basla
