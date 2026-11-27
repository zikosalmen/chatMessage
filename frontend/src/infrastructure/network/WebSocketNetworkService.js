import { env } from '../../core/config/env.js';
import { BrowserConsoleLogger } from '../logging/BrowserConsoleLogger.js';

/**
 * Service réseau gérant la connexion physique WebSocket et les trames réseau.
 */
export class WebSocketNetworkService {
  constructor() {
    this.ws = null;
    this.messageHandlers = [];
    this.statusHandlers = [];
    this.url = env.wsUrl;
  }

  onMessage(callback) {
    this.messageHandlers.push(callback);
  }

  onStatusChange(callback) {
    this.statusHandlers.push(callback);
  }

  connect(customUrl) {
    const targetUrl = customUrl || this.url;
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

    this.ws.onerror = (err) => {
      console.error('[RESEAU] Erreur de communication');
    };
  }

  send(packet) {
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
    return this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  notifyStatus(connected, message) {
    this.statusHandlers.forEach(handler => handler(connected, message));
  }
}
