import { env } from '../../core/config/env.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';

/**
 * Service réseau gérant la connexion physique WebSocket et les trames réseau.
 * Sur Vercel (HTTPS sans WS_URL), la connexion est désactivée silencieusement
 * et Supabase Realtime prend le relais pour le temps réel multi-appareils.
 */
export class WebSocketNetworkService {
  constructor() {
    this.ws = null;
    this.messageHandlers = [];
    this.statusHandlers = [];
    this.url = env.wsUrl;
    this._disabled = !this.url || !this.url.trim();
    if (this._disabled) {
      console.info(
        '%c🌐 [CryptoChat] Mode Cloud Vercel détecté — WebSocket Java désactivé. Supabase Realtime assure le temps réel multi-appareils.',
        'background: #0c1a2e; color: #38bdf8; font-weight: bold; font-size: 11px; padding: 4px 8px; border-radius: 4px;'
      );
    }
  }

  get isDisabled() {
    return this._disabled;
  }

  onMessage(callback) {
    this.messageHandlers.push(callback);
  }

  onStatusChange(callback) {
    this.statusHandlers.push(callback);
  }

  connect(customUrl) {
    if (this._disabled) return; // Mode cloud : pas de WebSocket Java
    const targetUrl = customUrl || this.url;
    if (!targetUrl) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return;
    }

    try {
      this.ws = new WebSocket(targetUrl);
    } catch (err) {
      console.error('[RESEAU] Erreur création socket :', err);
      this.notifyStatus(false, err.message);
      return;
    }

    this.ws.onopen = () => {
      this.notifyStatus(true, 'Connecté');
    };

    this.ws.onmessage = (event) => {
      try {
        const packet = JSON.parse(event.data);
        this.messageHandlers.forEach(handler => handler(packet));
      } catch (err) {
        console.error('[RESEAU] Erreur parsing JSON :', err);
      }
    };

    this.ws.onclose = () => {
      this.notifyStatus(false, 'Déconnecté');
    };

    this.ws.onerror = () => {
      // Erreur silencieuse : le serveur Java peut être indisponible en mode cloud
      this.notifyStatus(false, 'Erreur réseau');
    };
  }

  send(packet) {
    if (this._disabled) return false;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(packet));
      return true;
    }
    return false;
  }

  close() {
    if (this.ws) {
      this.ws.close();
    }
  }

  isConnected() {
    return !this._disabled && this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  notifyStatus(connected, message) {
    this.statusHandlers.forEach(handler => handler(connected, message));
  }
}
