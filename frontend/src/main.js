/**
 * CryptoChat — Point d'entrée principal (Clean Architecture + AES-GCM + Supabase)
 *
 * Couches :
 *   Infrastructure : WebSocket (TP1-TCP), Supabase, Crypto (AES-GCM), Logger
 *   Application    : Cas d'utilisation (Send, Join, Auth, Attachment)
 *   Présentation   : DOM + événements + état réactif
 *
 * Concepts TP appliqués :
 *  - TP1 : Sockets TCP → WebSocket (flux bidirectionnel)
 *  - TP3 : Multiclient → plusieurs utilisateurs/onglets sur le serveur Java
 *  - TP4 : Broadcast/Multicast → notification USER_JOINED/USER_LEFT et diffusion aux salons
 *  - TP7 : Pub-Sub JMS → les salons sont des topics, chaque message est un événement
 */

import { env }                      from './core/config/env.js';
import { SessionCache, UserRoomsCache, RoomMessagesCache, filterPresenceSequence } from './core/session/SessionCache.js';
import { BrowserConsoleLogger }     from './infrastructure/logging/BrowserConsoleLogger.js';
import { WebSocketNetworkService }  from './infrastructure/network/WebSocketNetworkService.js';
import { UserRepository }           from './infrastructure/supabase/UserRepository.js';
import { SupabaseRealtimeService }  from './infrastructure/supabase/SupabaseRealtimeService.js';
import { MessageEncryptor }         from './infrastructure/crypto/MessageEncryptor.js';
import { SendMessageUseCase }       from './application/useCases/SendMessageUseCase.js';
import { SendAttachmentUseCase }    from './application/useCases/SendAttachmentUseCase.js';
import { JoinRoomUseCase }          from './application/useCases/JoinRoomUseCase.js';

// ============================================================
// INITIALISATION — Bannière de démarrage dans la console
// ============================================================
console.log(
  '%c🚀 [CryptoChat] Démarrage — Clean Architecture + AES-GCM + Supabase',
  'background: #0f172a; color: #38bdf8; font-weight: bold; font-size: 13px; padding: 5px 10px; border-radius: 6px;'
);
console.log('%cEnvironnement chargé :', 'color: #94a3b8; font-weight: bold;', {
  supabase: !!env.supabaseUrl,
  wsUrl: env.wsUrl,
  timestamp: new Date().toISOString()
});

// --- Services singleton ---
const networkService        = new WebSocketNetworkService();
const userRepository        = new UserRepository();
const realtimeService       = new SupabaseRealtimeService();
const sendMessageUseCase    = new SendMessageUseCase(networkService, userRepository);
const sendAttachmentUseCase = new SendAttachmentUseCase(networkService, userRepository);
const joinRoomUseCase       = new JoinRoomUseCase(networkService);

// ============================================================
// ÉTAT GLOBAL RÉACTIF
// ============================================================
const state = {
  currentUser: null,       // { id, username }
  activeRoomCode: null,    // Salon actuellement ouvert à l'écran
  rooms: {},               // { [code]: { code, members[], messages[], unread: 0 } }
  authMode: 'login'        // 'login' | 'register'
};

// ============================================================
// ANTI-DUPLICATION GLOBALE MULTI-CANAUX (REALTIME / POLLING / HISTORIQUE / WEBSOCKET)
// Double vérification :
//   1. Clé ID Supabase (si identique)
//   2. Empreinte expéditeur + contenu/texte + tranche temporelle (5s)
// Empêche toute duplication même si deux UUIDs distincts ont été créés dans la base.
// ============================================================
const _seenMessageKeys = new Map(); // roomCode → Set<string>

function _isDuplicateMessage(roomCode, { id, sender, text, content, fileName, timestamp }) {
  if (!roomCode) return false;
  if (!_seenMessageKeys.has(roomCode)) _seenMessageKeys.set(roomCode, new Set());
  const seen = _seenMessageKeys.get(roomCode);

  // 1. Détection par ID unique Supabase
  if (id && seen.has(`id:${id}`)) return true;

  const s = (sender || '').trim().toLowerCase();
  const fn = (fileName || '').trim().toLowerCase();
  const txt = (text || content || '').trim();
  const ts = timestamp || Date.now();

  // 2. Détection pour les photos et fichiers : même expéditeur + même nom de fichier (fenêtre de 120s)
  if (fn && s) {
    const fileBucket = Math.floor(ts / 30000);
    const fileKey = `f:${s}:${fn}`;
    if (seen.has(`${fileKey}:${fileBucket}`) ||
        seen.has(`${fileKey}:${fileBucket - 1}`) ||
        seen.has(`${fileKey}:${fileBucket + 1}`) ||
        seen.has(`${fileKey}:${fileBucket - 2}`) ||
        seen.has(`${fileKey}:${fileBucket + 2}`)) {
      return true;
    }
  }

  // 3. Détection par contenu texte (texte clair ou ciphertext) + expéditeur (fenêtre de 30s)
  if (txt && s) {
    const timeBucket = Math.floor(ts / 10000);
    const baseKey = `c:${s}:${txt}`;
    if (seen.has(`${baseKey}:${timeBucket}`) ||
        seen.has(`${baseKey}:${timeBucket - 1}`) ||
        seen.has(`${baseKey}:${timeBucket + 1}`) ||
        seen.has(`${baseKey}:${timeBucket - 2}`) ||
        seen.has(`${baseKey}:${timeBucket + 2}`)) {
      return true;
    }
  }

  return false;
}

function _registerMessage(roomCode, { id, sender, text, content, fileName, timestamp }) {
  if (!roomCode) return;
  if (!_seenMessageKeys.has(roomCode)) _seenMessageKeys.set(roomCode, new Set());
  const seen = _seenMessageKeys.get(roomCode);

  if (id) seen.add(`id:${id}`);

  const s = (sender || '').trim().toLowerCase();
  const fn = (fileName || '').trim().toLowerCase();
  const txt = (text || content || '').trim();
  const now = timestamp || Date.now();

  if (fn && s) {
    const fileBucket = Math.floor(now / 30000);
    seen.add(`f:${s}:${fn}:${fileBucket}`);
  }

  if (txt && s) {
    const timeBucket = Math.floor(now / 10000);
    seen.add(`c:${s}:${txt}:${timeBucket}`);
  }
}

/**
 * Vérifie si un message est déjà présent dans la liste des messages d'un salon.
 * Évite tout doublon entre affichage optimiste, WebSocket Java et Supabase Realtime.
 */
function isMessageAlreadyInRoom(room, msg) {
  if (!room || !room.messages || !room.messages.length) return false;
  const msgText = (msg.text || '').trim();
  const msgFileName = (msg.fileName || '').trim().toLowerCase();
  const msgSender = (msg.sender || '').trim().toLowerCase();
  const msgId = msg._id || msg.id || null;
  const msgTs = msg.timestamp || Date.now();

  return room.messages.some(m => {
    // 1. Même identifiant unique
    if (msgId && (m._id === msgId || m.id === msgId)) return true;

    // 2. Même photo ou fichier (même nom de fichier + même expéditeur dans un intervalle de 120s)
    if (msgFileName && m.fileName) {
      if (m.fileName.trim().toLowerCase() === msgFileName &&
          (m.sender || '').trim().toLowerCase() === msgSender &&
          Math.abs((m.timestamp || 0) - msgTs) < 120000) {
        return true;
      }
    }

    // 3. Même message texte (même texte + même expéditeur dans un intervalle de 30s)
    if (msgText && m.text && !msgFileName && !m.fileName) {
      if (m.text.trim() === msgText &&
          (m.sender || '').trim().toLowerCase() === msgSender &&
          Math.abs((m.timestamp || 0) - msgTs) < 30000) {
        return true;
      }
    }

    return false;
  });
}

function _resetSeenForRoom(roomCode) {
  _seenMessageKeys.delete(roomCode);
}

// Verrous de chargement — empêche plusieurs appels concurrents à
// loadRoomHistoryFromSupabase pour le même salon de créer des doublons.
const _loadingRooms = new Set(); // roomCode en cours de chargement

// ============================================================
// RÉFÉRENCES DOM
// ============================================================
// Auth
const authScreen           = document.getElementById('authScreen');
const authTitle            = document.getElementById('authTitle');
const authSubtitle         = document.getElementById('authSubtitle');
const authForm             = document.getElementById('authForm');
const authUsername         = document.getElementById('authUsername');
const authPassword         = document.getElementById('authPassword');
const authConfirmGroup     = document.getElementById('authConfirmGroup');
const authConfirmPwd       = document.getElementById('authConfirmPwd');
const authSubmitBtn        = document.getElementById('authSubmitBtn');
const authSwitchBtn        = document.getElementById('authSwitchBtn');
const authSwitchText       = document.getElementById('authSwitchText');
const authError            = document.getElementById('authError');

