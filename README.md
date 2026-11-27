# CryptoChat — Messagerie Instantanée Répartie & Chiffrée (Production Ready)

> **Plateforme Professionnelle Multi-Salons, Chiffrée de Bout en Bout & Déployable en Ligne**  
> Frontend Vite.js Moderne • Backend Java WebSocket Distribué • Chiffrement AES-GCM • Supabase Cloud • Clean Architecture

---

## 1. Fonctionnalités et Améliorations Appliquées

### A. Comptes Utilisateurs & Cache Local (`localStorage`)
- **Authentification persistante** : Chaque utilisateur possède un compte avec nom d'utilisateur unique et mot de passe sécurisé (haché via SHA-256 avec sel applicatif).
- **Mise en cache du navigateur (`SessionCache`)** : L'identifiant `userId` et le `username` sont automatiquement enregistrés dans le `localStorage`. Lors d'un rafraîchissement ou d'une nouvelle visite, l'application auto-connecte l'utilisateur sans lui demander de ressaisir ses identifiants.
- **Déconnexion propre** : Un bouton permet de vider le cache et de changer de compte à tout moment.

---

### B. Chiffrement de Bout en Bout (AES-GCM 256 bits)
- **Sécurité cryptographique native** : Utilisation de la **Web Crypto API** standard du navigateur.
- **Dérivation de clé (PBKDF2)** : La clé de chiffrement AES-256 est dérivée dynamiquement du code du salon (`roomCode`) avec 100 000 itérations. Seuls les participants possédant le code du salon peuvent déchiffrer les messages.
- **Vecteur d'Initialisation (IV) aléatoire de 12 octets** par message pour empêcher les attaques par rejeu.
- **Données illisibles dans Supabase** : Dans la base de données PostgreSQL Cloud, le champ `content` contient uniquement le texte chiffré en Base64, assurant une stricte confidentialité.

---

### C. Historique Rechargé depuis Supabase à chaque Connexion
- Dès qu'un utilisateur rejoint un salon, l'application interroge Supabase (`loadRoomHistory`), récupère l'historique complet des messages du salon, les déchiffre à la volée avec la clé AES-GCM du salon et les affiche avec un badge discret `⏱ Historique`.
- Les nouveaux messages échangés en temps réel s'ajoutent instantanément via le WebSocket Java sans rechargement de page.

---

### D. Journalisation Intégrale dans la Console Développeur (F12)
Tous les flux envoyés et reçus sont affichés dans la Console du navigateur avec des styles distincts :
- 📤 `[MESSAGE ENVOYÉ]` : Bloc vert contrasté avec salon cible, heure et contenu en clair.
- 📥 `[MESSAGE REÇU]` : Bloc bleu contrasté avec expéditeur, salon source et contenu.
- 📤/📥 `[PHOTO / FICHIER]` : Blocs violets indiquant le nom du fichier, le type MIME et la taille formatée.
- 👥 `[SALON]` : Blocs ambre signalant les connexions/déconnexions des autres participants.
- ⚡ `[SUPABASE]` : Traces turquoise confirmant les écritures et relectures de données Cloud.

---

### E. Design Apple HIG & Expérience iMessage (Liquid Glass)
- **Palette Apple Human Interface Guidelines** :
  - **Dark Mode** : Noir OLED pur (`#000000`), matériaux Apple System Gray 5/6 avec verre dépoli Liquid Glass (`backdrop-filter: blur(28px)`), et bleu Cupertino (`#0a84ff`).
  - **Light Mode** : Fond System Grouped Background (`#f2f2f7`), fiches blanches pures et bleu Cupertino (`#007aff`).
- **Bulles de messages lisibles** :
  - Messages reçus : Gris neutre Apple, texte clair (`#f5f5f7`), bordure ultra-fine.
  - Messages envoyés : Dégradé bleu iMessage avec léger halo lumineux, alignés à droite.
  - Événements d'arrivée (`👋 a rejoint`) et de départ (`🚪 a quitté`) enregistrés en base et stylisés sous forme de pilules dépolies haute lisibilité.
