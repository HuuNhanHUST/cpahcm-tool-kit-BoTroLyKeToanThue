@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==================================================
echo  Bo Tro Ly Ke Toan ^& Thue Tu Dong - Dang khoi dong...
echo ==================================================

netstat -ano | findstr ":8787" | findstr "LISTENING" >nul
if %errorlevel%==0 (
    echo Proxy da dang chay san, khong can khoi dong lai.
) else (
    echo Dang khoi dong Proxy CORS...
    start "CORS Proxy - Bo Tro Ly Ke Toan (DUNG DE MO cua so nay)" cmd /k "node proxy.js"
    ping -n 3 127.0.0.1 >nul
)

echo Dang mo ung dung trong trinh duyet...
start "" "%~dp0BoTroLyKeToanThue.html"

echo.
echo Xong! Ban co the dong cua so nay (cua so Proxy rieng se van chay).
ping -n 4 127.0.0.1 >nul