// Lobby (première connexion uniquement)
const lobbyScreen          = document.getElementById('lobbyScreen');
const lobbyWelcomeUser     = document.getElementById('lobbyWelcomeUser');
const tabGenerateCode      = document.getElementById('tabGenerateCode');
const tabEnterCode         = document.getElementById('tabEnterCode');
const generateForm         = document.getElementById('generateForm');
const enterForm            = document.getElementById('enterForm');
const generatedCodeDisplay = document.getElementById('generatedCodeDisplay');
const regenerateCodeBtn    = document.getElementById('regenerateCodeBtn');
const roomCodeInput        = document.getElementById('roomCodeInput');
const logoutLobbyBtn       = document.getElementById('logoutLobbyBtn');

// Chat principal
const chatScreen           = document.getElementById('chatScreen');
const mobileMenuToggleBtn  = document.getElementById('mobileMenuToggleBtn');
const chatSidebar          = document.getElementById('chatSidebar');
const mobileBackdrop       = document.getElementById('mobileBackdrop');
const currentRoomCodeEl    = document.getElementById('currentRoomCode');
const currentUsernameEl    = document.getElementById('currentUsername');
const myAvatarEl           = document.getElementById('myAvatar');
const memberCountText      = document.getElementById('memberCountText');
const copyRoomCodeBtn      = document.getElementById('copyRoomCodeBtn');
const leaveAppBtn          = document.getElementById('leaveAppBtn');
const roomsListEl          = document.getElementById('roomsList');
const roomCountBadge       = document.getElementById('roomCountBadge');
const userListEl           = document.getElementById('userList');
const openNewRoomModalBtn  = document.getElementById('openNewRoomModalBtn');
const headerAddRoomBtn     = document.getElementById('headerAddRoomBtn');
const messagesFeed         = document.getElementById('messagesFeed');
const sendMessageForm      = document.getElementById('sendMessageForm');
const messageInput         = document.getElementById('messageInput');
const attachPhotoBtn       = document.getElementById('attachPhotoBtn');
const photoInput           = document.getElementById('photoInput');
const attachFileBtn        = document.getElementById('attachFileBtn');
const fileInput            = document.getElementById('fileInput');
const uploadProgressContainer = document.getElementById('uploadProgressContainer');
const progressFileName     = document.getElementById('progressFileName');
const progressPercent      = document.getElementById('progressPercent');
const progressBarFill      = document.getElementById('progressBarFill');

// Modales
const newRoomModal         = document.getElementById('newRoomModal');
const closeNewRoomModalBtn = document.getElementById('closeNewRoomModalBtn');
const modalTabGen          = document.getElementById('modalTabGen');
const modalTabEnter        = document.getElementById('modalTabEnter');
const modalGenBox          = document.getElementById('modalGenBox');
const modalEnterBox        = document.getElementById('modalEnterBox');
const modalGenCodeDisplay  = document.getElementById('modalGenCodeDisplay');
const modalRegenBtn        = document.getElementById('modalRegenBtn');
const modalRoomCodeInput   = document.getElementById('modalRoomCodeInput');
const modalJoinForm        = document.getElementById('modalJoinForm');
const imageModal           = document.getElementById('imageModal');
const modalImagePreview    = document.getElementById('modalImagePreview');
const modalImageName       = document.getElementById('modalImageName');
const modalDownloadLink    = document.getElementById('modalDownloadLink');
const closeImageModalBtn   = document.getElementById('closeImageModalBtn');
const toastContainer       = document.getElementById('toastContainer');

// ============================================================
// 1. DÉMARRAGE — Auto-login ou affichage connexion
// ============================================================
(async function bootstrap() {
  const cached = SessionCache.load();
  if (cached && cached.username) {
    const initialUser = { id: cached.userId, username: cached.username };
    const sessionCheck = await userRepository.ensureValidSession(initialUser);
    if (!sessionCheck.valid) {
      SessionCache.clear();
      showAuth('login');
      showToast(sessionCheck.reason || 'Veuillez vous reconnecter pour synchroniser les messages.', 'warn');
      return;
    }
    state.currentUser = sessionCheck.user || initialUser;
    console.log(
      '%c✅ [SESSION] Session active restaurée',
      'background: #14532d; color: #86efac; font-weight: bold; padding: 2px 6px; border-radius: 3px;',
      { username: state.currentUser.username }
    );
    await handleUserEnterApp(state.currentUser);
  } else {
    showAuth('login');
  }
})();

/**
 * Gère l'accès à l'application :
 * - Utilisateur avec salons connus : Accès DIRECT au chat (aucun écran intermédiaire).
 * - Nouvel utilisateur sans salon : Affichage de l'accueil pour générer ou rejoindre son premier salon.
 */
async function handleUserEnterApp(user) {
  state.currentUser = user;

  // Récupérer tous les salons connus (localStorage local + Supabase distant)
  let allKnownRooms = await userRepository.getUserRoomCodes(user.id, user.username);

  // Filet de sécurité exhaustif : vérifier le cache local pour cet utilisateur
  if (!allKnownRooms || allKnownRooms.length === 0) {
    const fallbackRooms = UserRoomsCache.getRooms(user.username);
    const idRooms = UserRoomsCache.getRooms(user.id);
    allKnownRooms = Array.from(new Set([...fallbackRooms, ...idRooms]));
  }

  if (allKnownRooms.length > 0) {
    console.log(
      `%c🚀 [ACCÈS DIRECT] ${allKnownRooms.length} salon(s) détecté(s) pour ${user.username} :`,
      'background: #1e3a8a; color: #93c5fd; font-weight: bold; padding: 2px 6px; border-radius: 3px;',
      allKnownRooms
    );

    // Initialiser l'état réactif de chaque salon avec le cache local
    allKnownRooms.forEach(code => {
      const cleanCode = code.trim().toUpperCase();
      userRepository.saveUserRoom(user.id, user.username, cleanCode);
      const cachedMsgs = RoomMessagesCache.getMessages(cleanCode);
      state.rooms[cleanCode] = {
        code: cleanCode,
        members: [user.username],
        messages: cachedMsgs,
        unread: 0
      };
    });

    // Restaurer le dernier salon actif ou le premier de la liste
    const lastActive = localStorage.getItem(`chat_last_active_room_${user.username.toLowerCase()}`);
    state.activeRoomCode = (lastActive && allKnownRooms.includes(lastActive))
      ? lastActive
      : allKnownRooms[0].trim().toUpperCase();

    // Afficher directement le chat sans jamais passer par le lobby
    authScreen.classList.remove('active');
    lobbyScreen.classList.remove('active');
    chatScreen.classList.add('active');

    renderRoomsList();
    await renderActiveRoom();

    // Charger l'historique et s'abonner au temps réel pour tous les salons connus
    allKnownRooms.forEach(code => {
      const c = code.trim().toUpperCase();
      loadRoomHistoryFromSupabase(c);
      subscribeRoomRealtime(c);
    });

    // Connexion réseau WebSocket locale (si disponible)
    if (!networkService.isDisabled) {
      networkService.connect();
      const checkInterval = setInterval(() => {
        if (networkService.isConnected()) {
          clearInterval(checkInterval);
          allKnownRooms.forEach(code => {
            joinRoomUseCase.execute(code.trim().toUpperCase(), user.username);
          });
        }
      }, 100);
      setTimeout(() => clearInterval(checkInterval), 4000);
    }

  } else {
    // Nouveau compte sans aucun salon encore créé
    console.log(
      '%c👋 [NOUVEAU COMPTE] Aucun salon existant -> Affichage de l\'accueil pour générer un code',
      'background: #78350f; color: #fde68a; font-weight: bold; padding: 2px 6px; border-radius: 3px;'
    );
    showLobby();
  }
}

// ============================================================
// 2. AUTHENTIFICATION
// ============================================================
function showAuth(mode) {
  state.authMode = mode;
  authScreen.classList.add('active');
  lobbyScreen.classList.remove('active');
  chatScreen.classList.remove('active');
  authError.textContent = '';
  authUsername.value = '';
  authPassword.value = '';
  if (authConfirmPwd) authConfirmPwd.value = '';

  if (mode === 'login') {
    authTitle.textContent = 'Connexion';
    authSubtitle.textContent = 'Ravi de vous revoir ! Entrez vos identifiants.';
    authSubmitBtn.textContent = 'Se connecter';
    authSwitchText.innerHTML = `Pas encore de compte ? `;
    authSwitchBtn.textContent = 'Créer un compte';
    if (authConfirmGroup) authConfirmGroup.classList.add('hidden');
  } else {
    authTitle.textContent = 'Créer un compte';
    authSubtitle.textContent = 'Rejoignez la discussion en quelques secondes.';
    authSubmitBtn.textContent = "S'inscrire";
    authSwitchText.innerHTML = `Déjà un compte ? `;
    authSwitchBtn.textContent = 'Se connecter';
    if (authConfirmGroup) authConfirmGroup.classList.remove('hidden');
  }
}

authSwitchBtn.addEventListener('click', () => {
  showAuth(state.authMode === 'login' ? 'register' : 'login');
});

authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = authUsername.value.trim();
  const password = authPassword.value;
  authError.textContent = '';
  authSubmitBtn.disabled = true;
  authSubmitBtn.textContent = '⏳ Chargement...';

  let result;
  if (state.authMode === 'register') {
    const confirm = authConfirmPwd ? authConfirmPwd.value : password;
    if (password !== confirm) {
      authError.textContent = 'Les mots de passe ne correspondent pas.';
      authSubmitBtn.disabled = false;
      authSubmitBtn.textContent = "S'inscrire";
      return;
    }
    result = await userRepository.register(username, password);
  } else {
    result = await userRepository.login(username, password);
  }

  authSubmitBtn.disabled = false;
  authSubmitBtn.textContent = state.authMode === 'login' ? 'Se connecter' : "S'inscrire";

  if (!result.success) {
    authError.textContent = result.error || 'Erreur de connexion.';
    return;
  }

  // Connexion validée
  state.currentUser = result.user;
  SessionCache.save(result.user.id, result.user.username, result.user.sessionToken || result.user.id);

  console.log(
    `%c🔑 [AUTH] ${state.authMode === 'register' ? 'Inscription' : 'Connexion'} réussie : ${result.user.username}`,
    'background: #064e3b; color: #6ee7b7; font-weight: bold; padding: 2px 6px; border-radius: 3px;'
  );

  showToast(`Bienvenue, ${result.user.username} !`, 'success');
  await handleUserEnterApp(result.user);
});

// ============================================================
// 3. LOBBY (CHOIX DU PREMIER SALON)
// ============================================================
function showLobby() {
  authScreen.classList.remove('active');
  chatScreen.classList.remove('active');
  lobbyScreen.classList.add('active');
  if (lobbyWelcomeUser && state.currentUser) {
    lobbyWelcomeUser.textContent = state.currentUser.username;
  }
  refreshCodePreviews();
}

/**
 * Génère un code de salon composé de 6 chiffres séparés par un tiret (ex: 856-875).
 */
function generateCleanRoomCode() {
  const p1 = Math.floor(100 + Math.random() * 900);
  const p2 = Math.floor(100 + Math.random() * 900);
  return `${p1}-${p2}`;
}

function refreshCodePreviews() {
  const newCode = generateCleanRoomCode();
  if (generatedCodeDisplay) generatedCodeDisplay.textContent = newCode;
  if (modalGenCodeDisplay) modalGenCodeDisplay.textContent = newCode;
}

if (regenerateCodeBtn) regenerateCodeBtn.addEventListener('click', refreshCodePreviews);
if (modalRegenBtn)     modalRegenBtn.addEventListener('click', refreshCodePreviews);

tabGenerateCode.addEventListener('click', () => {
  tabGenerateCode.classList.add('active');
  tabEnterCode.classList.remove('active');
  generateForm.classList.add('active');
  enterForm.classList.remove('active');
});
tabEnterCode.addEventListener('click', () => {
  tabEnterCode.classList.add('active');
  tabGenerateCode.classList.remove('active');
  enterForm.classList.add('active');
  generateForm.classList.remove('active');
});

generateForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const roomCode = generatedCodeDisplay.textContent.trim().toUpperCase();
  startJoinRoom(roomCode);
});

enterForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const roomCode = roomCodeInput.value.trim().toUpperCase();
  if (!roomCode) { showToast('Entrez un code de salon.', 'warn'); return; }
  startJoinRoom(roomCode);
});

// Auto-formatage des codes à 6 chiffres (ex: 856875 -> 856-875)
function attachCodeAutoFormatter(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('input', (e) => {
    let val = e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    const digitsOnly = val.replace(/[^0-9]/g, '');
    if (digitsOnly.length === 6 && !val.includes('-')) {
      val = digitsOnly.slice(0, 3) + '-' + digitsOnly.slice(3);
    }
    e.target.value = val;
  });
}
attachCodeAutoFormatter(roomCodeInput);
attachCodeAutoFormatter(modalRoomCodeInput);

if (logoutLobbyBtn) {
  logoutLobbyBtn.addEventListener('click', async () => {
    const confirmed = await showConfirmDialog({
      title: 'Changer de compte',
      message: 'Voulez-vous vous déconnecter pour changer d\'utilisateur ?',
      confirmText: 'Déconnexion',
      cancelText: 'Annuler',
      isDestructive: false,
      icon: '👋'
    });
    if (confirmed) {
      await userRepository.logout();
      SessionCache.clear();
      state.currentUser = null;
      showAuth('login');
    }
  });
}

// ============================================================
// 4. CONNEXION ET ENTRÉE DANS UN SALON
// ============================================================

/**
 * Détermine l'état de présence actuel d'un utilisateur dans un salon :
 *  - 'IN'  : l'utilisateur a rejoint et est actuellement présent
 *  - 'OUT' : l'utilisateur a quitté le salon ou n'y est pas encore entré
 */
function getUserPresenceState(roomCode, username) {
  if (!roomCode || !username) return 'OUT';
  const code = roomCode.trim().toUpperCase();
  const room = state.rooms[code];
  if (!room || !room.messages) return 'OUT';
  const cleanUser = username.trim().toLowerCase();
  for (let i = room.messages.length - 1; i >= 0; i--) {
    const m = room.messages[i];
    if (m) {
      let sender = (m.sender || m.senderUsername || m.sender_username || '').trim().toLowerCase();
      if (!sender || sender === 'système' || sender === 'systeme' || sender === 'participant') {
        const text = m.text || m.content || '';
        const match = text.match(/^([^\s]+)\s+a\s+(rejoint|quitté)\s+la\s+discussion/i);
        if (match) sender = match[1].trim().toLowerCase();
      }
      if (sender === cleanUser) {
        if (m.type === 'USER_JOINED') return 'IN';
        if (m.type === 'USER_LEFT') return 'OUT';
      }
    }
  }
  return 'OUT';
}

function recordSystemEvent(roomCode, eventPacket) {
  const code = (roomCode || '').trim().toUpperCase();
  if (!code || !eventPacket || !eventPacket.sender) return;

  if (!state.rooms[code]) {
    const cached = RoomMessagesCache.getMessages(code);
    state.rooms[code] = {
      code,
      members: [state.currentUser ? state.currentUser.username : 'Moi'],
      messages: cached,
      unread: 0
    };
  }

  // RÈGLE STRICTE D'ALTERNANCE :
  // - "rejoindre seulement s'il a déjà quitté" (état précédent 'OUT')
  // - "quitter seulement s'il a déjà rejoint" (état précédent 'IN')
  // - Impossible d'avoir deux JOIN consécutifs ou deux LEAVE consécutifs pour la même personne
  const currentState = getUserPresenceState(code, eventPacket.sender);
  if (eventPacket.type === 'USER_JOINED' && currentState === 'IN') {
    return; // Déjà dans la discussion : doublon rejeté
  }
  if (eventPacket.type === 'USER_LEFT' && currentState === 'OUT') {
    return; // Déjà sorti : doublon rejeté
  }

  // Éviter les doublons stricts récents
  const msgs = state.rooms[code].messages;
  const isDuplicate = msgs.some(m =>
    m.type === eventPacket.type &&
    m.sender === eventPacket.sender &&
    m.text === eventPacket.text &&
    Math.abs((m.timestamp || 0) - (eventPacket.timestamp || 0)) < 4000
  );

  if (!isDuplicate) {
    state.rooms[code].messages.push(eventPacket);
    // Filtrage et assainissement de la séquence de présence
    state.rooms[code].messages = filterPresenceSequence(state.rooms[code].messages);
    RoomMessagesCache.saveMessage(code, eventPacket);

    // Sauvegarde persistante dans Supabase
    if (userRepository) {
      userRepository.saveMessage({
        roomCode: code,
        senderUsername: eventPacket.sender,
        content: eventPacket.text,
        type: eventPacket.type
      });
    }

    if (state.activeRoomCode === code) {
      appendSystemNotification(eventPacket.text, eventPacket.type, eventPacket.timestamp);
    }
  }
}

function startJoinRoom(roomCode) {
  if (!state.currentUser) { showAuth('login'); return; }
  let cleanCode = roomCode.trim().toUpperCase();
  // Standardisation automatique des codes à 6 chiffres : 856875 -> 856-875
  if (/^\d{6}$/.test(cleanCode)) {
    cleanCode = cleanCode.slice(0, 3) + '-' + cleanCode.slice(3);
  }

  // Enregistrer immédiatement l'association dans le cache local et Supabase
  userRepository.saveUserRoom(state.currentUser.id, state.currentUser.username, cleanCode);
  try {
    localStorage.setItem(`chat_last_active_room_${state.currentUser.username.toLowerCase()}`, cleanCode);
  } catch (_) {}

  // Initialiser la structure du salon si pas encore en mémoire
  if (!state.rooms[cleanCode]) {
    const cached = RoomMessagesCache.getMessages(cleanCode);
    state.rooms[cleanCode] = {
      code: cleanCode,
      members: [state.currentUser.username],
      messages: cached,
      unread: 0
    };
  }

  state.activeRoomCode = cleanCode;

  // Affichage immédiat de l'écran de chat
  lobbyScreen.classList.remove('active');
  authScreen.classList.remove('active');
  chatScreen.classList.add('active');
  newRoomModal.classList.remove('active');

  renderRoomsList();
  renderActiveRoom();

  // Enregistrer immédiatement l'association dans le cloud et le cache
  if (state.currentUser) {
    userRepository.saveUserRoom(state.currentUser.id, state.currentUser.username, cleanCode);
    recordSystemEvent(cleanCode, {
      type: 'USER_JOINED',
      roomCode: cleanCode,
      sender: state.currentUser.username,
      text: `${state.currentUser.username} a rejoint la discussion.`,
      timestamp: Date.now()
    });
  }

  // Charger immédiatement l'historique et s'abonner au temps réel
  loadRoomHistoryFromSupabase(cleanCode);
  subscribeRoomRealtime(cleanCode);

  // Connexion WebSocket locale (si disponible)
  if (!networkService.isDisabled) {
    networkService.connect();
    const checkInterval = setInterval(() => {
      if (networkService.isConnected()) {
        clearInterval(checkInterval);
        joinRoomUseCase.execute(cleanCode, state.currentUser.username);
      }
    }, 100);
    setTimeout(() => clearInterval(checkInterval), 3000);
  }
}