- **Accès direct & Multi-salons** : Un utilisateur avec des salons accède immédiatement à ses conversations sans écran intermédiaire. Un bouton `+` permanent permet d'ajouter ou rejoindre un salon à tout moment.
- **100% Responsive** : Fonctionne sur smartphone (4G/5G), tablette et PC avec bouton d'envoi flèche vers le haut authentique.

---

### F. Élimination Totale du Jargon Technique
Aucun terme technique (adresses IP, ports, sockets, threads, framings) n'apparaît dans l'interface utilisateur :
- Choix 1 : **✨ Nouveau Salon** (génère un code d'invitation à 6 chiffres, ex: `856-875`).
- Choix 2 : **🔑 Rejoindre** (champ simple pour entrer le code d'un ami, ex: `856-875`).
- Statut en ligne discret et boutons de pièce jointe intuitifs (📷 Photo, 📎 Fichier).

---

## 2. Préservation des Notions des TPs

Bien que l'interface soit moderne et orientée utilisateur, l'architecture backend et les protocoles appliquent rigoureusement les concepts des TPs de Systèmes Répartis :

| Notion Académique | TP Source | Implémentation dans le Projet |
| :--- | :---: | :--- |
| **Sockets TCP & Flux Bi-directionnels** | **TP1** | Liaisons persistantes WebSocket full-duplex entre les clients et le serveur Java (`ProjetWebSocketServer`). |
| **Serveur Multithread & Pool de Sessions** | **TP3** | Gestion concurrente multi-salons via `RoomManager`, isolation des membres par `ConcurrentHashMap`. |
| **Broadcast / Diffusion Répartie** | **TP4** | Mécanisme de broadcast par salon : chaque message texte/photo/fichier est relayé à tous les membres connectés au même code. |
| **Publish-Subscribe / Topics** | **TP7** | Modèle Pub-Sub calqué sur JMS : chaque code de salon agit comme un topic isolé avec routage des événements. |
| **Contrôle d'Intégrité SHA-256** | TP Avancé | Vérification cryptographique de l'empreinte SHA-256 de chaque photo et fichier transmis. |

---

## 3. Déploiement en Ligne (Serveur Public & Clients Distants)

L'application est prête à être hébergée sur un vrai serveur accessible depuis Internet :

### A. Déploiement du Backend Java (VPS ou Docker)
1. **Via Docker** :
   ```bash
   cd projet/backend
   docker build -t chat-backend .
   docker run -d -p 8887:8887 -e PORT=8887 -v chat-data:/app/storage/uploads chat-backend
   ```
2. **Via PaaS Cloud (Render / Railway)** :
   - Déposez le code sur GitHub et liez le sous-dossier `projet/backend`.
   - Render/Railway détecte automatiquement le `Dockerfile` et démarre le serveur.
   - Vous obtenez une URL WebSocket sécurisée : `wss://votre-app.up.railway.app`.

### B. Déploiement du Frontend (Vercel / Netlify)
1. Déployez le sous-dossier `projet/frontend` sur Vercel ou Netlify.
2. Définissez les variables d'environnement dans le tableau de bord :
   - `VITE_SUPABASE_URL` = `https://zcfnwbaxmxrfbwdjsjde.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = `sb_secret_nhmnXfN4yCwPOg8B4U1L7g_svZE2Tms`
   - `VITE_WS_URL` = `wss://votre-app.up.railway.app` (ou votre IP/nom de domaine)

> Consultez le guide complet détaillé dans [DEPLOYMENT.md](file:///c:/Users/CDA%20EXPERTISE/Desktop/tp/tp-repartries/projet/DEPLOYMENT.md).

---

## 4. Lancement Local Rapide

### Terminal 1 : Backend Java
Double-cliquez sur `projet/run-backend.bat` ou exécutez :
```powershell
cd projet/backend
mvn clean package -DskipTests
java -jar target/projet-backend-1.0.0.jar 8887
```

### Terminal 2 : Frontend Vite.js
Double-cliquez sur `projet/run-frontend.bat` ou exécutez :
```powershell
cd projet/frontend
npm run dev
```
Ouvrez l'application sur `http://localhost:5173`. Ouvrez deux fenêtres ou testez depuis votre smartphone sur le même Wi-Fi en tapant l'adresse IP locale de votre machine.
