import { createClient } from '@supabase/supabase-js';
import { env } from '../../core/config/env.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';
import { RegisteredUsersCache, UserRoomsCache, RoomMessagesCache } from '../../core/session/SessionCache.js';

/**
 * Repository d'authentification et de persistance des utilisateurs.
 * Gère l'inscription, la connexion et la synchronisation avec Supabase et le cache local.
 *
 * Clean Architecture : couche Infrastructure
 * Tables Supabase :
 *   - users (id, username, password_hash, created_at)
 *   - user_rooms (id, username, user_id, room_code, created_at)
 *   - messages (id, room_code, sender_id, sender_username, content, type, file_name, file_size, file_type, created_at)
 */
export class UserRepository {
  constructor() {
    this._client = null;
    this._warned = false;
  }

  get client() {
    if (this._client) return this._client;
    const key = env.supabaseKey;
    if (!key || key.startsWith('sb_secret_')) {
      if (typeof window !== 'undefined' && !this._warned) {
        this._warned = true;
        console.warn(
          '%c⚠️ [CryptoChat] Clé Supabase "anon" publique requise pour la synchronisation Cloud (clé secrète sb_secret_ ignorée dans le navigateur pour éviter l\'erreur 401).\nPour synchroniser entre téléphone et PC, collez votre clé anon avec window.setSupabaseAnonKey("eyJ...") ou via le bouton ☁️ en en-tête.',
          'background: #451a03; color: #fef08a; font-weight: bold; font-size: 11px; padding: 6px 10px; border-radius: 4px; border-left: 4px solid #f59e0b;'
        );
      }
      return null;
    }
    if (env.supabaseUrl) {
      this._client = createClient(env.supabaseUrl, key);
    }
    return this._client;
  }

  /**
   * Produit un ID utilisateur stable et déterministe basé sur le nom d'utilisateur.
   * Assure que l'ID ne change JAMAIS entre les déconnexions et reconnexions.
   */
  getDeterministicUserId(username) {
    return 'usr_' + username.toLowerCase().trim().replace(/[^a-z0-9]/g, '_');
  }