// ============================================================
// 5. TRAITEMENT DES MESSAGES ENTRANTS DU RÉSEAU
// ============================================================
networkService.onMessage(async (packet) => {
  // Journalisation systématique en console pour tout message réseau
  console.log(
    `%c📡 [RÉSEAU] Paquet reçu : type=${packet.type} salon=${packet.roomCode || 'N/A'}`,
    'color: #64748b; font-size: 11px;',
    packet
  );

  switch (packet.type) {

    case 'JOIN_SUCCESS': {
      const code = (packet.roomCode || '').trim().toUpperCase();
      if (!code) break;

      // Synchroniser le sel aléatoire du salon avec Supabase (priorité au sel cloud s'il existe déjà)
      if (packet.salt) {
        const syncedSalt = await userRepository.ensureRoomSalt(code, packet.salt);
        console.log(
          `%c🔐 [E2EE] Sel cryptographique synchronisé pour ${code} : ${syncedSalt || packet.salt}`,
          'color: #10b981; font-size: 11px; font-weight: bold;'
        );
      } else {
        await userRepository.ensureRoomSalt(code, MessageEncryptor.getRoomSalt(code));
      }

      if (state.currentUser) {
        userRepository.saveUserRoom(state.currentUser.id, state.currentUser.username, code);
      }

      if (!state.rooms[code]) {
        const cached = RoomMessagesCache.getMessages(code);
        state.rooms[code] = { code, members: packet.userList || [], messages: cached, unread: 0 };
      } else {
        state.rooms[code].members = packet.userList || state.rooms[code].members;
      }

      if (!state.activeRoomCode) state.activeRoomCode = code;

      lobbyScreen.classList.remove('active');
      chatScreen.classList.add('active');
      newRoomModal.classList.remove('active');

      BrowserConsoleLogger.logRoomEvent(code, '✅ Connecté au salon', { participants: packet.userList });

      // Enregistrer l'événement "rejoindre la discussion" pour l'utilisateur connecté dans Supabase et cache
      // (Le filtre d'alternance strict getUserPresenceState évite tout doublon si l'état était déjà 'IN')
      if (state.currentUser) {
        recordSystemEvent(code, {
          type: 'USER_JOINED',
          roomCode: code,
          sender: state.currentUser.username,
          text: `${state.currentUser.username} a rejoint la discussion.`,
          timestamp: Date.now()
        });
      }

      // Charger l'historique Supabase pour ce salon
      loadRoomHistoryFromSupabase(code);

      // S'abonner aux nouveaux messages en temps réel via Supabase Realtime
      subscribeRoomRealtime(code);

      renderRoomsList();
      await renderActiveRoom();
      break;
    }

    case 'USER_JOINED': {
      const code = (packet.roomCode || '').trim().toUpperCase();
      if (packet.salt) {
        await userRepository.ensureRoomSalt(code, packet.salt);
      }
      if (state.rooms[code]) {
        state.rooms[code].members = packet.userList || state.rooms[code].members;
        if (state.activeRoomCode === code) {
          renderMembersList(state.rooms[code].members);
        }
      }
      const joinText = `${packet.sender} a rejoint la discussion.`;
      recordSystemEvent(code, {
        type: 'USER_JOINED',
        roomCode: code,
        sender: packet.sender,
        text: joinText,
        timestamp: packet.timestamp || Date.now()
      });
      BrowserConsoleLogger.logRoomEvent(code, `👋 ${packet.sender} est en ligne`);
      showToast(`${packet.sender} a rejoint le salon`, 'info');
      break;
    }

    case 'USER_LEFT': {
      const code = (packet.roomCode || '').trim().toUpperCase();
      if (state.rooms[code]) {
        state.rooms[code].members = packet.userList || state.rooms[code].members;
        if (state.activeRoomCode === code) {
          renderMembersList(state.rooms[code].members);
        }
      }
      const leaveText = `${packet.sender} a quitté la discussion.`;
      recordSystemEvent(code, {
        type: 'USER_LEFT',
        roomCode: code,
        sender: packet.sender,
        text: leaveText,
        timestamp: packet.timestamp || Date.now()
      });
      BrowserConsoleLogger.logRoomEvent(code, `🚪 ${packet.sender} s'est déconnecté`);
      showToast(`${packet.sender} a quitté le salon`, 'warn');
      break;
    }

    case 'CHAT_MESSAGE': {
      const code = (packet.roomCode || '').trim().toUpperCase();
      const isMe = isMyMessage(packet.sender);

      // Déchiffrement automatique si le message est chiffré
      let displayText = packet.text || '';
      if (packet.encrypted || MessageEncryptor.looksEncrypted(displayText)) {
        try {
          displayText = await MessageEncryptor.decrypt(displayText, code);
        } catch (_) {}
      }
      const displayPacket = { ...packet, text: displayText };

      // Log console DevTools
      if (!isMe) {
        BrowserConsoleLogger.logMessageReceived(code, packet.sender, displayText, displayPacket);
      }

      // Sauvegarde dans le cache local
      RoomMessagesCache.saveMessage(code, displayPacket);

      if (state.rooms[code]) {
        // Détection de doublons (déjà présent en mémoire ou déjà vu)
        if (isMessageAlreadyInRoom(state.rooms[code], displayPacket)) {
          break;
        }

        const dedup = {
          id: packet._id || null,
          sender: packet.sender,
          text: displayText,
          timestamp: packet.timestamp || Date.now()
        };
        if (_isDuplicateMessage(code, dedup)) break;
        _registerMessage(code, dedup);

        state.rooms[code].messages.push(displayPacket);
        if (state.activeRoomCode === code) {
          appendChatMessage(displayPacket);
        } else {
          state.rooms[code].unread = (state.rooms[code].unread || 0) + 1;
          renderRoomsList();
          showToast(`Nouveau message de ${packet.sender}`, 'info');
        }
      }
      break;
    }

    case 'PHOTO_MESSAGE':
    case 'FILE_MESSAGE': {
      const code = (packet.roomCode || '').trim().toUpperCase();
      const isMe = isMyMessage(packet.sender);
      const isPhoto = packet.type === 'PHOTO_MESSAGE';
      const sizeFormatted = formatBytes(packet.fileSize || 0);

      if (!isMe) {
        BrowserConsoleLogger.logAttachmentReceived(code, packet.sender, packet.fileName, sizeFormatted, isPhoto, packet);
      }

      RoomMessagesCache.saveMessage(code, packet);

      if (state.rooms[code]) {
        // Détection de doublons (déjà présent en mémoire ou déjà vu)
        if (isMessageAlreadyInRoom(state.rooms[code], packet)) {
          break;
        }

        const dedup = {
          id: packet._id || null,
          sender: packet.sender,
          fileName: packet.fileName || null,
          timestamp: packet.timestamp || Date.now()
        };
        if (_isDuplicateMessage(code, dedup)) break;
        _registerMessage(code, dedup);

        state.rooms[code].messages.push(packet);
        if (state.activeRoomCode === code) {
          if (isPhoto) appendPhotoMessage(packet);
          else appendFileMessage(packet);
        } else {
          state.rooms[code].unread = (state.rooms[code].unread || 0) + 1;
          renderRoomsList();
          showToast(`${packet.sender} a partagé ${isPhoto ? 'une photo' : 'un fichier'}`, 'info');
        }
      }
      break;
    }

    case 'ERROR': {
      console.error('%c⚠️ [ERREUR SERVEUR]', 'color: #f87171; font-weight: bold;', packet.text);
      showToast(packet.text || 'Erreur reçue', 'error');
      break;
    }

    case 'SYSTEM_LOG': {
      console.log('%c🖥️ [SERVEUR]', 'color: #94a3b8;', packet.text);
      break;
    }
  }
});

