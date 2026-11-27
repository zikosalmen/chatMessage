@echo off
echo ============================================================
echo   DEMARRAGE DU SERVEUR BACKEND JAVA (PORT 8887)
echo ============================================================
cd /d "%~dp0\backend"
java -jar target/projet-backend-1.0.0.jar 8887
pause
