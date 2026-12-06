import { env } from '../../core/config/env.js';
import { getSupabaseClient, getSupabaseSessionToken, setSupabaseSessionToken } from './supabaseClient.js';
import { MessageEncryptor } from '../crypto/MessageEncryptor.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';
import { RegisteredUsersCache, SessionCache, UserRoomsCache } from '../../core/session/SessionCache.js';

/**
 * Repository d'authentification et de persistance des utilisateurs.
 * Gère l'inscription, la connexion et la synchronisation avec Supabase et le cache local.
 *
 * Clean Architecture : couche Infrastructure
 * Tables / RPC Supabase :
 *   - RPC register_user / login_user / logout_user (SECURITY DEFINER, password_hash jamais exposé)
 *   - user_rooms (protégée par RLS par utilisateur via x-session-token)
 *   - messages (protégée par RLS membre de salon à l'insertion)
 */
export class UserRepository {
  constructor() {
    this._warned = false;
    this._saltPromises = new Map();
    this._syncedRoomSalts = new Set();
  }

  _canUseCloudRelay() {
    if (typeof window === 'undefined' || !window.location) return false;
    const { hostname, port } = window.location;
    // Vite dev server (localhost:5173) ne sert pas les fonctions serverless /api/*
    if ((hostname === 'localhost' || hostname === '127.0.0.1') && port === '5173') {
      return false;
    }
    return true;
  }

  _relayHeaders(json = true) {
    const headers = {};
    if (json) headers['Content-Type'] = 'application/json';
    const token = getSupabaseSessionToken();
    if (token) headers['x-session-token'] = token;
    return headers;
  }

  get client() {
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
    return getSupabaseClient();
  }

  /**
   * Produit un ID utilisateur stable et déterministe basé sur le nom d'utilisateur.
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
   * Inscrit un nouvel utilisateur via RPC SECURITY DEFINER (sans exposer public.users).
   */
  async register(username, password) {
    const cleanUser = username.trim();
    if (!cleanUser || cleanUser.length < 2) {
      return { success: false, error: 'Le pseudo doit comporter au moins 2 caractères.' };
    }
    if (!password || password.length < 4) {
      return { success: false, error: 'Le mot de passe doit comporter au moins 4 caractères.' };
    }

    const passwordHash = await this.hashPassword(password);
    const userId = this.getDeterministicUserId(cleanUser);

    try {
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

      try {
        const { data, error } = await this.client.rpc('register_user', {
          p_id: userId,
          p_username: cleanUser,
          p_password_hash: passwordHash
        });

        if (error) {
          BrowserConsoleLogger.logSupabaseSync('REGISTER (RPC indisponible, enregistré localement)', { error: error.message });
          return { success: true, user: { id: userId, username: cleanUser }, offline: true };
        }

        const row = Array.isArray(data) ? data[0] : data;
        if (row && !row.success) {
          return { success: false, error: row.error || 'Ce pseudo est déjà utilisé.' };
        }

        const resolvedId = row?.user_id || userId;
        const resolvedName = row?.username || cleanUser;
        const sessionToken = row?.session_token || null;
        if (sessionToken) {
          setSupabaseSessionToken(sessionToken);
        }

        BrowserConsoleLogger.logSupabaseSync('REGISTER SUCCESS (Supabase RPC)', { username: resolvedName, userId: resolvedId });
        return {
          success: true,
          user: { id: resolvedId, username: resolvedName, sessionToken }
        };
      } catch (dbErr) {
        BrowserConsoleLogger.logSupabaseSync('REGISTER (erreur réseau, enregistré localement)', { error: dbErr.message });
      }

      return { success: true, user: { id: userId, username: cleanUser }, offline: true };
    } catch (_) {
      return { success: true, user: { id: userId, username: cleanUser }, offline: true };
    }
  }

