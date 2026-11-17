'use strict';
// Test-only upstream for edge-guard (stage ports only). /big = 5 MB with content-length, /chunked = 5 MB chunked,
// /echo = request headers as JSON, /upload = sha256 of the body, /slow = endless stream, /stats = counters, WebSocket = echo.
const http = require('http'), crypto = require('crypto'), { SIZE, block } = require('./test-data.js');
const PORT = +process.env.UP_PORT, stats = { slowOpen: 0, slowClosed: 0 };
const s = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/big') { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': SIZE }); return res.end(block); }
  if (u === '/chunked') { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); let o = 0; const w = () => { while (o < SIZE) { const ok = res.write(block.subarray(o, o += 65536)); if (!ok) return res.once('drain', w); } res.end(); }; return w(); }
  if (u === '/echo') { res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'app_pref=1; Path=/' }); return res.end(JSON.stringify({ headers: req.headers, url: req.url, method: req.method })); }
  if (u === '/upload') { const h = crypto.createHash('sha256'); let n = 0; req.on('data', (d) => { h.update(d); n += d.length; }); return req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ bytes: n, sha256: h.digest('hex') })); }); }
  if (u === '/slow') { stats.slowOpen++; res.writeHead(200); const t = setInterval(() => res.write(block.subarray(0, 4096)), 20); res.on('close', () => { clearInterval(t); stats.slowClosed++; }); return; }
  if (u === '/stats') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(stats)); }
  res.writeHead(404); res.end('nope');
});
s.on('upgrade', (req, sock) => { sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\nX-Seen-Auth: ' + (req.headers.authorization || 'none').split(' ')[0] + '\r\n\r\n'); sock.on('data', (d) => sock.write(d)); sock.on('error', () => {}); });
s.listen(PORT, '127.0.0.1', () => console.log('test-upstream listening 127.0.0.1:' + PORT));