// ============================================================
// 6. CHARGEMENT DE L'HISTORIQUE SUPABASE D'UN SALON
// ============================================================
async function loadRoomHistoryFromSupabase(roomCode) {
  if (!roomCode) return;
  const cleanCode = roomCode.trim().toUpperCase();

  // Verrou : évite les appels concurrents (login / switch salon / polling)
  if (_loadingRooms.has(cleanCode)) return;
  _loadingRooms.add(cleanCode);

  try {
    await userRepository.ensureRoomSalt(cleanCode, MessageEncryptor.getRoomSalt(cleanCode));
    const history = await userRepository.loadRoomHistory(cleanCode);
    if (!history || history.length === 0) return;

    if (!state.rooms[cleanCode]) {
      state.rooms[cleanCode] = {
        code: cleanCode,
        members: [state.currentUser ? state.currentUser.username : 'Moi'],
        messages: [],
        unread: 0
      };
    }

    const newMessages = [];

    for (const row of history) {
      if (!row.content && !row.text && !row.data) continue;
      const rowTimestamp = row.timestamp || new Date(row.created_at || Date.now()).getTime();
      const senderName = row.sender_username || row.sender || 'Participant';

      const isJoin = row.type === 'USER_JOINED';
      const isLeave = row.type === 'USER_LEFT';
      const mediaContent = row.data || row.content || '';
      const isPhoto = row.type === 'PHOTO_MESSAGE' || (typeof mediaContent === 'string' && mediaContent.startsWith('data:image/'));
      const isFile = row.type === 'FILE_MESSAGE' || (!isPhoto && !isJoin && !isLeave && typeof mediaContent === 'string' && mediaContent.startsWith('data:'));

      let displayText = row.text || row.content || '';
      if (!isJoin && !isLeave && !isPhoto && !isFile) {
        if (row.text && !MessageEncryptor.looksEncrypted(row.text)) {
          displayText = row.text;
        } else if (MessageEncryptor.looksEncrypted(row.content)) {
          try {
            const dec = await MessageEncryptor.decrypt(row.content, cleanCode);
            if (dec && !MessageEncryptor.looksEncrypted(dec)) {
              displayText = dec;
            }
          } catch (_) {}
        }
      }

      // ── ANTI-DOUBLON GLOBAL MULTI-CANAUX ─────────────────────────
      const dedupCheck = {
        id: row.id || null,
        sender: senderName,
        text: isPhoto || isFile ? null : displayText,
        content: isPhoto || isFile ? null : (row.content || null),
        fileName: row.file_name || row.fileName || null,
        timestamp: rowTimestamp
      };
      if (_isDuplicateMessage(cleanCode, dedupCheck)) continue;
      _registerMessage(cleanCode, dedupCheck);
      // ─────────────────────────────────────────────────────────────

      let packet;
      if (isJoin || isLeave) {
        const defaultText = isJoin
          ? `${senderName} a rejoint la discussion.`
          : `${senderName} a quitté la discussion.`;
        packet = {
          type: row.type,
          roomCode: cleanCode,
          sender: senderName,
          text: displayText || defaultText,
          timestamp: rowTimestamp,
          fromHistory: true,
          _id: row.id || null
        };
      } else if (isPhoto) {
        packet = {
          type: 'PHOTO_MESSAGE',
          roomCode: cleanCode,
          sender: senderName,
          fileName: row.file_name || row.fileName || 'photo.jpg',
          fileSize: row.file_size || row.fileSize || 0,
          fileType: row.file_type || row.fileType || 'image/jpeg',
          data: mediaContent,
          timestamp: rowTimestamp,
          fromHistory: true,
          _id: row.id || null
        };
      } else if (isFile) {
        packet = {
          type: 'FILE_MESSAGE',
          roomCode: cleanCode,
          sender: senderName,
          fileName: row.file_name || row.fileName || 'fichier.bin',
          fileSize: row.file_size || row.fileSize || 0,
          fileType: row.file_type || row.fileType || 'application/octet-stream',
          data: mediaContent,
          timestamp: rowTimestamp,
          fromHistory: true,
          _id: row.id || null
        };
      } else {
        packet = {
          type: 'CHAT_MESSAGE',
          roomCode: cleanCode,
          sender: senderName,
          text: displayText,
          timestamp: rowTimestamp,
          fromHistory: true,
          _id: row.id || null
        };
      }

      if (isMessageAlreadyInRoom(state.rooms[cleanCode], packet)) {
        continue;
      }

      newMessages.push(packet);
      RoomMessagesCache.saveMessage(cleanCode, packet);
    }

    if (newMessages.length > 0) {
      const currentMessages = state.rooms[cleanCode].messages || [];
      const merged = [...currentMessages];
      for (const msg of newMessages) {
        if (!isMessageAlreadyInRoom({ messages: merged }, msg)) {
          merged.push(msg);
        }
      }
      merged.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      state.rooms[cleanCode].messages = filterPresenceSequence(merged);

      if (state.activeRoomCode === cleanCode) {
        await renderActiveRoom();
      }

      console.log(
        `%c📚 [HISTORIQUE] ${newMessages.length} message(s) synchronisé(s) pour ${cleanCode}`,
        'background: #1e1b4b; color: #a5b4fc; font-weight: bold; padding: 2px 6px; border-radius: 3px;'
      );
    }
  } finally {
    _loadingRooms.delete(cleanCode);
  }
}

// ============================================================
// 7. ENVOI DES MESSAGES TEXTE
// ============================================================
sendMessageForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = messageInput.value.trim();
  if (!text || !state.activeRoomCode || !state.currentUser) return;
  messageInput.value = '';

  const packet = await sendMessageUseCase.execute(
    state.activeRoomCode,
    state.currentUser.username,
    text,
    state.currentUser.id
  );

  // Rendu optimiste immédiat : affichage direct pour l'expéditeur sans attendre de rafraîchissement
  if (packet) {
    const code = state.activeRoomCode;
    if (state.rooms[code]) {
      const dedup = {
        id: packet._id || null,
        sender: packet.sender,
        text: packet.text,
        timestamp: packet.timestamp
      };
      if (!_isDuplicateMessage(code, dedup)) {
        _registerMessage(code, dedup);
        state.rooms[code].messages.push(packet);
        appendChatMessage(packet);
      }
    }
  }
});

// ============================================================
// 8. ENVOI PHOTO ET FICHIER
// ============================================================
attachPhotoBtn.addEventListener('click', () => photoInput.click());
photoInput.addEventListener('change', async (e) => {
  if (e.target.files.length > 0 && state.activeRoomCode && state.currentUser) {
    showProgressBar(true, 'Préparation de la photo...');
    try {
      const packet = await sendAttachmentUseCase.execute(
        state.activeRoomCode,
        state.currentUser.username,
        e.target.files[0],
        true,
        (percent, status) => updateProgressBar(percent, status),
        state.currentUser.id
      );
      // Rendu optimiste immédiat pour la photo
      if (packet) {
        const code = state.activeRoomCode;
        if (state.rooms[code]) {
          const dedup = {
            id: packet._id || null,
            sender: packet.sender,
            fileName: packet.fileName || null,
            timestamp: packet.timestamp
          };
          if (!_isDuplicateMessage(code, dedup)) {
            _registerMessage(code, dedup);
            state.rooms[code].messages.push(packet);
            appendPhotoMessage(packet);
          }
        }
      }
    } catch (err) {
      showToast(err.message || "Erreur lors de l'envoi de la photo", 'error');
    } finally {
      setTimeout(() => showProgressBar(false), 500);
      e.target.value = '';
    }
  }
});

attachFileBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async (e) => {
  if (e.target.files.length > 0 && state.activeRoomCode && state.currentUser) {
    showProgressBar(true, 'Préparation du fichier...');
    try {
      const packet = await sendAttachmentUseCase.execute(
        state.activeRoomCode,
        state.currentUser.username,
        e.target.files[0],
        false,
        (percent, status) => updateProgressBar(percent, status),
        state.currentUser.id
      );
      // Rendu optimiste immédiat pour le fichier
      if (packet) {
        const code = state.activeRoomCode;
        if (state.rooms[code]) {
          const dedup = {
            id: packet._id || null,
            sender: packet.sender,
            fileName: packet.fileName || null,
            timestamp: packet.timestamp
          };
          if (!_isDuplicateMessage(code, dedup)) {
            _registerMessage(code, dedup);
            state.rooms[code].messages.push(packet);
            appendFileMessage(packet);
          }
        }
      }
    } catch (err) {
      showToast(err.message || "Erreur lors de l'envoi du fichier", 'error');
    } finally {
      setTimeout(() => showProgressBar(false), 500);
      e.target.value = '';
    }
  }
});

// ============================================================
// 9. MULTI-SALONS — GESTION ET RENDU
// ============================================================
function renderRoomsList() {
  const codes = Object.keys(state.rooms);
  roomCountBadge.textContent = codes.length;
  roomsListEl.innerHTML = '';
  codes.forEach(code => {
    const room = state.rooms[code];
    const isActive = code === state.activeRoomCode;
    const li = document.createElement('li');
    li.className = `room-item ${isActive ? 'active' : ''}`;
    li.innerHTML = `
      <span class="room-item-name">${escapeHtml(code)}</span>
      <div style="display:flex;align-items:center;gap:6px;">
        ${room.unread > 0 ? `<span class="counter-badge" style="background:#ef4444;color:#fff;">${room.unread}</span>` : ''}
        <button class="btn-room-del" title="Fermer ce salon">✕</button>
      </div>
    `;
    li.addEventListener('click', (e) => {
      if (e.target.classList.contains('btn-room-del')) return;
      switchActiveRoom(code);
      setMobileMenu(false);
    });
    li.querySelector('.btn-room-del').addEventListener('click', async (e) => {
      e.stopPropagation();
      const confirmed = await showConfirmDialog({
        title: `Quitter le salon ${code} ?`,
        message: `Voulez-vous vraiment quitter définitivement le salon ${code} ? Vous pourrez le rejoindre à nouveau avec son code d'invitation.`,
        confirmText: 'Quitter',
        cancelText: 'Annuler',
        isDestructive: true,
        icon: '🚪'
      });
      if (confirmed) await closeRoom(code);
    });
    roomsListEl.appendChild(li);
  });
}

