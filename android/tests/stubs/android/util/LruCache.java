// JVM-only substitute for Android's built-in LruCache; never packaged in the app.
package android.util;
import java.util.LinkedHashMap;
import java.util.Map;
public class LruCache<K,V> {
    private final int maximum;
    private int size;
    private final LinkedHashMap<K,V> entries=new LinkedHashMap<>(16,.75f,true);
    public LruCache(int maximum){this.maximum=maximum;}
    protected int sizeOf(K key,V value){return 1;}
    public synchronized V get(K key){return entries.get(key);}
    public synchronized V put(K key,V value){V old=entries.put(key,value);if(old!=null)size-=sizeOf(key,old);size+=sizeOf(key,value);trim(maximum);return old;}
    public synchronized V remove(K key){V old=entries.remove(key);if(old!=null)size-=sizeOf(key,old);return old;}
    public synchronized int size(){return size;}
    public synchronized void evictAll(){entries.clear();size=0;}
    public synchronized Map<K,V> snapshot(){return new LinkedHashMap<>(entries);}
    private void trim(int maximum){while(size>maximum&&!entries.isEmpty()){Map.Entry<K,V> first=entries.entrySet().iterator().next();entries.remove(first.getKey());size-=sizeOf(first.getKey(),first.getValue());}}
}
