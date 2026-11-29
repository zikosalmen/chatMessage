@echo off
title CryptoChat - Frontend Web Vite.js (Port 5173)
echo ============================================================
echo   DEMARRAGE DU FRONTEND VITE.JS (PORT 5173)
echo   Accessible sur: http://localhost:5173
echo ============================================================
cd /d "%~dp0\frontend"
if not exist "node_modules" (
    echo [INFO] Installation des dependances npm...
    call npm install
)
call npm run dev
pause