async function switchActiveRoom(code) {
  if (!state.rooms[code]) return;
  state.activeRoomCode = code;
  state.rooms[code].unread = 0;
  renderRoomsList();
  await renderActiveRoom();
  // Rafraîchir l'historique Supabase pour ce salon
  loadRoomHistoryFromSupabase(code);
}

async function renderActiveRoom() {
  const room = state.rooms[state.activeRoomCode];
  if (!room) return;

  // Déduplication stricte de tous les messages en mémoire (nettoie tout doublon résiduel)
  const uniqueMessages = [];
  for (const m of (room.messages || [])) {
    if (!isMessageAlreadyInRoom({ messages: uniqueMessages }, m)) {
      uniqueMessages.push(m);
    }
  }

  // Filtrage strict : garantir l'alternance JOIN -> LEAVE pour chaque utilisateur
  room.messages = filterPresenceSequence(uniqueMessages);

  currentRoomCodeEl.textContent = room.code;
  if (state.currentUser) {
    currentUsernameEl.textContent = state.currentUser.username;
    myAvatarEl.textContent = (state.currentUser.username.charAt(0) || 'U').toUpperCase();
  }

  renderMembersList(room.members);

  messagesFeed.innerHTML = `
    <div class="room-intro-card">
      <div class="intro-icon">💬</div>
      <h3>Salon actif : ${escapeHtml(room.code)}</h3>
      <p>Partagez le code <strong>${escapeHtml(room.code)}</strong> pour inviter d'autres participants.</p>
    </div>
  `;

  for (const packet of room.messages) {
    if (packet.type === 'CHAT_MESSAGE') {
      if (packet.text && (packet.encrypted || MessageEncryptor.looksEncrypted(packet.text))) {
        try {
          const dec = await MessageEncryptor.decrypt(packet.text, room.code);
          if (dec && !MessageEncryptor.looksEncrypted(dec)) {
            packet.text = dec;
          } else {
            packet.text = "🔒 Message sécurisé";
          }
        } catch (_) {
          packet.text = "🔒 Message sécurisé";
        }
      }
      appendChatMessage(packet);
    } else if (packet.type === 'PHOTO_MESSAGE') {
      appendPhotoMessage(packet);
    } else if (packet.type === 'FILE_MESSAGE') {
      appendFileMessage(packet);
    } else if (packet.type === 'USER_JOINED' || packet.type === 'USER_LEFT' || packet.type === 'SYSTEM_EVENT') {
      appendSystemNotification(packet.text, packet.type, packet.timestamp);
    }
  }

  scrollToBottom();
}

function renderMembersList(members) {
  const count = members.length;
  memberCountText.textContent = `${count} participant${count > 1 ? 's' : ''}`;
  userListEl.innerHTML = '';
  members.forEach(member => {
    const isMe = isMyMessage(member);
    const li = document.createElement('li');
    li.className = 'user-item';
    li.innerHTML = `
      <div class="user-avatar-sm">${(member.charAt(0) || 'U').toUpperCase()}</div>
      <span>${escapeHtml(member)}${isMe ? ' <em style="color:var(--text-muted);font-size:0.72rem;">(moi)</em>' : ''}</span>
    `;
    userListEl.appendChild(li);
  });
}

async function closeRoom(code) {
  const cleanCode = (code || '').trim().toUpperCase();
  if (state.currentUser) {
    const username = state.currentUser.username;
    const userId = state.currentUser.id;

    // 1. Envoyer LEAVE_ROOM via WebSocket si actif
    networkService.send({
      type: 'LEAVE_ROOM',
      roomCode: cleanCode,
      sender: username
    });

    // 2. Enregistrer l'événement "quitter la discussion"
    recordSystemEvent(cleanCode, {
      type: 'USER_LEFT',
      roomCode: cleanCode,
      sender: username,
      text: `${username} a quitté la discussion.`,
      timestamp: Date.now()
    });

    // 3. Supprimer DÉFINITIVEMENT le salon pour cet utilisateur (Local, Relais Cloud, Supabase)
    await userRepository.deleteUserRoom(userId, username, cleanCode);
  }

  // 4. Supprimer de l'état réactif
  delete state.rooms[cleanCode];

  // 5. Se désabonner du Realtime pour ce salon + nettoyer le Set anti-doublons
  realtimeService.unsubscribeFromRoom(cleanCode);
  _resetSeenForRoom(cleanCode);

  showToast(`Salon ${cleanCode} quitté`, 'info');

  const remaining = Object.keys(state.rooms);
  if (remaining.length > 0) {
    await switchActiveRoom(remaining[0]);
  } else {
    returnToLobby();
  }
  renderRoomsList();
}

