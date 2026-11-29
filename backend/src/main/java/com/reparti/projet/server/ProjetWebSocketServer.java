package com.reparti.projet.server;

import com.reparti.projet.model.MessagePacket;
import com.reparti.projet.model.MessageType;
import com.reparti.projet.util.CryptoUtils;
import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;

import java.io.File;
import java.io.FileOutputStream;
import java.net.InetSocketAddress;
import java.util.Base64;
import java.util.List;

/**
 * Serveur WebSocket distributeur multi-salons.
 * Permet a un meme client d'acceder simultanement a plusieurs conversations (salons).
 */
public class ProjetWebSocketServer extends WebSocketServer {

    private final RoomManager roomManager = new RoomManager();
    private final File storageDir = new File("storage/uploads");

    public ProjetWebSocketServer(int port) {
        super(new InetSocketAddress("0.0.0.0", port));
        if (!storageDir.exists()) {
            storageDir.mkdirs();
        }
    }

    @Override
    public void onStart() {
        System.out.println("==================================================================");
        System.out.println(" [CryptoChat SERVEUR] Demarre sur ws://0.0.0.0:" + getPort());
        System.out.println(" [CryptoChat SERVEUR] Salons multiples par client actif");
        System.out.println(" [CryptoChat SERVEUR] Repertoire de stockage : " + storageDir.getAbsolutePath());
        System.out.println("==================================================================");
    }

    @Override
    public void onOpen(WebSocket conn, ClientHandshake handshake) {
        System.out.println("[CONNEXION] Nouvelle liaison physique entrante depuis " + conn.getRemoteSocketAddress());
    }

    @Override
    public void onClose(WebSocket conn, int code, String reason, boolean remote) {
        // Retirer la connexion de TOUS les salons auxquels elle participait
        List<RoomManager.RoomRemovalResult> removals = roomManager.removeConnectionFromAllRooms(conn);
        for (RoomManager.RoomRemovalResult res : removals) {
            Room room = res.room;
            String username = res.username;
            // Ne diffuser USER_LEFT que si l'utilisateur n'a plus d'autre connexion active dans ce salon
            if (!room.hasMember(username)) {
                System.out.println("[-] Depart de " + username + " du salon " + room.getRoomCode());

                MessagePacket leftPkt = new MessagePacket(MessageType.USER_LEFT);
                leftPkt.setRoomCode(room.getRoomCode());
                leftPkt.setSender(username);
                leftPkt.setText(username + " a quitté le salon.");
                leftPkt.setUserList(room.getMemberNames());
                leftPkt.setTimestamp(System.currentTimeMillis());
                room.broadcast(leftPkt, null);

                emitRoomLog(room, "WARN", "Utilisateur déconnecté : " + username + " a quitté le salon " + room.getRoomCode());
            }
        }
    }

    @Override
    public void onMessage(WebSocket conn, String message) {
        try {
            MessagePacket packet = MessagePacket.fromJson(message);
            if (packet == null || packet.getType() == null) {
                sendError(conn, "Format de trame JSON invalide.");
                return;
            }

            switch (packet.getType()) {
                case JOIN_ROOM:
                    handleJoinRoom(conn, packet);
                    break;

                case LEAVE_ROOM:
                    handleLeaveRoom(conn, packet);
                    break;

                case CHAT_MESSAGE:
                    handleChatMessage(conn, packet);
                    break;

                case FILE_MESSAGE:
                    handleFileMessage(conn, packet);
                    break;

                case PHOTO_MESSAGE:
                    handlePhotoMessage(conn, packet);
                    break;

                case PING:
                    MessagePacket pong = new MessagePacket(MessageType.PONG);
                    conn.send(pong.toJson());
                    break;

                default:
                    sendError(conn, "Type d'action non supporte : " + packet.getType());
                    break;
            }

        } catch (Exception e) {
            System.err.println("[ERREUR] Traitement trame : " + e.getMessage());
            sendError(conn, "Erreur interne de traitement : " + e.getMessage());
        }
    }

    @Override
    public void onError(WebSocket conn, Exception ex) {
        System.err.println("[SOCKET ERROR] " + (conn != null ? conn.getRemoteSocketAddress() : "null") + " : " + ex.getMessage());
    }

