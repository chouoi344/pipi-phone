package com.pipiphone.app;

import java.net.HttpURLConnection;

public final class TrustedOriginLocalGateTest {
    private static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    public static void main(String[] args) throws Exception {
        String active = "http://127.0.0.1:28766";
        LocalNodeServer.origin = active;
        LocalNodeServer.secret = "only-the-running-origin-secret";
        HttpURLConnection local = TrustedOrigin.parse(active).open("/api/status");
        check(LocalNodeServer.secret.equals(local.getRequestProperty("X-Pipi-Local-Gate")),
                "current local origin receives the gate header");
        local.disconnect();
        HttpURLConnection server = TrustedOrigin.parse("http://127.0.0.1:18766").open("/api/status");
        check(server.getRequestProperty("X-Pipi-Local-Gate") == null,
                "another same-host server does not receive the local gate");
        server.disconnect();
        LocalNodeServer.origin = null;
        LocalNodeServer.secret = null;
        HttpURLConnection stopped = TrustedOrigin.parse(active).open("/api/status");
        check(stopped.getRequestProperty("X-Pipi-Local-Gate") == null,
                "stopped local origin does not receive a stale gate");
        stopped.disconnect();
        System.out.println("PASS TrustedOrigin local gate exact-origin routing (3 checks)");
    }
}
