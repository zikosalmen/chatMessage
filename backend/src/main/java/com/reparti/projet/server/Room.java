package com.reparti.projet.server;

import com.reparti.projet.model.MessagePacket;
import com.reparti.projet.model.MessageType;
import org.java_websocket.WebSocket;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Represente un salon de discussion identifie par un code de salon (roomCode).
 * Tous les clients connectes avec le meme code partagent cette instance.
 * Applique les notions de concurrence et de synchronisation du TP3 et la diffusion du TP4.
 */
public class Room {

    private final String roomCode;
    private final String salt;
    // Association concurrente : WebSocket <-> Pseudonyme de l'utilisateur
    private final ConcurrentHashMap<WebSocket, String> members = new ConcurrentHashMap<>();
    // Historique glissant des messages recents (limite a 50 pour eviter l'encombrement)
    private final List<MessagePacket> recentHistory = Collections.synchronizedList(new ArrayList<>());
    private static final int MAX_HISTORY = 50;

    public Room(String roomCode) {
        this(roomCode, SaltManager.getOrCreateSalt(roomCode));
    }

    public Room(String roomCode, String salt) {
        this.roomCode = roomCode;
        this.salt = (salt != null && !salt.trim().isEmpty()) ? salt.trim() : SaltManager.getOrCreateSalt(roomCode);
    }

    public String getRoomCode() {
        return roomCode;
    }

    public String getSalt() {
        return salt;
    }

    public synchronized boolean isUsernameTaken(String username) {
        return hasMember(username);
    }

    public synchronized boolean hasMember(String username) {
        if (username == null) return false;
        for (String existing : members.values()) {
            if (existing.equalsIgnoreCase(username.trim())) {
                return true;
            }
        }
        return false;
    }

    public synchronized void replaceConnection(String username, WebSocket newConn) {
        if (username == null || newConn == null) return;
        List<WebSocket> toRemove = new ArrayList<>();
        for (Map.Entry<WebSocket, String> entry : members.entrySet()) {
            if (entry.getValue().equalsIgnoreCase(username.trim())) {
                toRemove.add(entry.getKey());
            }
        }
        for (WebSocket oldSocket : toRemove) {
            members.remove(oldSocket);
        }
        members.put(newConn, username.trim());
    }

    public synchronized boolean addMember(WebSocket conn, String username) {
        if (hasMember(username)) {
            return false;
        }
        members.put(conn, username.trim());
        return true;
    }

    public synchronized String removeMember(WebSocket conn) {
        return members.remove(conn);
    }

    public List<String> getMemberNames() {
        List<String> list = new ArrayList<>(members.values());
        Collections.sort(list);
        return list;
    }

    public int getMemberCount() {
        return members.size();
    }

    public String getUsername(WebSocket conn) {
        return members.get(conn);
    }

    public void addHistory(MessagePacket packet) {
        synchronized (recentHistory) {
            recentHistory.add(packet);
            if (recentHistory.size() > MAX_HISTORY) {
                recentHistory.remove(0);
            }
        }
    }

    public List<MessagePacket> getRecentHistory() {
        synchronized (recentHistory) {
            return new ArrayList<>(recentHistory);
        }
    }

    /**
     * Diffuse un paquet a l'ensemble des membres du salon (technique du Chat/Multicast du TP4).
     * Controle les ecritures concurrentes pour eviter le melange d'octets.
     * @param packet le paquet a envoyer au format JSON
     * @param exclude membre optionnel a exclure (ex: l'expediteur si deja mis a jour)
     */
    public void broadcast(MessagePacket packet, WebSocket exclude) {
        String json = packet.toJson();
        for (Map.Entry<WebSocket, String> entry : members.entrySet()) {
            WebSocket socket = entry.getKey();
            if (exclude == null || !socket.equals(exclude)) {
                if (socket.isOpen()) {
                    try {
                        socket.send(json);
                    } catch (Exception e) {
                        System.err.println("[ROOM " + roomCode + "] Erreur d'envoi a " + entry.getValue() + " : " + e.getMessage());
                    }
                }
            }
        }
    }
}
