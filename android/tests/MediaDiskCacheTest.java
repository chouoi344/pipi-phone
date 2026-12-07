package com.pipiphone.app;

import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.URL;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

public final class MediaDiskCacheTest {
    static final String COOKIE="pipi_session="+"a".repeat(64), SCOPE="b".repeat(64);
    static int cases;
    static void check(boolean value,String reason) { if (!value) throw new AssertionError(reason); }
    static String path(int n) { return "/api/media/"+String.format("%064x",n)+".png"; }
    static byte[] consume(MediaDiskCache.Response response) throws IOException {
        check(response != null,"response exists");try (InputStream input=response.body;ByteArrayOutputStream output=new ByteArrayOutputStream()) { input.transferTo(output);return output.toByteArray(); }
    }
    static final class Fixture implements AutoCloseable, MediaDiskCache.Host {
        final File root;
        final HttpServer server;
        final AtomicInteger requests=new AtomicInteger(),unauthorized=new AtomicInteger();
        final List<IOException> errors=new ArrayList<>();
        final String serverOrigin;
        String currentOrigin,cookie=COOKIE,lastCookie="";
        String lastRange,lastTarget,contentType="image/png";
        byte[] body=new byte[256];
        int status=200;
        boolean chunked;
        HttpURLConnection fake;
        long now=System.currentTimeMillis();
        final MediaDiskCache cache;
        Fixture(long limit,long response,long lifetime) throws IOException {
            root=Files.createTempDirectory("pipi-media-cache-").toFile();
            Arrays.fill(body,(byte)42);
            server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            server.createContext("/api/media/",exchange -> {
                requests.incrementAndGet();lastCookie=exchange.getRequestHeaders().getFirst("Cookie");lastRange=exchange.getRequestHeaders().getFirst("Range");lastTarget=exchange.getRequestURI().toString();
                int code=COOKIE.equals(lastCookie) ? status : 401;
                exchange.getResponseHeaders().set("Content-Type",contentType);
                if(status==206)exchange.getResponseHeaders().set("Content-Range","bytes 0-"+(body.length-1)+"/"+body.length);
                exchange.sendResponseHeaders(code,chunked ? 0 : body.length);
                try { exchange.getResponseBody().write(body); } finally { exchange.close(); }
            });
            server.start();serverOrigin="http://127.0.0.1:"+server.getAddress().getPort();currentOrigin=serverOrigin;
            cache=new MediaDiskCache(root,this,Runnable::run,() -> now,limit,response,lifetime);
            cache.bind(serverOrigin,SCOPE,cookie,true);
        }
        @Override public String origin() { return currentOrigin; }
        @Override public String cookie() { return cookie; }
        @Override public HttpURLConnection open(String origin,String path,String cookie) throws IOException {
            if(fake!=null)return fake;
            HttpURLConnection connection=(HttpURLConnection)new URL(origin+path).openConnection();connection.setInstanceFollowRedirects(false);connection.setRequestProperty("Cookie",cookie);return connection;
        }
        @Override public void unauthorized(String origin,String cookie) { unauthorized.incrementAndGet(); }
        @Override public void receivedCookies(HttpURLConnection connection,String origin,String cookie) {}
        @Override public void failed(IOException error) { errors.add(error); }
        File cached(int n) throws IOException { if (Files.notExists(root.toPath())) return null; try (var files=Files.walk(root.toPath())) { return files.filter(file -> file.getFileName().toString().equals(path(n).substring(11))).findFirst().map(java.nio.file.Path::toFile).orElse(null); } }
        File cached(String key) throws IOException { String name=key.substring(11).replace("?thumb=",".thumb-");try(var files=Files.walk(root.toPath())){return files.filter(file->file.getFileName().toString().equals(name)).findFirst().map(java.nio.file.Path::toFile).orElse(null);} }
        @Override public void close() { server.stop(0); }
    }
    static void run(String label,Checked test) throws Exception { test.run();cases++;System.out.println("PASS "+label); }
    interface Checked { void run() throws Exception; }

