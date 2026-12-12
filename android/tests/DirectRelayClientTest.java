package com.pipiphone.app;

import com.sun.net.httpserver.HttpServer;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public final class DirectRelayClientTest {
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void main(String[] args) throws Exception {
        // 1. Target validation blocks loopback/localhost/userinfo/non-http when not in test mode
        check(!DirectRelayClient.isAllowedTarget("http://127.0.0.1:8000/v1/chat/completions", false),
                "loopback IPv4 must be rejected");
        check(!DirectRelayClient.isAllowedTarget("http://localhost:8000/v1/chat/completions", false),
                "localhost must be rejected");
        check(!DirectRelayClient.isAllowedTarget("https://user:pass@relay.example/v1/chat/completions", false),
                "userinfo must be rejected");
        check(!DirectRelayClient.isAllowedTarget("file:///etc/passwd", false),
                "non-http scheme must be rejected");
        check(DirectRelayClient.isAllowedTarget("http://127.0.0.1:18080/v1/chat/completions", true),
                "loopback allowed only in test mode");

        // 2. Real local HTTP POST verifies headers, body, response status/text, and forbidden header stripping
        AtomicReference<String> seenAuth = new AtomicReference<>();
        AtomicReference<String> seenCookie = new AtomicReference<>();
        AtomicReference<String> seenGate = new AtomicReference<>();
        AtomicReference<String> seenBody = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            seenAuth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            seenCookie.set(exchange.getRequestHeaders().getFirst("Cookie"));
            seenGate.set(exchange.getRequestHeaders().getFirst("X-Pipi-Local-Gate"));
            try (InputStream in = exchange.getRequestBody()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                int n;
                while ((n = in.read(chunk)) != -1) buf.write(chunk, 0, n);
                seenBody.set(buf.toString(StandardCharsets.UTF_8.name()));
            }
            byte[] reply = "{\"choices\":[{\"message\":{\"content\":\"hello-android\"}}]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, reply.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(reply);
            }
        });
        server.createContext("/v1/error", exchange -> {
            byte[] reply = "{\"error\":{\"message\":\"rate limit\"}}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Retry-After", "7");
            exchange.sendResponseHeaders(429, reply.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(reply);
            }
        });
        server.start();
        int port = server.getAddress().getPort();
        DirectRelayClient client = new DirectRelayClient(true);
        try {
            CountDownLatch latch1 = new CountDownLatch(1);
            AtomicReference<String> out1 = new AtomicReference<>();
            JSONObject headers = new JSONObject()
                    .put("Authorization", "Bearer sk-android-1")
                    .put("Cookie", "pipi_session=secret")
                    .put("X-Pipi-Local-Gate", "gate-secret");
            boolean started = client.start(
                    "0123456789abcdef0123456789abcdef",
                    "http://127.0.0.1:" + port + "/v1/chat/completions",
                    headers,
                    "{\"model\":\"m1\",\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}",
                    15_000,
                    payload -> { out1.set(payload); latch1.countDown(); }
            );
            check(started, "start should accept valid request");
            check(latch1.await(5, TimeUnit.SECONDS), "callback should complete");
            JSONObject parsed1 = new JSONObject(out1.get());
            check(parsed1.getInt("status") == 200, "status should be 200");
            check(parsed1.getString("text").contains("hello-android"), "response text should match");
            check("Bearer sk-android-1".equals(seenAuth.get()), "Authorization should be forwarded");
            check(seenCookie.get() == null, "Cookie header must be stripped");
            check(seenGate.get() == null, "X-Pipi-Local-Gate header must be stripped");
            check(seenBody.get().contains("\"model\":\"m1\""), "body should match");

            // 3. Non-2xx error stream is captured cleanly
            CountDownLatch latch2 = new CountDownLatch(1);
            AtomicReference<String> out2 = new AtomicReference<>();
            client.start(
                    "fedcba9876543210fedcba9876543210",
                    "http://127.0.0.1:" + port + "/v1/error",
                    new JSONObject(),
                    "{}",
                    15_000,
                    payload -> { out2.set(payload); latch2.countDown(); }
            );
            check(latch2.await(5, TimeUnit.SECONDS), "error callback should complete");
            JSONObject parsed2 = new JSONObject(out2.get());
            check(parsed2.getInt("status") == 429, "status should be 429");
            check("7".equals(parsed2.getString("retryAfter")), "retry delay should be preserved");
            check(parsed2.getString("text").contains("rate limit"), "error body should be preserved");

            // 4. Calling start() after close() returns false cleanly without throwing RejectedExecutionException
            client.close();
            boolean afterClose = client.start(
                    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    "http://127.0.0.1:" + port + "/v1/chat/completions",
                    new JSONObject(),
                    "{}",
                    15_000,
                    payload -> {}
            );
            check(!afterClose, "start after close must return false cleanly");

            System.out.println("PASS DirectRelayClientTest (4/4)");
        } finally {
            client.close();
            server.stop(0);
        }
    }
}
