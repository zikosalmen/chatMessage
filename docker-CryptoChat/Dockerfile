# =============================================================================
# CryptoChat — Dockerfile Multi-Stage
# =============================================================================
# Stage 1 : Compilation Backend Java (Maven + JDK 8)
# Stage 2 : Compilation Frontend Vite.js (Node.js)
# Stage 3 : Image finale — Nginx (sert le frontend) + Java (WebSocket backend)
# =============================================================================

# ─────────────────────────────────────────────────────────────
# STAGE 1 : COMPILATION DU BACKEND JAVA
# ─────────────────────────────────────────────────────────────
FROM maven:3.9-eclipse-temurin-17-alpine AS java-builder

WORKDIR /build/backend

# Copie du pom.xml en premier pour profiter du cache Docker des dépendances Maven
COPY backend/pom.xml .
RUN mvn dependency:go-offline -B --no-transfer-progress

# Copie des sources Java et compilation en uber-JAR autonome
COPY backend/src ./src
RUN mvn clean package -DskipTests --no-transfer-progress

# ─────────────────────────────────────────────────────────────
# STAGE 2 : COMPILATION DU FRONTEND VITE.JS
# ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS frontend-builder

WORKDIR /build/frontend

# Variables d'environnement Vite — injectées au moment du build Docker
# Elles peuvent être surchargées via --build-arg lors du docker build
ARG VITE_SUPABASE_URL=https://zcfnwbaxmxrfbwdjsjde.supabase.co
ARG VITE_SUPABASE_ANON_KEY=sb_publishable_BouURl5omTYNsBuAquOW5A_igrGAa5F
ARG VITE_WS_URL=

# Les ARG sont exposés comme variables d'environnement pour Vite
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY
ENV VITE_WS_URL=$VITE_WS_URL

# Copie du package.json et installation des dépendances npm
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci --prefer-offline 2>/dev/null || npm install

# Copie du code source frontend
COPY frontend/ .

# Compilation Vite — génère le dossier dist/
RUN npm run build

# ─────────────────────────────────────────────────────────────
# STAGE 3 : IMAGE FINALE — Nginx + Java dans le même conteneur
# ─────────────────────────────────────────────────────────────
FROM eclipse-temurin:17-jre-alpine

LABEL maintainer="CryptoChat <salmen>" \
      description="CryptoChat — Application de messagerie chiffrée E2EE avec WebSocket Java natif" \
      version="1.0.0"

# Installation de Nginx et supervisord (pour gérer deux processus dans un conteneur)
RUN apk add --no-cache nginx supervisor curl && \
    mkdir -p /app/storage/uploads && \
    mkdir -p /run/nginx && \
    mkdir -p /var/log/supervisor && \
    mkdir -p /etc/supervisor.d

# ── Copie du JAR backend Java depuis Stage 1 ──
COPY --from=java-builder /build/backend/target/projet-backend-1.0.0.jar /app/backend.jar

# ── Copie des fichiers statiques frontend depuis Stage 2 ──
COPY --from=frontend-builder /build/frontend/dist /usr/share/nginx/html

# ── Copie de la configuration Nginx ──
COPY docker-CryptoChat/nginx/nginx.conf /etc/nginx/nginx.conf

# ── Copie de la configuration Supervisord ──
COPY docker-CryptoChat/scripts/supervisord.conf /etc/supervisor.d/cryptochat.ini

# ── Copie du script de démarrage ──
COPY docker-CryptoChat/scripts/start.sh /start.sh
RUN chmod +x /start.sh

# Ports exposés :
#   80  — Nginx (Frontend HTML + Reverse Proxy vers le backend Java)
#   8887 — Backend Java WebSocket (accès direct si nécessaire)
EXPOSE 80 8887

# Volume persistant pour les fichiers et photos envoyés dans le chat
VOLUME ["/app/storage/uploads"]

# Healthcheck — vérifie que l'application répond correctement
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -f http://127.0.0.1/health || exit 1

# Démarrage via supervisord (gère Nginx + Java simultanément)
CMD ["/usr/bin/supervisord", "-c", "/etc/supervisor.d/cryptochat.ini"]
