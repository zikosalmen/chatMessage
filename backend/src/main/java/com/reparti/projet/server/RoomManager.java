package com.reparti.projet.server;

import org.java_websocket.WebSocket;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Gestionnaire centralise des salons (Rooms).
 * Assure le routage des messages vers le bon salon a partir du roomCode.
 * Un meme client (WebSocket) peut appartenir simultanement a plusieurs salons differents.
 */
public class RoomManager {

    private final ConcurrentHashMap<String, Room> rooms = new ConcurrentHashMap<>();

    public Room getOrCreateRoom(String roomCode) {
        String normalizedCode = roomCode.trim().toUpperCase();
        return rooms.computeIfAbsent(normalizedCode, Room::new);
    }

    public Room getRoom(String roomCode) {
        if (roomCode == null) return null;
        return rooms.get(roomCode.trim().toUpperCase());
    }

    /**
     * Retire une connexion d'un salon specifique.
     */
    public String removeConnectionFromRoom(WebSocket conn, String roomCode) {
        Room room = getRoom(roomCode);
        if (room != null) {
            String user = room.removeMember(conn);
            if (room.getMemberCount() == 0) {
                rooms.remove(room.getRoomCode());
            }
            return user;
        }
        return null;
    }

    /**
     * Retire une connexion de tous les salons auxquels elle appartenait (ex: deconnexion reseau).
     * @return liste des salons dont l'utilisateur a ete retire
     */
    public List<RoomRemovalResult> removeConnectionFromAllRooms(WebSocket conn) {
        List<RoomRemovalResult> results = new ArrayList<>();
        for (Map.Entry<String, Room> entry : rooms.entrySet()) {
            Room room = entry.getValue();
            String user = room.removeMember(conn);
            if (user != null) {
                results.add(new RoomRemovalResult(room, user));
                if (room.getMemberCount() == 0) {
                    rooms.remove(entry.getKey());
                }
            }
        }
        return results;
    }

    public int getTotalRooms() {
        return rooms.size();
    }

    public static class RoomRemovalResult {
        public final Room room;
        public final String username;

        public RoomRemovalResult(Room room, String username) {
            this.room = room;
            this.username = username;
        }
    }
}
