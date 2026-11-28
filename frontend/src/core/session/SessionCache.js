/**
 * Cache de session, utilisateurs, salons et historique des messages dans le localStorage.
 * Assure la persistance totale des comptes, salons et messages entre connexions.
 *
 * Concepts TP appliqués :
 *  - Persistance de l'état réparti local (TP1/TP3)
 *  - Cache client à tolérance de panne (fonctionne immédiatement avec ou sans DB)
 */

export const SessionCache = {
  KEY: 'chatApp_session',

  /**
   * Sauvegarde la session courante dans localStorage.
   */
  save(userId, username, token) {
    const data = { userId, username, token, savedAt: Date.now() };
    localStorage.setItem(this.KEY, JSON.stringify(data));
    console.log(
      '%c💾 [SESSION] Identité active mémorisée',
      'background: #0f4c75; color: #90e0ef; font-weight: bold; padding: 2px 6px; border-radius: 3px;',
      { username, userId }
    );
  },

  /**
   * Charge la session active depuis localStorage.
   */
  load() {
    try {
      const raw = localStorage.getItem(this.KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      // Expire après 30 jours
      if (Date.now() - data.savedAt > 30 * 24 * 60 * 60 * 1000) {
        this.clear();
        return null;
      }
      return data;
    } catch {
      return null;
    }
  },

  /**
   * Efface uniquement la session active (déconnexion de l'utilisateur).
   * Les comptes, salons et messages restent conservés pour la prochaine reconnexion.
   */
  clear() {
    localStorage.removeItem(this.KEY);
    console.log(
      '%c🗑️ [SESSION] Déconnexion : session active effacée',
      'background: #7f1d1d; color: #fca5a5; font-weight: bold; padding: 2px 6px; border-radius: 3px;'
    );
  },

  hasSession() {
    return this.load() !== null;
  }
};

/**
 * Registre local des comptes utilisateurs enregistrés sur ce navigateur.
 * Permet la reconnexion avec le même ID déterministe et mot de passe.
 */
export const RegisteredUsersCache = {
  KEY: 'chat_registered_users',

  getAll() {
    try {
      return JSON.parse(localStorage.getItem(this.KEY) || '{}');
    } catch {
      return {};
    }
  },

  get(username) {
    if (!username) return null;
    const all = this.getAll();
    return all[username.trim().toLowerCase()] || null;
  },

  save(username, userData) {
    if (!username) return;
    const all = this.getAll();
    const key = username.trim().toLowerCase();
    const existing = all[key] || {};
    // Conserver précieusement les salons existants sans jamais les écraser avec une liste vide
    let mergedRooms = existing.rooms || [];
    if (Array.isArray(userData.rooms) && userData.rooms.length > 0) {
      mergedRooms = Array.from(new Set([...mergedRooms, ...userData.rooms]));
    }
    all[key] = {
      ...existing,
      ...userData,
      rooms: mergedRooms,
      updatedAt: Date.now()
    };
    localStorage.setItem(this.KEY, JSON.stringify(all));
  }
};

/**
 * Cache persistant des salons fréquentés par chaque utilisateur.
 */
export const UserRoomsCache = {
  GLOBAL_KEY: 'chat_global_all_rooms',

  getRemovedRooms(userIdentifier) {
    if (!userIdentifier) return new Set();
    const idKey = String(userIdentifier).trim().toLowerCase();
    try {
      const raw = localStorage.getItem(`chat_removed_rooms_${idKey}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return new Set(arr.map(r => r.trim().toUpperCase()));
      }
    } catch (_) {}
    return new Set();
  },

  addRemovedRoom(userIdentifier, roomCode) {
    if (!userIdentifier || !roomCode) return;
    const idKey = String(userIdentifier).trim().toLowerCase();
    const cleanCode = roomCode.trim().toUpperCase();
    const set = this.getRemovedRooms(idKey);
    set.add(cleanCode);
    try {
      localStorage.setItem(`chat_removed_rooms_${idKey}`, JSON.stringify(Array.from(set)));
    } catch (_) {}
  },

  clearRemovedRoom(userIdentifier, roomCode) {
    if (!userIdentifier || !roomCode) return;
    const idKey = String(userIdentifier).trim().toLowerCase();
    const cleanCode = roomCode.trim().toUpperCase();
    const set = this.getRemovedRooms(idKey);
    if (set.has(cleanCode)) {
      set.delete(cleanCode);
      try {
        localStorage.setItem(`chat_removed_rooms_${idKey}`, JSON.stringify(Array.from(set)));
      } catch (_) {}
    }
  },

  getRooms(userIdentifier) {
    if (!userIdentifier) return [];
    const idKey = String(userIdentifier).trim().toLowerCase();
    const removedSet = this.getRemovedRooms(idKey);
    const roomsSet = new Set();

    // 1. Recherche par identifiant direct (chat_user_rooms_<user>)
    try {
      const raw = localStorage.getItem(`chat_user_rooms_${idKey}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach(r => {
            const code = r ? r.trim().toUpperCase() : '';
            if (code && !removedSet.has(code)) roomsSet.add(code);
          });
        }
      }
    } catch (_) {}

    // 2. Recherche dans le profil utilisateur enregistré
    try {
      const u = RegisteredUsersCache.get(idKey);
      if (u && Array.isArray(u.rooms)) {
        u.rooms.forEach(r => {
          const code = r ? r.trim().toUpperCase() : '';
          if (code && !removedSet.has(code)) roomsSet.add(code);
        });
      }
    } catch (_) {}

    return Array.from(roomsSet);
  },

  addRoom(userIdentifier, roomCode) {
    if (!userIdentifier || !roomCode) return;
    const idKey = String(userIdentifier).trim().toLowerCase();
    const cleanCode = roomCode.trim().toUpperCase();

    // Réinitialiser le marquage "retiré" si l'utilisateur rejoint à nouveau volontairement
    this.clearRemovedRoom(idKey, cleanCode);

    const rooms = this.getRooms(idKey);
    if (!rooms.includes(cleanCode)) {
      rooms.push(cleanCode);
    }
    try {
      // 1. Sauvegarde par clé utilisateur
      localStorage.setItem(`chat_user_rooms_${idKey}`, JSON.stringify(rooms));
      localStorage.setItem(`chat_last_active_room_${idKey}`, cleanCode);

      // 2. Sauvegarde dans le profil utilisateur
      const u = RegisteredUsersCache.get(idKey);
      if (u) {
        u.rooms = rooms;
        RegisteredUsersCache.save(idKey, u);
      }

      // 3. Sauvegarde dans le catalogue global de l'appareil
      const globalRaw = localStorage.getItem(this.GLOBAL_KEY);
      const globalList = globalRaw ? JSON.parse(globalRaw) : [];
      if (!globalList.includes(cleanCode)) {
        globalList.push(cleanCode);
        localStorage.setItem(this.GLOBAL_KEY, JSON.stringify(globalList));
      }

      console.log(`%c🏠 [SALONS] Salon ${cleanCode} enregistré pour ${idKey}`, 'color: #38bdf8;');
    } catch (_) {}
  },

  removeRoom(userIdentifier, roomCode) {
    if (!userIdentifier || !roomCode) return;
    const idKey = String(userIdentifier).trim().toLowerCase();
    const cleanCode = roomCode.trim().toUpperCase();

    // 1. Marquer ce salon comme retiré (anti-résurrection au refresh)
    this.addRemovedRoom(idKey, cleanCode);

    // 2. Mettre à jour chat_user_rooms_<user>
    const rooms = this.getRooms(idKey).filter(c => c !== cleanCode);
    try {
      localStorage.setItem(`chat_user_rooms_${idKey}`, JSON.stringify(rooms));

      // 3. Mettre à jour dans le profil utilisateur
      const u = RegisteredUsersCache.get(idKey);
      if (u) {
        u.rooms = rooms;
        RegisteredUsersCache.save(idKey, u);
      }

      // 4. Nettoyer chat_last_active_room_<user> si c'était ce salon
      const last = localStorage.getItem(`chat_last_active_room_${idKey}`);
      if (last && last.trim().toUpperCase() === cleanCode) {
        if (rooms.length > 0) {
          localStorage.setItem(`chat_last_active_room_${idKey}`, rooms[0]);
        } else {
          localStorage.removeItem(`chat_last_active_room_${idKey}`);
        }
      }

      console.log(`%c🚪 [SALONS] Salon ${cleanCode} supprimé pour ${idKey}`, 'color: #f87171;');
    } catch (_) {}
  }
};

