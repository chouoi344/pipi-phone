package com.pipiphone.app;

import android.util.LruCache;
import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.regex.Pattern;
import java.util.regex.Matcher;

/** Private, bounded streaming cache. Its host supplies the real current identity. */
final class MediaDiskCache {
    static final long MAX_BYTES = 500L * 1024 * 1024, MAX_RESPONSE = 20L * 1024 * 1024;
    static final int HOT_BYTES=8*1024*1024, HOT_ENTRY=512*1024;
    static final long MAX_AGE = 365L * 86400000;
    private static final Pattern MEDIA = Pattern.compile("/api/media/[a-f0-9]{32,64}\\.(?:png|jpg|jpeg|webp|gif|webm|ogg|mp3|m4a|mp4|wav|aac|flac)(?:\\?thumb=(?:128|320|640))?");
    private static final Pattern RANGE = Pattern.compile("bytes=([0-9]*)-([0-9]*)",Pattern.CASE_INSENSITIVE);
    interface Host {
        String origin();
        String cookie();
        HttpURLConnection open(String origin, String path, String cookie) throws IOException;
        void unauthorized(String origin, String cookie);
        void receivedCookies(HttpURLConnection connection, String origin, String cookie);
        void failed(IOException error);
    }
    interface Clock { long now(); }
    interface Cleared { void done(IOException error); }
    static final class Response {
        final int status;
        final String mime, reason;
        final Map<String,String> headers;
        final InputStream body;
        Response(int status,String reason,String mime,Map<String,String> headers,InputStream body) {
            this.status=status;this.reason=reason;this.mime=mime;this.headers=headers;this.body=body;
        }
    }
    private static final class Session {
        final String origin, scope, cookieDigest;
        final File directory;
        final long generation;
        volatile boolean network;
        Session(File root,String origin,String scope,String cookie,long generation,boolean network) {
            this.origin=origin;this.scope=scope;this.cookieDigest=CompatNotificationBinding.cookieDigest(cookie);
            this.directory=new File(root,digest(origin+"\n"+scope));this.generation=generation;this.network=network;
        }
    }
    private static final class Hot {
        final Session owner;
        final byte[] data;
        final String mime;
        final long created;
        Hot(Session owner,byte[] data,String mime,long created){this.owner=owner;this.data=data;this.mime=mime;this.created=created;}
    }
    private final File root;
    private final Host host;
    private final Executor cleanup;
    private final Clock clock;
    private final long maximum, responseLimit, lifetime;
    private final ReentrantReadWriteLock diskLock=new ReentrantReadWriteLock();
    private final LruCache<String,Hot> hot=new LruCache<String,Hot>(HOT_BYTES){@Override protected int sizeOf(String key,Hot entry){return entry.data.length;}};
    private volatile Session session;
    private volatile long generation, bytes;
    private volatile boolean resetting;
    private volatile boolean closed;
    private final Set<File> temporaryFiles=new HashSet<>();
    private boolean indexed;
    private long reservations;
    private int writers, clearing;