    static long counter(MediaDiskCache cache,String name)throws Exception {synchronized(cache){var field=MediaDiskCache.class.getDeclaredField(name);field.setAccessible(true);return ((Number)field.get(cache)).longValue();}}
    static long temporaryCount(File root)throws IOException {try(var files=Files.walk(root.toPath())){return files.filter(p->p.toString().endsWith(".tmp")).count();}}
    static final class FakeConnection extends HttpURLConnection {
        final int code;final String reason;final InputStream input;final long length;int disconnects,bodyRequests;boolean reasonFailure;
        FakeConnection(int code,String reason,InputStream input,long length)throws Exception {super(new URL("http://127.0.0.1/media"));this.code=code;this.reason=reason;this.input=input;this.length=length;}
        @Override public int getResponseCode(){return code;}@Override public String getResponseMessage()throws IOException{if(reasonFailure)throw new IOException("reason unavailable");return reason;}@Override public String getContentType(){return "image/png";}
        @Override public String getHeaderField(String key){return key.equals("Content-Length")&&length>=0?Long.toString(length):null;}
        @Override public InputStream getInputStream(){bodyRequests++;return input;}@Override public InputStream getErrorStream(){bodyRequests++;return input;}
        @Override public void disconnect(){disconnects++;}@Override public boolean usingProxy(){return false;}@Override public void connect(){}
    }
    public static void main(String[] args) throws Exception {
        run("only immutable media names enter the private cache",() -> {
            check(MediaDiskCache.accepts(path(1)),"content hash accepted");
            for (String value:List.of("/api/state","/api/media/avatar.png",path(1)+"?x=1","/api/media/../secret.png","/api/media/"+"a".repeat(64)+".html")) check(!MediaDiskCache.accepts(value),value);
        });
        run("streaming first load atomically commits only at EOF and the next load makes zero network requests",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                MediaDiskCache.Response first=f.cache.intercept(path(1),true);check(first.status==200,"200");check(first.body.read()==42,"streamed first byte");
                check(f.cached(1)==null,"no final file before EOF");byte[] tail=consume(first);check(tail.length==255,"remaining bytes streamed");check(f.cached(1)!=null,"atomic file now visible");
                MediaDiskCache.Response cached=f.cache.intercept(path(1),true);check(cached.mime.equals("image/png"),"correct mime");check(cached.headers.get("Cache-Control").startsWith("private, max-age="),"private cache");
                check(Arrays.equals(consume(cached),f.body),"cache content unchanged");check(f.requests.get()==1,"zero network on hit");check(COOKIE.equals(f.lastCookie),"real cookie forwarded");check(f.cache.size()==283,"timestamp, MIME and complete length metadata counted in disk budget");
            }
        });
        run("a previously verified readonly identity can read hits while offline but cannot fetch misses",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                consume(f.cache.intercept(path(1),true));
                MediaDiskCache restored=new MediaDiskCache(f.root,f,Runnable::run,() -> f.now,8192,2048,100000);restored.bind(f.serverOrigin,SCOPE,COOKIE,false);
                check(Arrays.equals(consume(restored.intercept(path(1),false)),f.body),"offline hit");check(restored.intercept(path(2),true)==null,"unverified restore cannot fetch");check(f.requests.get()==1,"no network");
            }
        });
        run("real cookie and origin changes cannot reuse a verified identity",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                consume(f.cache.intercept(path(1),true));f.cookie="pipi_session="+"c".repeat(64);check(f.cache.intercept(path(1),true)==null,"wrong cookie");
                f.cookie=COOKIE;f.currentOrigin="https://other.example";check(f.cache.intercept(path(1),true)==null,"wrong origin");check(f.requests.get()==1,"nothing leaked to other server");
            }
        });
        run("changing scope purges the prior account and cannot read its cache",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                consume(f.cache.intercept(path(1),true));f.cache.bind(f.serverOrigin,"d".repeat(64),COOKIE,true);check(f.cached(1)==null,"old scope erased");consume(f.cache.intercept(path(1),true));check(f.requests.get()==2,"new scope fetches its own body");
            }
        });
        run("closing a partial response never creates a usable cache entry",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                var first=f.cache.intercept(path(1),true);first.body.read();first.body.close();check(f.cached(1)==null,"partial absent");consume(f.cache.intercept(path(1),true));check(f.requests.get()==2,"must refetch");
            }
        });
        run("oversized known responses stream through without caching",() -> {
            try (Fixture f=new Fixture(8192,128,100000)) {
                check(consume(f.cache.intercept(path(1),true)).length==256,"full oversized content delivered");check(f.cached(1)==null,"not cached");consume(f.cache.intercept(path(1),true));check(f.requests.get()==2,"not a hit");
            }
        });
        run("unknown-length overflow discards its temporary file and still delivers all bytes",() -> {
            try (Fixture f=new Fixture(8192,128,100000)) {
                f.chunked=true;check(consume(f.cache.intercept(path(1),true)).length==256,"unknown full content delivered");check(f.cached(1)==null,"overflow not committed");check(f.cache.size()==0,"no quota leak");
            }
        });
        run("an exact-limit response is cacheable",() -> {
            try (Fixture f=new Fixture(8192,256,100000)) { consume(f.cache.intercept(path(1),true));check(f.cached(1)!=null,"inclusive limit"); }
        });
        run("clear cancels an old streaming writer so it cannot refill the cache",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                var old=f.cache.intercept(path(1),true);old.body.read();f.cache.clear(false);boolean cancelled=false;
                try { consume(old); } catch (IOException expected) { cancelled=true; }check(cancelled,"old stream rejected");check(f.cached(1)==null,"old stream did not commit");consume(f.cache.intercept(path(1),true));check(f.cached(1)!=null,"fresh requests still cache after clear");
            }
        });
        run("an old cached input cannot continue after account revocation",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                consume(f.cache.intercept(path(1),true));var cached=f.cache.intercept(path(1),true);f.cache.clear(true);boolean cancelled=false;try { consume(cached); } catch (IOException expected) { cancelled=true; }check(cancelled,"cached reader revoked");
            }
        });
        run("401 revokes the account and cannot serve any prior cached object",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                consume(f.cache.intercept(path(1),true));f.status=401;var denied=f.cache.intercept(path(2),true);check(denied.status==401,"status passed through");consume(denied);
                check(f.unauthorized.get()==1,"host notified");check(f.cache.intercept(path(1),true)==null,"old media inaccessible");check(f.cache.size()==0,"all old media removed");
            }
        });
        run("404 and 410 remain errors with no-store and never create media files",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                for (int status:new int[]{404,410}) { f.status=status;var missing=f.cache.intercept(path(status),true);check(missing.status==status,"original status");check(missing.headers.get("Cache-Control").equals("no-store"),"error not cached");consume(missing);check(f.cached(status)==null,"error body absent"); }
            }
        });
        run("an observed deletion evicts a formerly cached media file",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) { consume(f.cache.intercept(path(1),true));f.cache.remove(path(1));check(f.cached(1)==null,"deleted file evicted");check(f.cache.size()==0,"size updated"); }
        });
        run("LRU includes streaming reservations and preserves the most recently viewed file",() -> {
            try (Fixture f=new Fixture(600,256,100000)) {
                consume(f.cache.intercept(path(1),true));f.now+=10;consume(f.cache.intercept(path(2),true));f.now+=10;consume(f.cache.intercept(path(1),true));f.now+=10;consume(f.cache.intercept(path(3),true));
                check(f.cached(1)!=null&&f.cached(3)!=null&&f.cached(2)==null,"least recently used evicted");check(f.cache.size()<=600,"hard budget");
            }
        });
        run("reading a file does not extend its absolute retention deadline",() -> {
            try (Fixture f=new Fixture(8192,2048,1000)) {
                consume(f.cache.intercept(path(1),true));f.now+=600;var hit=f.cache.intercept(path(1),true);check(hit.headers.get("Cache-Control").contains("max-age=0"),"remaining age reflected");consume(hit);f.now+=401;consume(f.cache.intercept(path(1),true));check(f.requests.get()==2,"expired even after access");
            }
        });
        run("binding after a queued clear does not leave the new account permanently blocked",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                List<Runnable> queued=new ArrayList<>();MediaDiskCache cache=new MediaDiskCache(f.root,f,queued::add,() -> f.now,8192,2048,100000);
                cache.bind(f.serverOrigin,SCOPE,COOKIE,true);while(!queued.isEmpty())queued.remove(0).run();cache.clear(true);cache.bind(f.serverOrigin,"e".repeat(64),COOKIE,true);
                while(!queued.isEmpty())queued.remove(0).run();consume(cache.intercept(path(1),true));while(!queued.isEmpty())queued.remove(0).run();check(f.cached(1)!=null,"new account writes after cleanup");
            }
        });
        run("two concurrent writers reserve disk space and a third response bypasses without draining",() -> {
            try (Fixture f=new Fixture(600,256,100000)) {
                var first=f.cache.intercept(path(1),true);var second=f.cache.intercept(path(2),true);var third=f.cache.intercept(path(3),true);
                check(third==null,"third response must bypass native interception");check(consume(first).length==256&&consume(second).length==256,"both admitted responses delivered");
                check(f.cached(1)!=null&&f.cached(2)!=null&&f.cached(3)==null,"only two streaming writes admitted");check(f.cache.size()<=600,"reservations respected total budget");
            }
        });
        run("activity shutdown cancels an unfinished body without enqueueing cleanup after shutdown",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                boolean[] stopped={false};MediaDiskCache cache=new MediaDiskCache(f.root,f,task -> {if(stopped[0])throw new AssertionError("cleanup enqueued after shutdown");task.run();},() -> f.now,8192,2048,100000);
                cache.bind(f.serverOrigin,SCOPE,COOKIE,true);var response=cache.intercept(path(1),true);response.body.read();cache.close();stopped[0]=true;
                boolean cancelled=false;try { consume(response); } catch (IOException expected) { cancelled=true; }
                check(cancelled,"reading after activity shutdown was rejected");check(f.cached(1)==null,"unfinished body not committed");
            }
        });
        run("the production 20 MiB limit rejects both declared and chunked 20 MiB plus one responses",() -> {
            try (Fixture f=new Fixture(MediaDiskCache.MAX_BYTES,MediaDiskCache.MAX_RESPONSE,MediaDiskCache.MAX_AGE)) {
                f.body=new byte[(int)MediaDiskCache.MAX_RESPONSE+1];
                for (boolean chunked:new boolean[]{false,true}) {
                    f.chunked=chunked;long count=0;byte[] buffer=new byte[8192];var response=f.cache.intercept(path(20),true);
                    try (InputStream input=response.body) { int n;while((n=input.read(buffer))!=-1)count+=n; }
                    check(count==f.body.length,"all oversized bytes delivered");check(f.cached(20)==null&&f.cache.size()==0,"production limit did not cache overflow");
                }
            }
        });
        run("decoder skip preserves all bytes in a chunked cache entry",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                f.chunked=true;var response=f.cache.intercept(path(1),true);check(!response.body.markSupported(),"nonseekable response");
                check(response.body.skip(37)==37,"decoder skip");check(consume(response).length==219,"remaining response");
                check(Arrays.equals(consume(f.cache.intercept(path(1),true)),f.body),"skipped bytes also retained in complete cached file");check(f.requests.get()==1,"full cache hit after skip");
            }
        });
        run("cache sizes distinguish a stored tiny avatar from an empty cache",() -> {
            check(MediaDiskCache.formatSize(0).equals("0 B"),"empty cache");check(MediaDiskCache.formatSize(582).equals("582 B"),"tiny avatar");
            check(MediaDiskCache.formatSize(1024).equals("1.0 KiB"),"KiB boundary");check(MediaDiskCache.formatSize(1024L*1024).equals("1.0 MiB"),"MiB boundary");
            check(MediaDiskCache.formatSize(MediaDiskCache.MAX_BYTES).equals("500.0 MiB"),"quota");
            try (Fixture f=new Fixture(8192,2048,100000)) { consume(f.cache.intercept(path(1),true));boolean[] cleared={false};f.cache.clear(false,error -> {check(error==null,"clear succeeded");check(MediaDiskCache.formatSize(f.cache.size()).equals("0 B"),"clear callback observes zero");cleared[0]=true;});check(cleared[0],"completion callback ran"); }
        });
        run("canonical media keys reject encoded aliases, LF and every query except exact thumbnail variants",()->{
            String p=path(1);for(String query:new String[]{null,"thumb=128","thumb=320","thumb=640"})check(MediaDiskCache.requestKey(p,p,query,null)!=null,"accepted canonical query");
            for(String query:new String[]{"","thumb=0","thumb=256","thumb=999","thumb=128&x=1","thumb=128&thumb=320","thumb=%31%32%38","%74humb=128","thumb=128\n"})check(MediaDiskCache.requestKey(p,p,query,null)==null,"query rejected: "+query);
            check(MediaDiskCache.requestKey(p,p.replace("/api/","/%61pi/"),null,null)==null,"encoded alias rejected");check(MediaDiskCache.requestKey(p,p,null,"")==null,"empty fragment rejected");check(!MediaDiskCache.accepts(p+"\r\n"),"LF path rejected");
        });
        run("cached closed, open and suffix ranges have exact bytes, lengths and Content-Range",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){
                for(int i=0;i<f.body.length;i++)f.body[i]=(byte)i;consume(f.cache.intercept(path(1),true));
                String[] ranges={"bytes=0-","bytes=5-8","bytes=-9","bytes=250-999","bytes=-999","Bytes=0-0","bytes=0002-0005","bytes=250-999999999999999999999999999","bytes=-999999999999999999999999999"};
                int[][] spans={{0,255},{5,8},{247,255},{250,255},{0,255},{0,0},{2,5},{250,255},{0,255}};
                for(int i=0;i<ranges.length;i++){var r=f.cache.intercept(path(1),ranges[i],false);int a=spans[i][0],b=spans[i][1];check(r.status==206,"206 "+ranges[i]);check(r.headers.get("Content-Range").equals("bytes "+a+"-"+b+"/256"),"exact range");check(r.headers.get("Content-Length").equals(Integer.toString(b-a+1)),"exact length");check(r.headers.get("Accept-Ranges").equals("bytes"),"accept ranges");check(r.headers.get("Content-Type").equals("image/png"),"actual MIME");check(Arrays.equals(consume(r),Arrays.copyOfRange(f.body,a,b+1)),"sliced payload");}
                check(f.requests.get()==1,"offline ranges never hit network");
            }
        });
        run("out-of-bounds, zero suffix and huge starts return an empty exact 416",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));for(String range:List.of("bytes=256-","bytes=999-1000","bytes=-0","bytes=999999999999999999999999999-")){var r=f.cache.intercept(path(1),range,false);check(r.status==416,"416");check(r.headers.get("Content-Range").equals("bytes */256"),"unsatisfied total");check(r.headers.get("Content-Length").equals("0"),"empty length");check(consume(r).length==0,"empty body");}}
        });
        run("empty cached representations return 200 without Range and 416 with a byte Range",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.body=new byte[0];consume(f.cache.intercept(path(1),true));var full=f.cache.intercept(path(1),false);check(full.status==200&&full.headers.get("Content-Length").equals("0"),"empty full");consume(full);for(String range:List.of("bytes=0-","bytes=-1")){var r=f.cache.intercept(path(1),range,false);check(r.status==416&&r.headers.get("Content-Range").equals("bytes */0"),"empty range");check(consume(r).length==0,"empty body");}}
        });
        run("malformed, multipart, unknown-unit and LF ranges safely fall back to full 200",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));for(String range:List.of("bytes=","bytes=-","bytes=4-2","items=0-4","bytes=0-1,8-9","bytes=0-1\r\nX-Test: true","bytes=999999999999999999999999999-999999999999999999999999998")){var r=f.cache.intercept(path(1),range,false);check(r.status==200,"ignore invalid range");check(!r.headers.containsKey("Content-Range"),"no misleading range header");check(Arrays.equals(consume(r),f.body),"full content");}}
        });
        run("range miss strips Range, commits the complete 200 and then serves the requested slice",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){for(int i=0;i<f.body.length;i++)f.body[i]=(byte)i;var r=f.cache.intercept(path(1),"bytes=19-23",true);check(r.status==206,"206 after miss");check(f.lastRange==null,"upstream request has no Range");check(f.cached(1)!=null,"complete file committed before response");check(Arrays.equals(consume(r),Arrays.copyOfRange(f.body,19,24)),"requested slice");check(Arrays.equals(consume(f.cache.intercept(path(1),false)),f.body),"whole file available offline");check(f.requests.get()==1,"one full GET");}
        });
        run("chunked range miss determines the full length before publishing 206",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.chunked=true;var r=f.cache.intercept(path(1),"bytes=-12",true);check(r.status==206,"chunked miss sliced");check(r.headers.get("Content-Length").equals("12")&&r.headers.get("Content-Range").equals("bytes 244-255/256"),"known final length");check(consume(r).length==12&&f.cached(1)!=null,"committed full body");check(f.lastRange==null,"no upstream Range");}
        });
        run("oversized Range requests bypass native storage without publishing a partial cache",()->{
            try(Fixture f=new Fixture(8192,128,100000)){check(f.cache.intercept(path(1),"bytes=0-9",true)==null,"known oversize falls through");check(f.cached(1)==null&&f.cache.size()==0,"no oversized partial");}
        });
        run("unsolicited upstream 206 is never cached or re-sliced as if it were a complete file",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.status=206;var r=f.cache.intercept(path(1),"bytes=10-12",true);check(r.status==206,"upstream status retained");check(r.headers.get("Cache-Control").equals("no-store"),"not cacheable");check(consume(r).length==256,"upstream body unchanged");check(f.cached(1)==null&&f.cache.size()==0,"no partial disk entry");}
        });
        run("403 bodies never enter disk and remove only their exact media key",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.status=403;var r=f.cache.intercept(path(1),"bytes=0-",true);check(r.status==403,"forbidden retained");check(r.headers.get("Cache-Control").equals("no-store"),"forbidden no-store");consume(r);check(f.cached(1)==null&&f.cache.size()==0,"no forbidden disk entry");}
        });
        run("original and 128/320/640 thumbnail keys retain distinct bytes and the real thumbnail MIME",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.body=new byte[]{1,2};consume(f.cache.intercept(path(1),true));f.contentType="image/webp";f.body=new byte[]{3,4};consume(f.cache.intercept(path(1)+"?thumb=128",true));f.body=new byte[]{5,6,7};consume(f.cache.intercept(path(1)+"?thumb=320",true));f.body=new byte[]{8,9,10,11};consume(f.cache.intercept(path(1)+"?thumb=640",true));
                check(Arrays.equals(consume(f.cache.intercept(path(1),false)),new byte[]{1,2}),"original isolated");var small=f.cache.intercept(path(1)+"?thumb=128",false);check(small.mime.equals("image/webp"),"query MIME not inferred from png URI");check(Arrays.equals(consume(small),new byte[]{3,4}),"small thumb isolated");check(Arrays.equals(consume(f.cache.intercept(path(1)+"?thumb=320",false)),new byte[]{5,6,7}),"large thumb isolated");check(Arrays.equals(consume(f.cache.intercept(path(1)+"?thumb=640",false)),new byte[]{8,9,10,11}),"640 thumb isolated");check(f.cached(path(1)+"?thumb=640").getName().equals(path(1).substring(11)+".thumb-640"),"640 cache filename");check(f.requests.get()==4,"each representation fetched once");}
        });
        run("thumbnail deletion cannot evict or reuse the original or the other thumbnail",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){for(String key:List.of(path(1),path(1)+"?thumb=128",path(1)+"?thumb=320",path(1)+"?thumb=640"))consume(f.cache.intercept(key,true));f.cache.remove(path(1)+"?thumb=128");check(f.cached(path(1)+"?thumb=128")==null,"only requested thumbnail removed");check(f.cached(1)!=null&&f.cached(path(1)+"?thumb=320")!=null&&f.cached(path(1)+"?thumb=640")!=null,"siblings preserved");}
        });
        run("cookie changes revoke already-open cached Range readers even before a new bind",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));var r=f.cache.intercept(path(1),"bytes=5-8",false);f.cookie="pipi_session="+"f".repeat(64);boolean denied=false;try{consume(r);}catch(IOException expected){denied=true;}check(denied,"open reader cannot leak after cookie changes");}
        });
        run("legacy eight-byte cache headers remain readable and seekable without a network request",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){File directory=f.root.listFiles()[0],file=new File(directory,path(1).substring(11));try(var output=new java.io.DataOutputStream(new java.io.FileOutputStream(file))){output.writeLong(f.now);output.write(new byte[]{10,11,12,13});}var r=f.cache.intercept(path(1),"bytes=1-2",false);check(r.status==206,"legacy range");check(Arrays.equals(consume(r),new byte[]{11,12}),"legacy offsets skip header");check(f.requests.get()==0,"no fetch");}
        });
        run("truncated new cache payloads are erased instead of advertising a false complete length",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));File file=f.cached(1);try(var truncate=new java.io.RandomAccessFile(file,"rw")){truncate.setLength(file.length()-1);}check(f.cache.intercept(path(1),"bytes=0-",false)==null,"truncated file not served");check(f.cached(1)==null,"damaged file erased");consume(f.cache.intercept(path(1),true));check(f.requests.get()==2,"fresh complete retry");}
        });
        run("abandoned temp files and malformed cache headers are cleaned on indexing",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){File directory=f.root.listFiles()[0];File abandoned=new File(directory,"orphan.tmp"),broken=new File(directory,path(1).substring(11));Files.write(abandoned.toPath(),new byte[]{1});Files.write(broken.toPath(),new byte[]{2});MediaDiskCache restored=new MediaDiskCache(f.root,f,Runnable::run,()->f.now,8192,2048,100000);restored.bind(f.serverOrigin,SCOPE,COOKIE,false);check(!abandoned.exists()&&!broken.exists(),"crash leftovers erased");check(restored.size()==0,"no false bytes");restored.close();}
        });
        run("read-only avatar bytes use the recorded identity and never download or bind",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));String digest=CompatNotificationBinding.cookieDigest(COOKIE);check(Arrays.equals(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,SCOPE,digest,path(1),1024),f.body),"image payload excludes private cache header");check(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,SCOPE,digest,path(1),128)==null,"avatar byte bound");check(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,SCOPE,"c".repeat(64),path(1),1024)==null,"wrong cookie digest");check(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,"d".repeat(64),digest,path(1),1024)==null,"wrong scope");check(MediaDiskCache.cachedBytes(f.root,"https://other.example",SCOPE,digest,path(1),1024)==null,"wrong origin");check(f.requests.get()==1,"avatar miss never downloads");}
        });
        run("revoked and expired avatars are unavailable to notification previews",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));String digest=CompatNotificationBinding.cookieDigest(COOKIE);File file=f.cached(1);try(var value=new java.io.RandomAccessFile(file,"rw")){value.writeLong(-(System.currentTimeMillis()-MediaDiskCache.MAX_AGE-1));}check(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,SCOPE,digest,path(1),1024)==null,"expired avatar denied");f.cache.clear(true);check(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,SCOPE,digest,path(1),1024)==null,"revoked avatar denied");}
        });
        run("readonly legacy identity is promoted for optional avatar reads only after verification",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));File identity=new File(f.root.listFiles()[0],".identity");check(identity.delete(),"simulate legacy marker absence");MediaDiskCache restored=new MediaDiskCache(f.root,f,Runnable::run,()->f.now,8192,2048,100000);restored.bind(f.serverOrigin,SCOPE,COOKIE,false);String digest=CompatNotificationBinding.cookieDigest(COOKIE);check(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,SCOPE,digest,path(1),1024)==null,"unverified restore does not manufacture binding");restored.bind(f.serverOrigin,SCOPE,COOKIE,true);check(MediaDiskCache.cachedBytes(f.root,f.serverOrigin,SCOPE,digest,path(1),1024)!=null,"verified promotion writes binding");restored.close();}
        });
        run("parallel Range misses safely publish complete files without shared offsets",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){for(int i=0;i<f.body.length;i++)f.body[i]=(byte)i;var pool=java.util.concurrent.Executors.newFixedThreadPool(2);try{var ready=new java.util.concurrent.CountDownLatch(1);var a=pool.submit(()->{ready.await();return consume(f.cache.intercept(path(1),"bytes=10-19",true));});var b=pool.submit(()->{ready.await();return consume(f.cache.intercept(path(1),"bytes=-7",true));});ready.countDown();check(Arrays.equals(a.get(5,java.util.concurrent.TimeUnit.SECONDS),Arrays.copyOfRange(f.body,10,20)),"first independent range");check(Arrays.equals(b.get(5,java.util.concurrent.TimeUnit.SECONDS),Arrays.copyOfRange(f.body,249,256)),"second independent range");check(Arrays.equals(consume(f.cache.intercept(path(1),false)),f.body),"complete file remains");check(f.cache.size()<=8192,"parallel quota respected");}finally{pool.shutdownNow();}}
        });
        run("anonymous or malformed identities cannot create a private media cache binding",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.cookie="";f.cache.bind(f.serverOrigin,SCOPE,"",true);check(f.cache.intercept(path(1),true)==null,"anonymous cache denied");check(f.requests.get()==0,"no unauthenticated private request");}
        });
        run("WebView 83 and 124 range negotiation sees full coordinates, seeks once and reads only the requested bytes",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){for(int i=0;i<f.body.length;i++)f.body[i]=(byte)i;consume(f.cache.intercept(path(1),true));String[] ranges={"bytes=0-","bytes=8-11","bytes=-7"};int[] starts={0,8,249},ends={255,11,255};
                for(int version:new int[]{83,124})for(int i=0;i<ranges.length;i++){var r=f.cache.interceptWebView(path(1),ranges[i],false);check(r.status==206,"Java status used by AppendResponseHeaders "+version);check(!r.headers.containsKey("Content-Length")&&!r.headers.containsKey("Content-Type"),"no duplicate automatic headers");check(r.body.available()==256,"full coordinates for ComputeBounds");check(r.body.skip(starts[i])==starts[i],"one engine seek");byte[] actual=consume(r);check(Arrays.equals(actual,Arrays.copyOfRange(f.body,starts[i],ends[i]+1)),"no double skip or extra bytes");check(r.headers.get("Content-Range").equals("bytes "+starts[i]+"-"+ends[i]+"/256"),"precise content range");}
            }
        });
        run("WebView full network streams advertise the actual declared size without duplicate length or MIME",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.contentType="audio/wav";var r=f.cache.interceptWebView(path(1).replace(".png",".wav"),null,true);check(r.mime.equals("audio/wav"),"MIME supplied by constructor");check(!r.headers.containsKey("Content-Length")&&!r.headers.containsKey("Content-Type"),"WebView generates each once");check(r.body.available()==256,"declared full size before first read");r.body.read();check(r.body.available()==255,"remaining size after read");check(consume(r).length==255,"full stream completes");}
        });
        run("WebView 416 has no input stream so the engine cannot repeat an impossible seek",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));var r=f.cache.interceptWebView(path(1),"bytes=999-",false);check(r.status==416&&r.body==null,"status with no body");check(r.headers.get("Content-Length").equals("0")&&r.headers.get("Content-Range").equals("bytes */256"),"416 metadata remains exact");check(r.headers.get("Content-Type").equals("image/png"),"missing stream path needs explicit MIME once");}
        });
        run("WebView chunked misses commit first so available never reports a false zero length",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.chunked=true;var r=f.cache.interceptWebView(path(1),null,true);check(r.status==200&&r.body.available()==256,"known complete size");check(f.cached(1)!=null,"full commit before WebView");check(Arrays.equals(consume(r),f.body),"chunked body intact");}
        });
        run("WebView does not reinterpret an unsolicited upstream partial body as a complete seekable file",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){f.status=206;check(f.cache.interceptWebView(path(1),"bytes=8-11",true)==null,"normal network layer handles malformed upstream partial");check(f.cached(1)==null,"never stored");}
        });
        run("invalid upstream status codes bypass WebView before opening a response body",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){for(int status:new int[]{-1,0,99,600,Integer.MAX_VALUE}){FakeConnection connection=new FakeConnection(status,"bad",new java.io.ByteArrayInputStream(f.body),256);f.fake=connection;check(f.cache.intercept(path(10),true)==null,"invalid status handed to WebView");check(connection.bodyRequests==0&&connection.disconnects==1,"invalid response not abandoned");}}
        });
        run("upstream reason phrases are nonempty printable ASCII",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){int id=10;for(String reason:new String[]{null,"","\r\n","中文😀","OK\r\nInjected: text"}){f.fake=new FakeConnection(200,reason,new java.io.ByteArrayInputStream(f.body),256);var response=f.cache.intercept(path(id++),true);check(response.reason.matches("[\\x20-\\x7E]+")&&!response.reason.trim().isEmpty(),"invalid WebView reason");consume(response);}}
        });
        run("EOF and close serialize and release exactly one media reservation",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){var entered=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);InputStream input=new java.io.ByteArrayInputStream(new byte[]{42}){@Override public synchronized int read(byte[] b,int off,int len){int value=super.read(b,off,len);if(value<0){entered.countDown();try{if(!release.await(2,java.util.concurrent.TimeUnit.SECONDS))throw new AssertionError("EOF release");}catch(InterruptedException error){throw new AssertionError(error);}}return value;}};f.fake=new FakeConnection(200,"OK",input,1);var response=f.cache.intercept(path(10),true);check(response.body.read()==42,"first byte");var error=new java.util.concurrent.atomic.AtomicReference<Throwable>();Thread reader=new Thread(()->{try{check(response.body.read()==-1,"EOF");}catch(Throwable e){error.set(e);}}),closer=new Thread(()->{try{response.body.close();}catch(Throwable e){error.set(e);}});reader.start();check(entered.await(1,java.util.concurrent.TimeUnit.SECONDS),"EOF not entered");closer.start();release.countDown();reader.join(2000);closer.join(2000);check(!reader.isAlive()&&!closer.isAlive()&&error.get()==null,"concurrent stream failure");check(counter(f.cache,"writers")==0&&counter(f.cache,"reservations")==0,"media counters leaked or underflowed");check(temporaryCount(f.root)==0&&f.cached(10).isFile(),"complete EOF not atomically committed");response.body.close();check(counter(f.cache,"writers")==0,"close finished twice");}
        });
        run("a declined writer closes immediately without draining another complete response",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){var first=f.cache.intercept(path(1),true);var second=f.cache.intercept(path(2),true);var reads=new AtomicInteger();var closes=new AtomicInteger();InputStream input=new InputStream(){public int read(){reads.incrementAndGet();return 42;}public void close(){closes.incrementAndGet();}};FakeConnection c=new FakeConnection(200,"OK",input,-1);f.fake=c;check(f.cache.intercept(path(3),"bytes=0-3",true)==null,"third writer not bypassed");check(reads.get()==0&&closes.get()==1&&c.disconnects>=1,"declined body was unnecessarily downloaded");first.body.close();second.body.close();check(counter(f.cache,"writers")==0&&counter(f.cache,"reservations")==0,"decline altered other reservations");}
        });
        run("unknown oversized range misses stop reading instead of draining indefinitely",()->{
            try(Fixture f=new Fixture(8192,128,100000)){var reads=new AtomicInteger();var closes=new AtomicInteger();InputStream input=new InputStream(){public int read(){reads.incrementAndGet();return 42;}public int read(byte[] b,int off,int len){reads.addAndGet(len);java.util.Arrays.fill(b,off,off+len,(byte)42);return len;}public void close(){closes.incrementAndGet();}};f.fake=new FakeConnection(200,"OK",input,-1);check(f.cache.intercept(path(10),"bytes=0-3",true)==null,"oversized chunked range committed");check(reads.get()<=8192&&closes.get()>0,"infinite upstream not bounded");check(temporaryCount(f.root)==0&&counter(f.cache,"writers")==0&&counter(f.cache,"reservations")==0,"overflow temporary or counters remained");}
        });
        run("failed atomic media commit erases its temporary and releases the reservation",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){var response=f.cache.intercept(path(10),true);response.body.read();File tmp;try(var files=Files.walk(f.root.toPath())){tmp=files.filter(p->p.toString().endsWith(".tmp")).findFirst().orElseThrow().toFile();}File blocked=new File(tmp.getParentFile(),path(10).substring(11));check(blocked.mkdir(),"prepare blocked destination");consume(response);check(!f.errors.isEmpty(),"commit failure invisible");check(temporaryCount(f.root)==0&&counter(f.cache,"writers")==0&&counter(f.cache,"reservations")==0,"failed commit leaked temporary or budget");}
        });
        run("clearing after the cookie disappears leaves no reusable anonymous session",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){consume(f.cache.intercept(path(1),true));f.cookie=null;f.cache.clear(false);var field=MediaDiskCache.class.getDeclaredField("session");field.setAccessible(true);check(field.get(f.cache)==null,"empty cookie created a session");check(f.cache.intercept(path(1),true)==null&&f.requests.get()==1,"empty identity reused private content");}
        });
        run("upstream reason failures cannot strand a media writer or temporary",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){FakeConnection connection=new FakeConnection(200,"OK",new java.io.ByteArrayInputStream(f.body),256);connection.reasonFailure=true;f.fake=connection;check(f.cache.intercept(path(10),true)==null,"failed response exposed");check(connection.bodyRequests==0&&counter(f.cache,"writers")==0&&counter(f.cache,"reservations")==0&&temporaryCount(f.root)==0,"header error leaked writer");}
        });
        run("thumbnail hot bytes survive a disk miss but cannot cross clear or account scope",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){
                String key=path(1)+"?thumb=128";consume(f.cache.intercept(key,true));consume(f.cache.intercept(key,false));check(f.cache.hotSize()==256,"thumbnail entered hot cache");
                check(f.cached(key).delete(),"simulate OS reclaiming a disk cache file");check(Arrays.equals(consume(f.cache.intercept(key,false)),f.body),"hot hit does not reopen disk");check(f.requests.get()==1,"no network on hot hit");
                f.cache.clear(false);check(f.cache.hotSize()==0&&f.cache.intercept(key,false)==null,"explicit clear evicts hot and disk");
                consume(f.cache.intercept(key,true));consume(f.cache.intercept(key,false));f.cache.bind(f.serverOrigin,"d".repeat(64),COOKIE,true);check(f.cache.hotSize()==0&&f.cache.intercept(key,false)==null,"replacement account cannot inherit hot pixels");
            }
        });
        run("hot thumbnails retain the original absolute expiry deadline",()->{
            try(Fixture f=new Fixture(8192,2048,1000)){String key=path(1)+"?thumb=320";consume(f.cache.intercept(key,true));consume(f.cache.intercept(key,false));f.now+=1001;check(f.cache.intercept(key,false)==null&&f.cache.hotSize()==0,"hot entry cannot renew an expired image");}
        });
        run("the native thumbnail LRU stays inside its small heap budget",()->{
            try(Fixture f=new Fixture(24L*1024*1024,1024*1024,100000)){f.body=new byte[MediaDiskCache.HOT_ENTRY];Arrays.fill(f.body,(byte)42);for(int i=1;i<=18;i++){String key=path(i)+"?thumb=320";consume(f.cache.intercept(key,true));consume(f.cache.intercept(key,false));}check(f.cache.hotSize()==MediaDiskCache.HOT_BYTES,"only sixteen half-MiB hot entries survive");f.cache.close();check(f.cache.hotSize()==0,"shutdown drops private heap data");}
        });
        run("disk readers share the read lock and cleanup waits for their file access",()->{
            try(Fixture f=new Fixture(8192,2048,100000)){
                consume(f.cache.intercept(path(1),true));var field=MediaDiskCache.class.getDeclaredField("diskLock");field.setAccessible(true);var lock=(java.util.concurrent.locks.ReentrantReadWriteLock)field.get(f.cache);var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
                lock.readLock().lock();try{var reader=pool.submit(()->consume(f.cache.intercept(path(1),false)));check(Arrays.equals(reader.get(1,java.util.concurrent.TimeUnit.SECONDS),f.body),"parallel read does not need an exclusive lock");var clearing=pool.submit(()->f.cache.clear(false));Thread.sleep(40);check(!clearing.isDone(),"cleanup cannot delete an in-use file");}finally{lock.readLock().unlock();pool.shutdown();check(pool.awaitTermination(2,java.util.concurrent.TimeUnit.SECONDS),"cleanup did not resume");}
                check(f.cache.size()==0,"cleanup completed after the readers released");
            }
        });
        run("missing cache directory reads as an empty cache",() -> {
            try (Fixture f=new Fixture(8192,2048,100000)) {
                f.cache.clear(false);
                Files.deleteIfExists(f.root.toPath());
                check(f.cached(1)==null,"cleared directory has no cached file");
            }
        });
        System.out.println("PASS media disk cache: "+cases+" real HTTP/JVM cases");
    }
}
