/**
 * Service de journalisation dédié pour la Console Développeur du navigateur (DevTools).
 * Affiche immédiatement et avec un style contrasté tous les messages envoyés et reçus,
 * les fichiers, les notifications et les événements réseau.
 */
export class BrowserConsoleLogger {

  static logMessageSent(roomCode, sender, text, packet) {
    const time = new Date().toLocaleTimeString();
    console.log(
      `%c📤 [MESSAGE ENVOYÉ] Salon: "${roomCode}" | ${time} | "${text}"`,
      'background: #065f46; color: #a7f3d0; font-weight: bold; font-size: 12px; padding: 4px 10px; border-radius: 4px;'
    );
    console.groupCollapsed('%c🔍 Détails de la trame envoyée', 'color: #34d399; font-size: 11px;');
    console.log('%cContenu :', 'color: #10b981; font-weight: bold;', text);
    console.log('%cSalon :', 'color: #94a3b8;', roomCode);
    console.log('%cExpéditeur (Moi) :', 'color: #94a3b8;', sender);
    console.log('%cTrame JSON complète :', 'color: #64748b;', packet);
    console.groupEnd();
  }

  static logMessageReceived(roomCode, sender, text, packet) {
    const time = new Date().toLocaleTimeString();
    console.log(
      `%c📥 [MESSAGE REÇU] De: "${sender}" dans [${roomCode}] | ${time} | "${text}"`,
      'background: #1e3a8a; color: #bfdbfe; font-weight: bold; font-size: 12px; padding: 4px 10px; border-radius: 4px;'
    );
    console.groupCollapsed('%c🔍 Détails de la trame reçue', 'color: #60a5fa; font-size: 11px;');
    console.log('%cContenu :', 'color: #38bdf8; font-weight: bold;', text);
    console.log('%cExpéditeur :', 'color: #94a3b8;', sender);
    console.log('%cSalon :', 'color: #94a3b8;', roomCode);
    console.log('%cTrame JSON complète :', 'color: #64748b;', packet);
    console.groupEnd();
  }

  static logAttachmentSent(roomCode, sender, fileName, fileSize, isPhoto, packet) {
    const time = new Date().toLocaleTimeString();
    const typeLabel = isPhoto ? 'PHOTO ENVOYÉE 📷' : 'FICHIER ENVOYÉ 📎';
    console.log(
      `%c📤 [${typeLabel}] "${fileName}" (${fileSize}) | Salon: "${roomCode}" | ${time}`,
      'background: #581c87; color: #e9d5ff; font-weight: bold; font-size: 12px; padding: 4px 10px; border-radius: 4px;'
    );
    console.groupCollapsed('%c🔍 Détails de la pièce jointe', 'color: #c084fc; font-size: 11px;');
    console.log('%cNom :', 'color: #a855f7; font-weight: bold;', fileName);
    console.log('%cTaille :', 'color: #94a3b8;', fileSize);
    console.log('%cTrame complète :', 'color: #64748b;', packet);
    console.groupEnd();
  }

  static logAttachmentReceived(roomCode, sender, fileName, fileSize, isPhoto, packet) {
    const time = new Date().toLocaleTimeString();
    const typeLabel = isPhoto ? 'PHOTO REÇUE 📷' : 'FICHIER REÇU 📎';
    console.log(
      `%c📥 [${typeLabel}] De "${sender}" : "${fileName}" (${fileSize}) | Salon: "${roomCode}" | ${time}`,
      'background: #4c1d95; color: #ddd6fe; font-weight: bold; font-size: 12px; padding: 4px 10px; border-radius: 4px;'
    );
    console.groupCollapsed('%c🔍 Détails de la pièce jointe reçue', 'color: #a78bfa; font-size: 11px;');
    console.log('%cNom :', 'color: #c084fc; font-weight: bold;', fileName);
    console.log('%cExpéditeur :', 'color: #94a3b8;', sender);
    console.log('%cTrame complète :', 'color: #64748b;', packet);
    console.groupEnd();
  }

  static logRoomEvent(roomCode, eventTitle, details) {
    const time = new Date().toLocaleTimeString();
    console.log(
      `%c👥 [SALON "${roomCode}"] ${eventTitle} | ${time}`,
      'background: #78350f; color: #fef08a; font-weight: bold; font-size: 11px; padding: 3px 8px; border-radius: 4px;',
      details || ''
    );
  }

  static logSupabaseSync(action, payload) {
    console.log(
      `%c⚡ [SUPABASE] ${action}`,
      'background: #134e4a; color: #99f6e4; font-weight: bold; font-size: 10px; padding: 2px 6px; border-radius: 3px;',
      payload || ''
    );
  }
}
