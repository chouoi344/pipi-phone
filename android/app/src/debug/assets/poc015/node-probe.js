(() => {
    const {cycle, cache, files, zone, run, secret} = pocConfig;
    process.env.TMPDIR = cache;
    const os = process.getBuiltinModule('node:os');
    const getTmp = () => cache;
    getTmp[Symbol.toPrimitive] = getTmp;
    os.tmpdir = getTmp;
    process.env.TZ = zone;
    const http = process.getBuiltinModule('node:http');
    const fs = process.getBuiltinModule('node:fs');
    const crypto = process.getBuiltinModule('node:crypto');
    const cookie = 'poc015=' + crypto.randomUUID();
    const message = crypto.randomUUID();
    const event = (type, data) => pocEvent(type, JSON.stringify(data));
    const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
    const finish = (res, status, body) => { res.writeHead(status); res.end(body || ''); };
    let stopping = false;
    const closeServer = () => {
        if (stopping) return;
        stopping = true;
        server.close(() => event('DRAINED', {cycle}));
        server.closeAllConnections();
    };
    const fail = (step, e) => {
        if (stopping) return;
        event('FAIL', {step, error:e.stack, code:e.code});
        closeServer();
    };
    const server = http.createServer((req, res) => {
        if (req.url === '/__poc/shutdown' && req.method === 'POST') {
            if (req.headers['x-poc-token'] !== secret) return finish(res, 403);
            res.setHeader('Connection', 'close');
            res.once('finish', closeServer);
            finish(res, 200, 'stopping');
        } else if (req.url === '/health') {
            finish(res, 200, 'ok');
        } else if (req.url === '/') {
            res.setHeader('Set-Cookie', cookie + '; Path=/; HttpOnly; SameSite=Strict');
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(`<title>015</title><script>
                const source = new EventSource('/events');
                source.onmessage = async e => {
                    source.close();
                    await fetch('/receipt', {method:'POST', body:JSON.stringify({data:e.data, visible:document.cookie.includes('poc015=')})});
                };
            </script>`);
        } else if (req.url === '/events') {
            if (!(req.headers.cookie || '').split('; ').includes(cookie)) return finish(res, 403);
            res.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-store'});
            res.end('data: ' + message + '\n\n');
        } else if (req.url === '/receipt' && req.method === 'POST') {
            let body = '';
            req.setEncoding('utf8').on('data', chunk => { body += chunk; }).on('end', () => {
                try {
                    const receipt = JSON.parse(body);
                    assert((req.headers.cookie || '').split('; ').includes(cookie) && !receipt.visible && receipt.data === message, 'EventSource receipt mismatch');
                    finish(res, 204);
                    event('P4', {eventSource:true, httpOnly:true, jsCanReadCookie:false, echoedEvent:receipt.data});
                } catch (e) { finish(res, 400); fail('P4', e); }
            });
        } else if (req.url === '/__poc/verify' && req.method === 'POST' && req.headers['x-poc-token'] === secret) {
            finish(res, 202);
            verify().catch(e => fail('P2', e));
        } else if (req.url === '/__poc/intl' && req.method === 'POST' && req.headers['x-poc-token'] === secret) {
            finish(res, 202);
            try { verifyIntl(); } catch (e) { fail('P3', e); }
        } else if (req.url === '/__poc/network' && req.method === 'POST' && req.headers['x-poc-token'] === secret) {
            finish(res, 202);
            verifyNetwork().catch(e => fail('P5', e));
        } else finish(res, 404);
    });
    let port = 28766;
    server.on('error', e => {
        if (e.code === 'EADDRINUSE' && port < 28769) server.listen(++port, '127.0.0.1');
        else event('FAIL', {step:'listen', error:e.stack, code:e.code});
    });
    server.on('listening', () => event('READY', {cycle, port, node:process.versions.node, icu:process.versions.icu, tmp:process.env.TMPDIR, tz:process.env.TZ}));
    server.listen(port, '127.0.0.1');
    async function verify() {
        const {DatabaseSync} = process.getBuiltinModule('node:sqlite');
        const tmp = process.getBuiltinModule('node:os').tmpdir();
        const cjsTmp = process.getBuiltinModule('node:module').createRequire(files + '/poc.cjs')('node:os').tmpdir();
        assert(tmp === cache && cjsTmp === cache && String(os.tmpdir) === cache, JSON.stringify({tmp,cjsTmp,cache}));
        const tempDir = await fs.promises.mkdtemp(tmp + '/poc015-');
        await fs.promises.rmdir(tempDir);
        const dir = files + '/poc-data';
        fs.mkdirSync(dir, {recursive:true});
        const db = new DatabaseSync(dir + '/test.sqlite');
        try {
            const journal = db.prepare('PRAGMA journal_mode=WAL').get().journal_mode;
            db.exec('PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY');
            const sync = db.prepare('PRAGMA synchronous').get().synchronous;
            const tempStore = db.prepare('PRAGMA temp_store').get().temp_store;
            assert(journal === 'wal' && sync === 1 && tempStore === 2, JSON.stringify({journal,sync,tempStore}));
            const expected = JSON.stringify({run, 标签:'离线🌙'});
            db.exec('CREATE TABLE IF NOT EXISTS samples (id TEXT PRIMARY KEY, title TEXT, payload TEXT)');
            if (cycle === 1) {
                db.prepare('INSERT OR REPLACE INTO samples VALUES (?,?,?)').run(run, '中文验证', expected);
                const checkpoint = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
                assert(checkpoint.busy === 0 && checkpoint.checkpointed === checkpoint.log, 'checkpoint ' + JSON.stringify(checkpoint));
                event('P2_WRITE', {journal,sync,tempStore,checkpoint,tmp,cjsTmp,tempDir, row:{title:'中文验证',payload:expected}});
                return;
            }
            const row = db.prepare('SELECT title,payload FROM samples WHERE id=?').get(run);
            assert(row?.title === '中文验证' && row.payload === expected, 'persistent row mismatch');
            const checkpoint = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
            assert(checkpoint.busy === 0 && checkpoint.checkpointed === checkpoint.log, 'checkpoint ' + JSON.stringify(checkpoint));
            event('P2_READ', {journal,sync,tempStore,checkpoint,tmp,cjsTmp,tempDir, row});
        } finally { db.close(); }
    }
    function verifyIntl() {
        const date = new Date('2024-02-10T00:00:00Z');
        const lunar = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {year:'numeric',month:'long',day:'numeric',timeZone:'Asia/Shanghai'});
        const beijing = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'}).format(date);
        const emoji = [...new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment('👨‍👩‍👧‍👦🇨🇳👍🏽')].map(s => s.segment);
        const parts = Object.fromEntries(lunar.formatToParts(date).map(p => [p.type,p.value]));
        const detail = {locale:lunar.resolvedOptions().locale,calendar:lunar.resolvedOptions().calendar,lunar:lunar.format(date),parts,beijing,emoji};
        assert(detail.calendar === 'chinese' && detail.locale.startsWith('zh') && parts.month === '正月' && parts.day === '1' && beijing === '2024-02-10 08:00:00' && emoji.join('|') === '👨‍👩‍👧‍👦|🇨🇳|👍🏽', JSON.stringify(detail));
        event('P3', detail);
    }
    async function verifyNetwork() {
        const host = 'www.cloudflare.com';
        const addr = await process.getBuiltinModule('node:dns').promises.lookup(host);
        event('DNS', {host,...addr});
        const https = process.getBuiltinModule('node:https');
        await new Promise((resolve, reject) => {
            const req = https.get({hostname:host, path:'/cdn-cgi/trace',agent:false,rejectUnauthorized:true}, res => {
                const result = {host,...addr,status:res.statusCode,authorized:res.socket.authorized,protocol:res.socket.getProtocol()};
                res.resume().once('error',reject).once('end', () => {
                    if (!result.authorized || result.status < 200 || result.status >= 500) return reject(Error(JSON.stringify(result)));
                    event('P5',result); resolve();
                });
            });
            req.setTimeout(12000, () => req.destroy(Error('HTTPS timeout')));
            req.once('error',reject);
        });
    }
})();
