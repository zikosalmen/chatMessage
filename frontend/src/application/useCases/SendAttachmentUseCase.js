import { BrowserConsoleLogger } from '../../infrastructure/logging/BrowserConsoleLogger.js';
import { RoomMessagesCache }    from '../../core/session/SessionCache.js';
import { ImageCompressor }      from '../../core/utils/ImageCompressor.js';

/**
 * Cas d'utilisation : Envoi d'une pièce jointe (Photo ou Fichier binaire).
 * 
 * Clean Architecture : Couche Application
 * - Compresse les photos (Canvas Apple-style) pour éviter tout rejet réseau Vercel
 * - Vérifie la taille maximale des fichiers non-images (< 4 Mo)
 * - Transfère les données via WebSocket (TP1/TP3)
 * - Persiste la référence et le contenu dans le relais Cloud Vercel et Supabase.
 */
export class SendAttachmentUseCase {
  constructor(networkService, userRepository) {
    this.networkService = networkService;
    this.userRepository = userRepository;
  }

  async execute(roomCode, sender, file, isPhoto, onProgress, senderId = null) {
    if (!file || !roomCode) return null;

    const cleanCode = roomCode.trim().toUpperCase();
    const isImage = isPhoto || (file.type && file.type.startsWith('image/'));

    let fileDataUrl = '';
    let finalFileSize = file.size;
    let finalFileType = file.type || (isImage ? 'image/jpeg' : 'application/octet-stream');
    let finalFileName = file.name || (isImage ? 'photo.jpg' : 'fichier.bin');

    if (isImage) {
      if (onProgress) onProgress(25, 'Optimisation de la photo...');
      try {
        const compressed = await ImageCompressor.compressImage(file, {
          maxDimension: 1440,
          quality: 0.82
        });
        fileDataUrl = compressed.dataUrl;
        finalFileSize = compressed.size;
        finalFileType = compressed.mimeType;
      } catch (err) {
        console.warn('[ImageCompressor] Fallback lecture standard :', err);
        fileDataUrl = await ImageCompressor.fileToDataUrl(file);
      }
    } else {
      // Pour les fichiers non-images, contrôle de la limite Vercel Serverless (4 Mo)
      const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4 Mo
      if (file.size > MAX_FILE_SIZE) {
        throw new Error(`Le fichier "${file.name}" (${this.formatBytes(file.size)}) dépasse la limite autorisée de 4 Mo.`);
      }

      if (onProgress) onProgress(30, 'Lecture du fichier...');
      fileDataUrl = await ImageCompressor.fileToDataUrl(file);
    }

    if (onProgress) onProgress(75, 'Envoi sur le réseau Cloud...');

    const packet = {
      type: isImage ? 'PHOTO_MESSAGE' : 'FILE_MESSAGE',
      roomCode: cleanCode,
      sender: sender,
      fileName: finalFileName,
      fileType: finalFileType,
      fileSize: finalFileSize,
      data: fileDataUrl,
      timestamp: Date.now()
    };

    // 1. Envoi réseau WebSocket (en local si actif)
    if (this.networkService) {
      try {
        this.networkService.send(packet);
      } catch (_) {}
    }

    // 2. Mémorisation permanente dans le cache du salon local
    RoomMessagesCache.saveMessage(cleanCode, packet);

    // 3. Journalisation console DevTools
    const sizeFormatted = this.formatBytes(finalFileSize);
    BrowserConsoleLogger.logAttachmentSent(cleanCode, sender, finalFileName, sizeFormatted, isImage, packet);

    // 4. Persistance dans le relais Cloud Vercel et Supabase (synchrone pour garantir l'envoi)
    if (this.userRepository) {
      if (onProgress) onProgress(90, 'Synchronisation des participants...');
      try {
        await this.userRepository.saveUserRoom(senderId, sender, cleanCode);
        await this.userRepository.saveMessage({
          roomCode: cleanCode,
          senderId: senderId,
          senderUsername: sender,
          content: packet.data,
          data: packet.data,
          type: packet.type,
          fileName: finalFileName,
          fileSize: finalFileSize,
          fileType: finalFileType,
          timestamp: packet.timestamp
        });
      } catch (err) {
        console.error('[SendAttachmentUseCase] Erreur synchronisation message :', err);
      }
    }

    if (onProgress) onProgress(100, 'Envoyé avec succès !');
    return packet;
  }

  formatBytes(bytes) {
    if (bytes === 0) return '0 o';
    const k = 1024;
    const sizes = ['o', 'Ko', 'Mo', 'Go'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }
}
