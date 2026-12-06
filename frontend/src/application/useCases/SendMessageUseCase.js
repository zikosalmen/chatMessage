import { BrowserConsoleLogger } from '../../infrastructure/logging/BrowserConsoleLogger.js';
import { MessageEncryptor }     from '../../infrastructure/crypto/MessageEncryptor.js';
import { RoomMessagesCache }    from '../../core/session/SessionCache.js';

/**
 * Cas d'utilisation : Envoi d'un message texte.
 *
 * Clean Architecture : Couche Application
 *  - Envoie le texte en clair sur le WebSocket pour affichage instantané et lisible par tous
 *  - Chiffre avec AES-GCM 256 bits pour le stockage permanent dans Supabase (sécurité des données au repos)
 *  - Journalise dans la console DevTools du navigateur
 */
export class SendMessageUseCase {
  constructor(networkService, userRepository) {
    this.networkService = networkService;
    this.userRepository = userRepository;
  }

  async execute(roomCode, sender, rawText, senderId = null) {
    if (!rawText || !rawText.trim() || !roomCode) return null;

    const cleanCode = roomCode.trim().toUpperCase();
    const trimmedText = rawText.trim();

    // 1. S'assurer que le sel partagé du salon (Supabase / serveur) est synchronisé avant de chiffrer
    if (this.userRepository) {
      await this.userRepository.ensureRoomSalt(cleanCode, MessageEncryptor.getRoomSalt(cleanCode));
    }

    // 2. Chiffrement AES-GCM pour le stockage Supabase au repos
    const encryptedForDb = await MessageEncryptor.encrypt(trimmedText, cleanCode);

    // 2. Trame WebSocket pour diffusion en temps réel (texte clair lisible)
    const packet = {
      type: 'CHAT_MESSAGE',
      roomCode: cleanCode,
      sender: sender,
      text: trimmedText,
      timestamp: Date.now()
    };

    // 3. Envoi sur le réseau distribué
    this.networkService.send(packet);

    // 4. Mémorisation locale permanente pour ce salon
    RoomMessagesCache.saveMessage(cleanCode, packet);

    // 5. Journalisation OBLIGATOIRE dans la console navigateur
    BrowserConsoleLogger.logMessageSent(cleanCode, sender, trimmedText, packet);

    // 6. Sauvegarde chiffrée dans Supabase + relais Cloud + enregistrement du salon
    if (this.userRepository) {
      await this.userRepository.saveUserRoom(senderId, sender, cleanCode);
      await this.userRepository.saveMessage({
        roomCode: cleanCode,
        senderId: senderId,
        senderUsername: sender,
        content: encryptedForDb,
        text: trimmedText,
        type: 'CHAT_MESSAGE',
        timestamp: packet.timestamp
      });
    }

    return packet;
  }
}
