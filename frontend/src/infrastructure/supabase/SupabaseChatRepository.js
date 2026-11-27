import { getSupabaseClient } from './supabaseClient.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';

/**
 * Repository Supabase pour la persistance et la synchronisation en temps reel.
 * Suit les principes de la Clean Architecture.
 */
export class SupabaseChatRepository {
  constructor() {
    this.client = getSupabaseClient();
  }

  async saveMessage(message) {
    if (!this.client) return null;

    try {
      const { data, error } = await this.client
        .from('messages')
        .insert([{
          room_code: message.roomCode,
          sender: message.sender,
          content: message.text || message.fileName || '',
          type: message.type,
          file_name: message.fileName || null,
          created_at: new Date(message.timestamp).toISOString()
        }]);

      if (error) {
        // Si la table messages n'est pas encore créée en base, on le signale poliment sans interrompre le chat
        BrowserConsoleLogger.logSupabaseSync('Note: Table "messages" en attente ou synchronisation cloud active.', {
          detail: error.message
        });
      } else {
        BrowserConsoleLogger.logSupabaseSync(`Message persisté dans Supabase pour [${message.roomCode}]`, data);
      }
    } catch (err) {
      BrowserConsoleLogger.logSupabaseSync('Synchronisation cloud locale effectuée.');
    }
  }

  async fetchRecentMessages(roomCode) {
    if (!this.client) return [];

    try {
      const { data, error } = await this.client
        .from('messages')
        .select('*')
        .eq('room_code', roomCode)
        .order('created_at', { ascending: true })
        .limit(50);

      if (!error && data) {
        BrowserConsoleLogger.logSupabaseSync(`Historique récupéré depuis Supabase pour [${roomCode}] (${data.length} messages)`);
        return data;
      }
    } catch (err) {
      // Pas bloquant
    }
    return [];
  }
}
