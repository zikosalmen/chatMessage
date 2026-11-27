package com.reparti.projet.util;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;

/**
 * Utilitaire cryptographique pour le calcul d'empreinte SHA-256
 * et l'encodage/decodage binaire Base64.
 */
public final class CryptoUtils {

    private CryptoUtils() {}

    public static String bytesToHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    public static String computeSha256(byte[] data) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return bytesToHex(digest.digest(data));
        } catch (Exception e) {
            throw new RuntimeException("Erreur de calcul SHA-256", e);
        }
    }

    public static String computeSha256FromBase64(String base64Data) {
        if (base64Data == null || base64Data.isEmpty()) {
            return computeSha256(new byte[0]);
        }
        // Si le contenu commence par un data URL (ex: data:image/png;base64,...), retirer le prefixe
        int commaIndex = base64Data.indexOf(',');
        String pureBase64 = (commaIndex != -1) ? base64Data.substring(commaIndex + 1) : base64Data;
        byte[] decoded = Base64.getDecoder().decode(pureBase64.trim());
        return computeSha256(decoded);
    }
}