/**
 * Filtre une liste de messages pour garantir l'alternance stricte des événements de présence :
 *  JOIN -> LEAVE -> JOIN -> LEAVE ...
 * Règle demandée :
 *  - "rejoindre seulement s'il a déjà quitté"
 *  - "quitter seulement s'il a déjà rejoint"
 *  - Aucun utilisateur ne peut avoir deux messages "rejoint" consécutifs ou deux "quitté" consécutifs.
 */
export function filterPresenceSequence(messages) {
  if (!Array.isArray(messages)) return [];
  const userPresence = {}; // username.toLowerCase() -> 'IN' | 'OUT'
  const filtered = [];

  for (const m of messages) {
    if (!m) continue;
    if (m.type === 'USER_JOINED' || m.type === 'USER_LEFT') {
      let sender = (m.sender || m.senderUsername || m.sender_username || '').trim().toLowerCase();
      // Si le sender n'est pas explicite ou vaut 'système'/'participant', tenter d'extraire depuis le texte
      if (!sender || sender === 'système' || sender === 'systeme' || sender === 'participant') {
        const text = m.text || m.content || '';
        const match = text.match(/^([^\s]+)\s+a\s+(rejoint|quitté)\s+la\s+discussion/i);
        if (match) sender = match[1].trim().toLowerCase();
      }
      if (!sender) continue;
      const current = userPresence[sender] || 'OUT';

      if (m.type === 'USER_JOINED') {
        if (current === 'IN') {
          // Déjà dans le salon : ignorer le doublon JOIN
          continue;
        }
        userPresence[sender] = 'IN';
        filtered.push(m);
      } else if (m.type === 'USER_LEFT') {
        if (current === 'OUT') {
          // Déjà hors du salon : ignorer le doublon LEAVE
          continue;
        }
        userPresence[sender] = 'OUT';
        filtered.push(m);
      }
    } else {
      // Message ordinaire (texte, photo, fichier)
      filtered.push(m);
    }
  }
  return filtered;
}