  /**
   * Connecte un utilisateur existant via RPC SECURITY DEFINER et récupère un jeton de session RLS.
   */
  async login(username, password) {
    const cleanUser = username.trim();
    if (!cleanUser || cleanUser.length < 2) {
      return { success: false, error: 'Le pseudo doit comporter au moins 2 caractères.' };
    }

    const passwordHash = await this.hashPassword(password);
    const userId = this.getDeterministicUserId(cleanUser);

    try {
      // 1. Vérification distante via RPC Supabase (retourne un session_token valide pour RLS)
      if (this.client) {
        try {
          const { data, error } = await this.client.rpc('login_user', {
            p_username: cleanUser,
            p_password_hash: passwordHash
          });

          if (!error && data) {
            const row = Array.isArray(data) ? data[0] : data;
            if (row && row.success) {
              const resolvedId = row.user_id || userId;
              const resolvedName = row.username || cleanUser;
              const sessionToken = row.session_token || null;
              if (sessionToken) {
                setSupabaseSessionToken(sessionToken);
              }

              const existingRooms = UserRoomsCache.getRooms(resolvedName);
              RegisteredUsersCache.save(resolvedName, {
                id: resolvedId,
                username: resolvedName,
                passwordHash,
                rooms: existingRooms
              });

              BrowserConsoleLogger.logSupabaseSync('LOGIN SUCCESS (Supabase RPC)', { username: resolvedName, userId: resolvedId });
              return {
                success: true,
                user: { id: resolvedId, username: resolvedName, sessionToken }
              };
            }

            if (row && !row.success) {
              // Migration transparente d'un ancien compte local vers public.users si le mot de passe local correspond
              const localAccount = RegisteredUsersCache.get(cleanUser);
              if (row.error === 'Compte introuvable.' && localAccount && localAccount.passwordHash === passwordHash) {
                const reg = await this.client.rpc('register_user', {
                  p_id: localAccount.id || userId,
                  p_username: cleanUser,
                  p_password_hash: passwordHash
                });
                const regRow = Array.isArray(reg.data) ? reg.data[0] : reg.data;
                if (!reg.error && regRow && regRow.success) {
                  if (regRow.session_token) setSupabaseSessionToken(regRow.session_token);
                  BrowserConsoleLogger.logSupabaseSync('ACCOUNT MIGRATED TO SUPABASE', { username: regRow.username });
                  return {
                    success: true,
                    user: { id: regRow.user_id, username: regRow.username, sessionToken: regRow.session_token }
                  };
                }
              }
              return { success: false, error: row.error || 'Identifiants invalides.' };
            }
          }
        } catch (_) {}
      }

      // 2. Fallback hors-ligne : vérification dans le registre local
      const localAccount = RegisteredUsersCache.get(cleanUser);
      if (localAccount) {
        if (localAccount.passwordHash !== passwordHash) {
          return { success: false, error: 'Mot de passe incorrect.' };
        }
        BrowserConsoleLogger.logSupabaseSync('LOGIN SUCCESS (local cache)', { username: cleanUser, userId: localAccount.id });
        return { success: true, user: { id: localAccount.id, username: localAccount.username }, offline: true };
      }

      // 3. Premier login hors-ligne sans compte préalable (mode local pur)
      const existingRooms = UserRoomsCache.getRooms(cleanUser);
      RegisteredUsersCache.save(cleanUser, {
        id: userId,
        username: cleanUser,
        passwordHash,
        rooms: existingRooms
      });
      BrowserConsoleLogger.logSupabaseSync('LOGIN SUCCESS (fallback session)', { username: cleanUser, userId });
      return { success: true, user: { id: userId, username: cleanUser }, offline: true };
    } catch (_) {
      return { success: true, user: { id: userId, username: cleanUser }, offline: true };
    }
  }

