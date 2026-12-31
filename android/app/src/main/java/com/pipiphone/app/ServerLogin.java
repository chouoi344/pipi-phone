// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import javax.net.ssl.SSLException;

/** Passwords only travel to this exact server; the returned cookie stays HttpOnly. */
final class ServerLogin {
    static final class Failure extends Exception {
        final String field;
        final boolean retryBeforeWrite;
        Failure(String field, String message) { this(field,message,false); }
        Failure(String field, String message, boolean retryBeforeWrite) {
            super(message);
            this.field = field;
            this.retryBeforeWrite = retryBeforeWrite;
        }
    }

    static final class Session {
        final String setCookie;
        private final String requestCookie;
        Session(String value) { setCookie = value; requestCookie = value.split(";", 2)[0]; }
        boolean installed(String cookies) {
            if (cookies == null) return false;
            for (String cookie : cookies.split(";")) if (requestCookie.equals(cookie.trim())) return true;
            return false;
        }
    }

    private ServerLogin() {}

    static Session login(TrustedOrigin origin, String password) throws Failure {
        if (password.isEmpty()) throw new Failure("password", "请先输入屁屁机密码。");
        if (password.length() > 256) throw new Failure("password", "密码太长了，请检查后再试。");
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection connection = null;
            boolean writeStarted = false;
            try {
                connection = origin.open("/api/login");
                connection.setConnectTimeout(15000); connection.setReadTimeout(15000);
                connection.setRequestMethod("POST"); connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Origin", origin.value);
                connection.setRequestProperty("X-Pipi-State-Mode", "delta");
                connection.setRequestProperty("X-Pipi-Message-Coverage", "pages");
                connection.setRequestProperty("Connection", "close");
                byte[] body = new JSONObject().put("password", password).toString().getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream output = connection.getOutputStream()) {
                    // A first write can fail after the server has already received it.
                    writeStarted = true;
                    output.write(body);
                }
                finally { java.util.Arrays.fill(body, (byte)0); }
                int status = connection.getResponseCode();
                if (status >= 300 && status < 400)
                    throw new Failure("address", "这个网址会跳转到其他地址。请填写屁屁机最终打开的网址。");
                if (status == 401) throw new Failure("password", "密码不对，请再试一次。");
                if (status == 429) throw new Failure("form", "试的次数太多了，请过一会儿再试。");
                if (status != 200) {
                    String code = errorCode(connection);
                    if ("SETUP_REQUIRED".equals(code))
                        throw new Failure("form", "这部屁屁机还没设置密码，请先用浏览器打开这个网址，设置好密码后再来登录。");
                    if ("SETUP_CLOSED".equals(code))
                        throw new Failure("form", "请由管理员在服务器终端重设访问密码后再登录。");
                    if (status == 404) throw new Failure("address", "这个网址没有找到屁屁机，请检查网址是否填对。");
                    throw new Failure("form", "这部屁屁机暂时无法登录，请稍后再试。（" + status + "）");
                }
                // Only response headers are needed here; delta headers avoid sending full history.
                for (Map.Entry<String,List<String>> entry : connection.getHeaderFields().entrySet()) {
                    if (!"Set-Cookie".equalsIgnoreCase(entry.getKey())) continue;
                    for (String cookie : entry.getValue()) {
                        if (validSessionCookie(cookie)) return new Session(cookie);
                    }
                }
                throw new Failure("form", "服务器没有提供有效的登录凭据，请检查屁屁机服务后重试。");
            } catch (SSLException unsafe) {
                if (origin.isPrivateHost())
                    throw new Failure("address", "这个内网地址没有开启加密证书；如果是局域网普通连接，请在前面加上 http:// 再试。");
                throw new Failure("address", "这个网址的安全证书有问题，请修好证书后再连接。");
            } catch (UnknownHostException missing) {
                throw new Failure("address", "找不到这个网址，请检查网址和网络。", !writeStarted);
            } catch (SocketTimeoutException timeout) {
                throw new Failure("form", "连接花的时间太久了，请检查网络后再试。", !writeStarted);
            } catch (IOException offline) {
                boolean retryable = !writeStarted && (offline instanceof java.io.EOFException || offline instanceof java.net.SocketException);
                if (attempt == 0 && retryable) continue;
                throw new Failure("form", "暂时连不上这部屁屁机，请检查网址和网络后再试。",
                        !writeStarted && offline instanceof java.net.SocketException);
            } catch (JSONException invalid) {
                throw new IllegalStateException("Unable to encode login request", invalid);
            } finally { if (connection != null) connection.disconnect(); }
        }
        throw new Failure("form", "暂时连不上这部屁屁机，请检查网址和网络后再试。");
    }

    static boolean validSessionCookie(String cookie) {
        if (cookie.length() > 4096 || cookie.indexOf('\r') >= 0 || cookie.indexOf('\n') >= 0) return false;
        String[] parts = cookie.split(";");
        if (!parts[0].matches("pipi_session=[a-f0-9]{64}")) return false;
        boolean httpOnly = false, rootPath = false;
        for (int i=1; i<parts.length; i++) {
            String attribute = parts[i].trim();
            if (attribute.equalsIgnoreCase("HttpOnly")) httpOnly = true;
            if (attribute.equalsIgnoreCase("Path=/")) rootPath = true;
            if (attribute.regionMatches(true,0,"Domain=",0,7)) return false;
        }
        return httpOnly && rootPath;
    }

    private static String errorCode(HttpURLConnection connection) throws IOException {
        InputStream stream = connection.getErrorStream();
        if (stream == null) return "";
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024]; int count;
            while ((count = input.read(buffer)) != -1) {
                if (output.size() + count > 8192) return "";
                output.write(buffer,0,count);
            }
            try { return new JSONObject(output.toString("UTF-8")).optString("code"); }
            catch (JSONException nonJson) { return ""; }
        }
    }
}
