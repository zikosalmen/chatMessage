# Guide de Déploiement en Ligne (Serveur Public & Clients Distants)

Ce document détaille comment déployer le backend Java et le frontend Vite.js sur un serveur réel doté d'une adresse IP publique ou d'un nom de domaine, afin que des utilisateurs situés sur des réseaux différents (Wi-Fi maison, réseau 4G/5G, réseau universitaire) puissent échanger en temps réel.

---

## 1. Architecture Réseau Globale

```
 [Client Mobile (4G)]      [Client Web (Fibre/Wi-Fi)]
         │                            │
         ▼                            ▼
  https://mon-chat.vercel.app  (Frontend Vite.js)
         │
         │ WSS (WebSocket Sécurisé via TLS/SSL)
         ▼
 ┌────────────────────────────────────────────────────────┐
 │   SERVEUR PUBLIC (VPS / Cloud avec IP Publique)        │
 │                                                        │
 │   Nginx Reverse Proxy (Port 443 HTTPS / WSS)           │
 │       │                                                │
 │       │ proxy_pass http://localhost:8887               │
 │       ▼                                                │
 │   Backend Java WebSocket (Port 8887)                   │
 │   - RoomManager (Multi-salons)                         │
 │   - Pool de Threads / Salons isolés                    │
 │   - Stockage local des pièces jointes                  │
 └────────────────────────────────────────────────────────┘
         │
         ▼
 ┌────────────────────────────────────────────────────────┐
 │   SUPABASE (Base de Données Cloud PostgreSQL)          │
 │   - Table users (identifiants + hash SHA-256)          │
 │   - Table messages (historique chiffré AES-GCM)        │
 └────────────────────────────────────────────────────────┘
```

---

## 2. Option A : Déploiement sur un VPS Cloud (Ubuntu / Debian)

> Fournisseurs recommandés : OVH, Hetzner, DigitalOcean, Linode, AWS EC2, Oracle Cloud (Free Tier).

### Étape 2.1 : Installer Java et Docker sur le VPS

```bash
# Mise à jour du système
sudo apt update && sudo apt upgrade -y

# Installation de Docker et Docker Compose
sudo apt install -y docker.io docker-compose git nginx certbot python3-certbot-nginx
sudo systemctl enable docker
sudo systemctl start docker
```

### Étape 2.2 : Cloner le projet et lancer le backend via Docker

```bash
# Cloner le dépôt
git clone <URL_DU_DEPOT> /opt/chat-reparti
cd /opt/chat-reparti/projet

# Lancer le backend en arrière-plan
docker-compose up -d chat-backend
```

Le serveur Java écoute désormais sur le port `8887`.

### Étape 2.3 : Configurer Nginx comme Reverse Proxy SSL/WSS

Créez le fichier de configuration Nginx :
```bash
sudo nano /etc/nginx/sites-available/chat.conf
```

Collez la configuration suivante (remplacez `chat.mondomaine.com` par votre domaine ou IP) :

```nginx
server {
    server_name chat.mondomaine.com;

    location / {
        proxy_pass http://127.0.0.1:8887;
        proxy_http_version 1.1;
        
        # En-têtes obligatoires pour WebSocket
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Délais prolongés pour connexions persistantes
        proxy_read_timeout 86400s;
        proxy_send_timeout 86400s;
    }
}
```

Activez le site et obtenez un certificat SSL gratuit Let's Encrypt :
```bash
sudo ln -s /etc/nginx/sites-available/chat.conf /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx

# Certificat SSL HTTPS / WSS
sudo certbot --nginx -d chat.mondomaine.com
```

L'URL WebSocket publique et sécurisée devient :
`wss://chat.mondomaine.com`

---

## 3. Option B : Déploiement Cloud PaaS Gratuit (Render ou Railway)

Si vous n'avez pas de VPS, vous pouvez héberger le backend en 2 minutes sur **Railway** ou **Render** :

1. Créez un compte sur [railway.app](https://railway.app) ou [render.com](https://render.com).
2. Cliquez sur **New Project** > **Deploy from GitHub repo**.
3. Sélectionnez le sous-dossier `projet/backend`.
4. Render/Railway détecte automatiquement le `Dockerfile` présent dans `projet/backend/Dockerfile`.
5. Le port assigné automatiquement via la variable `PORT` sera pris en charge nativement par `ProjetServerMain.java`.
6. Vous obtenez une URL sécurisée de type : `wss://mon-chat.up.railway.app` ou `wss://mon-chat.onrender.com`.

---

## 4. Déploiement du Frontend (Vercel / Netlify / Cloudflare Pages)

1. Rendez-vous sur [vercel.com](https://vercel.com).
2. Importez le projet et indiquez comme **Root Directory** : `projet/frontend`.
3. Dans la section **Environment Variables**, ajoutez :
   - `VITE_SUPABASE_URL` = `https://zcfnwbaxmxrfbwdjsjde.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = `sb_secret_nhmnXfN4yCwPOg8B4U1L7g_svZE2Tms`
   - `VITE_WS_URL` = `wss://chat.mondomaine.com` (ou l'URL de votre serveur Railway/VPS)
4. Cliquez sur **Deploy**.

Votre interface est instantanément accessible dans le monde entier sur PC, tablette et smartphone.

---

## 5. Configuration Supabase (Base de Données)

1. Connectez-vous à la console Supabase du projet :
   `https://supabase.com/dashboard/project/zcfnwbaxmxrfbwdjsjde/sql`
2. Ouvrez le **SQL Editor**.
3. Copiez et exécutez le script contenu dans `projet/supabase_schema.sql`.
4. Les tables `users`, `user_rooms` et `messages` avec chiffrement AES-GCM et index de performance sont prêtes.

---

## 6. Test Multi-Réseaux (Vérification Finale)

Pour prouver que le système réparti fonctionne sur des réseaux hétérogènes :

1. **Client A** : Ouvrez l'application sur un PC connecté au Wi-Fi de la maison.
   - Inscrivez-vous avec le compte `Alice` / mot de passe `secret123`.
   - Cliquez sur **Nouveau Salon** et notez le code à 6 chiffres généré (ex: `856-875`).
2. **Client B** : Ouvrez l'application sur un smartphone connecté en **4G/5G** (données mobiles, réseau séparé).
   - Inscrivez-vous avec le compte `Bob` / mot de passe `secret123`.
   - Cliquez sur **Rejoindre** et entrez le code `856-875`.
3. **Échange** :
   - Envoyez des messages : ils apparaissent en temps réel sur les deux écrans.
   - Ouvrez la console du navigateur (F12) : observez les logs stylisés `📤 [MESSAGE ENVOYÉ]` et `📥 [MESSAGE REÇU]`.
   - Consultez la table `messages` dans Supabase : le champ `content` contient une chaîne chiffrée illisible en clair, garantissant la confidentialité de bout en bout.
   - Rafraîchissez la page : l'auto-connexion via `localStorage` se déclenche et l'historique du salon est rechargé et déchiffré automatiquement.