    MediaDiskCache(File root,Host host,Executor cleanup) { this(root,host,cleanup,System::currentTimeMillis,MAX_BYTES,MAX_RESPONSE,MAX_AGE); }
    MediaDiskCache(File root,Host host,Executor cleanup,Clock clock,long maximum,long responseLimit,long lifetime) {
        this.root=root;this.host=host;this.cleanup=cleanup;this.clock=clock;this.maximum=maximum;this.responseLimit=responseLimit;this.lifetime=lifetime;
    }
    static boolean accepts(String path) { return path != null && MEDIA.matcher(path).matches(); }
    static String requestKey(String path,String encodedPath,String query,String fragment) {
        if (path == null || !path.equals(encodedPath) || fragment != null) return null;
        String key=path+(query == null ? "" : "?"+query);return accepts(key) ? key : null;
    }
    private static final class Span {
        final long start,end;
        Span(long start,long end) { this.start=start;this.end=end; }
    }
    // RFC 7233 2.1: ignore unsupported/malformed ranges; clamp decimal overflow.
    private static long decimal(String value) {
        int first=0;while(first<value.length()-1 && value.charAt(first)=='0')first++;
        value=value.substring(first);
        return value.length()>19 || value.length()==19 && value.compareTo("9223372036854775807")>0 ? Long.MAX_VALUE : Long.parseLong(value);
    }
    private static Span span(String range,long length) {
        if (range == null || range.length()>1024 || range.indexOf('\r')>=0 || range.indexOf('\n')>=0) return null;
        Matcher match=RANGE.matcher(range.trim());if (!match.matches() || match.group(1).isEmpty() && match.group(2).isEmpty()) return null;
        if (match.group(1).isEmpty()) { long count=decimal(match.group(2));return count==0 || length==0 ? new Span(-1,-1) : new Span(Math.max(0,length-count),length-1); }
        long start=decimal(match.group(1)),end=match.group(2).isEmpty() ? length-1 : decimal(match.group(2));
        if (!match.group(2).isEmpty() && new java.math.BigInteger(match.group(2)).compareTo(new java.math.BigInteger(match.group(1)))<0) return null;
        return start>=length ? new Span(-1,-1) : new Span(start,Math.min(end,length-1));
    }
    static String formatSize(long bytes) {
        if (bytes < 1024) return bytes+" B";
        if (bytes < 1024L*1024) return String.format(java.util.Locale.ROOT,"%.1f KiB",bytes/1024d);
        return String.format(java.util.Locale.ROOT,"%.1f MiB",bytes/(1024d*1024d));
    }
    long size() { return bytes; }
    int hotSize() { return hot.size(); }
    synchronized void close() { closed=true;generation++;session=null;hot.evictAll(); }

    synchronized void bind(String origin,String scope,String cookie,boolean verified) {
        if (closed) return;
        Session previous=session;
        String identity=CompatNotificationBinding.cookieDigest(cookie);
        if (origin==null || scope==null || !scope.matches("[a-f0-9]{64}") || identity.isEmpty()) { clear(true);return; }
        if (previous != null && previous.origin.equals(origin) && previous.scope.equals(scope) && previous.cookieDigest.equals(identity)) {
            boolean promoted=!previous.network&&verified;previous.network|=verified;
            if(promoted)cleanup.execute(()->{synchronized(MediaDiskCache.this){if(current(previous))try{saveIdentity(previous);}catch(IOException error){host.failed(error);}}});
            return;
        }
        Session next=new Session(root,origin,scope,cookie,++generation,verified);session=next;indexed=false;hot.evictAll();bytes=0;
        cleanup.execute(() -> {
            synchronized (MediaDiskCache.this) {
                if (session != next) return;
                diskLock.writeLock().lock();try {
                    File[] directories=root.listFiles();
                    if (directories != null) for (File directory:directories) if (!directory.equals(next.directory)) removeTree(directory);
                    if (next.network && current(next)) saveIdentity(next);
                    trim();indexed=true;
                } catch (IOException error) { host.failed(error); }finally{diskLock.writeLock().unlock();}
            }
        });
    }
    void clear(boolean revoke) { clear(revoke,error -> {}); }
    synchronized void clear(boolean revoke,Cleared completed) {
        if (closed) return;
        Session previous=session;
        long reset=++generation;resetting=true;clearing++;hot.evictAll();
        session=revoke || previous == null ? null : new Session(root,previous.origin,previous.scope,host.cookie(),reset,previous.network);
        if(session!=null && session.cookieDigest.isEmpty())session=null;
        cleanup.execute(() -> {
            IOException failure=null;
            synchronized (MediaDiskCache.this) {
                diskLock.writeLock().lock();try { removeTree(root);bytes=0;indexed=true; }
                catch (IOException error) { failure=error;host.failed(error); }
                finally { resetting=--clearing!=0;diskLock.writeLock().unlock(); }
            }
            completed.done(failure);
        });
    }
    synchronized void remove(String path) {
        if (closed || !accepts(path)) return;
        hot.remove(path);
        final Session expected=session;
        cleanup.execute(() -> {
            synchronized (MediaDiskCache.this) {
                if (session != expected || expected == null) return;
                try { eraseCounted(new File(expected.directory,name(path))); }
                catch (IOException error) { host.failed(error); }
            }
        });
    }
    private boolean current(Session expected) {
        return session == expected && generation == expected.generation && !resetting && !expected.cookieDigest.isEmpty()
                && expected.origin.equals(host.origin()) && expected.cookieDigest.equals(CompatNotificationBinding.cookieDigest(host.cookie()));
    }

