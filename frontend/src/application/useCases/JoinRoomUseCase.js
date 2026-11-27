import { BrowserConsoleLogger } from '../../infrastructure/logging/BrowserConsoleLogger.js';

export class JoinRoomUseCase {
  constructor(networkService) {
    this.networkService = networkService;
  }

  execute(roomCode, username) {
    const packet = {
      type: 'JOIN_ROOM',
      roomCode: roomCode.trim().toUpperCase(),
      sender: username.trim(),
      timestamp: Date.now()
    };

    this.networkService.send(packet);
    BrowserConsoleLogger.logRoomEvent(packet.roomCode, 'Demande d\'accès au salon envoyée', {
      utilisateur: username
    });
  }
}
