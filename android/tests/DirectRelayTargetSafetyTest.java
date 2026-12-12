// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;

public final class DirectRelayTargetSafetyTest {
    private static int checks;
    private static void check(boolean condition,String message){checks++;if(!condition)throw new AssertionError(message);}
    public static void main(String[] args)throws Exception{
        String[] denied={"127.0.0.1","0.0.0.0","10.0.0.1","10.255.255.254","172.16.0.1","172.31.255.254","192.168.0.1","169.254.169.254","224.0.0.1","[::1]","[::]","[fe80::1]","[fc00::1]","[fdff::1]","[fec0::1]","[ff02::1]"};
        for(String host:denied)check(!DirectRelayClient.isAllowedTarget("http://"+host+"/v1/chat/completions",false),"non-public address accepted: "+host);
        check(DirectRelayClient.isAllowedTarget("https://1.1.1.1/v1/chat/completions",false),"literal public IPv4 should remain usable");
        check(DirectRelayClient.isAllowedTarget("https://[2606:4700:4700::1111]/v1/chat/completions",false),"literal public IPv6 should remain usable");
        AtomicInteger reached=new AtomicInteger();HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/target",exchange->{reached.incrementAndGet();exchange.sendResponseHeaders(200,-1);exchange.close();});
        server.createContext("/redirect",exchange->{exchange.getRequestBody().close();exchange.getResponseHeaders().set("Location","http://127.0.0.1:"+server.getAddress().getPort()+"/target");exchange.sendResponseHeaders(307,-1);exchange.close();});
        server.start();DirectRelayClient client=new DirectRelayClient(true),production=new DirectRelayClient();
        try{
            CountDownLatch redirected=new CountDownLatch(1);AtomicReference<String> result=new AtomicReference<>();
            check(client.start("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","http://127.0.0.1:"+server.getAddress().getPort()+"/redirect",new JSONObject().put("Authorization","Bearer private-key"),"{}",5000,payload->{result.set(payload);redirected.countDown();}),"redirect request accepted by test transport");
            check(redirected.await(5,TimeUnit.SECONDS),"redirect result must finish");
            check(new JSONObject(result.get()).getInt("status")==307,"redirect response must remain 307");
            check(reached.get()==0,"redirect target received a request or leaked Authorization");
            CountDownLatch refused=new CountDownLatch(1);AtomicReference<String> refusal=new AtomicReference<>();
            check(production.start("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","http://127.0.0.1:"+server.getAddress().getPort()+"/target",new JSONObject(),"{}",5000,payload->{refusal.set(payload);refused.countDown();}),"valid request ID enters target validation");
            check(refused.await(3,TimeUnit.SECONDS),"blocked target must return an explicit result");
            check("network".equals(new JSONObject(refusal.get()).getString("networkError")),"blocked target must fail as a network error");
            check(reached.get()==0,"production client connected to a denied address");
            System.out.println("PASS direct target safety: "+checks+" controlled checks");
        }finally{client.close();production.close();server.stop(0);}
    }
}
