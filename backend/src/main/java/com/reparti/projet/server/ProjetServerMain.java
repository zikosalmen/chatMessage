package com.reparti.projet.server;

/**
 * Point d'entree executable du serveur reparti de projet.
 */
public class ProjetServerMain {

    public static final int DEFAULT_PORT = 8887;

    public static void main(String[] args) {
        int port = DEFAULT_PORT;

        // 1. Priorite : Variable d'environnement PORT (Heroku, Render, Railway, Docker)
        String envPort = System.getenv("PORT");
        if (envPort != null && !envPort.trim().isEmpty()) {
            try {
                port = Integer.parseInt(envPort.trim());
                System.out.println("[CONFIG] Port detecte via variable d'environnement PORT : " + port);
            } catch (NumberFormatException ignored) {}
        }

        // 2. Argument de ligne de commande (ex: java -jar server.jar 9000)
        if (args != null && args.length > 0) {
            try {
                port = Integer.parseInt(args[0].trim());
                System.out.println("[CONFIG] Port defini via argument : " + port);
            } catch (NumberFormatException e) {
                System.err.println("[CONFIG] Port invalide '" + args[0] + "', port conserve : " + port);
            }
        }

        ProjetWebSocketServer server = new ProjetWebSocketServer(port);

        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            System.out.println("\n[CryptoChat] Arret du serveur en cours...");
            try {
                server.stop();
            } catch (Exception ignored) {}
        }));

        try {
            server.start();
        } catch (Exception e) {
            System.err.println("[CryptoChat] Erreur fatale au demarrage : " + e.getMessage());
            e.printStackTrace();
            System.exit(1);
        }
    }
}
