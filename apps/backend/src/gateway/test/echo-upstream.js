'use strict';
// The tiny echo upstream stage verification. Loopback only. It answers every request with a JSON description of what it
// received (method, url, headers, body), so a test can see exactly what the gateway sent and what it kept back.
//   PORT=3193 node echo-upstream.js
//   GET /__stats   {count, cur, peak}     requests seen (not counting /__ and /readyz), open now, the most open at once
//   GET /__reset   zero the counters
//   GET /__last    the last 20 requests seen
//   GET /readyz    {"status":"ready"...}   so a platform upstream looks ready
//   ?delay_ms=N    answer after N ms (to hold requests open)
const http = require('http');

const port = Number(process.env.PORT || 0);
let count = 0;
let cur = 0;
let peak = 0;
const last = [];

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/__stats') return res.end(JSON.stringify({ count, cur, peak }));
    if (url.pathname === '/__reset') { count = 0; peak = 0; last.length = 0; return res.end('{"ok":true}'); }
    if (url.pathname === '/__last') return res.end(JSON.stringify(last));
    if (url.pathname === '/readyz') return res.end(JSON.stringify({ status: 'ready', state: 'ready', reason: null, store_generation: 1, last_assertion_skew_s: 0.01 }));
    count++;
    cur++;
    peak = Math.max(peak, cur);
    res.on('close', () => { cur--; });
    const rec = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
    last.push(rec);
    if (last.length > 20) last.shift();
    const d = Number(url.searchParams.get('delay_ms') || 0);
    if (d > 0) await new Promise((r) => setTimeout(r, d));
    res.end(JSON.stringify(rec));
  });
});
server.listen(port, '127.0.0.1', () => {
  console.log(`echo upstream on 127.0.0.1:${server.address().port}`);
});
process.on('SIGTERM', () => { server.close(); process.exit(0); });
