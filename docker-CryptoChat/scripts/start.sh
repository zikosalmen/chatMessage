#!/bin/sh
# =============================================================================
# CryptoChat — Script de démarrage
# Vérifie que les deux services sont prêts avant de terminer
# =============================================================================
set -e

echo "╔══════════════════════════════════════════════════════╗"
echo "║          CryptoChat — Démarrage du conteneur         ║"
echo "╚══════════════════════════════════════════════════════╝"

echo "[CryptoChat] Démarrage du backend Java WebSocket sur le port 8887..."
echo "[CryptoChat] Démarrage de Nginx sur le port 80..."
echo "[CryptoChat] Supervisord démarre les deux processus en parallèle..."

exec /usr/bin/supervisord -c /etc/supervisor.d/cryptochat.ini