/**
 * Cache persistant des messages par salon dans le localStorage.
 * Permet de recharger instantanément les messages précédents dès la reconnexion.
 */
export const RoomMessagesCache = {
  getMessages(roomCode) {
    if (!roomCode) return [];
    try {
      const raw = localStorage.getItem(`chat_messages_${roomCode.trim().toUpperCase()}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return filterPresenceSequence(parsed);
    } catch {
      return [];
    }
  },

  saveMessage(roomCode, packet) {
    if (!roomCode || !packet) return;
    try {
      const code = roomCode.trim().toUpperCase();
      const msgs = this.getMessages(code);

      // Si c'est un événement de présence, vérifier que l'alternance est strictement respectée
      if (packet.type === 'USER_JOINED' || packet.type === 'USER_LEFT') {
        const sender = (packet.sender || '').trim().toLowerCase();
        let lastPresence = 'OUT';
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i] && msgs[i].sender && msgs[i].sender.trim().toLowerCase() === sender) {
            if (msgs[i].type === 'USER_JOINED') { lastPresence = 'IN'; break; }
            if (msgs[i].type === 'USER_LEFT') { lastPresence = 'OUT'; break; }
          }
        }
        if (packet.type === 'USER_JOINED' && lastPresence === 'IN') return;
        if (packet.type === 'USER_LEFT' && lastPresence === 'OUT') return;
      }

      // Éviter les doublons stricts (même horodatage ou même contenu dans un intervalle de 3s)
      const exists = msgs.some(m => {
        if (m.timestamp && packet.timestamp && m.timestamp === packet.timestamp && m.sender === packet.sender) {
          return true;
        }
        if (m.type === packet.type && m.sender === packet.sender && m.text && packet.text && m.text === packet.text) {
          return Math.abs((m.timestamp || 0) - (packet.timestamp || 0)) < 3000;
        }
        if (m.sender === packet.sender && m.fileName && packet.fileName && m.fileName === packet.fileName) {
          return Math.abs((m.timestamp || 0) - (packet.timestamp || 0)) < 3000;
        }
        return false;
      });

      if (!exists) {
        msgs.push(packet);
        const cleaned = filterPresenceSequence(msgs);
        // Conserver jusqu'à 300 messages par salon
        if (cleaned.length > 300) cleaned.shift();
        localStorage.setItem(`chat_messages_${code}`, JSON.stringify(cleaned));
      }
    } catch (_) {}
  }
};