    // --- Gestionnaires d'evenements metier ---

    private void handleJoinRoom(WebSocket conn, MessagePacket packet) {
        String code = packet.getRoomCode() != null ? packet.getRoomCode().trim().toUpperCase() : "";
        String user = packet.getSender() != null ? packet.getSender().trim() : "";

        if (code.isEmpty() || user.isEmpty()) {
            sendError(conn, "Le code de salon et le pseudonyme sont obligatoires.");
            return;
        }

        Room room = roomManager.getOrCreateRoom(code);
        boolean isNewMember = false;

        synchronized (room) {
            String existingUser = room.getUsername(conn);
            if (existingUser != null && existingUser.equalsIgnoreCase(user)) {
                // Déjà présent sur ce même socket dans ce salon (reconnexion / rafraîchissement)
                isNewMember = false;
            } else if (room.hasMember(user)) {
                // L'utilisateur est déjà enregistré dans ce salon : mise à jour de la socket sans re-notifier
                room.replaceConnection(user, conn);
                isNewMember = false;
            } else {
                // Nouveau membre effectif dans le salon
                isNewMember = room.addMember(conn, user);
                if (!isNewMember) {
                    sendError(conn, "Le pseudonyme '" + user + "' est déjà utilisé dans le salon '" + code + "'.");
                    return;
                }
            }
        }

        System.out.println("[+] " + user + " est dans le salon " + code + " (Nouveau membre: " + isNewMember + ", Total: " + room.getMemberCount() + ")");

        // 1. Confirmer l'entree au client
        MessagePacket successPkt = new MessagePacket(MessageType.JOIN_SUCCESS);
        successPkt.setRoomCode(code);
        successPkt.setSender(user);
        successPkt.setText("Bienvenue dans le salon " + code + " !");
        successPkt.setUserList(room.getMemberNames());
        successPkt.setSalt(room.getSalt());
        conn.send(successPkt.toJson());

        // 2. Envoyer les messages de l'historique recent de ce salon
        List<MessagePacket> history = room.getRecentHistory();
        for (MessagePacket histPkt : history) {
            conn.send(histPkt.toJson());
        }

        // 3. Notifier les autres membres du salon UNIQUEMENT si c'est un nouveau membre réel
        if (isNewMember) {
            MessagePacket joinedPkt = new MessagePacket(MessageType.USER_JOINED);
            joinedPkt.setRoomCode(code);
            joinedPkt.setSender(user);
            joinedPkt.setText(user + " a rejoint le salon.");
            joinedPkt.setUserList(room.getMemberNames());
            joinedPkt.setSalt(room.getSalt());
            joinedPkt.setTimestamp(System.currentTimeMillis());
            room.broadcast(joinedPkt, conn);
        }

        // 4. Log systeme
        emitRoomLog(room, "SUCCESS", "[SALON " + code + "] Connexion de '" + user + "' (Membres: " + room.getMemberCount() + ")");
    }

    private void handleLeaveRoom(WebSocket conn, MessagePacket packet) {
        String code = packet.getRoomCode();
        if (code == null) return;

        String user = roomManager.removeConnectionFromRoom(conn, code);
        Room room = roomManager.getRoom(code);

        if (user != null && room != null) {
            // Diffuser USER_LEFT uniquement si l'utilisateur est complètement sorti du salon
            if (!room.hasMember(user)) {
                MessagePacket leftPkt = new MessagePacket(MessageType.USER_LEFT);
                leftPkt.setRoomCode(code);
                leftPkt.setSender(user);
                leftPkt.setText(user + " a quitté ce salon.");
                leftPkt.setUserList(room.getMemberNames());
                leftPkt.setTimestamp(System.currentTimeMillis());
                room.broadcast(leftPkt, null);

                emitRoomLog(room, "WARN", "Utilisateur " + user + " a quitté le salon " + code);
            }
        }
    }

