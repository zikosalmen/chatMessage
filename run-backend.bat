@echo off
title CryptoChat - Serveur Backend Java (Port 8887)
echo ============================================================
echo   DEMARRAGE DU SERVEUR BACKEND JAVA (PORT 8887)
echo   Protocole TCP / WebSocket RFC 6455
echo ============================================================
cd /d "%~dp0\backend"
if not exist "target\projet-backend-1.0.0.jar" (
    echo [INFO] Compilation du backend Java avec Maven...
    call mvn clean package -DskipTests
)
java -jar target/projet-backend-1.0.0.jar 8887
pause