  /**
   * Récupère ou crée le sel aléatoire partagé d'un salon dans Supabase (et relais Cloud),
   * puis le mémorise dans MessageEncryptor. Garantit la même clé entre local Java et Cloud.
   */
  async ensureRoomSalt(roomCode, preferredSalt = null) {
    if (!roomCode) return null;
    const cleanCode = roomCode.trim().toUpperCase();
    const cleanPreferred = preferredSalt ? String(preferredSalt).trim() : null;
    const cacheKey = `${cleanCode}:${cleanPreferred || ''}`;

    if (this._syncedRoomSalts.has(cleanCode)) {
      return MessageEncryptor.getRoomSalt(cleanCode);
    }

    if (this._saltPromises.has(cacheKey)) {
      return this._saltPromises.get(cacheKey);
    }

    const promise = (async () => {
      let resolvedSalt = null;
      let syncedFromCloud = false;

      // 1. Appel direct RPC Supabase get_or_create_room_salt
      if (this.client) {
        try {
          const { data, error } = await this.client.rpc('get_or_create_room_salt', {
            p_room_code: cleanCode,
            p_preferred_salt: cleanPreferred
          });
          if (!error && typeof data === 'string' && data.trim()) {
            resolvedSalt = data.trim();
            syncedFromCloud = true;
          }
        } catch (_) {}
      }

      // 2. Fallback via le relais Serverless Vercel (/api/rooms?room=XXX-XXX)
      if (!resolvedSalt && this._canUseCloudRelay()) {
        try {
          const qs = new URLSearchParams({ room: cleanCode });
          if (cleanPreferred) qs.set('preferredSalt', cleanPreferred);
          const res = await fetch(`/api/rooms?${qs.toString()}`, { headers: this._relayHeaders(false) });
          if (res.ok) {
            const json = await res.json();
            if (json && typeof json.salt === 'string' && json.salt.trim()) {
              resolvedSalt = json.salt.trim();
              syncedFromCloud = !!json.synced;
            }
          }
        } catch (_) {}
      }

      // 3. Fallback local si hors-ligne complet
      if (!resolvedSalt) {
        resolvedSalt = cleanPreferred || MessageEncryptor.getRoomSalt(cleanCode);
      }

      if (resolvedSalt) {
        MessageEncryptor.setRoomSalt(cleanCode, resolvedSalt);
        if (syncedFromCloud) {
          this._syncedRoomSalts.add(cleanCode);
        }
        BrowserConsoleLogger.logSupabaseSync('ROOM SALT SYNCED', { roomCode: cleanCode, syncedFromCloud });
      }
      return resolvedSalt;
    })();

    this._saltPromises.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      this._saltPromises.delete(cacheKey);
    }
  }

  /**
   * Vérifie que le jeton de session courant est valide côté Supabase (table user_sessions).
   * S'il s'agit d'une ancienne session locale sans jeton DB, tente une reconnexion silencieuse
   * ou indique que l'utilisateur doit se reconnecter.
   */
  async ensureValidSession(user) {
    if (!user || !user.username) return { valid: false, reason: 'Session manquante.' };
    if (!this.client) return { valid: true, user, offline: true };

    try {
      const { data: sessionUser, error } = await this.client.rpc('current_session_username');
      if (!error && typeof sessionUser === 'string' && sessionUser.trim().toLowerCase() === user.username.trim().toLowerCase()) {
        return { valid: true, user };
      }
    } catch (_) {
      return { valid: true, user, offline: true };
    }

    // Jeton absent, expiré ou antérieur à la migration RLS : tentative de rafraîchissement silencieux
    const localAccount = RegisteredUsersCache.get(user.username);
    if (localAccount && localAccount.passwordHash) {
      try {
        const { data, error } = await this.client.rpc('login_user', {
          p_username: user.username.trim(),
          p_password_hash: localAccount.passwordHash
        });
        const row = Array.isArray(data) ? data[0] : data;
        if (!error && row && row.success && row.session_token) {
          setSupabaseSessionToken(row.session_token);
          SessionCache.save(row.user_id || user.id, row.username || user.username, row.session_token);
          BrowserConsoleLogger.logSupabaseSync('SESSION REFRESHED (Supabase RPC)', { username: row.username });
          return {
            valid: true,
            refreshed: true,
            user: { id: row.user_id || user.id, username: row.username || user.username, sessionToken: row.session_token }
          };
        }

        if (!error && row && row.error === 'Compte introuvable.') {
          const reg = await this.client.rpc('register_user', {
            p_id: user.id || localAccount.id,
            p_username: user.username.trim(),
            p_password_hash: localAccount.passwordHash
          });
          const regRow = Array.isArray(reg.data) ? reg.data[0] : reg.data;
          if (!reg.error && regRow && regRow.success && regRow.session_token) {
            setSupabaseSessionToken(regRow.session_token);
            SessionCache.save(regRow.user_id || user.id, regRow.username || user.username, regRow.session_token);
            BrowserConsoleLogger.logSupabaseSync('SESSION MIGRATED (Supabase RPC)', { username: regRow.username });
            return {
              valid: true,
              refreshed: true,
              user: { id: regRow.user_id || user.id, username: regRow.username || user.username, sessionToken: regRow.session_token }
            };
          }
        }
      } catch (_) {}
    }

    return { valid: false, reason: 'Session expirée ou non authentifiée. Veuillez vous reconnecter.' };
  }

  /**
   * Révoque la session Supabase côté base lors de la déconnexion.
   */
  async logout(token) {
    const activeToken = token || getSupabaseSessionToken();
    setSupabaseSessionToken(null);
    if (this.client && activeToken) {
      try {
        await this.client.rpc('logout_user', { p_token: activeToken });
      } catch (_) {}
    }
  }

  /**
   * Enregistre l'appartenance d'un utilisateur à un salon (Local + Cloud Relay + Supabase).
   */
  async saveUserRoom(userId, username, roomCode) {
    if (!roomCode || !username) return;
    const cleanCode = roomCode.trim().toUpperCase();
    const cleanUser = username.trim().toLowerCase();
    const cleanId = userId ? String(userId).trim() : this.getDeterministicUserId(cleanUser);

    // 1. Toujours enregistrer en cache local immédiatement
    UserRoomsCache.addRoom(cleanId, cleanCode);
    UserRoomsCache.addRoom(cleanUser, cleanCode);

    // 2. Synchroniser avec le relais cloud Vercel
    if (this._canUseCloudRelay()) {
      try {
        fetch('/api/rooms', {
          method: 'POST',
          headers: this._relayHeaders(true),
          body: JSON.stringify({ username: cleanUser, userId: cleanId, roomCode: cleanCode })
        }).catch(() => {});
      } catch (_) {}
    }

    // 3. Persister dans Supabase si connecté (protégé par RLS x-session-token)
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
    if (this._canUseCloudRelay()) {
      try {
        fetch('/api/rooms', {
          method: 'DELETE',
          headers: this._relayHeaders(true),
          body: JSON.stringify({ username: cleanUser, userId: cleanId, roomCode: cleanCode })
        }).catch(() => {});
      } catch (_) {}
    }

    // 3. Supprimer de Supabase si connecté (protégé par RLS x-session-token)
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
    if (this._canUseCloudRelay()) {
      try {
        if (cleanUser) {
          const res = await fetch(`/api/rooms?username=${encodeURIComponent(cleanUser)}`, { headers: this._relayHeaders(false) });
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
    }

    // 3. Salons dans Supabase si connecté (filtrés côté serveur par RLS x-session-token)
    if (this.client) {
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
    if (this._canUseCloudRelay()) {
      try {
        const res = await fetch(`/api/messages?room=${encodeURIComponent(cleanCode)}`, { headers: this._relayHeaders(false) });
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
    }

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
      const rowToInsert = {
        room_code: cleanCode,
        sender_id: payload.sender_id,
        sender_username: senderUsername,
        content: payload.content,
        type: payload.type,
        file_name: payload.file_name,
        file_size: payload.file_size,
        file_type: payload.file_type,
        created_at: payload.created_at
      };
      try {
        let { error } = await this.client.from('messages').insert([rowToInsert]);
        if (error) {
          console.warn('[SUPABASE] Échec insertion message :', error.code, error.message);
          // Tentative unique de récupération de session + adhésion salon si refus RLS
          await this.ensureValidSession({ id: senderId, username: senderUsername });
          await this.saveUserRoom(senderId, senderUsername, cleanCode);
          const retry = await this.client.from('messages').insert([rowToInsert]);
          error = retry.error;
        }
        if (error) {
          console.error('[SUPABASE] Insertion message refusée après retry :', error.code, error.message);
          BrowserConsoleLogger.logSupabaseSync('MESSAGE SYNC ERROR', { code: error.code, message: error.message });
        } else {
          savedInDb = true;
          BrowserConsoleLogger.logSupabaseSync('MESSAGE SAVED (Supabase)', { roomCode: cleanCode, senderUsername, type: payload.type });
        }
      } catch (err) {
        BrowserConsoleLogger.logSupabaseSync('SAVE ERROR (ignoré)', { error: err.message });
      }
    }

    // 2. Toujours envoyer au relais cloud Vercel (/api/messages) en production
    // On passe alreadyInDb pour éviter une DEUXIÈME insertion dans Supabase par le serveur
    if (this._canUseCloudRelay()) {
      try {
        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: this._relayHeaders(true),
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
    return { savedInDb };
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