// ============================================================
// 10. AFFICHAGE DES BULLES DE DISCUSSION
// ============================================================
function appendChatMessage(packet) {
  const isMe = isMyMessage(packet.sender);
  const time = new Date(packet.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const isHistory = packet.fromHistory;

  let textToDisplay = packet.text || '';
  if (MessageEncryptor.looksEncrypted(textToDisplay)) {
    textToDisplay = "🔒 Message sécurisé";
  }

  const bubble = document.createElement('div');
  bubble.className = `message-bubble ${isMe ? 'outgoing' : 'incoming'}`;
  if (isHistory) bubble.classList.add('from-history');
  bubble.innerHTML = `
    <div class="message-meta">
      <span class="message-author">${escapeHtml(packet.sender)}</span>
      <span class="message-time">${isHistory ? '⏱ ' : ''}${time}</span>
    </div>
    <div class="message-body">${escapeHtml(textToDisplay)}</div>
  `;
  messagesFeed.appendChild(bubble);
  scrollToBottom();
}

function appendPhotoMessage(packet) {
  const isMe = isMyMessage(packet.sender);
  const time = new Date(packet.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const bubble = document.createElement('div');
  bubble.className = `message-bubble ${isMe ? 'outgoing' : 'incoming'}`;
  bubble.innerHTML = `
    <div class="message-meta">
      <span class="message-author">${escapeHtml(packet.sender)}</span>
      <span class="message-time">${time}</span>
    </div>
    <div class="photo-card">
      <img src="${packet.data}" alt="${escapeHtml(packet.fileName)}" class="photo-preview" />
      <div class="photo-footer"><span>${escapeHtml(packet.fileName)}</span></div>
    </div>
  `;
  bubble.querySelector('.photo-preview').addEventListener('click', () => {
    modalImagePreview.src = packet.data;
    modalImageName.textContent = packet.fileName;
    modalDownloadLink.href = packet.data;
    modalDownloadLink.download = packet.fileName;
    imageModal.classList.add('active');
  });
  messagesFeed.appendChild(bubble);
  scrollToBottom();
}

function appendFileMessage(packet) {
  const isMe = isMyMessage(packet.sender);
  const time = new Date(packet.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sizeFormatted = formatBytes(packet.fileSize || 0);
  let icon = '📄';
  const ext = (packet.fileName || '').split('.').pop().toLowerCase();
  if (['pdf'].includes(ext)) icon = '📕';
  else if (['zip', 'rar', '7z'].includes(ext)) icon = '📦';
  else if (['doc', 'docx'].includes(ext)) icon = '📝';

  let downloadHref = packet.data;
  if (downloadHref && !downloadHref.startsWith('data:')) {
    downloadHref = `data:${packet.fileType || 'application/octet-stream'};base64,${packet.data}`;
  }

  const bubble = document.createElement('div');
  bubble.className = `message-bubble ${isMe ? 'outgoing' : 'incoming'}`;
  bubble.innerHTML = `
    <div class="message-meta">
      <span class="message-author">${escapeHtml(packet.sender)}</span>
      <span class="message-time">${time}</span>
    </div>
    <div class="file-card">
      <div class="file-icon">${icon}</div>
      <div class="file-info">
        <span class="file-name">${escapeHtml(packet.fileName)}</span>
        <span class="file-size">${sizeFormatted}</span>
      </div>
      <a href="${downloadHref}" download="${escapeHtml(packet.fileName)}" class="btn-dl">Télécharger</a>
    </div>
  `;
  messagesFeed.appendChild(bubble);
  scrollToBottom();
}

function appendSystemNotification(text, type = 'info', timestamp = null) {
  const isJoin = type === 'USER_JOINED';
  const isLeave = type === 'USER_LEFT';
  const time = new Date(timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const icon = isJoin ? '👋' : (isLeave ? '🚪' : 'ℹ️');

  const div = document.createElement('div');
  div.className = `system-banner ${isJoin ? 'join' : (isLeave ? 'leave' : '')}`;
  div.innerHTML = `
    <span class="system-time">${time}</span>
    <span>${icon}</span>
    <span>${escapeHtml(text)}</span>
  `;
  messagesFeed.appendChild(div);
  scrollToBottom();
}

function scrollToBottom() {
  messagesFeed.scrollTop = messagesFeed.scrollHeight;
}

// ============================================================
// 11. MENU MOBILE
// ============================================================
const closeSidebarBtn = document.getElementById('closeSidebarBtn');

function setMobileMenu(open) {
  if (open) {
    chatSidebar.classList.add('open');
    mobileBackdrop.classList.add('active');
    document.body.classList.add('menu-open');
  } else {
    chatSidebar.classList.remove('open');
    mobileBackdrop.classList.remove('active');
    document.body.classList.remove('menu-open');
  }
}

if (mobileMenuToggleBtn) {
  mobileMenuToggleBtn.addEventListener('click', () => setMobileMenu(!chatSidebar.classList.contains('open')));
}
if (mobileBackdrop) {
  mobileBackdrop.addEventListener('click', () => setMobileMenu(false));
}
if (closeSidebarBtn) {
  closeSidebarBtn.addEventListener('click', () => setMobileMenu(false));
}

// ============================================================
// 12. MODALE D'AJOUT DE SALON (BOUTONS '+' EN EN-TÊTE ET SIDEBAR)
// ============================================================
function openNewRoomDialog() {
  refreshCodePreviews();
  newRoomModal.classList.add('active');
  setMobileMenu(false);
}

if (headerAddRoomBtn)    headerAddRoomBtn.addEventListener('click', openNewRoomDialog);
if (openNewRoomModalBtn) openNewRoomModalBtn.addEventListener('click', openNewRoomDialog);
if (closeNewRoomModalBtn) closeNewRoomModalBtn.addEventListener('click', () => newRoomModal.classList.remove('active'));

let modalMode = 'GENERATE';
modalTabGen.addEventListener('click', () => {
  modalTabGen.classList.add('active'); modalTabEnter.classList.remove('active');
  modalGenBox.classList.remove('hidden'); modalEnterBox.classList.add('hidden');
  modalMode = 'GENERATE';
});
modalTabEnter.addEventListener('click', () => {
  modalTabEnter.classList.add('active'); modalTabGen.classList.remove('active');
  modalEnterBox.classList.remove('hidden'); modalGenBox.classList.add('hidden');
  modalMode = 'ENTER';
});

modalJoinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = modalMode === 'GENERATE'
    ? modalGenCodeDisplay.textContent.trim().toUpperCase()
    : modalRoomCodeInput.value.trim().toUpperCase();
  if (!code) return;
  newRoomModal.classList.remove('active');
  startJoinRoom(code);
});

copyRoomCodeBtn.addEventListener('click', () => {
  if (state.activeRoomCode) {
    navigator.clipboard.writeText(state.activeRoomCode).then(() => {
      showToast(`Code copié : ${state.activeRoomCode}`, 'success');
    });
  }
});

// ============================================================
// 13. MODALE CONFIGURATION SUPABASE CLOUD
// ============================================================
const supabaseKeyBtn         = document.getElementById('supabaseKeyBtn');
const supabaseModal          = document.getElementById('supabaseModal');
const closeSupabaseModalBtn  = document.getElementById('closeSupabaseModalBtn');
const saveSupabaseKeyBtn     = document.getElementById('saveSupabaseKeyBtn');
const supabaseAnonKeyInput   = document.getElementById('supabaseAnonKeyInput');

if (supabaseKeyBtn) {
  supabaseKeyBtn.addEventListener('click', () => {
    const existing = localStorage.getItem('chat_supabase_anon_key') || (env.supabaseKey && !env.supabaseKey.startsWith('sb_secret_') ? env.supabaseKey : '');
    if (supabaseAnonKeyInput) supabaseAnonKeyInput.value = existing;
    if (supabaseModal) supabaseModal.classList.add('active');
  });
}
if (closeSupabaseModalBtn) {
  closeSupabaseModalBtn.addEventListener('click', () => supabaseModal.classList.remove('active'));
}
if (saveSupabaseKeyBtn) {
  saveSupabaseKeyBtn.addEventListener('click', () => {
    const val = supabaseAnonKeyInput.value.trim();
    if (!val) {
      showToast('Veuillez entrer une clé valide', 'warn');
      return;
    }
    if (val.startsWith('sb_secret_')) {
      showToast('Attention : vous avez collé une clé secrète. Utilisez la clé "anon" (eyJ...)', 'error');
      return;
    }
    localStorage.setItem('chat_supabase_anon_key', val);
    showToast('Clé enregistrée ! Synchronisation activée...', 'success');
    setTimeout(() => window.location.reload(), 600);
  });
}

leaveAppBtn.addEventListener('click', async () => {
  const confirmed = await showConfirmDialog({
    title: 'Déconnexion',
    message: 'Voulez-vous vraiment vous déconnecter de CryptoChat ? Vos salons resteront mémorisés pour votre prochaine visite.',
    confirmText: 'Se déconnecter',
    cancelText: 'Rester connecté',
    isDestructive: true,
    icon: '🔒'
  });
  if (confirmed) {
    if (state.currentUser) {
      const username = state.currentUser.username;
      const codes = Object.keys(state.rooms);
      codes.forEach(code => {
        networkService.send({
          type: 'LEAVE_ROOM',
          roomCode: code,
          sender: username
        });
        recordSystemEvent(code, {
          type: 'USER_LEFT',
          roomCode: code,
          sender: username,
          text: `${username} a quitté la discussion.`,
          timestamp: Date.now()
        });
      });
    }
    networkService.close();
    realtimeService.destroy(); // Fermer tous les canaux Supabase Realtime
    await userRepository.logout();
    SessionCache.clear();
    state.currentUser = null;
    state.rooms = {};
    state.activeRoomCode = null;
    showAuth('login');
  }
});

// ============================================================
// 13. BOÎTE DE DIALOGUE DE CONFIRMATION MODERNE STYLE APPLE
// ============================================================
/**
 * Affiche une boîte de dialogue de confirmation moderne style Apple (Glassmorphism)
 * Remplace window.confirm() avec animation dynamique et gestion tactile native.
 * @param {Object} options
 * @param {string} options.title - Titre du dialogue
 * @param {string} options.message - Message explicatif
 * @param {string} [options.confirmText='Confirmer'] - Texte du bouton d'action
 * @param {string} [options.cancelText='Annuler'] - Texte du bouton d'annulation
 * @param {boolean} [options.isDestructive=false] - Si true, style bouton rouge vif
 * @param {string} [options.icon='⚠️'] - Icône ou emoji d'en-tête
 * @returns {Promise<boolean>}
 */
function showConfirmDialog({
  title = 'Confirmation',
  message = 'Voulez-vous continuer ?',
  confirmText = 'Confirmer',
  cancelText = 'Annuler',
  isDestructive = false,
  icon = '⚠️'
} = {}) {
  return new Promise((resolve) => {
    let modal = document.getElementById('confirmDialogModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'confirmDialogModal';
      modal.className = 'modal';
      modal.innerHTML = `
        <div class="confirm-dialog-card glass-panel">
          <div id="confirmDialogIcon" class="confirm-dialog-icon">⚠️</div>
          <h3 id="confirmDialogTitle" class="confirm-dialog-title">Confirmation</h3>
          <p id="confirmDialogMessage" class="confirm-dialog-message"></p>
          <div class="confirm-dialog-actions">
            <button type="button" id="confirmDialogCancelBtn" class="btn-dialog-cancel">Annuler</button>
            <button type="button" id="confirmDialogConfirmBtn" class="btn-dialog-confirm">Confirmer</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    const titleEl = document.getElementById('confirmDialogTitle');
    const msgEl = document.getElementById('confirmDialogMessage');
    const iconEl = document.getElementById('confirmDialogIcon');
    const confirmBtn = document.getElementById('confirmDialogConfirmBtn');
    const cancelBtn = document.getElementById('confirmDialogCancelBtn');

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (iconEl) {
      iconEl.textContent = icon;
      iconEl.className = `confirm-dialog-icon ${isDestructive ? '' : 'info'}`;
    }
    if (confirmBtn) {
      confirmBtn.textContent = confirmText;
      confirmBtn.className = `btn-dialog-confirm ${isDestructive ? 'destructive' : ''}`;
    }
    if (cancelBtn) {
      cancelBtn.textContent = cancelText;
    }

    modal.classList.add('active');

    let resolved = false;
    function cleanup(result) {
      if (resolved) return;
      resolved = true;
      modal.classList.remove('active');
      if (confirmBtn) confirmBtn.removeEventListener('click', onConfirm);
      if (cancelBtn) cancelBtn.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      resolve(result);
    }

    function onConfirm(e) {
      e?.stopPropagation();
      cleanup(true);
    }
    function onCancel(e) {
      e?.stopPropagation();
      cleanup(false);
    }
    function onBackdrop(e) {
      if (e.target === modal) cleanup(false);
    }
    function onKey(e) {
      if (e.key === 'Escape') cleanup(false);
      else if (e.key === 'Enter') cleanup(true);
    }

    if (confirmBtn) confirmBtn.addEventListener('click', onConfirm);
    if (cancelBtn) cancelBtn.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
  });
}

function returnToLobby() {
  state.rooms = {};
  state.activeRoomCode = null;
  chatScreen.classList.remove('active');
  lobbyScreen.classList.add('active');
  messagesFeed.innerHTML = '';
}

closeImageModalBtn.addEventListener('click', () => imageModal.classList.remove('active'));
imageModal.addEventListener('click', (e) => { if (e.target === imageModal) imageModal.classList.remove('active'); });

// ============================================================
// 13. NOTIFICATIONS TOAST
// ============================================================
function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${escapeHtml(message)}</span>`;
  toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.25s ease';
    setTimeout(() => toast.remove(), 250);
  }, 3500);
}

// ============================================================
// 14. BARRE DE PROGRESSION
// ============================================================
function showProgressBar(show, label = '') {
  uploadProgressContainer.classList.toggle('hidden', !show);
  if (show) { progressFileName.textContent = label; progressBarFill.style.width = '0%'; progressPercent.textContent = '0%'; }
}
function updateProgressBar(percent, status) {
  progressBarFill.style.width = `${percent}%`;
  progressPercent.textContent = `${percent}%`;
  if (status) progressFileName.textContent = status;
}

// ============================================================
// 15. FONCTIONS UTILITAIRES
// ============================================================
function isMyMessage(senderName) {
  return state.currentUser &&
    senderName &&
    senderName.toLowerCase() === state.currentUser.username.toLowerCase();
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 o';
  const k = 1024, sizes = ['o', 'Ko', 'Mo', 'Go'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[m]);
}

// ============================================================
// 16. GESTION DU THÈME CLAIR / SOMBRE (DARK / LIGHT MODE)
// ============================================================
function initTheme() {
  const savedTheme = localStorage.getItem('chatApp_theme') || 'dark';
  setTheme(savedTheme);
}

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('chatApp_theme', theme);
  document.querySelectorAll('.theme-toggle-btn').forEach(btn => {
    btn.textContent = theme === 'dark' ? '☀️' : '🌙';
  });
}

document.addEventListener('click', (e) => {
  if (e.target.closest('.theme-toggle-btn')) {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    setTheme(current === 'dark' ? 'light' : 'dark');
  }
});

initTheme();

// ============================================================
// 17. SYNCHRONISATION TEMPS RÉEL MULTI-APPAREILS (SUPABASE REALTIME + POLLING FALLBACK)
// ============================================================

/**
 * S'abonne au canal Supabase Realtime d'un salon.
 * Chaque INSERT dans la table "messages" pour ce salon est reçu en push (0 délai).
 * Fonctionne même entre deux réseaux différents (mobile / PC) car Supabase gère le WebSocket.
 */
function subscribeRoomRealtime(roomCode) {
  if (!realtimeService.isAvailable) {
    console.info('[REALTIME] Non disponible — le polling Supabase sera utilisé comme fallback.');
    return;
  }
  const cleanCode = (roomCode || '').trim().toUpperCase();
  realtimeService.subscribeToRoom(cleanCode, async (row) => {
    // Ignorer les messages que j'ai moi-même envoyés (déjà rendus de façon optimiste)
    if (state.currentUser && row.sender_username &&
        row.sender_username.toLowerCase() === state.currentUser.username.toLowerCase()) {
      return;
    }

    const rowTimestamp = new Date(row.created_at).getTime();
    const room = state.rooms[cleanCode];
    if (!room) return;

    // ── ANTI-DOUBLON GLOBAL MULTI-CANAUX ─────────────────────────
    const mFileName = row.file_name || row.fileName || null;
    const initialDedup = {
      id: row.id || null,
      sender: row.sender_username,
      content: row.content || null,
      fileName: mFileName,
      timestamp: rowTimestamp
    };
    if (_isDuplicateMessage(cleanCode, initialDedup)) return;
    _registerMessage(cleanCode, initialDedup);
    // ─────────────────────────────────────────────────────────────

    const isJoin  = row.type === 'USER_JOINED';
    const isLeave = row.type === 'USER_LEFT';
    const mediaContent = row.data || row.content || '';
    const isPhoto = row.type === 'PHOTO_MESSAGE' || (typeof mediaContent === 'string' && mediaContent.startsWith('data:image/'));
    const isFile  = row.type === 'FILE_MESSAGE'  || (!isPhoto && !isJoin && !isLeave && typeof mediaContent === 'string' && mediaContent.startsWith('data:'));

    let packet;
    if (isJoin || isLeave) {
      packet = {
        type: row.type,
        roomCode: cleanCode,
        sender: row.sender_username || 'Système',
        text: row.content || (isJoin
          ? `${row.sender_username} a rejoint la discussion.`
          : `${row.sender_username} a quitté la discussion.`),
        timestamp: rowTimestamp,
        fromHistory: true
      };
    } else if (isPhoto) {
      packet = {
        type: 'PHOTO_MESSAGE',
        roomCode: cleanCode,
        sender: row.sender_username || 'Participant',
        fileName: row.file_name || row.fileName || 'photo.jpg',
        fileSize: row.file_size || row.fileSize || 0,
        fileType: row.file_type || row.fileType || 'image/jpeg',
        data: mediaContent,
        timestamp: rowTimestamp,
        fromHistory: false,
        _id: row.id || null
      };
      if (isMessageAlreadyInRoom(room, packet)) return;
      _registerMessage(cleanCode, {
        id: row.id || null,
        sender: packet.sender,
        fileName: packet.fileName,
        timestamp: rowTimestamp
      });
    } else if (isFile) {
      packet = {
        type: 'FILE_MESSAGE',
        roomCode: cleanCode,
        sender: row.sender_username || 'Participant',
        fileName: row.file_name || row.fileName || 'fichier.bin',
        fileSize: row.file_size || row.fileSize || 0,
        fileType: row.file_type || row.fileType || 'application/octet-stream',
        data: mediaContent,
        timestamp: rowTimestamp,
        fromHistory: false,
        _id: row.id || null
      };
      if (isMessageAlreadyInRoom(room, packet)) return;
      _registerMessage(cleanCode, {
        id: row.id || null,
        sender: packet.sender,
        fileName: packet.fileName,
        timestamp: rowTimestamp
      });
    } else {
      // Message texte — déchiffrement si nécessaire
      let displayText = row.content || '';
      if (MessageEncryptor.looksEncrypted(displayText)) {
        try {
          await userRepository.ensureRoomSalt(cleanCode, MessageEncryptor.getRoomSalt(cleanCode));
          const dec = await MessageEncryptor.decrypt(displayText, cleanCode);
          displayText = (dec && !MessageEncryptor.looksEncrypted(dec)) ? dec : '🔒 Message sécurisé';
        } catch (_) {
          displayText = '🔒 Message sécurisé';
        }
      }

      packet = {
        type: 'CHAT_MESSAGE',
        roomCode: cleanCode,
        sender: row.sender_username || 'Participant',
        text: displayText,
        timestamp: rowTimestamp,
        fromHistory: false,
        _id: row.id || null
      };

      // Vérification d'unicité avec le texte en clair
      if (isMessageAlreadyInRoom(room, packet)) return;

      // Enregistrer également l'empreinte avec le texte déchiffré
      _registerMessage(cleanCode, {
        id: row.id || null,
        sender: row.sender_username,
        text: displayText,
        timestamp: rowTimestamp
      });
    }

    if (packet) packet._id = packet._id || row.id || null;
    if (isMessageAlreadyInRoom(room, packet)) return;

    // Ajouter dans l'état et afficher
    room.messages.push(packet);
    RoomMessagesCache.saveMessage(cleanCode, packet);

    if (state.activeRoomCode === cleanCode) {
      if (packet.type === 'CHAT_MESSAGE') appendChatMessage(packet);
      else if (packet.type === 'PHOTO_MESSAGE') appendPhotoMessage(packet);
      else if (packet.type === 'FILE_MESSAGE') appendFileMessage(packet);
      else if (isJoin || isLeave) {
        room.messages = filterPresenceSequence(room.messages);
        await renderActiveRoom();
      }
    } else {
      // Salon en arrière-plan → badge et toast
      room.unread = (room.unread || 0) + 1;
      renderRoomsList();
      showToast(`Nouveau message de ${packet.sender}`, 'info');
    }
  });
}

// Synchronisation continue multi-appareils (Cloud Relay Vercel + Supabase)
// Garantit la réception des messages en temps réel entre réseaux différents (mobile 4G / PC / localhost)
// Si Realtime est abonné sur le salon actif, on vérifie en douceur toutes les 10s ; sinon fallback toutes les 2s.
let _pollTick = 0;
setInterval(async () => {
  if (state.activeRoomCode && state.currentUser) {
    _pollTick++;
    const isRealtimeActive = realtimeService && realtimeService.isRoomSubscribed(state.activeRoomCode);
    if (isRealtimeActive && _pollTick % 5 !== 0) return;
    try {
      await loadRoomHistoryFromSupabase(state.activeRoomCode);
    } catch (_) {}
  }
}, 2000);

