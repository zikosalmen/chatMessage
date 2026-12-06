import { getSupabaseClient } from './supabaseClient.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';

/**
 * SupabaseRealtimeService
 * ========================
 * Écoute les nouveaux messages en temps réel via Supabase Realtime (websocket géré par Supabase).
 * Remplace la dépendance au serveur Java WebSocket pour les déploiements Vercel / Cloud.
 *
 * Fonctionnement :
 *   - S'abonne à la table "messages" via postgres_changes
 *   - Chaque INSERT déclenche le callback onNewMessage avec le row complet
 *   - Gère l'état de la souscription (connecté / déconnecté) et le réabonnement automatique
 *
 * Usage :
 *   const rt = new SupabaseRealtimeService();
 *   rt.subscribeToRoom('123-456', (row) => { ... });
 *   rt.unsubscribeFromRoom('123-456');
 *   rt.destroy(); // Ferme tous les canaux
 */
export class SupabaseRealtimeService {
  constructor() {
    this._channels = new Map(); // roomCode → channel
    this._subscribedRooms = new Set();
    this._client = null;
    this._available = false;
    this._init();
  }

  _init() {
    try {
      this._client = getSupabaseClient();
      if (this._client) {
        this._available = true;
        BrowserConsoleLogger.logSupabaseSync('SupabaseRealtime disponible ✅', {});
      } else {
        console.warn('[REALTIME] Client Supabase non disponible (clé anon manquante). Le temps réel multi-appareils est désactivé.');
      }
    } catch (e) {
      console.warn('[REALTIME] Erreur init Realtime :', e.message);
    }
  }

  get isAvailable() {
    return this._available && !!this._client;
  }

  isRoomSubscribed(roomCode) {
    if (!this.isAvailable || !roomCode) return false;
    return this._subscribedRooms.has(roomCode.trim().toUpperCase());
  }

  /**
   * S'abonne aux nouveaux messages d'un salon en temps réel.
   * @param {string} roomCode - Code du salon (ex: '123-456')
   * @param {function} onNewMessage - Callback appelé avec le row Supabase brut
   */
  subscribeToRoom(roomCode, onNewMessage) {
    if (!this.isAvailable) return;
    const cleanCode = (roomCode || '').trim().toUpperCase();
    if (this._channels.has(cleanCode)) return; // Déjà abonné

    try {
      const channel = this._client
        .channel(`room:${cleanCode}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'messages',
            filter: `room_code=eq.${cleanCode}`
          },
          (payload) => {
            if (payload?.new) {
              BrowserConsoleLogger.logSupabaseSync(`[REALTIME] Nouveau message reçu dans ${cleanCode}`, payload.new);
              onNewMessage(payload.new);
            }
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            this._subscribedRooms.add(cleanCode);
            BrowserConsoleLogger.logSupabaseSync(`[REALTIME] Abonné au salon ${cleanCode} 🟢`, {});
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            this._subscribedRooms.delete(cleanCode);
            console.warn(`[REALTIME] Problème canal ${cleanCode} : ${status}`);
          }
        });

      this._channels.set(cleanCode, channel);
    } catch (e) {
      console.warn('[REALTIME] Erreur abonnement :', e.message);
    }
  }

  /**
   * Se désabonne d'un salon.
   * @param {string} roomCode
   */
  unsubscribeFromRoom(roomCode) {
    const cleanCode = (roomCode || '').trim().toUpperCase();
    this._subscribedRooms.delete(cleanCode);
    const channel = this._channels.get(cleanCode);
    if (channel && this._client) {
      this._client.removeChannel(channel);
      this._channels.delete(cleanCode);
      BrowserConsoleLogger.logSupabaseSync(`[REALTIME] Désabonné du salon ${cleanCode}`, {});
    }
  }

  /**
   * Ferme tous les canaux actifs (ex: déconnexion totale).
   */
  destroy() {
    if (!this._client) return;
    for (const [code, channel] of this._channels.entries()) {
      try {
        this._client.removeChannel(channel);
      } catch (_) {}
    }
    this._channels.clear();
    this._subscribedRooms.clear();
  }
}
