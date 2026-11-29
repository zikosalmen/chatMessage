package com.reparti.projet.model;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;

import java.util.List;

/**
 * Entite de donnees transportee sur le reseau.
 * Serialisee et deserialisee au format JSON sans recourir a ObjectInputStream (securite).
 */
public class MessagePacket {

    private static final Gson GSON = new GsonBuilder().create();

    private MessageType type;
    private String roomCode;
    private String sender;
    private String text;
    private String fileName;
    private String fileType;
    private Long fileSize;
    private String sha256;
    private String data;          // Donnees binaires serialisees en Base64
    private List<String> userList; // Liste des membres presents dans le salon
    private Long timestamp;       // Horodatage UNIX en millisecondes
    private String logEvent;      // Description de l'evenement pour la console web
    private String logLevel;      // INFO, SUCCESS, WARN, ERROR, NETWORK
    private Boolean encrypted;    // Indicateur de chiffrement de bout en bout
    private String salt;          // Sel cryptographique aléatoire unique associé au salon (E2EE PBKDF2)

    public MessagePacket() {
        this.timestamp = System.currentTimeMillis();
    }

    public MessagePacket(MessageType type) {
        this();
        this.type = type;
    }

    // --- Methodes utilitaires de serialisation / deserialisation ---

    public String toJson() {
        return GSON.toJson(this);
    }

    public static MessagePacket fromJson(String json) {
        return GSON.fromJson(json, MessagePacket.class);
    }

    // --- Getters et Setters ---

    public MessageType getType() { return type; }
    public void setType(MessageType type) { this.type = type; }

    public String getRoomCode() { return roomCode; }
    public void setRoomCode(String roomCode) { this.roomCode = roomCode; }

    public String getSender() { return sender; }
    public void setSender(String sender) { this.sender = sender; }

    public String getText() { return text; }
    public void setText(String text) { this.text = text; }

    public String getFileName() { return fileName; }
    public void setFileName(String fileName) { this.fileName = fileName; }

    public String getFileType() { return fileType; }
    public void setFileType(String fileType) { this.fileType = fileType; }

    public Long getFileSize() { return fileSize; }
    public void setFileSize(Long fileSize) { this.fileSize = fileSize; }

    public String getSha256() { return sha256; }
    public void setSha256(String sha256) { this.sha256 = sha256; }

    public String getData() { return data; }
    public void setData(String data) { this.data = data; }

    public List<String> getUserList() { return userList; }
    public void setUserList(List<String> userList) { this.userList = userList; }

    public Long getTimestamp() { return timestamp; }
    public void setTimestamp(Long timestamp) { this.timestamp = timestamp; }

    public String getLogEvent() { return logEvent; }
    public void setLogEvent(String logEvent) { this.logEvent = logEvent; }

    public String getLogLevel() { return logLevel; }
    public void setLogLevel(String logLevel) { this.logLevel = logLevel; }

    public Boolean getEncrypted() { return encrypted; }
    public void setEncrypted(Boolean encrypted) { this.encrypted = encrypted; }

    public String getSalt() { return salt; }
    public void setSalt(String salt) { this.salt = salt; }
}
