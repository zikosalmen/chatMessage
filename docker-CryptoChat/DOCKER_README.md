# 🚀 CryptoChat — Guide de Déploiement Docker sur VPS

Application de messagerie chiffrée **E2EE** (AES-GCM 256 bits) avec **backend Java WebSocket natif** et **frontend Vite.js**, entièrement dockerisée en un seul conteneur.

---

## 📦 Architecture du conteneur

```
┌──────────────────────────────────────────────────────────────┐
│                   CONTENEUR Docker                           │
│                                                              │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  Supervisord (gestionnaire de processus)             │    │
│  │                                                     │    │
│  │  ┌──────────────────┐  ┌────────────────────────┐  │    │
│  │  │  Nginx (port 80) │  │  Java WebSocket (8887) │  │    │
│  │  │  Sert le frontend│  │  ProjetWebSocketServer │  │    │
│  │  │  Vite.js (dist/) │  │  Multi-salons, E2EE    │  │    │
│  │  │                  │  │  Fichiers, Photos       │  │    │
│  │  │  /ws → reverse   │  │                        │  │    │
│  │  │  proxy vers 8887 │  │                        │  │    │
│  │  └──────────────────┘  └────────────────────────┘  │    │
│  └─────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────┘
                              │
                    ┌─────────┴───────────┐
                    │  Supabase Cloud      │
                    │  (Base de données    │
                    │  PostgreSQL + E2EE   │
                    │  historique chiffré) │
                    └──────────────────────┘
```

---

## ⚡ Démarrage rapide sur votre VPS (3 commandes)

### Prérequis sur votre VPS
```bash
# Installer Docker et Docker Compose
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

### Étape 1 : Cloner le dépôt
```bash
git clone https://github.com/zikosalmen/chatMessage.git /opt/cryptochat
cd /opt/cryptochat/docker-CryptoChat
```

### Étape 2 : Configurer votre domaine / IP
```bash
# Copier le fichier d'environnement
cp .env.example .env

# Éditer avec l'adresse IP ou le domaine de votre VPS
nano .env
```

Modifiez uniquement cette ligne dans `.env` :
```bash
# Si vous avez un nom de domaine avec SSL :
VITE_WS_URL=wss://cryptochat.monserveur.com/ws

# Si vous utilisez uniquement l'IP du VPS (sans SSL) :
VITE_WS_URL=ws://123.456.789.0/ws
```

### Étape 3 : Lancer l'application
```bash
docker compose up -d --build
```

> **C'est tout !** L'application est disponible sur `http://IP_VPS` ou `https://votre-domaine.com`

---

## 🔧 Commandes utiles

```bash
# Voir les logs en temps réel
docker compose logs -f

# Voir les logs du backend Java uniquement
docker compose exec cryptochat cat /var/log/supervisor/backend.log

# Redémarrer l'application
docker compose restart

# Mettre à jour l'application (après un git pull)
git pull origin main
docker compose up -d --build

# Arrêter l'application
docker compose down

# Arrêter ET supprimer les volumes (attention : supprime les fichiers uploadés)
docker compose down -v
```

---

## 🔒 Ajout d'un certificat SSL (HTTPS + WSS) avec Let's Encrypt

Si vous avez un nom de domaine, ajoutez HTTPS gratuitement avec Certbot :

```bash
# Installer Certbot
sudo apt install certbot

# Obtenir le certificat (remplacez par votre domaine)
sudo certbot certonly --standalone -d cryptochat.monserveur.com

# Les certificats sont dans :
# /etc/letsencrypt/live/cryptochat.monserveur.com/fullchain.pem
# /etc/letsencrypt/live/cryptochat.monserveur.com/privkey.pem
```

Puis ajoutez un Nginx **en dehors du conteneur** comme terminaison SSL qui redirige vers le port 80 du conteneur.

---

## 📂 Structure des fichiers

```
docker-CryptoChat/
├── Dockerfile          ← Build multi-stage (Java + Vite + Nginx)
├── docker-compose.yml  ← Orchestration complète du conteneur
├── .env.example        ← Modèle de configuration à copier en .env
├── .env                ← Votre configuration (à modifier)
├── .dockerignore       ← Fichiers exclus du build Docker
├── nginx/
│   └── nginx.conf      ← Configuration Nginx (frontend + reverse proxy /ws)
├── scripts/
│   ├── supervisord.conf ← Gestion des processus Java + Nginx
│   └── start.sh        ← Script de démarrage du conteneur
└── DOCKER_README.md    ← Ce fichier
```

---

## ❓ Questions fréquentes

**Q : Le frontend Vite.js utilise Supabase ou le backend Java ?**
> Les deux. Supabase gère l'authentification et l'historique chiffré. Le backend Java gère la diffusion des messages en temps réel (WebSocket).

**Q : Dois-je avoir Node.js installé sur le VPS ?**
> Non. Node.js est utilisé seulement lors du build Docker (dans le Stage 2 du Dockerfile). Le conteneur final ne contient que Java + Nginx.

**Q : Comment changer le port ?**
> Dans `docker-compose.yml`, modifiez `"80:80"` par `"8080:80"` pour exposer sur le port 8080.

**Q : Le conteneur redémarre-t-il automatiquement après un reboot du VPS ?**
> Oui, grâce à `restart: unless-stopped` dans `docker-compose.yml`.
