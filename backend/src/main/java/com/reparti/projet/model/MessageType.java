package com.reparti.projet.model;

/**
 * Types de messages echangés dans le protocole du chat reparti par salon.
 */
public enum MessageType {
    JOIN_ROOM,       // Requête de connexion d'un client a un salon (avec code et pseudo)
    JOIN_SUCCESS,    // Confirmation d'admission dans le salon avec historique et membres
    LEAVE_ROOM,      // Quitter un salon specifique sans deconnecter le client des autres
    USER_JOINED,     // Notification de presence : un utilisateur a rejoint le salon
    USER_LEFT,       // Notification de presence : un utilisateur a quitté le salon
    CHAT_MESSAGE,    // Message texte simple
    FILE_MESSAGE,    // Fichier quelconque avec donnees serialisees et controle SHA-256
    PHOTO_MESSAGE,   // Photo / image avec donnees serialisees et rendu visuel
    SYSTEM_LOG,      // Trame de journalisation transmise en direct a la console web
    ERROR,           // Message d'erreur
    PING,            // Signal de pulsation (Keep-alive)
    PONG             // Reponse de pulsation
}
