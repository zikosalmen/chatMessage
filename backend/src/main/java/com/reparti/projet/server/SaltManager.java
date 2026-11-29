package com.reparti.projet.server;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.security.SecureRandom;
import java.util.Properties;

/**
 * Gestionnaire de sels cryptographiques uniques par salon.
 *
 * Pour chaque salon (roomCode), génère un sel aléatoire de 128 bits (16 octets)
 * à l'aide de SecureRandom, et le persiste localement sur le disque du serveur
 * (storage/room_salts.properties).
 *
 * Ainsi, chaque salon possède son propre sel indépendant, garantissant que
 * même avec un code identique, les clés dérivées (PBKDF2) sont imprévisibles.
 */
public class SaltManager {

    private static final Properties saltsProperties = new Properties();
    private static final File SALTS_FILE = new File("storage/room_salts.properties");
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    static {
        loadSalts();
    }

    private static synchronized void loadSalts() {
        if (SALTS_FILE.exists()) {
            try (FileInputStream in = new FileInputStream(SALTS_FILE)) {
                saltsProperties.load(in);
            } catch (Exception e) {
                System.err.println("[SaltManager] Erreur chargement fichier des sels : " + e.getMessage());
            }
        }
    }

    private static synchronized void persistSalt(String roomCode, String salt) {
        saltsProperties.setProperty(roomCode, salt);
        try {
            File parent = SALTS_FILE.getParentFile();
            if (parent != null && !parent.exists()) {
                parent.mkdirs();
            }
            try (FileOutputStream out = new FileOutputStream(SALTS_FILE)) {
                saltsProperties.store(out, "CryptoChat - Sels cryptographiques aleatoires et uniques par salon (E2EE PBKDF2)");
            }
        } catch (Exception e) {
            System.err.println("[SaltManager] Erreur sauvegarde sel : " + e.getMessage());
        }
    }

    /**
     * Génère un sel cryptographique aléatoire de 128 bits (16 octets / 32 caractères hexadécimaux).
     */
    public static String generateRandomSalt() {
        byte[] bytes = new byte[16];
        SECURE_RANDOM.nextBytes(bytes);
        StringBuilder sb = new StringBuilder(32);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    /**
     * Récupère le sel existant d'un salon, ou en génère un nouveau et le sauvegarde localement.
     * @param roomCode Code du salon normalisé (ex: "856-875")
     * @return Sel cryptographique hexadécimal unique pour ce salon
     */
    public static synchronized String getOrCreateSalt(String roomCode) {
        if (roomCode == null) return generateRandomSalt();
        String clean = roomCode.trim().toUpperCase();
        String existing = saltsProperties.getProperty(clean);
        if (existing != null && !existing.trim().isEmpty()) {
            return existing.trim();
        }
        String newSalt = generateRandomSalt();
        persistSalt(clean, newSalt);
        return newSalt;
    }
}
