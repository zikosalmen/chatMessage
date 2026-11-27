package com.reparti.projet.server;

import com.reparti.projet.model.MessagePacket;
import com.reparti.projet.model.MessageType;
import com.reparti.projet.util.CryptoUtils;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * Test unitaire et d'integration pour les salons par code,
 * la diffusion de messages et la validation d'integrite SHA-256.
 */
public class ProjetServerIntegrationTest {

    private ProjetWebSocketServer server;
    private int port = 18889;

    @Before
    public void setUp() throws Exception {
        server = new ProjetWebSocketServer(port);
        server.start();
        Thread.sleep(200);
    }

    @After
    public void tearDown() throws Exception {
        if (server != null) {
            server.stop();
        }
    }

    private static class TestClient extends WebSocketClient {
        final BlockingQueue<MessagePacket> queue = new LinkedBlockingQueue<>();

        public TestClient(URI serverUri) {
            super(serverUri);
        }

        @Override
        public void onOpen(ServerHandshake handshakedata) {}

        @Override
        public void onMessage(String message) {
            queue.offer(MessagePacket.fromJson(message));
        }

        @Override
        public void onClose(int code, String reason, boolean remote) {}

        @Override
        public void onError(Exception ex) {}

        public MessagePacket waitForPacketOfType(MessageType type, long timeoutMs) throws InterruptedException {
            long deadline = System.currentTimeMillis() + timeoutMs;
            while (System.currentTimeMillis() < deadline) {
                MessagePacket p = queue.poll(100, TimeUnit.MILLISECONDS);
                if (p != null && p.getType() == type) {
                    return p;
                }
            }
            return null;
        }

        public MessagePacket waitForPacketOfTypeAndRoom(MessageType type, String roomCode, long timeoutMs) throws InterruptedException {
            long deadline = System.currentTimeMillis() + timeoutMs;
            while (System.currentTimeMillis() < deadline) {
                MessagePacket p = queue.poll(100, TimeUnit.MILLISECONDS);
                if (p != null && p.getType() == type && (roomCode == null || roomCode.equalsIgnoreCase(p.getRoomCode()))) {
                    return p;
                }
            }
            return null;
        }
    }

    @Test
    public void testSameRoomCodeConnectionAndChat() throws Exception {
        URI uri = new URI("ws://localhost:" + port);

        // 1. Client 1 (Alice) rejoint ROOM_LSI3
        TestClient clientA = new TestClient(uri);
        Assert.assertTrue(clientA.connectBlocking(2, TimeUnit.SECONDS));

        MessagePacket joinA = new MessagePacket(MessageType.JOIN_ROOM);
        joinA.setRoomCode("ROOM_LSI3");
        joinA.setSender("Alice");
        clientA.send(joinA.toJson());

        MessagePacket respA = clientA.waitForPacketOfType(MessageType.JOIN_SUCCESS, 2000);
        Assert.assertNotNull("Alice doit recevoir JOIN_SUCCESS", respA);
        Assert.assertEquals("ROOM_LSI3", respA.getRoomCode());
        Assert.assertTrue(respA.getUserList().contains("Alice"));

        // 2. Client 2 (Bob) rejoint le MEME salon ROOM_LSI3
        TestClient clientB = new TestClient(uri);
        Assert.assertTrue(clientB.connectBlocking(2, TimeUnit.SECONDS));

        MessagePacket joinB = new MessagePacket(MessageType.JOIN_ROOM);
        joinB.setRoomCode("ROOM_LSI3");
        joinB.setSender("Bob");
        clientB.send(joinB.toJson());

        MessagePacket respB = clientB.waitForPacketOfType(MessageType.JOIN_SUCCESS, 2000);
        Assert.assertNotNull("Bob doit recevoir JOIN_SUCCESS", respB);
        Assert.assertTrue(respB.getUserList().contains("Bob"));
        Assert.assertTrue(respB.getUserList().contains("Alice"));

        // Alice doit recevoir la notification USER_JOINED pour Bob
        MessagePacket joinedA = clientA.waitForPacketOfType(MessageType.USER_JOINED, 2000);
        Assert.assertNotNull("Alice doit recevoir USER_JOINED", joinedA);
        Assert.assertEquals("Bob", joinedA.getSender());

        // 3. Message texte diffuse dans le salon
        MessagePacket msg = new MessagePacket(MessageType.CHAT_MESSAGE);
        msg.setRoomCode("ROOM_LSI3");
        msg.setText("Bonjour tout le monde dans ROOM_LSI3 !");
        clientA.send(msg.toJson());

        // Bob doit recevoir le message
        MessagePacket bobRecv = clientB.waitForPacketOfType(MessageType.CHAT_MESSAGE, 2000);
        Assert.assertNotNull("Bob doit recevoir CHAT_MESSAGE", bobRecv);
        Assert.assertEquals("Alice", bobRecv.getSender());
        Assert.assertEquals("Bonjour tout le monde dans ROOM_LSI3 !", bobRecv.getText());

        // 4. Test envoi de fichier avec empreinte SHA-256
        byte[] fileBytes = "Contenu de demonstration pour le projet reparti".getBytes(StandardCharsets.UTF_8);
        String base64 = Base64.getEncoder().encodeToString(fileBytes);
        String sha256 = CryptoUtils.computeSha256(fileBytes);

        MessagePacket filePkt = new MessagePacket(MessageType.FILE_MESSAGE);
        filePkt.setRoomCode("ROOM_LSI3");
        filePkt.setFileName("rapport.pdf");
        filePkt.setFileType("application/pdf");
        filePkt.setFileSize((long) fileBytes.length);
        filePkt.setData(base64);
        filePkt.setSha256(sha256);

        clientA.send(filePkt.toJson());

        // Bob doit recevoir le fichier et le SHA-256 doit correspondre
        MessagePacket fileRecv = clientB.waitForPacketOfType(MessageType.FILE_MESSAGE, 2000);
        Assert.assertNotNull("Bob doit recevoir FILE_MESSAGE", fileRecv);
        Assert.assertEquals("rapport.pdf", fileRecv.getFileName());
        Assert.assertEquals(sha256, fileRecv.getSha256());

        // 5. Test Multi-Salons : Alice rejoint un second salon ROOM_DEUX
        MessagePacket joinA2 = new MessagePacket(MessageType.JOIN_ROOM);
        joinA2.setRoomCode("ROOM_DEUX");
        joinA2.setSender("Alice");
        clientA.send(joinA2.toJson());

        MessagePacket respA2 = clientA.waitForPacketOfTypeAndRoom(MessageType.JOIN_SUCCESS, "ROOM_DEUX", 2000);
        Assert.assertNotNull("Alice doit pouvoir rejoindre un deuxieme salon", respA2);
        Assert.assertEquals("ROOM_DEUX", respA2.getRoomCode());

        clientA.close();
        clientB.close();
    }
}
