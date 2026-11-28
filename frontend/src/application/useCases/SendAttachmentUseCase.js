import { BrowserConsoleLogger } from '../../infrastructure/logging/BrowserConsoleLogger.js';
import { RoomMessagesCache }    from '../../core/session/SessionCache.js';

/**
 * Cas d'utilisation : Envoi d'une pièce jointe (Photo ou Fichier binaire).
 * 
 * Clean Architecture : Couche Application
 * Transfère les données encodées en Base64 via WebSocket (TP1/TP3)
 * et persiste la référence dans Supabase.
 */
export class SendAttachmentUseCase {
  constructor(networkService, userRepository) {
    this.networkService = networkService;
    this.userRepository = userRepository;
  }

  async execute(roomCode, sender, file, isPhoto, onProgress, senderId = null) {
    if (!file || !roomCode) return null;

    const cleanCode = roomCode.trim().toUpperCase();
    if (onProgress) onProgress(20, 'Lecture des données...');

    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          const percent = Math.round((e.loaded / e.total) * 60) + 20;
          onProgress(percent, 'Encodage en base64...');
        }
      };

      reader.onload = (e) => {
        if (onProgress) onProgress(90, 'Envoi sur le réseau...');

        const packet = {
          type: isPhoto ? 'PHOTO_MESSAGE' : 'FILE_MESSAGE',
          roomCode: cleanCode,
          sender: sender,
          fileName: file.name,
          fileType: file.type || 'application/octet-stream',
          fileSize: file.size,
          data: e.target.result,
          timestamp: Date.now()
        };

        // 1. Envoi réseau WebSocket
        this.networkService.send(packet);

        // 2. Mémorisation permanente dans le cache du salon
        RoomMessagesCache.saveMessage(cleanCode, packet);

        // 3. Journalisation console DevTools
        const sizeFormatted = this.formatBytes(file.size);
        BrowserConsoleLogger.logAttachmentSent(cleanCode, sender, file.name, sizeFormatted, isPhoto, packet);

        // 4. Persistance dans Supabase (sauvegarde de la photo ou du fichier en base64)
        if (this.userRepository) {
          this.userRepository.saveUserRoom(senderId, sender, cleanCode);
          this.userRepository.saveMessage({
            roomCode: cleanCode,
            senderId: senderId,
            senderUsername: sender,
            content: packet.data, // Données Base64 complètes de la photo ou du fichier
            type: packet.type,
            fileName: file.name,
            fileSize: file.size,
            fileType: file.type || 'application/octet-stream',
            data: packet.data,
            timestamp: packet.timestamp
          });
        }

        if (onProgress) onProgress(100, 'Envoyé avec succès !');
        resolve(packet);
      };

      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
    });
  }

  formatBytes(bytes) {
    if (bytes === 0) return '0 o';
    const k = 1024;
    const sizes = ['o', 'Ko', 'Mo', 'Go'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }
}