  /**
   * Hache un mot de passe avec SHA-256 (Web Crypto API).
   */
  async hashPassword(password) {
    const encoder = new TextEncoder();
    const data = encoder.encode('chat2026-sel-' + password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * Inscrit un nouvel utilisateur.
   */
  async register(username, password) {
    try {
      const cleanUser = username.trim();
      if (!cleanUser || cleanUser.length < 2) {
        return { success: false, error: 'Le pseudo doit comporter au moins 2 caractères.' };
      }
      if (!password || password.length < 4) {
        return { success: false, error: 'Le mot de passe doit comporter au moins 4 caractères.' };
      }

      const passwordHash = await this.hashPassword(password);
      const userId = this.getDeterministicUserId(cleanUser);

      // Toujours persister localement d'abord (garantie zéro perte)
      RegisteredUsersCache.save(cleanUser, {
        id: userId,
        username: cleanUser,
        passwordHash,
        rooms: []
      });

      if (!this.client) {
        const user = { id: userId, username: cleanUser };
        BrowserConsoleLogger.logSupabaseSync('REGISTER (local fallback)', { username: cleanUser });
        return { success: true, user, offline: true };
      }

      // Vérifier si le pseudo existe déjà dans Supabase
      try {
        const { data: existing } = await this.client
          .from('users')
          .select('id')
          .eq('username', cleanUser)
          .single();

        if (existing) {
          return { success: false, error: 'Ce pseudo est déjà utilisé.' };
        }

        await this.client
          .from('users')
          .insert([{ id: userId, username: cleanUser, password_hash: passwordHash }]);

        BrowserConsoleLogger.logSupabaseSync('REGISTER SUCCESS (Supabase)', { username: cleanUser, userId });
      } catch (dbErr) {
        BrowserConsoleLogger.logSupabaseSync('REGISTER (table absente, enregistré localement)', { error: dbErr.message });
      }

      return { success: true, user: { id: userId, username: cleanUser } };

    } catch (err) {
      const cleanUser = username.trim();
      const userId = this.getDeterministicUserId(cleanUser);
      return { success: true, user: { id: userId, username: cleanUser }, offline: true };
    }
  }

  /**
   * Connecte un utilisateur existant.
   * Vérifie le compte local puis Supabase sans jamais modifier l'ID utilisateur.
   */
  async login(username, password) {
    try {
      const cleanUser = username.trim();
      const passwordHash = await this.hashPassword(password);
      const userId = this.getDeterministicUserId(cleanUser);

      // 1. Vérification dans le registre local
      const localAccount = RegisteredUsersCache.get(cleanUser);
      if (localAccount && localAccount.passwordHash === passwordHash) {
        BrowserConsoleLogger.logSupabaseSync('LOGIN SUCCESS (local cache)', { username: cleanUser, userId: localAccount.id });
        return { success: true, user: { id: localAccount.id, username: localAccount.username } };
      }

      // 2. Vérification dans Supabase si connecté
      if (this.client) {
        try {
          const { data, error } = await this.client
            .from('users')
            .select('id, username, password_hash')
            .eq('username', cleanUser)
            .single();

          if (data && !error) {
            if (data.password_hash !== passwordHash) {
              return { success: false, error: 'Mot de passe incorrect.' };
            }
            // Mémoriser dans le cache local en conservant tous les salons existants
            const existingRooms = UserRoomsCache.getRooms(cleanUser);
            RegisteredUsersCache.save(cleanUser, {
              id: data.id || userId,
              username: data.username,
              passwordHash,
              rooms: existingRooms
            });
            BrowserConsoleLogger.logSupabaseSync('LOGIN SUCCESS (Supabase)', { username: cleanUser, userId: data.id });
            return { success: true, user: { id: data.id || userId, username: data.username } };
          }
        } catch (_) {}
      }

      // 3. Si premier login ou mode hors-ligne sans compte préalable, autoriser avec l'ID déterministe
      const existingRooms = UserRoomsCache.getRooms(cleanUser);
      RegisteredUsersCache.save(cleanUser, {
        id: localAccount ? localAccount.id : userId,
        username: cleanUser,
        passwordHash,
        rooms: existingRooms
      });
      BrowserConsoleLogger.logSupabaseSync('LOGIN SUCCESS (fallback session)', { username: cleanUser, userId });
      return { success: true, user: { id: localAccount ? localAccount.id : userId, username: cleanUser }, offline: true };

    } catch (err) {
      const cleanUser = username.trim();
      const userId = this.getDeterministicUserId(cleanUser);
      return { success: true, user: { id: userId, username: cleanUser }, offline: true };
    }
  }

  /**
   * Enregistre l'appartenance d'un utilisateur à un salon (Local + Cloud Relay + Supabase).
   */
  async saveUserRoom(userId, username, roomCode) {
    if (!roomCode || !username) return;
    const cleanCode = roomCode.trim().toUpperCase();
    const cleanUser = username.trim();
    const cleanId = userId ? String(userId).trim() : this.getDeterministicUserId(cleanUser);

    // 1. Toujours enregistrer en cache local immédiatement
    UserRoomsCache.addRoom(cleanId, cleanCode);
    UserRoomsCache.addRoom(cleanUser, cleanCode);

    // 2. Synchroniser avec le relais cloud Vercel
    try {
      fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, userId: cleanId, roomCode: cleanCode })
      }).catch(() => {});
    } catch (_) {}

    // 3. Persister dans Supabase si connecté
    if (this.client) {
      try {
        const { error } = await this.client.from('user_rooms').upsert([
          { username: cleanUser, user_id: cleanId, room_code: cleanCode }
        ], { onConflict: 'username,room_code' });
        if (error) {
          BrowserConsoleLogger.logSupabaseSync('USER ROOM SYNC (non critique / hors-ligne)', { message: error.message });
        } else {
          BrowserConsoleLogger.logSupabaseSync('USER ROOM SAVED', { cleanUser, cleanCode });
        }
      } catch (_) {}
    }
  }

  /**
   * Supprime définitivement l'association d'un utilisateur à un salon (Local + Relais Cloud + Supabase).
   */
  async deleteUserRoom(userId, username, roomCode) {
    if (!roomCode || !username) return;
    const cleanCode = roomCode.trim().toUpperCase();
    const cleanUser = username.trim().toLowerCase();
    const cleanId = userId ? String(userId).trim() : this.getDeterministicUserId(cleanUser);

    // 1. Supprimer du cache local et marquer retiré
    UserRoomsCache.removeRoom(cleanId, cleanCode);
    UserRoomsCache.removeRoom(cleanUser, cleanCode);

    // 2. Supprimer du Relais Cloud Vercel (/api/rooms)
    try {
      fetch('/api/rooms', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, userId: cleanId, roomCode: cleanCode })
      }).catch(() => {});
    } catch (_) {}

    // 3. Supprimer de Supabase si connecté
    if (this.client) {
      try {
        await this.client
          .from('user_rooms')
          .delete()
          .match({ username: cleanUser, room_code: cleanCode });
        BrowserConsoleLogger.logSupabaseSync('USER ROOM DELETED (Supabase)', { cleanUser, cleanCode });
      } catch (_) {}
    }
  }

  /**
   * Charge la liste des salons d'un utilisateur (Local + Cloud Relay + Supabase).
   * @param {string} userId   - Identifiant de l'utilisateur
   * @param {string} username - Nom de l'utilisateur
   * @returns {Promise<string[]>}
   */
  async getUserRoomCodes(userId, username) {
    const cleanUser = username ? username.trim().toLowerCase() : '';
    const cleanId = userId ? String(userId).trim() : (cleanUser ? this.getDeterministicUserId(cleanUser) : '');

    // Salons retirés à exclure formellement (anti-résurrection)
    const removedUser = UserRoomsCache.getRemovedRooms(cleanUser);
    const removedId = cleanId ? UserRoomsCache.getRemovedRooms(cleanId) : new Set();
    const isRemoved = (code) => removedUser.has(code) || removedId.has(code);

    // 1. Salons en cache local
    const local1 = UserRoomsCache.getRooms(cleanId);
    const local2 = cleanUser ? UserRoomsCache.getRooms(cleanUser) : [];
    const localSet = new Set([...local1, ...local2]);

    // 2. Salons depuis le relais cloud Vercel
    try {
      if (cleanUser) {
        const res = await fetch(`/api/rooms?username=${encodeURIComponent(cleanUser)}`);
        if (res.ok) {
          const list = await res.json();
          if (Array.isArray(list)) {
            list.forEach(c => {
              const code = c ? c.trim().toUpperCase() : '';
              if (code && !isRemoved(code)) localSet.add(code);
            });
          }
        }
      }
    } catch (_) {}

    // 3. Salons dans Supabase si connecté
    if (this.client) {
      // Depuis la table user_rooms uniquement (jamais depuis messages pour permettre de quitter un salon)
      try {
        if (cleanUser) {
          const { data: userRooms } = await this.client
            .from('user_rooms')
            .select('room_code')
            .eq('username', cleanUser);
          if (userRooms && Array.isArray(userRooms)) {
            userRooms.forEach(r => {
              const code = r.room_code ? r.room_code.trim().toUpperCase() : '';
              if (code && !isRemoved(code)) localSet.add(code);
            });
          }
        }
      } catch (_) {}
    }

    const result = Array.from(localSet).filter(c => !isRemoved(c));
    // Persister dans le cache local
    result.forEach(code => {
      if (cleanId) UserRoomsCache.addRoom(cleanId, code);
      if (cleanUser) UserRoomsCache.addRoom(cleanUser, code);
    });

    return result;
  }

  /**
   * Charge tous les messages d'un salon depuis le relais Cloud Vercel et Supabase.
   */
  async loadRoomHistory(roomCode) {
    const cleanCode = (roomCode || '').trim().toUpperCase();
    const rows = [];

    // 1. Relais Cloud Vercel (/api/messages)
    try {
      const res = await fetch(`/api/messages?room=${encodeURIComponent(cleanCode)}`);
      if (res.ok) {
        const cloudMessages = await res.json();
        if (Array.isArray(cloudMessages) && cloudMessages.length > 0) {
          cloudMessages.forEach(d => {
            const mediaContent = d.data || d.content || d.text || '';
            const fileName = d.fileName || d.file_name || null;
            const fileSize = d.fileSize || d.file_size || 0;
            const fileType = d.fileType || d.file_type || null;

            rows.push({
              room_code: d.roomCode || d.room_code || cleanCode,
              sender_username: d.senderUsername || d.sender || 'Participant',
              sender_id: d.senderId || d.sender_id || null,
              content: mediaContent,
              data: mediaContent,
              type: d.type || 'CHAT_MESSAGE',
              fileName: fileName,
              file_name: fileName,
              fileSize: fileSize,
              file_size: fileSize,
              fileType: fileType,
              file_type: fileType,
              created_at: d.createdAt || d.created_at || new Date(d.timestamp || Date.now()).toISOString(),
              text: d.text || (d.type === 'CHAT_MESSAGE' ? mediaContent : null),
              timestamp: d.timestamp || new Date(d.createdAt || d.created_at || Date.now()).getTime()
            });
          });
          BrowserConsoleLogger.logSupabaseSync('CLOUD RELAY HISTORY LOADED', { roomCode: cleanCode, count: rows.length });
        }
      }
    } catch (_) {}

    // 2. Supabase direct si configuré
    if (this.client) {
      try {
        const { data, error } = await this.client
          .from('messages')
          .select('*')
          .eq('room_code', cleanCode)
          .order('created_at', { ascending: true })
          .limit(200);

        if (!error && data && data.length > 0) {
          data.forEach(d => {
            const exists = rows.some(r =>
              (r.sender_username === d.sender_username && r.timestamp === new Date(d.created_at).getTime()) ||
              (r.sender_username === d.sender_username && r.content === d.content) ||
              (r.sender_username === d.sender_username && r.file_name && r.file_name === d.file_name)
            );
            if (!exists) {
              const mediaContent = d.content || d.data || '';
              rows.push({
                ...d,
                data: mediaContent,
                content: mediaContent,
                fileName: d.file_name || d.fileName,
                file_name: d.file_name || d.fileName,
                fileSize: d.file_size || d.fileSize,
                file_size: d.file_size || d.fileSize,
                fileType: d.file_type || d.fileType,
                file_type: d.file_type || d.fileType
              });
            }
          });
          BrowserConsoleLogger.logSupabaseSync('ROOM HISTORY LOADED', { roomCode: cleanCode, count: data.length });
        }
      } catch (_) {}
    }

    return rows;
  }

  /**
   * Sauvegarde un message, une photo ou un fichier dans le relais Cloud Vercel et Supabase.
   */
  async saveMessage({ roomCode, senderId, senderUsername, content, text, type, fileName, fileSize, fileType, data, timestamp }) {
    const cleanCode = (roomCode || '').trim().toUpperCase();
    const ts = timestamp || Date.now();
    const mediaData = data || content || text || '';
    const name = fileName || null;
    const size = fileSize || null;
    const mime = fileType || null;

    const payload = {
      roomCode: cleanCode,
      room_code: cleanCode,
      senderId: senderId ? String(senderId) : null,
      sender_id: senderId ? String(senderId) : null,
      senderUsername: senderUsername,
      sender_username: senderUsername,
      content: mediaData,
      data: mediaData,
      text: text || (type === 'CHAT_MESSAGE' ? mediaData : ''),
      type: type || 'CHAT_MESSAGE',
      fileName: name,
      file_name: name,
      fileSize: size,
      file_size: size,
      fileType: mime,
      file_type: mime,
      created_at: new Date(ts).toISOString(),
      timestamp: ts
    };

    // 1. Persister dans Supabase direct si le client est configuré (ÉMISSION REALTIME UNIQUE)
    let savedInDb = false;
    if (this.client) {
      try {
        const { error } = await this.client.from('messages').insert([{
          room_code: cleanCode,
          sender_id: payload.sender_id,
          sender_username: senderUsername,
          content: payload.content,
          type: payload.type,
          file_name: payload.file_name,
          file_size: payload.file_size,
          file_type: payload.file_type,
          created_at: payload.created_at
        }]);
        if (error) {
          BrowserConsoleLogger.logSupabaseSync('MESSAGE SYNC (non critique / hors-ligne)', { message: error.message });
        } else {
          savedInDb = true;
          BrowserConsoleLogger.logSupabaseSync('MESSAGE SAVED (Supabase)', { roomCode: cleanCode, senderUsername, type: payload.type });
        }
      } catch (err) {
        BrowserConsoleLogger.logSupabaseSync('SAVE ERROR (ignoré)', { error: err.message });
      }
    }

    // 2. Toujours envoyer au relais cloud Vercel (/api/messages)
    // On passe alreadyInDb pour éviter une DEUXIÈME insertion dans Supabase par le serveur
    try {
      const res = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          alreadyInDb: savedInDb
        })
      });
      if (!res.ok) {
        console.warn(`[UserRepository] Réponse ${res.status} du relais /api/messages`);
      }
    } catch (err) {
      console.warn('[UserRepository] Erreur envoi /api/messages:', err.message);
    }
  }
}

if (typeof window !== 'undefined') {
  window.setSupabaseAnonKey = function(key) {
    if (!key || typeof key !== 'string') {
      console.error('[CryptoChat] Clé invalide.');
      return;
    }
    localStorage.setItem('chat_supabase_anon_key', key.trim());
    console.log('%c🔑 [CryptoChat] Clé anon enregistrée avec succès ! Rechargement...', 'color: #10b981; font-weight: bold;');
    window.location.reload();
  };
}