    private void handleChatMessage(WebSocket conn, MessagePacket packet) {
        Room room = roomManager.getRoom(packet.getRoomCode());
        if (room == null || room.getUsername(conn) == null) {
            sendError(conn, "Vous n'etes pas membre du salon " + packet.getRoomCode());
            return;
        }

        String sender = room.getUsername(conn);
        packet.setSender(sender);
        packet.setTimestamp(System.currentTimeMillis());

        room.addHistory(packet);
        room.broadcast(packet, conn);

        emitRoomLog(room, "INFO", "[" + room.getRoomCode() + "] De: " + sender + " | \"" + truncate(packet.getText(), 40) + "\"");
    }

    private void handleFileMessage(WebSocket conn, MessagePacket packet) {
        Room room = roomManager.getRoom(packet.getRoomCode());
        if (room == null || room.getUsername(conn) == null) {
            sendError(conn, "Salon non autorise.");
            return;
        }

        String sender = room.getUsername(conn);
        packet.setSender(sender);
        packet.setTimestamp(System.currentTimeMillis());

        // Verification SHA-256
        String actualSha256 = CryptoUtils.computeSha256FromBase64(packet.getData());
        if (packet.getSha256() != null && !packet.getSha256().isEmpty()) {
            if (!packet.getSha256().equalsIgnoreCase(actualSha256)) {
                sendError(conn, "Echec de verification de securite : Empreinte SHA-256 invalide sur le fichier.");
                emitRoomLog(room, "ERROR", "[" + room.getRoomCode() + "] SHA-256 non conforme pour '" + packet.getFileName() + "'");
                return;
            }
        } else {
            packet.setSha256(actualSha256);
        }

        persistFileLocally(packet.getFileName(), packet.getData());

        room.addHistory(packet);
        room.broadcast(packet, conn);

        emitRoomLog(room, "SUCCESS", "[" + room.getRoomCode() + "] Fichier: " + packet.getFileName()
                + " (" + packet.getFileSize() + " o) par " + sender + " (SHA-256 valide)");
    }

    private void handlePhotoMessage(WebSocket conn, MessagePacket packet) {
        Room room = roomManager.getRoom(packet.getRoomCode());
        if (room == null || room.getUsername(conn) == null) {
            sendError(conn, "Salon non autorise.");
            return;
        }

        String sender = room.getUsername(conn);
        packet.setSender(sender);
        packet.setTimestamp(System.currentTimeMillis());

        String actualSha256 = CryptoUtils.computeSha256FromBase64(packet.getData());
        packet.setSha256(actualSha256);

        persistFileLocally(packet.getFileName(), packet.getData());

        room.addHistory(packet);
        room.broadcast(packet, conn);

        emitRoomLog(room, "SUCCESS", "[" + room.getRoomCode() + "] Photo: " + packet.getFileName()
                + " par " + sender + " (SHA-256 valide)");
    }

    private void persistFileLocally(String fileName, String base64Data) {
        try {
            if (base64Data == null || base64Data.isEmpty()) return;
            int commaIndex = base64Data.indexOf(',');
            String pureBase64 = (commaIndex != -1) ? base64Data.substring(commaIndex + 1) : base64Data;
            byte[] bytes = Base64.getDecoder().decode(pureBase64.trim());

            String safeName = System.currentTimeMillis() + "_" + (fileName != null ? fileName.replaceAll("[^a-zA-Z0-9._-]", "_") : "file.bin");
            File target = new File(storageDir, safeName);
            try (FileOutputStream fos = new FileOutputStream(target)) {
                fos.write(bytes);
            }
        } catch (Exception e) {
            System.err.println("[STOCKAGE] Impossible de persister le fichier : " + e.getMessage());
        }
    }

    public void emitRoomLog(Room room, String level, String event) {
        MessagePacket logPkt = new MessagePacket(MessageType.SYSTEM_LOG);
        logPkt.setRoomCode(room.getRoomCode());
        logPkt.setLogLevel(level);
        logPkt.setLogEvent(event);
        room.broadcast(logPkt, null);
    }

    private void sendError(WebSocket conn, String errorMsg) {
        MessagePacket err = new MessagePacket(MessageType.ERROR);
        err.setText(errorMsg);
        try {
            conn.send(err.toJson());
        } catch (Exception ignored) {}
    }

    private String truncate(String s, int maxLen) {
        if (s == null) return "";
        return s.length() <= maxLen ? s : s.substring(0, maxLen) + "...";
    }

    public RoomManager getRoomManager() {
        return roomManager;
    }
}
