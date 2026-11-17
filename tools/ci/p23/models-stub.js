'use strict';
// tools/ci/p23/models-stub.js - a stand-in for the Python models app's two probe routes, for the P2.3 verification (HOST ONLY, loopback).
//
//   node models-stub.js [port]        default 127.0.0.1:8197
//   GET  /readyz        200 {"status":"ready",...} | 503 {"status":"not_ready","state":"loading","reason":"store_loading",...} | connection dropped
//   GET  /livez         200 {"status":"live"}
//   POST /__set/ready|loading|down    switch what /readyz answers (the test calls it)
//   GET  /__state
// The bodies are the ones apps/models/platform_models/server/readiness.py writes (status_body()), so the Nest probe is exercised against
// the real shape. The real app on :8199 is NOT used: it belongs to other packages' verification and holds about 3 GB.
const http = require('http');

const port = Number(process.argv[2] || 8197);
let state = 'ready';

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  res.setHeader('content-type', 'application/json');
  if (req.method === 'POST' && url.startsWith('/__set/')) {
    const s = url.slice('/__set/'.length);
    if (!['ready', 'loading', 'down'].includes(s)) { res.statusCode = 400; res.end('{}'); return; }
    state = s;
    res.end(JSON.stringify({ state }));
    return;
  }
  if (url === '/__state') { res.end(JSON.stringify({ state })); return; }
  if (url === '/livez') { res.end(JSON.stringify({ status: 'live' })); return; }
  if (url === '/readyz') {
    if (state === 'down') { req.socket.destroy(); return; }
    if (state === 'ready') {
      res.end(JSON.stringify({ status: 'ready', state: 'ready', reason: null, store_generation: 1, last_assertion_skew_s: 0.004 }));
    } else {
      res.statusCode = 503;
      res.end(JSON.stringify({ status: 'not_ready', state: 'loading', reason: 'store_loading', store_generation: 0, last_assertion_skew_s: null }));
    }
    return;
  }
  res.statusCode = 404;
  res.end('{}');
});
server.listen(port, '127.0.0.1', () => console.log(`models stub on 127.0.0.1:${port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