    private void saveIdentity(Session expected) throws IOException {
        diskLock.writeLock().lock();try{
        if (!expected.directory.isDirectory() && !expected.directory.mkdirs()) throw new IOException("无法创建媒体缓存目录");
        if (identityMatches(expected.directory,expected.origin,expected.scope,expected.cookieDigest))return;
        File temporary=new File(expected.directory,".identity.tmp"),identity=new File(expected.directory,".identity");
        try (DataOutputStream output=new DataOutputStream(new FileOutputStream(temporary))) { output.writeUTF(expected.origin);output.writeUTF(expected.scope);output.writeUTF(expected.cookieDigest); }
        erase(identity);
        if (!temporary.renameTo(identity)) { erase(temporary);throw new IOException("无法提交媒体缓存身份"); }
        }finally{diskLock.writeLock().unlock();}
    }
    private static boolean identityMatches(File directory,String origin,String scope,String cookieDigest) throws IOException {
        File file=new File(directory,".identity");if (!file.isFile())return false;
        try (DataInputStream input=new DataInputStream(new FileInputStream(file))) { return origin.equals(input.readUTF()) && scope.equals(input.readUTF()) && cookieDigest.equals(input.readUTF()); }
        catch(java.io.EOFException | java.io.UTFDataFormatException error){return false;}
    }
    /** Caller independently rechecks live private preferences and cookie before posting. No bind/network. */
    static byte[] cachedBytes(File root,String origin,String scope,String cookieDigest,String path,int maximumBytes) throws IOException {
        if (origin==null || scope==null || !scope.matches("[a-f0-9]{64}") || cookieDigest==null || !cookieDigest.matches("[a-f0-9]{64}") || !accepts(path) || maximumBytes<=0)return null;
        File directory=new File(root,digest(origin+"\n"+scope));if (!identityMatches(directory,origin,scope,cookieDigest))return null;
        File file=new File(directory,name(path));if(!file.isFile())return null;byte[] result;
        try (DataInputStream input=new DataInputStream(new FileInputStream(file))) {
            long stamp=input.readLong(),created=stamp<0 ? -stamp : stamp,at=System.currentTimeMillis();String type=stamp<0 ? input.readUTF() : mime(path);long length=stamp<0 ? input.readLong() : input.available();
            if(created<=0 || created>at || at-created>=MAX_AGE || !validMime(type) || !type.startsWith("image/"))return null;
            int count=input.available();if(count>maximumBytes || count!=length)return null;result=new byte[count];input.readFully(result);
        }
        return file.isFile() && identityMatches(directory,origin,scope,cookieDigest) ? result : null;
    }
    Response intercept(String path,boolean allowNetwork) { return intercept(path,null,allowNetwork); }
    Response interceptWebView(String path,String range,boolean allowNetwork) {
        Response response=intercept(path,range,allowNetwork,true);
        if(response!=null && response.status==206 && !response.headers.containsKey("X-Pipi-Media-Scope")){try{response.body.close();}catch(IOException error){host.failed(error);}return null;}
        if(response!=null && response.status>=400){try{if(response.body!=null)response.body.close();}catch(IOException error){host.failed(error);}Map<String,String> headers=new HashMap<>(response.headers);headers.put("Content-Length","0");return new Response(response.status,response.reason,response.mime,headers,null);}
        return response;
    }
    /** MainActivity checks GET, exact origin, encoded path and the query allowlist. */
    Response intercept(String path,String range,boolean allowNetwork) { return intercept(path,range,allowNetwork,false); }
    private Response intercept(String path,String range,boolean allowNetwork,boolean webView) {
        if (!accepts(path)) return null;
        Session expected=session;
        if (expected == null || !current(expected)) return null;
        File file=new File(expected.directory,name(path));
        try {
            Response cached=readCached(path,file,range,expected,webView);if(cached!=null)return cached;
            if (!expected.network || !allowNetwork) return null;
            String cookie=host.cookie();
            if (!current(expected) || !expected.cookieDigest.equals(CompatNotificationBinding.cookieDigest(cookie))) return null;
            HttpURLConnection connection=host.open(expected.origin,path,cookie);
            boolean handedOff=false;
            try {
                connection.setUseCaches(false);
                connection.setConnectTimeout(8000);connection.setReadTimeout(20000);
                connection.setRequestProperty("Accept-Encoding","identity");
                int status=connection.getResponseCode();
                if(status<100 || status>599)return null;
                if (!current(expected)) return null;
                host.receivedCookies(connection,expected.origin,cookie);
                if (status == 401) synchronized (this) { if (current(expected)) { host.unauthorized(expected.origin,cookie);clear(true); } }
                if (status == 403 || status == 404 || status == 410) remove(path);
                if (status >= 300 && status < 400) return null;
                String reason=connection.getResponseMessage();
                reason=reason==null?"":reason.replaceAll("[^\\x20-\\x7E]"," ").trim();
                String contentLength=connection.getHeaderField("Content-Length");
                long length=contentLength != null && contentLength.matches("[0-9]{1,18}") ? Long.parseLong(contentLength) : -1;
                InputStream input=status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                if (input == null) input=new ByteArrayInputStream(new byte[0]);
                final HttpURLConnection opened=connection;
                final int responseStatus=status;
                InputStream body=new FilterInputStream(input) {
                    long position;
                    private void check() throws IOException { if ((responseStatus==200 || responseStatus==206) && !current(expected)) { close();throw new IOException("媒体登录身份已失效"); } }
                    @Override public int read() throws IOException { byte[] one=new byte[1];int n=read(one,0,1);return n<0 ? -1 : one[0]&255; }
                    @Override public int read(byte[] buffer,int offset,int count) throws IOException { check();int n=in.read(buffer,offset,count);if(n>0)position+=n;check();return n; }
                    @Override public long skip(long count) throws IOException { check();long n=in.skip(count);position+=n;check();return n; }
                    @Override public int available() throws IOException { check();return length>=0 ? (int)Math.min(Integer.MAX_VALUE,Math.max(0,length-position)) : in.available(); }
                    @Override public void close() throws IOException { try { super.close(); } finally { opened.disconnect(); } }
                };
                String type=connection.getContentType();
                if (type == null) type=mime(path);else type=type.split(";",2)[0];
                if (!validMime(type))type=mime(path);
                boolean completeBeforeReply=status == 200 && (range != null && RANGE.matcher(range.trim()).matches() || webView && length<0);
                if (status == 200 && length <= responseLimit && current(expected)) { body=cache(body,file,expected,length,type,completeBeforeReply);if(body==null)return null; }
                if (completeBeforeReply) {
                    if (length > responseLimit) { body.close();return null; }
                    // A partial response is published only after the complete file commits.
                    try (InputStream full=body) { byte[] buffer=new byte[8192];while(full.read(buffer)!=-1) {} }
                    synchronized(this){if (!current(expected) || !file.isFile())return null;return intercept(path,range,false,webView);}
                }
                Map<String,String> responseHeaders=status == 200 ? headers(length,lifetime/1000) : new HashMap<>();
                if (status != 200) { responseHeaders.put("Cache-Control","no-store");if(length>=0)responseHeaders.put("Content-Length",Long.toString(length));String contentRange=connection.getHeaderField("Content-Range");if(contentRange!=null && contentRange.matches("bytes (?:[0-9]+-[0-9]+|\\*)/[0-9]+"))responseHeaders.put("Content-Range",contentRange); }
                responseHeaders.put("Content-Type",type);responseHeaders.put("Vary","Cookie");
                if(webView && status<400){responseHeaders.remove("Content-Type");responseHeaders.remove("Content-Length");}
                handedOff=true;
                return new Response(status,reason.isEmpty() ? "HTTP response" : reason,type,responseHeaders,body);
            } finally { if (!handedOff) connection.disconnect(); }
        } catch (IOException error) { host.failed(error);return null; }
    }
    private Response readCached(String path,File file,String range,Session expected,boolean webView) throws IOException {
        if(!current(expected))return null;
        Hot entry=hot.get(path);
        if(entry!=null){
            long remaining=entry.created+lifetime-clock.now();
            if(entry.owner==expected&&entry.created>0&&entry.created<=clock.now()&&remaining>0){
                diskLock.readLock().lock();try{if(file.isFile())file.setLastModified(clock.now());}finally{diskLock.readLock().unlock();}
                return cachedResponse(new DataInputStream(new ByteArrayInputStream(entry.data)),entry.data.length,entry.mime,remaining/1000,range,expected,webView);
            }
            hot.remove(path);
        }
        IOException invalid=null;boolean stale=false;
        diskLock.readLock().lock();try{
            if(!current(expected)||!file.isFile())return null;
            DataInputStream input=new DataInputStream(new FileInputStream(file));
            try{
                long stamp=input.readLong(),created=stamp<0?-stamp:stamp;String type=stamp<0?input.readUTF():mime(path);
                long length=stamp<0?input.readLong():input.available(),offset=file.length()-input.available();
                if(!validMime(type)||length!=file.length()-offset)throw new IOException("媒体缓存头或长度无效");
                long remaining=created+lifetime-clock.now();
                if(created>0&&created<=clock.now()&&remaining>0){
                    if(!file.setLastModified(clock.now()))host.failed(new IOException("无法更新媒体缓存访问时间"));
                    // Avatar and gallery thumbnail URLs are explicit. Large originals
                    // and audio always stay streaming, outside the small Java heap.
                    if(path.contains("?thumb=")&&type.startsWith("image/")&&length<=HOT_ENTRY){
                        byte[] bytes=new byte[(int)length];input.readFully(bytes);input.close();
                        hot.put(path,new Hot(expected,bytes,type,created));
                        return cachedResponse(new DataInputStream(new ByteArrayInputStream(bytes)),length,type,remaining/1000,range,expected,webView);
                    }
                    return cachedResponse(input,length,type,remaining/1000,range,expected,webView);
                }
                input.close();stale=true;
            }catch(IOException failure){input.close();invalid=failure;}
        }finally{diskLock.readLock().unlock();}
        if(stale||invalid!=null)synchronized(this){if(current(expected))eraseCounted(file);}
        if(invalid!=null)throw invalid;
        return null;
    }
    private Response cachedResponse(DataInputStream input,long total,String type,long seconds,String range,Session expected,boolean webView) throws IOException {
        Span wanted=span(range,total);Map<String,String> result=headers(total,seconds);result.put("Content-Type",type);
        result.put("Vary","Cookie");result.put("X-Pipi-Media-Scope",expected.scope);
        if (wanted!=null && wanted.start<0) { input.close();result.put("Cache-Control","no-store");result.put("Content-Range","bytes */"+total);result.put("Content-Length","0");return new Response(416,"Range Not Satisfiable",type,result,new ByteArrayInputStream(new byte[0])); }
        final long start=wanted==null ? 0 : wanted.start,count=wanted==null ? total : wanted.end-wanted.start+1;
        long skipped=0;if(!webView)while(skipped<start){long n=input.skip(start-skipped);if(n<=0){input.close();throw new IOException("媒体缓存内容截断");}skipped+=n;}
        InputStream body=new FilterInputStream(input) {
            // WebView 83/124 first verify available(), then skip the original
            // Range start themselves. Retain the full address space for that seek.
            long position=webView ? 0 : start;final long end=start+count;
            private void check() throws IOException { if (!current(expected)) { close();throw new IOException("媒体登录身份已失效"); } }
            @Override public int read() throws IOException { byte[] one=new byte[1];int n=read(one,0,1);return n<0 ? -1 : one[0]&255; }
            @Override public int read(byte[] buffer,int offset,int amount) throws IOException { check();if(amount==0)return 0;if(position>=end)return -1;int n=in.read(buffer,offset,(int)Math.min(end-position,amount));if(n<0)throw new IOException("媒体缓存内容截断");position+=n;return n; }
            @Override public long skip(long amount) throws IOException { check();long n=in.skip(Math.min(Math.max(0,amount),(webView?total:end)-position));position+=n;return n; }
            @Override public int available() throws IOException { check();return (int)Math.min((webView?total:end)-position,in.available()); }
        };
        if (wanted!=null) { result.put("Content-Range","bytes "+wanted.start+"-"+wanted.end+"/"+total);result.put("Content-Length",Long.toString(count)); }
        if(webView){result.remove("Content-Type");result.remove("Content-Length");}
        return new Response(wanted==null ? 200 : 206,wanted==null ? "OK" : "Partial Content",type,result,body);
    }
    private InputStream cache(InputStream input,File destination,Session expected,long length,String type,boolean bounded) throws IOException {
        final long lengthOffset=10+type.length();
        final long reserved=(length < 0 ? responseLimit : length)+lengthOffset+8;
        final File temporary;
        final DataOutputStream output;
        synchronized (this) {
            if (!current(expected) || !indexed || writers >= 2 || reserved > maximum) { input.close();return null; }
            reservations+=reserved;
            try {
                if (bytes+reservations > maximum) trim();
                if (bytes+reservations > maximum) { input.close();reservations-=reserved;return null; }
                if (!expected.directory.isDirectory() && !expected.directory.mkdirs()) throw new IOException("无法创建媒体缓存目录");
                if (!identityMatches(expected.directory,expected.origin,expected.scope,expected.cookieDigest)) saveIdentity(expected);
                temporary=new File(expected.directory,UUID.randomUUID()+".tmp");
                output=new DataOutputStream(new FileOutputStream(temporary));
                try { output.writeLong(-clock.now());output.writeUTF(type);output.writeLong(length); }
                catch (IOException error) {
                    try{output.close();}catch(IOException closeError){error.addSuppressed(closeError);}
                    try{erase(temporary);}catch(IOException clearError){error.addSuppressed(clearError);}
                    throw error;
                }
                writers++;temporaryFiles.add(temporary);
            } catch (IOException error) { reservations-=reserved;host.failed(error);input.close();return null; }
        }
        return new FilterInputStream(input) {
            long count;
            boolean writing=true,finished,closed;
            private synchronized void finish(boolean complete) {
                if (!writing) return;
                writing=false;
                boolean committed=false;
                try {
                    output.close();
                    synchronized (MediaDiskCache.this) {
                        diskLock.writeLock().lock();try{
                        if (complete && current(expected) && (length < 0 || count == length)) {
                            try (java.io.RandomAccessFile completeFile=new java.io.RandomAccessFile(temporary,"rw")) { completeFile.seek(lengthOffset);completeFile.writeLong(count); }
                            long before=destination.length(),written=temporary.length();
                            if (!temporary.renameTo(destination)) {
                                if (!destination.isFile()) throw new IOException("无法提交媒体缓存");
                                erase(temporary);
                            } else { committed=true;bytes+=written-before;if (!destination.setLastModified(clock.now())) host.failed(new IOException("无法更新媒体缓存访问时间")); }
                        } else erase(temporary);
                        }finally{diskLock.writeLock().unlock();}
                    }
                } catch (IOException error) { host.failed(error); }
                finally {
                    if(!committed)try {erase(temporary);}catch(IOException error){host.failed(error);}
                    synchronized (MediaDiskCache.this) {
                        reservations-=reserved;writers--;temporaryFiles.remove(temporary);
                        if (!MediaDiskCache.this.closed) cleanup.execute(() -> { synchronized (MediaDiskCache.this) { try { if (bytes+reservations > maximum) trim(); } catch (IOException error) { host.failed(error); } } });
                    }
                }
            }
            @Override public int read() throws IOException { byte[] one=new byte[1];int n=read(one,0,1);return n < 0 ? -1 : one[0]&255; }
            @Override public synchronized int read(byte[] buffer,int offset,int amount) throws IOException {
                if (closed) throw new IOException("媒体流已关闭");
                if (!current(expected)) { close();throw new IOException("媒体登录身份已失效"); }
                try {
                    int n=in.read(buffer,offset,amount);
                    if (!current(expected)) { close();throw new IOException("媒体登录身份已失效"); }
                    if (n < 0) { finished=true;finish(true); }
                    else if (writing) {
                        count+=n;
                        if (count > responseLimit || (length >= 0 && count > length)) { finish(false);if(bounded){super.close();throw new IOException("媒体内容超过缓存限制或声明长度");} }
                        else try { output.write(buffer,offset,n); } catch (IOException error) { host.failed(error);finish(false); }
                    }
                    return n;
                } catch (IOException error) { finish(false);throw error; }
            }
            @Override public synchronized long skip(long amount) throws IOException {
                if (amount <= 0) return 0;
                byte[] buffer=new byte[(int)Math.min(8192,amount)];long skipped=0;
                while (skipped < amount) { int n=read(buffer,0,(int)Math.min(buffer.length,amount-skipped));if (n < 0) break;skipped+=n; }
                return skipped;
            }
            @Override public boolean markSupported() { return false; }
            @Override public void mark(int limit) {}
            @Override public void reset() throws IOException { throw new IOException("媒体缓存流不支持回退"); }
            @Override public synchronized void close() throws IOException { if (closed) return;closed=true;finish(finished);super.close(); }
        };
    }
    private void trim() throws IOException {
        diskLock.writeLock().lock();try{
        File[] directories=root.listFiles();List<File> entries=new ArrayList<>();long total=0;
        if (directories != null) for (File directory:directories) {
            File[] files=directory.listFiles();
            if (files != null) for (File file:files) if (file.getName().equals(".identity")) continue;else if (!file.getName().endsWith(".tmp")) {
                long born;
                try (DataInputStream input=new DataInputStream(new FileInputStream(file))) { born=input.readLong();if(born<0)born=-born; }
                catch (IOException error) { eraseCached(file);continue; }
                if (born <= 0 || born > clock.now() || born+lifetime <= clock.now()) { eraseCached(file);continue; }
                entries.add(file);total+=file.length();
            } else if (!temporaryFiles.contains(file)) erase(file);
        }
        Collections.sort(entries,(left,right) -> Long.compare(left.lastModified(),right.lastModified()));
        for (File file:entries) {
            if (total+reservations <= maximum) break;
            long length=file.length();eraseCached(file);total-=length;
        }
        bytes=total;
        }finally{diskLock.writeLock().unlock();}
    }
    private void eraseCached(File file) throws IOException {for(String path:hot.snapshot().keySet())if(name(path).equals(file.getName()))hot.remove(path);erase(file);}
    private void eraseCounted(File file) throws IOException {diskLock.writeLock().lock();try{long length=file.length();eraseCached(file);bytes=Math.max(0,bytes-length);}finally{diskLock.writeLock().unlock();}}
    private static void erase(File file) throws IOException { if (file.exists() && !file.delete()) throw new IOException("无法清理媒体缓存"); }
    private static void removeTree(File file) throws IOException {
        File[] children=file.listFiles();if (children != null) for (File child:children) removeTree(child);erase(file);
    }
    private static String name(String path) { return path.substring("/api/media/".length()).replace("?thumb=",".thumb-"); }
    private static Map<String,String> headers(long length,long seconds) {
        Map<String,String> headers=new HashMap<>();
        headers.put("Cache-Control","private, max-age="+Math.max(0,seconds)+", immutable");headers.put("X-Content-Type-Options","nosniff");
        headers.put("Accept-Ranges","bytes");
        if (length >= 0) headers.put("Content-Length",Long.toString(length));
        return headers;
    }
    private static String mime(String path) {
        int query=path.indexOf('?');if(query>=0)path=path.substring(0,query);
        switch (path.substring(path.lastIndexOf('.')+1)) {
            case "png":return "image/png";case "jpg":case "jpeg":return "image/jpeg";case "gif":return "image/gif";case "webp":return "image/webp";
            case "webm":return "video/webm";case "ogg":return "audio/ogg";case "mp3":return "audio/mpeg";case "m4a":return "audio/mp4";case "mp4":return "video/mp4";
            case "wav":return "audio/wav";case "aac":return "audio/aac";case "flac":return "audio/flac";default:throw new IllegalArgumentException("未支持的媒体格式");
        }
    }
    private static boolean validMime(String value) { return value.length()<=80 && value.matches("[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+"); }
    private static String digest(String value) {
        try {
            byte[] bytes=MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));StringBuilder result=new StringBuilder(64);
            for (byte part:bytes) result.append(String.format(java.util.Locale.ROOT,"%02x",part&255));return result.toString();
        } catch (NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
    }
}
