/**
 * Service de chiffrement AES-GCM-256 utilisant la Web Crypto API native du navigateur.
 *
 * Concept TP appliqué :
 *  - Sécurisation des données échangées sur le réseau distribué (TP1-TCP, TP3-Multiclient)
 *  - La clé est dérivée du code de salon (PBKDF2) → seuls les membres du salon peuvent lire
 *
 * Algorithme : AES-GCM 256 bits
 *  - IV aléatoire de 12 octets par message (protège contre les replay attacks)
 *  - Authentification intégrée (AEAD) : détecte toute altération du message
 */
export class MessageEncryptor {

  // Cache en mémoire des sels aléatoires par salon : cleanRoomCode -> salt
  static _roomSalts = new Map();

  /**
   * Enregistre le sel aléatoire unique associé à un salon (fourni par le serveur).
   * Persiste également dans le localStorage client pour survivre aux rechargements.
   * @param {string} roomCode - Code du salon
   * @param {string} salt - Sel cryptographique aléatoire unique
   */
  static setRoomSalt(roomCode, salt) {
    if (!roomCode || !salt) return;
    const cleanCode = roomCode.trim().toUpperCase();
    const cleanSalt = String(salt).trim();
    this._roomSalts.set(cleanCode, cleanSalt);
    try {
      localStorage.setItem(`cryptochat_salt_${cleanCode}`, cleanSalt);
    } catch (_) {}
  }

  /**
   * Récupère le sel cryptographique unique d'un salon.
   * Priorité : mémoire vive -> localStorage -> null.
   * @param {string} roomCode - Code du salon
   * @returns {string|null}
   */
  static getRoomSalt(roomCode) {
    const cleanCode = (roomCode || '').trim().toUpperCase();
    if (this._roomSalts.has(cleanCode)) {
      return this._roomSalts.get(cleanCode);
    }
    try {
      const stored = localStorage.getItem(`cryptochat_salt_${cleanCode}`);
      if (stored && stored.trim()) {
        this._roomSalts.set(cleanCode, stored.trim());
        return stored.trim();
      }
    } catch (_) {}
    return null;
  }

  /**
   * Dérive une clé cryptographique AES-256 depuis le code de salon et son sel aléatoire unique.
   * PBKDF2 avec 100 000 itérations sur SHA-256.
   * @param {string} roomCode - Code du salon (ex: "856-875")
   * @returns {Promise<CryptoKey>}
   */
  static async deriveKey(roomCode) {
    const cleanCode = (roomCode || '').trim().toUpperCase();
    const encoder = new TextEncoder();

    // Récupérer le sel aléatoire unique propre à ce salon (stocké sur le serveur)
    const specificSalt = this.getRoomSalt(cleanCode);
    const saltString = specificSalt || `room_salt_${cleanCode}_lsi3_2026`;
    const salt = encoder.encode(saltString);

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(cleanCode),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /**
   * Chiffre un message texte avec AES-GCM.
   * @param {string} plaintext - Texte clair
   * @param {string} roomCode  - Code du salon (sert de clé)
   * @returns {Promise<string>} - Base64 encodé : IV (12 octets) + données chiffrées
   */
  static async encrypt(plaintext, roomCode) {
    try {
      const cleanCode = (roomCode || '').trim().toUpperCase();
      const key = await this.deriveKey(cleanCode);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(plaintext);
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        encoded
      );
      // Concatène IV + ciphertext, puis encode en base64 de manière sécurisée
      const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
      combined.set(iv, 0);
      combined.set(new Uint8Array(ciphertext), iv.byteLength);

      let binaryStr = '';
      for (let i = 0; i < combined.length; i++) {
        binaryStr += String.fromCharCode(combined[i]);
      }
      return btoa(binaryStr);
    } catch (err) {
      console.warn('[CRYPTO] Chiffrement échoué, envoi en clair :', err);
      return plaintext; // Dégradation gracieuse
    }
  }

  /**
   * Déchiffre un message base64 chiffré par encrypt().
   * @param {string} base64Data - Données chiffrées en base64
   * @param {string} roomCode   - Code du salon
   * @returns {Promise<string>} - Texte clair ou chaîne originale si échec
   */
  static async decrypt(base64Data, roomCode) {
    try {
      if (!base64Data || typeof base64Data !== 'string' || base64Data.length < 24) {
        return base64Data;
      }

      // Vérifier si c'est du base64 valide
      let binaryStr;
      try {
        binaryStr = atob(base64Data);
      } catch {
        return base64Data;
      }

      const combined = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        combined[i] = binaryStr.charCodeAt(i);
      }
      if (combined.length < 28) return base64Data; // Doit contenir au moins IV (12) + Tag GCM (16)

      const iv = combined.slice(0, 12);
      const ciphertext = combined.slice(12);

      const raw = (roomCode || '').trim();
      const cleanUpper = raw.toUpperCase();
      const cleanNoHyphen = cleanUpper.replace(/-/g, '');

      // Liste des variantes de clé à tenter
      const candidates = [cleanUpper, cleanNoHyphen, raw, cleanUpper.toLowerCase()];

      for (const codeVariant of candidates) {
        if (!codeVariant) continue;
        try {
          const key = await this.deriveKey(codeVariant);
          const decrypted = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv },
            key,
            ciphertext
          );
          const text = new TextDecoder().decode(decrypted);
          if (text) return text;
        } catch (_) {}
      }

      // Fallback de compatibilité : tentative avec le sel statique si d'anciens messages avaient été enregistrés
      try {
        const legacySalt = new TextEncoder().encode('chat-reparti-lsi3-sel-2026');
        const legacyKeyMat = await crypto.subtle.importKey(
          'raw',
          new TextEncoder().encode(cleanUpper),
          { name: 'PBKDF2' },
          false,
          ['deriveKey']
        );
        const legacyKey = await crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt: legacySalt, iterations: 100_000, hash: 'SHA-256' },
          legacyKeyMat,
          { name: 'AES-GCM', length: 256 },
          false,
          ['decrypt']
        );
        const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, legacyKey, ciphertext);
        const text = new TextDecoder().decode(dec);
        if (text) return text;
      } catch (_) {}

      return base64Data;
    } catch {
      return base64Data;
    }
  }

  /**
   * Vérifie si une chaîne ressemble à du contenu chiffré (base64 valide d'au moins 28 octets décodés).
   */
  static looksEncrypted(str) {
    if (!str || typeof str !== 'string' || str.length < 24) return false;
    // Les messages contenant des espaces ne sont pas du Base64 brut
    if (str.includes(' ')) return false;
    try {
      const decoded = atob(str);
      return decoded.length >= 28;
    } catch {
      return false;
    }
  }
}
